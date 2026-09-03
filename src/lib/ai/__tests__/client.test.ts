import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiProviderError, chatCompletion } from "@/lib/ai/client";

const SECRET_PROMPT = "PROMPT_SENTINEL_must_never_reach_logs";

describe("AI provider client privacy boundary", () => {
  beforeEach(() => {
    process.env.XAI_API_KEY = "test-key";
  });

  afterEach(() => {
    delete process.env.XAI_API_KEY;
    vi.unstubAllGlobals();
  });

  it("does not read or expose a provider error body", async () => {
    const responseText = vi.fn(async () => SECRET_PROMPT);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 502, text: responseText }))
    );

    const promise = chatCompletion({
      model: "test-model",
      messages: [{ role: "user", content: SECRET_PROMPT }],
    });

    await expect(promise).rejects.toEqual(new AiProviderError(502));
    expect(responseText).not.toHaveBeenCalled();
    await promise.catch((error: unknown) => {
      expect(String(error)).not.toContain(SECRET_PROMPT);
    });
  });
});
