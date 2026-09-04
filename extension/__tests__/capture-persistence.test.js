import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

function createInput(value) {
  const listeners = new Map();
  return {
    dataset: {},
    isConnected: true,
    tagName: "TEXTAREA",
    value,
    addEventListener(type, listener) { listeners.set(type, listener); },
    dispatch(type, event = {}) { listeners.get(type)?.(event); },
    getAttribute() { return null; },
    getBoundingClientRect() { return { width: 400, height: 80 }; },
  };
}

function createChromeHarness() {
  const storage = {};
  const runtimeListeners = [];
  let lastResponse = Promise.resolve();
  const chrome = {
    action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
    alarms: {
      create() {},
      get(_name, callback) { callback(null); },
      onAlarm: { addListener() {} },
    },
    notifications: { create() {} },
    scripting: {
      async executeScript() {},
      async registerContentScripts() {},
      async unregisterContentScripts() {},
    },
    storage: {
      local: {
        get(keys, callback) {
          const names = Array.isArray(keys) ? keys : [keys];
          callback(Object.fromEntries(names.filter((key) => key in storage).map((key) => [key, storage[key]])));
        },
        remove(keys, callback) {
          for (const key of Array.isArray(keys) ? keys : [keys]) delete storage[key];
          callback?.();
          return Promise.resolve();
        },
        set(data, callback) {
          Object.assign(storage, data);
          callback?.();
        },
      },
    },
    tabs: {
      async create() {},
      async query() { return []; },
      onUpdated: { addListener() {} },
    },
    runtime: {
      id: "test-extension",
      lastError: null,
      onMessage: { addListener(listener) { runtimeListeners.push(listener); } },
      sendMessage(message, callback) {
        const listener = runtimeListeners[0];
        lastResponse = new Promise((resolve) => {
          listener(message, { tab: { id: 1 } }, (response) => {
            callback?.(response);
            resolve(response);
          });
        });
      },
    },
  };
  return { chrome, storage, waitForResponse: () => lastResponse };
}

function loadBackgroundHarness() {
  const harness = createChromeHarness();
  const context = {
    AbortController,
    URL,
    chrome: harness.chrome,
    console,
    fetch,
    setInterval() { return 1; },
    clearInterval() {},
    setTimeout(callback) { callback(); return 1; },
    clearTimeout() {},
  };
  vm.runInNewContext(
    fs.readFileSync(path.join(process.cwd(), "extension/background.js"), "utf8"),
    context
  );
  return { harness, context };
}

