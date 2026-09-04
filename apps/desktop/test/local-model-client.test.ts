import { describe, expect, it } from "vitest";

import {
  attemptLocalModel,
  createLocalModelRequestLifecycle,
  defaultLocalModelConfig,
  localModelErrorCode,
  localModelErrorMessage,
  localModelStatusLabel,
  resolveLocalModelAttempt,
  rulesEngineState,
} from "../src/local-model-client";

describe("desktop local model client boundary", () => {
  it("is explicitly disabled by default and uses a numeric loopback endpoint", () => {
    expect(defaultLocalModelConfig).toEqual({
      enabled: false,
      runtime: "ollama",
      endpoint: "http://127.0.0.1:11434",
      model: "llama3.2:3b",
    });
  });

  it("never reflects unknown provider diagnostics or prompt content", () => {
    const canary = "SECRET_PROMPT_CANARY";
    const code = localModelErrorCode(`${canary}: connection failed`);
    expect(code).toBe("local_model_unavailable");
    expect(localModelErrorMessage(code)).not.toContain(canary);
    expect(localModelErrorCode({ message: canary })).toBe("local_model_unavailable");
  });

  it("maps known failures to stable content-free guidance", () => {
    expect(localModelErrorMessage("local_model_non_loopback_endpoint")).toContain("127.0.0.1");
    expect(localModelErrorMessage("local_model_cancelled")).toBe("Local model request canceled.");
    expect(localModelErrorMessage("local_model_malformed_response")).not.toContain("response body");
  });

  it("routes unavailable runtimes to Rules without reflecting provider errors", async () => {
    const result = await attemptLocalModel(
      { ...defaultLocalModelConfig, enabled: true },
      "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
      { kind: "rewrite", action: "enhance", prompt: "Owned prompt" },
      async () => { throw new Error("provider leaked SECRET_PROMPT_CANARY"); },
    );
    expect(result).toEqual({
      kind: "rules_fallback",
      message: "The selected local runtime is unavailable.",
    });
  });

  it("keeps cancellation distinct from fallback and exposes honest status labels", async () => {
    const result = await attemptLocalModel(
      { ...defaultLocalModelConfig, enabled: true },
      "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
      { kind: "rewrite", action: "polish", prompt: "Owned prompt" },
      async () => { throw "local_model_cancelled"; },
    );
    expect(result.kind).toBe("cancelled");
    expect(localModelStatusLabel("rules", false)).toBe("Rules · Offline");
    expect(localModelStatusLabel("rules", true)).toBe("Local model · Opted in");
    expect(localModelStatusLabel("fallback", true)).toBe("Rules · Fallback");
    expect(rulesEngineState()).toBe("rules");
    expect(rulesEngineState("The local input limit was exceeded.")).toBe("fallback");
  });

  it("discards stale model success and fallback outcomes", () => {
    const result = {
      kind: "local_model" as const,
      result: {
        requestId: "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
        runtime: "ollama" as const,
        model: "local-test-model",
        text: "Stale rewrite",
      },
    };
    expect(resolveLocalModelAttempt(result, false)).toEqual({ kind: "stale" });
    expect(resolveLocalModelAttempt({ kind: "rules_fallback", message: "Unavailable." }, false)).toEqual({ kind: "stale" });
    expect(resolveLocalModelAttempt(result, true)).toBe(result);
  });

  it("cancels active work on edits, replacement, and unmount-style cleanup", async () => {
    const cancelled: string[] = [];
    const lifecycle = createLocalModelRequestLifecycle(async (requestId) => {
      cancelled.push(requestId);
      return true;
    });

    lifecycle.start("018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101");
    lifecycle.start("018f47ec-7d2a-4bf8-a7f0-f2b45c7c9102");
    expect(lifecycle.cancelActive()).toBe(true);
    await Promise.resolve();
    expect(cancelled).toEqual([
      "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
      "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9102",
    ]);
    lifecycle.finish("018f47ec-7d2a-4bf8-a7f0-f2b45c7c9102");
    expect(lifecycle.current()).toBeNull();
    expect(lifecycle.cancelActive()).toBe(false);
  });
});
