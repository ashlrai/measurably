import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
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
});