describe("content capture to local persistence", () => {
  it("flattens transformed score dimensions before persisting metadata", async () => {
    const root = process.cwd();
    const { harness, context } = loadBackgroundHarness();
    Object.assign(context, {
      self: {},
    });

    const input = createInput("build a complete account settings screen");
    const dimensions = {
      specificity: { score: 61 },
      contextEngineering: { score: 62 },
      taskDecomposition: { score: 63 },
      iterationQuality: { score: 64 },
      tokenEfficiency: { score: 65 },
      outputSpecification: { score: 66 },
    };
    context.self.PromptScorer = {
      isPrompt() { return true; },
      scorePrompt() {
        return {
          overall: 64,
          dimensions,
          promptLength: input.value.length,
          estimatedTokens: 8,
          timestamp: Date.now(),
        };
      },
    };
    context.self.SuggestionPanel = {
      hide() {}, init() {}, reset() {}, setContainerFinder() {}, showTyping() {}, update() {},
      onAccept() {},
      onSubmit() {
        context.self._measurablyAiEnhancedScore = {
          score: 1,
          dimensions: Object.fromEntries(Object.keys(dimensions).map((key) => [key, { score: 1 }])),
          forText: `${input.value}-stale-cache-canary`,
          scoringMethod: "ai",
        };
      },
    };
    context.document = {
      body: {},
      readyState: "complete",
      addEventListener() {},
    };
    context.location = { href: "https://chatgpt.com/", pathname: "/" };
    context.window = { addEventListener() {} };
    context.MutationObserver = class {
      observe() {}
      disconnect() {}
    };

    vm.runInNewContext(
      fs.readFileSync(path.join(root, "extension/content-scripts/_base.js"), "utf8"),
      context
    );
    context.MeasurablyBase.create({
      tag: "[test]",
      toolName: "chatgpt",
      selectors: {
        promptInput: () => input,
        form: () => null,
        sendButton: () => null,
        inputContainer: () => ({}),
      },
    });

    input.dispatch("keydown", { key: "Enter", shiftKey: false });
    await harness.waitForResponse();

    expect(harness.storage.interactions).toHaveLength(1);
    expect(harness.storage.interactions[0].dimensions).toEqual({
      specificity: 61,
      contextEngineering: 62,
      taskDecomposition: 63,
      iterationQuality: 64,
      tokenEfficiency: 65,
      outputSpecification: 66,
    });
    const [dateKey] = Object.keys(harness.storage.dailyMetrics);
    expect(dateKey).toBeDefined();
    expect(harness.storage.dailyMetrics[dateKey].dimensionTotals).toEqual({
      specificity: 61,
      contextEngineering: 62,
      taskDecomposition: 63,
      iterationQuality: 64,
      tokenEfficiency: 65,
      outputSpecification: 66,
    });
    expect(JSON.stringify(harness.storage)).not.toContain(input.value);
    expect(JSON.stringify(harness.storage)).not.toContain("[object Object]");
    expect(context.self._measurablyAiEnhancedScore).toBeNull();
  });

  it("projects bounded rewrite scores and ignores malformed telemetry", async () => {
    const { harness } = loadBackgroundHarness();
    const promptCanary = "private prompt must never enter suggestion storage";

    harness.chrome.runtime.sendMessage({
      type: "SUGGESTION_EVENT",
      payload: {
        action: "local_rewrite_used",
        rewriteAction: "polish",
        scoreBefore: 40,
        scoreAfter: 60,
        prompt: promptCanary,
        dimension: promptCanary,
      },
    });
    expect(await harness.waitForResponse()).toEqual({ success: true });

    harness.chrome.runtime.sendMessage({
      type: "SUGGESTION_EVENT",
      payload: {
        action: "local_rewrite_used",
        rewriteAction: "shorten",
        scoreBefore: 80,
        scoreAfter: 70,
      },
    });
    expect(await harness.waitForResponse()).toEqual({ success: true });

    expect(harness.storage.suggestionEvents).toEqual([
      expect.objectContaining({
        action: "local_rewrite_used",
        rewriteAction: "polish",
        scoreBefore: 40,
        scoreAfter: 60,
      }),
      expect.objectContaining({
        action: "local_rewrite_used",
        rewriteAction: "shorten",
        scoreBefore: 80,
        scoreAfter: 70,
      }),
    ]);
    expect(harness.storage.suggestionStats.scoreLiftCount).toBe(2);
    expect(harness.storage.suggestionStats.avgScoreLift).toBe(5);
    expect(JSON.stringify(harness.storage)).not.toContain(promptCanary);

    for (const [scoreBefore, scoreAfter] of [["40", 60], [40.5, 60], [40, Infinity], [-1, 60], [40, 101]]) {
      harness.chrome.runtime.sendMessage({
        type: "SUGGESTION_EVENT",
        payload: { action: "local_rewrite_used", rewriteAction: "enhance", scoreBefore, scoreAfter },
      });
      expect(await harness.waitForResponse()).toEqual({ error: "Invalid rewrite scores" });
    }

    expect(harness.storage.suggestionEvents).toHaveLength(2);
    expect(harness.storage.suggestionStats).toEqual(expect.objectContaining({
      scoreLiftCount: 2,
      avgScoreLift: 5,
    }));
  });
});
