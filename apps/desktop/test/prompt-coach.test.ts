import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  assessOwnedPrompt,
  canClearOwnedWorkbench,
  contentFreeCoachError,
  promptActions,
  rewriteOwnedPrompt,
  suggestFromOwnedContext,
} from "../src/prompt-coach";

const golden = JSON.parse(
  readFileSync(join(process.cwd(), "fixtures", "everywhere", "prompt-rewrite-golden-v1.json"), "utf8"),
) as { cases: Array<{ name: string; action: Parameters<typeof rewriteOwnedPrompt>[1]; input: string; output: string }> };

describe("desktop Rules-tier prompt coach", () => {
  it("exposes all five actions in the intended order", () => {
    expect(promptActions.map((action) => action.id)).toEqual([
      "enhance", "polish", "formalize", "shorten", "structure",
    ]);
  });

  it("matches the exact cross-surface rewrite corpus", () => {
    for (const testCase of golden.cases) {
      const first = rewriteOwnedPrompt(testCase.input, testCase.action);
      const second = rewriteOwnedPrompt(testCase.input, testCase.action);
      expect(first.prompt, testCase.name).toBe(testCase.output);
      expect(second, testCase.name).toEqual(first);
      expect(first.tier).toBe("rules");
    }
  });

  it("uses explicit owned context for a deterministic next suggestion", () => {
    const first = suggestFromOwnedContext("Build the API.", "I implemented the API.");
    const second = suggestFromOwnedContext("Build the API.", "I implemented the API.");
    expect(first).toEqual(second);
    expect(first.reason_id).toBe("verify_implementation");
  });

  it("returns content-free errors", () => {
    const canary = "SECRET_CANARY";
    expect(contentFreeCoachError(new Error(`${canary}: invalid`))).toBe(
      "The local Rules engine could not process this input.",
    );
    expect(contentFreeCoachError(new Error("payload_too_large"))).not.toContain(canary);
  });

  it("derives a content-free six-dimension assessment without persistence metadata", () => {
    const assessment = assessOwnedPrompt("Build a TypeScript API. Return JSON and include tests.");
    expect(assessment).not.toBeNull();
    expect(assessment?.dimensions).toHaveLength(6);
    expect(assessment?.recommendations.length).toBeGreaterThan(0);
    expect(JSON.stringify(assessment)).not.toContain("Build a TypeScript API");
    expect(assessment).not.toHaveProperty("timestamp");
  });

  it("does not assess empty or oversized editor input", () => {
    expect(assessOwnedPrompt("  \n ")).toBeNull();
    expect(assessOwnedPrompt("x".repeat(10_001))).toBeNull();
  });

  it("keeps Clear available when only hidden undo history contains prompt text", () => {
    expect(canClearOwnedWorkbench({
      prompt: "",
      assistantResponse: "",
      suggestion: null,
      undoDepth: 1,
    })).toBe(true);
    expect(canClearOwnedWorkbench({
      prompt: "",
      assistantResponse: "",
      suggestion: null,
      undoDepth: 0,
    })).toBe(false);
  });

  it("keeps the workbench free of prompt persistence and automatic input capture", () => {
    const workbench = [
      readFileSync(join(process.cwd(), "apps/desktop/src/main.tsx"), "utf8"),
      readFileSync(join(process.cwd(), "apps/desktop/src/prompt-coach.ts"), "utf8"),
      readFileSync(join(process.cwd(), "apps/desktop/src/local-model-client.ts"), "utf8"),
    ].join("\n");
    for (const forbidden of [
      "localStorage",
      "sessionStorage",
      "indexedDB",
      "clipboard.read",
      'addEventListener("paste"',
      "console.log",
      "console.error",
    ]) {
      expect(workbench).not.toContain(forbidden);
    }
  });
});
