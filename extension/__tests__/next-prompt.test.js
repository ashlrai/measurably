import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { generateBrowserRuntime } from "../build-next-prompt.mjs";

const repositoryRoot = process.cwd();
const extensionDirectory = path.join(repositoryRoot, "extension");
const canonicalSource = fs.readFileSync(
  path.join(repositoryRoot, "src/lib/prompt-intelligence/next-runtime.js"),
  "utf8"
);
const engineSource = fs.readFileSync(path.join(extensionDirectory, "next-prompt-engine.js"), "utf8");
const uiSource = fs.readFileSync(path.join(extensionDirectory, "next-prompt-ui.js"), "utf8");

function loadRuntime() {
  const context = {
    TextEncoder,
    self: {},
    console: {
      log: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    },
  };
  vm.runInNewContext(engineSource, context);
  vm.runInNewContext(uiSource, context);
  return {
    context,
    engine: context.self.MeasurablyNextPromptEngine,
    ui: context.self.MeasurablyNextPrompt,
    console: context.console,
  };
}

function createInput(value) {
  const listeners = new Map();
  const input = {
    tagName: "TEXTAREA",
    value,
    selectionStart: value.length,
    selectionEnd: value.length,
    isConnected: true,
    addEventListener(type, listener) {
      const entries = listeners.get(type) || [];
      entries.push(listener);
      listeners.set(type, entries);
    },
    removeEventListener(type, listener) {
      listeners.set(type, (listeners.get(type) || []).filter((entry) => entry !== listener));
    },
    dispatch(type, event = {}) {
      for (const listener of listeners.get(type) || []) listener({ target: input, ...event });
    },
    contains(target) { return target === input; },
    getAttribute() { return null; },
    listenerCount() {
      return Array.from(listeners.values()).reduce((total, entries) => total + entries.length, 0);
    },
  };
  return input;
}

function createView() {
  return {
    visible: false,
    prompt: "",
    error: "",
    handlers: null,
    destroyed: false,
    mount(_container, _input, handlers) { this.handlers = handlers; },
    showSuggestion(prompt) {
      this.prompt = prompt;
      this.error = "";
      this.visible = true;
    },
    showError(message) {
      this.prompt = "";
      this.error = message;
      this.visible = false;
    },
    clear() {
      this.prompt = "";
      this.error = "";
      this.visible = false;
    },
    isSuggestionVisible() { return this.visible; },
    position() {},
    destroy() {
      this.destroyed = true;
      this.clear();
    },
  };
}

function createControllerHarness({
  prompt = "Build the endpoint.",
  previousUser = "Build the endpoint.",
  assistant = "I implemented the endpoint.",
  focused = true,
} = {}) {
  const { ui } = loadRuntime();
  const input = createInput(prompt);
  const view = createView();
  const apply = vi.fn(() => true);
  const getPromptText = vi.fn((element) => element.value);
  const getAssistantResponse = vi.fn(() => assistant);
  const getConversationContext = vi.fn(() => ({ user: previousUser, assistant }));
  const controller = ui.createController({
    view,
    getPromptText,
    getAssistantResponse,
    getConversationContext,
    ownsFocus: () => focused,
    replacePromptText: apply,
  });
  controller.attach(input, {});
  return {
    ui,
    input,
    view,
    apply,
    getPromptText,
    getAssistantResponse,
    getConversationContext,
    controller,
  };
}

function tabEvent(input, overrides = {}) {
  return {
    key: "Tab",
    target: input,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    isComposing: false,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...overrides,
  };
}

