/**
 * Unit tests for ScoreEndpoints — validation, request shape, error propagation.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MeasurablyClient } from "../index.js";
import { MeasurablyApiError } from "../types.js";

function makeResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("ScoreEndpoints — scorePrompt validation", () => {
  it("throws validation_error when prompt is too short (<5 chars)", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.score
      .scorePrompt({ prompt: "hi" })
      .catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
    expect(err.status).toBe(400);
  });

  it("throws validation_error when prompt is too long (>10000 chars)", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const longPrompt = "a".repeat(10_001);
    const err = await client.score
      .scorePrompt({ prompt: longPrompt })
      .catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });

  it("accepts a prompt exactly at the minimum length (5 chars)", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      makeResponse(200, { overall: 42, specificity: 40, contextEngineering: 40,
        taskDecomposition: 40, iterationQuality: 40, tokenEfficiency: 40,
        outputSpecification: 40, feedback: "short" })
    );
    const client = new MeasurablyClient({ token: "t" });
    await expect(client.score.scorePrompt({ prompt: "hello" })).resolves.toMatchObject({ overall: 42 });
    fetchMock.mockRestore();
  });

  it("accepts a prompt exactly at the maximum length (10000 chars)", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      makeResponse(200, { overall: 70, specificity: 70, contextEngineering: 70,
        taskDecomposition: 70, iterationQuality: 70, tokenEfficiency: 70,
        outputSpecification: 70, feedback: "long" })
    );
    const client = new MeasurablyClient({ token: "t" });
    await expect(
      client.score.scorePrompt({ prompt: "a".repeat(10_000) })
    ).resolves.toMatchObject({ overall: 70 });
    fetchMock.mockRestore();
  });

  it("sends prompt and optional profile_id in request body", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      makeResponse(200, { overall: 75, specificity: 75, contextEngineering: 75,
        taskDecomposition: 75, iterationQuality: 75, tokenEfficiency: 75,
        outputSpecification: 75, feedback: "ok" })
    );
    const client = new MeasurablyClient({ token: "t" });
    await client.score.scorePrompt({ prompt: "A longer prompt text", profile_id: "prof-123" });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.prompt).toBe("A longer prompt text");
    expect(body.profile_id).toBe("prof-123");
    fetchMock.mockRestore();
  });
});

describe("ScoreEndpoints — batchScore validation", () => {
  it("throws validation_error when prompts is not an array", async () => {
    const client = new MeasurablyClient({ token: "t" });
    // @ts-expect-error intentional
    const err = await client.score.batchScore({ prompts: "not-an-array" }).catch(e => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });

  it("throws validation_error when prompts array is empty", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.score.batchScore({ prompts: [] }).catch(e => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });

  it("throws validation_error when batch exceeds 50 prompts", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const prompts = Array.from({ length: 51 }, (_, i) => `prompt number ${i} with enough text`);
    const err = await client.score.batchScore({ prompts }).catch(e => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
    expect(err.message).toContain("50");
  });

  it("throws validation_error when any single prompt is too short", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.score
      .batchScore({ prompts: ["valid prompt here", "hi"] })
      .catch(e => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
    expect(err.message).toContain("prompts[1]");
  });

  it("accepts a batch of exactly 50 valid prompts", async () => {
    const mockBatch = {
      batchId: "b1", promptCount: 50, results: [], aggregates: {
        overall: { avg: 70, median: 70, stddev: 5 },
        dimensions: {
          specificity: { avg: 70, median: 70, stddev: 5 },
          contextEngineering: { avg: 70, median: 70, stddev: 5 },
          taskDecomposition: { avg: 70, median: 70, stddev: 5 },
          iterationQuality: { avg: 70, median: 70, stddev: 5 },
          tokenEfficiency: { avg: 70, median: 70, stddev: 5 },
          outputSpecification: { avg: 70, median: 70, stddev: 5 },
        },
        correlationMatrix: {}, scoreDistribution: [],
      },
      antiPatterns: [],
      cohortPercentile: { batchAvg: 70, userHistoricalAvg: null, percentileRank: null, historicalBatchCount: 0 },
    };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      makeResponse(200, mockBatch)
    );
    const client = new MeasurablyClient({ token: "t" });
    const prompts = Array.from({ length: 50 }, (_, i) => `Prompt number ${i} with enough text to pass validation`);
    const result = await client.score.batchScore({ prompts });
    expect(result.promptCount).toBe(50);
    fetchMock.mockRestore();
  });
});

describe("ScoreEndpoints — convenience methods on MeasurablyClient", () => {
  it("scorePrompt convenience delegates to score.scorePrompt", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      makeResponse(200, { overall: 80, specificity: 80, contextEngineering: 80,
        taskDecomposition: 80, iterationQuality: 80, tokenEfficiency: 80,
        outputSpecification: 80, feedback: "great" })
    );
    const client = new MeasurablyClient({ token: "t" });
    const result = await client.scorePrompt("A well-crafted prompt for testing");
    expect(result.overall).toBe(80);
    fetchMock.mockRestore();
  });

  it("getBatchAnalytics convenience delegates to score.batchScore", async () => {
    const mockBatch = {
      batchId: "b2", promptCount: 2, results: [], aggregates: {
        overall: { avg: 65, median: 65, stddev: 3 },
        dimensions: {} as never, correlationMatrix: {}, scoreDistribution: [],
      },
      antiPatterns: [],
      cohortPercentile: { batchAvg: 65, userHistoricalAvg: null, percentileRank: null, historicalBatchCount: 0 },
    };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      makeResponse(200, mockBatch)
    );
    const client = new MeasurablyClient({ token: "t" });
    const result = await client.getBatchAnalytics([
      "First prompt with enough characters",
      "Second prompt with enough characters",
    ]);
    expect(result.aggregates.overall.avg).toBe(65);
    fetchMock.mockRestore();
  });
});
