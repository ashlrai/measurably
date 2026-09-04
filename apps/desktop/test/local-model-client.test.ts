import { describe, expect, it } from "vitest";

import {
  attemptLocalModel,
  createLocalModelRequestLifecycle,
  defaultLocalModelConfig,
  localModelErrorCode,
  localModelErrorMessage,
  localModelStatusLabel,
  probeLocalModel,
  resolveLocalModelAttempt,
  resolveLocalModelProbe,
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
    expect(localModelStatusLabel("rules", true)).toBe("Local model · Unverified");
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
    expect(resolveLocalModelAttempt({ kind: "cancelled", message: "Canceled." }, false)).toEqual({ kind: "stale" });
    expect(resolveLocalModelAttempt(result, true)).toBe(result);
  });

  it("probes with a fixed phrase and discards generated content", async () => {
    const jobs: unknown[] = [];
    const result = await probeLocalModel(
      { ...defaultLocalModelConfig, enabled: true },
      "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
      async (config, requestId, job) => {
        jobs.push(job);
        return {
          requestId,
          runtime: config.runtime,
          model: config.model,
          text: "SECRET_PROVIDER_OUTPUT",
        };
      },
    );
    expect(jobs).toEqual([{
      kind: "rewrite",
      action: "polish",
      prompt: "Return only the word ready.",
    }]);
    expect(result).toEqual({ kind: "ready", runtime: "ollama", model: "llama3.2:3b" });
    expect(JSON.stringify(result)).not.toContain("SECRET_PROVIDER_OUTPUT");
  });

  it("keeps local-model probe failures content-free", async () => {
    const result = await probeLocalModel(
      { ...defaultLocalModelConfig, enabled: true },
      "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
      async () => { throw new Error("SECRET_PROVIDER_DIAGNOSTIC"); },
    );
    expect(result).toEqual({
      kind: "unavailable",
      message: "The selected local runtime is unavailable.",
    });
  });

  it("cancels active work on edits, replacement, and unmount-style cleanup", async () => {
    const cancelled: string[] = [];
    const lifecycle = createLocalModelRequestLifecycle(async (requestId) => {
      cancelled.push(requestId);
      return true;
    });

    lifecycle.start("018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101");
    const generation = lifecycle.start("018f47ec-7d2a-4bf8-a7f0-f2b45c7c9102");
    expect(lifecycle.isCurrent("018f47ec-7d2a-4bf8-a7f0-f2b45c7c9102", generation)).toBe(true);
    expect(lifecycle.cancelActive()).toBe(true);
    expect(lifecycle.current()).toBeNull();
    expect(lifecycle.isCurrent("018f47ec-7d2a-4bf8-a7f0-f2b45c7c9102", generation)).toBe(false);
    await Promise.resolve();
    expect(cancelled).toEqual([
      "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
      "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9102",
    ]);
    lifecycle.finish("018f47ec-7d2a-4bf8-a7f0-f2b45c7c9102");
    expect(lifecycle.current()).toBeNull();
    expect(lifecycle.cancelActive()).toBe(false);
  });

  it("rejects a rewrite success that wins the native cancellation race", async () => {
    let resolveRunner!: (result: {
      requestId: string;
      runtime: "ollama";
      model: string;
      text: string;
    }) => void;
    const runnerResult = new Promise<{
      requestId: string;
      runtime: "ollama";
      model: string;
      text: string;
    }>((resolve) => { resolveRunner = resolve; });
    const lifecycle = createLocalModelRequestLifecycle(async () => true);
    const requestId = "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9103";
    const generation = lifecycle.start(requestId);
    const pending = attemptLocalModel(
      { ...defaultLocalModelConfig, enabled: true },
      requestId,
      { kind: "rewrite", action: "enhance", prompt: "Owned prompt" },
      async () => runnerResult,
    );

    lifecycle.cancelActive();
    resolveRunner({
      requestId,
      runtime: "ollama",
      model: "local-test-model",
      text: "Native success after Cancel",
    });

    const resolution = resolveLocalModelAttempt(
      await pending,
      lifecycle.isCurrent(requestId, generation),
    );
    expect(resolution).toEqual({ kind: "stale" });
  });

  it("rejects a runtime probe success that arrives after Cancel", async () => {
    let resolveRunner!: (result: {
      requestId: string;
      runtime: "ollama";
      model: string;
      text: string;
    }) => void;
    const runnerResult = new Promise<{
      requestId: string;
      runtime: "ollama";
      model: string;
      text: string;
    }>((resolve) => { resolveRunner = resolve; });
    const lifecycle = createLocalModelRequestLifecycle(async () => true);
    const requestId = "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9104";
    const generation = lifecycle.start(requestId);
    const pending = probeLocalModel(
      { ...defaultLocalModelConfig, enabled: true },
      requestId,
      async () => runnerResult,
    );

    lifecycle.cancelActive();
    resolveRunner({
      requestId,
      runtime: "ollama",
      model: "local-test-model",
      text: "ready",
    });

    const resolution = resolveLocalModelProbe(
      await pending,
      lifecycle.isCurrent(requestId, generation),
    );
    expect(resolution).toEqual({ kind: "stale" });
  });

  it("keeps a newer request current when an older deferred request completes", async () => {
    const cancelled: string[] = [];
    const lifecycle = createLocalModelRequestLifecycle(async (requestId) => {
      cancelled.push(requestId);
      return true;
    });
    const olderId = "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9105";
    const newerId = "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9106";
    let resolveOlder!: (result: {
      requestId: string;
      runtime: "ollama";
      model: string;
      text: string;
    }) => void;
    const olderResult = new Promise<{
      requestId: string;
      runtime: "ollama";
      model: string;
      text: string;
    }>((resolve) => { resolveOlder = resolve; });
    const olderGeneration = lifecycle.start(olderId);
    const pendingOlder = attemptLocalModel(
      { ...defaultLocalModelConfig, enabled: true },
      olderId,
      { kind: "rewrite", action: "enhance", prompt: "Older prompt" },
      async () => olderResult,
    );

    const newerGeneration = lifecycle.start(newerId);
    resolveOlder({
      requestId: olderId,
      runtime: "ollama",
      model: "local-test-model",
      text: "Older result",
    });
    const olderResolution = resolveLocalModelAttempt(
      await pendingOlder,
      lifecycle.isCurrent(olderId, olderGeneration),
    );

    expect(olderResolution).toEqual({ kind: "stale" });
    expect(lifecycle.isCurrent(newerId, newerGeneration)).toBe(true);
    expect(lifecycle.current()).toBe(newerId);
    await Promise.resolve();
    expect(cancelled).toEqual([olderId]);
  });
});
