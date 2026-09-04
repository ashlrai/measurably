import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { generateBrowserRuntime } from "../build-prompt-actions.mjs";

const repositoryRoot = process.cwd();
const extensionDirectory = path.join(repositoryRoot, "extension");
const canonicalSource = fs.readFileSync(
  path.join(repositoryRoot, "src/lib/prompt-intelligence/rules-runtime.js"),
  "utf8"
);
const generatedSource = fs.readFileSync(
  path.join(extensionDirectory, "prompt-actions.js"),
  "utf8"
);

function loadRuntime() {
  const fetchSpy = vi.fn();
  const consoleSpy = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const storage = { localStorage: new Proxy({}, { get() { throw new Error("storage_accessed"); } }) };
  const context = {
    TextEncoder,
    console: consoleSpy,
    fetch: fetchSpy,
    self: {},
    ...storage,
  };
  vm.runInNewContext(generatedSource, context);
  return { runtime: context.self.MeasurablyPromptActions, fetchSpy, consoleSpy };
}

describe("browser-local prompt actions", () => {
  it("is generated exactly from the canonical shared rules runtime", () => {
    expect(generatedSource).toBe(generateBrowserRuntime(canonicalSource));
  });

  it("matches every cross-surface golden transformation", () => {
    const fixture = JSON.parse(fs.readFileSync(
      path.join(repositoryRoot, "fixtures/everywhere/prompt-rewrite-golden-v1.json"),
      "utf8"
    ));
    const { runtime } = loadRuntime();

    for (const testCase of fixture.cases) {
      const result = runtime.transformPromptLocally(testCase.input, testCase.action);
      expect(result.prompt, testCase.name).toBe(testCase.output);
      expect(result.schema_version).toBe("prompt-transformation.1");
      expect(result.tier).toBe("rules");
    }
  });

  it("uses no network, logging, or browser storage while rewriting", () => {
    const { runtime, fetchSpy, consoleSpy } = loadRuntime();
    runtime.transformPromptLocally("hey, could you please return JSON", "polish");

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(consoleSpy.log).not.toHaveBeenCalled();
    expect(consoleSpy.warn).not.toHaveBeenCalled();
    expect(consoleSpy.error).not.toHaveBeenCalled();
  });

  it("fails closed for oversized and unsafe prompt text", () => {
    const { runtime } = loadRuntime();
    expect(() => runtime.transformPromptLocally("x".repeat(10_001), "enhance")).toThrow("prompt_too_long");
    expect(() => runtime.transformPromptLocally("safe\u202Ehidden", "polish")).toThrow("unsafe_control_character");
  });

  it("loads the local runtime before the UI on every built-in and custom tool", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(extensionDirectory, "manifest.json"), "utf8"));
    for (const contentScript of manifest.content_scripts) {
      expect(contentScript.js).toContain("prompt-actions.js");
      expect(contentScript.js.indexOf("prompt-actions.js")).toBeLessThan(contentScript.js.indexOf("suggestion-ui.js"));
    }

    const background = fs.readFileSync(path.join(extensionDirectory, "background.js"), "utf8");
    expect(background.match(/"prompt-actions\.js"/g)).toHaveLength(2);
  });

  it("keeps the UI rewrite path local and exposes all five actions", () => {
    const ui = fs.readFileSync(path.join(extensionDirectory, "suggestion-ui.js"), "utf8");
    expect(ui).not.toContain('type: "AI_REWRITE"');
    expect(ui).not.toContain("loadFreeUses");
    expect(ui).not.toContain("setAuthenticated");
    expect(ui).not.toContain("SET_AUTH");
    expect(ui).not.toContain("EXTENSION_AUTH_");
    expect(ui).not.toContain("fonts.googleapis.com");
    expect(ui).not.toContain("fonts.gstatic.com");
    expect(ui).not.toContain("forText");
    expect(ui).not.toContain("_measurablyAiEnhancedScore = {");
    expect(ui).toContain("transformPromptLocally(text, _promptAction)");
    expect(ui).toContain('action: "local_rewrite_used"');
    for (const action of ["enhance", "polish", "formalize", "shorten", "structure"]) {
      expect(ui).toContain(`${action}:`);
    }
  });

  it("clears transient prompt references at every terminal lifecycle boundary", () => {
    const ui = fs.readFileSync(path.join(extensionDirectory, "suggestion-ui.js"), "utf8");
    expect(ui).toMatch(/function clearTransientPromptState\(\) \{[\s\S]*?_promptText = "";[\s\S]*?_originalText = null;[\s\S]*?_rewrittenText = null;/);
    expect(ui).toMatch(/function hide\(force\) \{[\s\S]*?if \(force\) clearTransientPromptState\(\);/);
    expect(ui).toMatch(/function onSubmitHandler\([\s\S]*?clearTransientPromptState\(\);/);
    expect(ui).toMatch(/function reset\(\) \{[\s\S]*?clearTransientPromptState\(\);/);
    expect(ui).toMatch(/function cleanup\(\) \{[\s\S]*?clearTransientPromptState\(\);/);
  });
});