describe("browser next-prompt engine", () => {
  it("is generated exactly from the canonical shipped registry and patterns", () => {
    expect(engineSource).toBe(generateBrowserRuntime(canonicalSource));
    const { engine } = loadRuntime();
    const golden = JSON.parse(fs.readFileSync(
      path.join(repositoryRoot, "fixtures/everywhere/next-prompt-golden-v1.json"),
      "utf8"
    ));
    for (const testCase of golden.cases) {
      expect(engine.suggestNextPrompt(testCase.context).reason_id, testCase.name).toBe(testCase.reason_id);
    }
  });

  it("keeps untrusted context out of the closed suggestion and performs no I/O", () => {
    const { ui, console } = loadRuntime();
    const canary = "PRIVATE_CONTEXT_CANARY_DO_NOT_COPY";
    const result = ui.suggestFromVisibleContext(
      "Review the result.",
      `The answer is ready. ${canary} fetch localStorage chrome.runtime.sendMessage`
    );

    expect(JSON.stringify(result)).not.toContain(canary);
    expect(console.log).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
    expect(uiSource).not.toContain("chrome.runtime.sendMessage");
    expect(uiSource).not.toMatch(/\bfetch\s*\(/u);
    expect(uiSource).not.toContain("storage.local");
  });

  it("rejects oversized and unsafe visible context before rendering", () => {
    const { ui } = loadRuntime();
    expect(() => ui.suggestFromVisibleContext("x".repeat(10_001), "Visible response.")).toThrow("payload_too_large");
    expect(() => ui.suggestFromVisibleContext("Safe prompt.", "x".repeat(49_153))).toThrow("payload_too_large");
    expect(() => ui.suggestFromVisibleContext("Safe\u202Ehidden", "Visible response.")).toThrow("unsafe_control_character");
    expect(() => ui.suggestFromVisibleContext("Safe prompt.", "Visible\u0000response.")).toThrow("unsafe_control_character");
  });

  it("selects the latest visible assistant response and ignores hidden or interactive matches", () => {
    const { context, ui } = loadRuntime();
    function candidate(text, order, { visible = true, interactive = false } = {}) {
      return {
        isConnected: true,
        hidden: false,
        innerText: text,
        getAttribute() { return null; },
        getBoundingClientRect() {
          return visible
            ? { width: 300, height: 40, top: 10, bottom: 50, left: 10, right: 310 }
            : { width: 0, height: 0, top: 10, bottom: 10, left: 10, right: 10 };
        },
        contains() { return false; },
        closest() { return null; },
        matches() { return interactive; },
        compareDocumentPosition(other) { return order < other.order ? 4 : 2; },
        order,
      };
    }
    const older = candidate("Older visible response", 1);
    const hidden = candidate("Hidden newer response", 3, { visible: false });
    const button = candidate("Interactive fake response", 4, { interactive: true });
    const latest = candidate("Latest visible response", 2);
    context.document = {
      querySelectorAll(selector) {
        if (selector === '[data-message-author-role="assistant"]') return [older, hidden, button];
        if (selector === '[data-author="assistant"]') return [latest];
        return [];
      },
    };
    context.window = {
      getComputedStyle() { return { display: "block", visibility: "visible", opacity: "1" }; },
      innerHeight: 800,
      innerWidth: 1200,
    };

    expect(ui.findLatestVisibleAssistantResponse({})).toBe("Latest visible response");
  });

  it("pairs the latest visible assistant response with the latest visible preceding user turn", () => {
    const { context, ui } = loadRuntime();
    function candidate(text, order, { visible = true } = {}) {
      return {
        isConnected: true,
        hidden: false,
        innerText: text,
        getAttribute() { return null; },
        getBoundingClientRect() {
          return visible
            ? { width: 300, height: 40, top: 10, bottom: 50, left: 10, right: 310 }
            : { width: 0, height: 0, top: 10, bottom: 10, left: 10, right: 10 };
        },
        contains() { return false; },
        closest() { return null; },
        matches() { return false; },
        compareDocumentPosition(other) { return order < other.order ? 4 : 2; },
        order,
      };
    }
    const olderUser = candidate("Older user turn", 1);
    const latestUser = candidate("Latest user turn", 3);
    const hiddenUser = candidate("Hidden user turn", 4, { visible: false });
    const latestAssistant = candidate("Latest assistant response", 5);
    const laterUser = candidate("Unpaired later user turn", 6);
    context.document = {
      querySelectorAll(selector) {
        if (selector === '[data-message-author-role="assistant"]') return [latestAssistant];
        if (selector === '[data-message-author-role="user"]') {
          return [olderUser, latestUser, hiddenUser, laterUser];
        }
        return [];
      },
    };
    context.window = {
      getComputedStyle() { return { display: "block", visibility: "visible", opacity: "1" }; },
      innerHeight: 800,
      innerWidth: 1200,
    };

    expect(ui.findLatestVisibleConversationContext({})).toEqual({
      user: "Latest user turn",
      assistant: "Latest assistant response",
    });
  });

  it("loads the engine and UI before adapters for every built-in and custom tool", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(extensionDirectory, "manifest.json"), "utf8"));
    for (const contentScript of manifest.content_scripts) {
      expect(contentScript.js.indexOf("next-prompt-engine.js")).toBeGreaterThan(-1);
      expect(contentScript.js.indexOf("next-prompt-engine.js")).toBeLessThan(contentScript.js.indexOf("next-prompt-ui.js"));
      expect(contentScript.js.indexOf("next-prompt-ui.js")).toBeLessThan(contentScript.js.indexOf("content-scripts/_base.js"));
    }
    const background = fs.readFileSync(path.join(extensionDirectory, "background.js"), "utf8");
    expect(background.match(/"next-prompt-engine\.js"/gu)).toHaveLength(2);
    expect(background.match(/"next-prompt-ui\.js"/gu)).toHaveLength(2);
  });
});

