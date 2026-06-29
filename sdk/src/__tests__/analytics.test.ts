/**
 * Unit tests for AnalyticsEndpoints — validation and request shaping.
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import { MeasurablyClient } from "../index.js";
import { MeasurablyApiError } from "../types.js";

function makeResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("AnalyticsEndpoints — compareDimensions validation", () => {
  it("throws when fewer than 2 prompts are provided", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.analytics
      .compareDimensions({ prompts: ["only one prompt here"] })
      .catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
    expect(err.message).toContain("2");
  });

  it("throws when more than 50 prompts are provided", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const prompts = Array.from({ length: 51 }, (_, i) => `prompt ${i} here`);
    const err = await client.analytics
      .compareDimensions({ prompts })
      .catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.message).toContain("50");
  });

  it("sends request with correct prompts body", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      makeResponse(200, {
        prompts: ["p1", "p2"],
        overallScores: [60, 75],
        dimensionMatrix: [],
        keywordDiffs: [],
        patternHeuristics: [],
        bestOverallIndex: 1,
        duplicatesRemoved: 0,
        clusters: [],
        antiPatterns: [],
      })
    );
    const client = new MeasurablyClient({ token: "t" });
    await client.analytics.compareDimensions({ prompts: ["first prompt text", "second prompt text"] });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.prompts).toHaveLength(2);
    fetchMock.mockRestore();
  });
});

describe("AnalyticsEndpoints — comparePrompts convenience method", () => {
  it("delegates to analytics.compareDimensions", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      makeResponse(200, {
        prompts: [], overallScores: [], dimensionMatrix: [],
        keywordDiffs: [], patternHeuristics: [], bestOverallIndex: 0,
        duplicatesRemoved: 0, clusters: [], antiPatterns: [],
      })
    );
    const client = new MeasurablyClient({ token: "t" });
    await client.comparePrompts(["prompt alpha here", "prompt beta here"]);

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain("/api/analytics/compare-dimensions");
    fetchMock.mockRestore();
  });
});

describe("AnalyticsEndpoints — streamDimensionInsights", () => {
  it("returns an async generator", () => {
    const client = new MeasurablyClient({ token: "t", mock: true });
    const gen = client.analytics.streamDimensionInsights({
      prompt: "test prompt for streaming",
      dimension: "specificity",
    });
    expect(typeof gen[Symbol.asyncIterator]).toBe("function");
  });
});