describe("browser next-prompt interaction", () => {
  it("reads context only after an explicit request and never auto-submits", () => {
    const harness = createControllerHarness();
    expect(harness.getPromptText).not.toHaveBeenCalled();
    expect(harness.getAssistantResponse).not.toHaveBeenCalled();
    expect(harness.getConversationContext).not.toHaveBeenCalled();
    expect(harness.apply).not.toHaveBeenCalled();

    harness.view.handlers.request();
    expect(harness.getPromptText).toHaveBeenCalledTimes(1);
    expect(harness.getAssistantResponse).toHaveBeenCalledTimes(1);
    expect(harness.getConversationContext).not.toHaveBeenCalled();
    expect(harness.view.visible).toBe(true);
    expect(harness.apply).not.toHaveBeenCalled();
  });

  it("uses a visible preceding user/assistant pair when the composer is empty", () => {
    const harness = createControllerHarness({
      prompt: "",
      previousUser: "Build the endpoint.",
      assistant: "I implemented the endpoint.",
    });

    harness.view.handlers.request();

    expect(harness.getPromptText).toHaveBeenCalledOnce();
    expect(harness.getAssistantResponse).not.toHaveBeenCalled();
    expect(harness.getConversationContext).toHaveBeenCalledOnce();
    expect(harness.view.prompt).toBe(
      "Verify the implementation above against my original requirements. Report the available evidence, call out any remaining gaps, and propose the next safe check.",
    );
    expect(harness.apply).not.toHaveBeenCalled();
  });

  it("fails closed for an empty composer when no visible preceding pair is available", () => {
    const harness = createControllerHarness({ prompt: "" });
    harness.getConversationContext.mockReturnValue(null);

    harness.controller.requestSuggestion();

    expect(harness.view.visible).toBe(false);
    expect(harness.view.error).toBe("Type a prompt, or keep the latest user and assistant turns visible.");
    expect(harness.apply).not.toHaveBeenCalled();
  });

  it("accepts plain Tab only for a visible suggestion in the focused prompt at a safe caret", () => {
    const harness = createControllerHarness();
    const inactiveTab = tabEvent(harness.input);
    harness.input.dispatch("keydown", inactiveTab);
    expect(inactiveTab.preventDefault).not.toHaveBeenCalled();

    harness.controller.requestSuggestion();
    const activeTab = tabEvent(harness.input);
    harness.input.dispatch("keydown", activeTab);
    expect(activeTab.preventDefault).toHaveBeenCalledOnce();
    expect(activeTab.stopPropagation).toHaveBeenCalledOnce();
    expect(harness.apply).toHaveBeenCalledOnce();
    expect(harness.apply.mock.calls[0][1]).toBe("Verify the implementation above against my original requirements. Report the available evidence, call out any remaining gaps, and propose the next safe check.");
    expect(harness.view.visible).toBe(false);
  });

  it("does not intercept Tab during IME composition, without focus, with modifiers, or for another target", () => {
    const composing = createControllerHarness();
    composing.controller.requestSuggestion();
    composing.input.dispatch("compositionstart");
    const composingTab = tabEvent(composing.input);
    composing.input.dispatch("keydown", composingTab);
    expect(composingTab.preventDefault).not.toHaveBeenCalled();
    expect(composing.apply).not.toHaveBeenCalled();

    const unfocused = createControllerHarness({ focused: false });
    unfocused.controller.requestSuggestion();
    const unfocusedTab = tabEvent(unfocused.input);
    unfocused.input.dispatch("keydown", unfocusedTab);
    expect(unfocusedTab.preventDefault).not.toHaveBeenCalled();

    const modified = createControllerHarness();
    modified.controller.requestSuggestion();
    const modifiedTab = tabEvent(modified.input, { shiftKey: true });
    modified.input.dispatch("keydown", modifiedTab);
    expect(modifiedTab.preventDefault).not.toHaveBeenCalled();

    const otherTarget = createControllerHarness();
    otherTarget.controller.requestSuggestion();
    const otherTab = tabEvent(otherTarget.input, { target: {} });
    otherTarget.input.dispatch("keydown", otherTab);
    expect(otherTab.preventDefault).not.toHaveBeenCalled();
  });

  it("preserves normal indentation and mid-editor Tab behavior", () => {
    const indented = createControllerHarness({ prompt: "Review this code:\n  " });
    indented.controller.requestSuggestion();
    const indentTab = tabEvent(indented.input);
    indented.input.dispatch("keydown", indentTab);
    expect(indentTab.preventDefault).not.toHaveBeenCalled();
    expect(indented.apply).not.toHaveBeenCalled();

    const midEditor = createControllerHarness({ prompt: "Review this code carefully." });
    midEditor.input.selectionStart = 7;
    midEditor.input.selectionEnd = 7;
    midEditor.controller.requestSuggestion();
    const midTab = tabEvent(midEditor.input);
    midEditor.input.dispatch("keydown", midTab);
    expect(midTab.preventDefault).not.toHaveBeenCalled();
    expect(midEditor.apply).not.toHaveBeenCalled();

    const fenced = createControllerHarness({ prompt: "Review this code:\n```ts\nconst x = 1;" });
    fenced.controller.requestSuggestion();
    const fencedTab = tabEvent(fenced.input);
    fenced.input.dispatch("keydown", fencedTab);
    expect(fencedTab.preventDefault).not.toHaveBeenCalled();
  });

  it("clears active context on edit, reset, input replacement, and cleanup", () => {
    const harness = createControllerHarness();
    harness.controller.requestSuggestion();
    harness.input.dispatch("input");
    expect(harness.view.visible).toBe(false);

    harness.controller.requestSuggestion();
    harness.controller.reset();
    expect(harness.view.visible).toBe(false);

    harness.controller.requestSuggestion();
    const replacement = createInput("A replacement prompt.");
    harness.controller.attach(replacement, {});
    expect(harness.view.visible).toBe(false);
    expect(harness.input.listenerCount()).toBe(0);

    harness.controller.requestSuggestion();
    harness.controller.cleanup();
    expect(harness.view.destroyed).toBe(true);
    expect(replacement.listenerCount()).toBe(0);
  });
});
