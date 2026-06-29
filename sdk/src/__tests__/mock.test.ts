/**
 * Unit tests for the mock client.
 * Verifies that createMockClient returns deterministic data
 * without making any network calls.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createMockClient } from "../mock.js";

describe("createMockClient — score endpoints", () => {
  it("scorePrompt returns deterministic scores based on prompt length", async () => {
    const client = createMockClient();
    const result = await client.score.scorePrompt({ prompt: "A ".repeat(100) });
    expect(typeof result.overall).toBe("number");
    expect(result.overall).toBeGreaterThan(0);
    expect(result.overall).toBeLessThanOrEqual(100);
    expect(result.feedback).toContain("Mock feedback");
  });

  it("scorePrompt score is proportional to prompt length", async () => {
    const client = createMockClient();
    const short = await client.score.scorePrompt({ prompt: "short prompt" });
    const long = await client.score.scorePrompt({ prompt: "a".repeat(500) });
    // Longer prompt should produce higher or equal score in mock
    expect(long.overall).toBeGreaterThanOrEqual(short.overall);
  });

  it("batchScore returns correct promptCount", async () => {
    const client = createMockClient();
    const prompts = ["first prompt text here", "second prompt text here", "third prompt text here"];
    const result = await client.score.batchScore({ prompts });
    expect(result.promptCount).toBe(3);
    expect(result.results).toHaveLength(3);
  });

  it("batchScore results have correct index values", async () => {
    const client = createMockClient();
    const prompts = ["prompt one here text", "prompt two here text"];
    const result = await client.score.batchScore({ prompts });
    expect(result.results[0].index).toBe(0);
    expect(result.results[1].index).toBe(1);
  });

  it("batchScore returns a non-empty batchId", async () => {
    const client = createMockClient();
    const result = await client.score.batchScore({ prompts: ["test prompt text here"] });
    expect(result.batchId).toBeTruthy();
    expect(result.batchId).toContain("mock-batch-id");
  });

  it("getAiUsage returns tier and usage counts", async () => {
    const client = createMockClient();
    const usage = await client.score.getAiUsage();
    expect(usage.tier).toBe("free");
    expect(typeof usage.used).toBe("number");
    expect(typeof usage.limit).toBe("number");
    expect(usage.used).toBeLessThanOrEqual(usage.limit);
  });

  it("getBatchHistory returns history array", async () => {
    const client = createMockClient();
    const result = await client.score.getBatchHistory();
    expect(Array.isArray(result.history)).toBe(true);
    expect(result.total).toBeGreaterThanOrEqual(0);
  });
});

describe("createMockClient — leaderboard endpoints", () => {
  it("getLeaderboard returns entries array", async () => {
    const client = createMockClient();
    const board = await client.leaderboard.getLeaderboard();
    expect(Array.isArray(board.entries)).toBe(true);
    expect(board.entries.length).toBeGreaterThan(0);
  });

  it("getLeaderboard returns userEntry", async () => {
    const client = createMockClient();
    const board = await client.leaderboard.getLeaderboard();
    expect(board.userEntry).not.toBeNull();
    expect(board.userEntry?.handle).toBe("mock_user");
  });

  it("fetchLeaderboardEntry returns user entry directly", async () => {
    const client = createMockClient();
    const entry = await client.leaderboard.fetchLeaderboardEntry();
    expect(entry?.handle).toBe("mock_user");
  });

  it("getPercentiles returns percentile and rank", async () => {
    const client = createMockClient();
    const pct = await client.leaderboard.getPercentiles();
    expect(typeof pct.percentile).toBe("number");
    expect(typeof pct.rank).toBe("number");
    expect(pct.percentile).toBeGreaterThan(0);
    expect(pct.percentile).toBeLessThanOrEqual(100);
  });

  it("getSeasons returns seasons array", async () => {
    const client = createMockClient();
    const result = await client.leaderboard.getSeasons();
    expect(Array.isArray(result.seasons)).toBe(true);
  });
});

describe("createMockClient — analytics endpoints", () => {
  it("compareDimensions returns correct prompt count", async () => {
    const client = createMockClient();
    const result = await client.analytics.compareDimensions({
      prompts: ["prompt one", "prompt two", "prompt three"],
    });
    expect(result.prompts).toHaveLength(3);
    expect(result.dimensionMatrix).toHaveLength(6);
  });

  it("getDimensionTrends returns all six dimensions", async () => {
    const client = createMockClient();
    const result = await client.analytics.getDimensionTrends({ token: "t" });
    expect(result.trends).toHaveLength(6);
    const dimNames = result.trends.map((t) => t.dimension);
    expect(dimNames).toContain("specificity");
    expect(dimNames).toContain("outputSpecification");
  });

  it("getPeerPercentiles returns all six dimension percentiles", async () => {
    const client = createMockClient();
    const result = await client.analytics.getPeerPercentiles({ token: "t" });
    expect(typeof result.overall).toBe("number");
    expect(typeof result.dimensions.specificity).toBe("number");
    expect(typeof result.dimensions.outputSpecification).toBe("number");
  });

  it("detectRegression returns hasRegression boolean", async () => {
    const client = createMockClient();
    const result = await client.analytics.detectRegression({ token: "t" });
    expect(typeof result.hasRegression).toBe("boolean");
    expect(Array.isArray(result.affectedDimensions)).toBe(true);
  });

  it("calibrateDimensions returns all six calibrations", async () => {
    const client = createMockClient();
    const result = await client.analytics.calibrateDimensions({ token: "t" });
    const keys = Object.keys(result.calibrations);
    expect(keys).toContain("specificity");
    expect(keys).toContain("tokenEfficiency");
    expect(keys).toHaveLength(6);
  });

  it("getTemplateBenchmarks returns p50 and p90", async () => {
    const client = createMockClient();
    const result = await client.analytics.getTemplateBenchmarks({
      template_id: "tmpl-test",
    });
    expect(typeof result.p50).toBe("number");
    expect(typeof result.p90).toBe("number");
    expect(result.p90).toBeGreaterThanOrEqual(result.p50);
  });
});

describe("createMockClient — templates endpoints", () => {
  it("list returns templates array with total", async () => {
    const client = createMockClient();
    const result = await client.templates.list();
    expect(Array.isArray(result.templates)).toBe(true);
    expect(typeof result.total).toBe("number");
  });

  it("create returns success and template", async () => {
    const client = createMockClient();
    const result = await client.templates.create({
      name: "Test Template",
      raw_prompt: "A test prompt with enough content to be valid",
    });
    expect(result.success).toBe(true);
    expect(result.template.name).toBe("Test Template");
  });

  it("rate returns newAvg and ratingCount", async () => {
    const client = createMockClient();
    const result = await client.templates.rate("tmpl-1", 5);
    expect(result.success).toBe(true);
    expect(typeof result.newAvg).toBe("number");
    expect(typeof result.ratingCount).toBe("number");
  });
});

describe("createMockClient — profiles endpoints", () => {
  it("list returns profiles array", async () => {
    const client = createMockClient();
    const result = await client.profiles.list();
    expect(Array.isArray(result.profiles)).toBe(true);
    expect(result.profiles.length).toBeGreaterThan(0);
  });

  it("createProfile returns profile with matching name", async () => {
    const client = createMockClient();
    const result = await client.profiles.createProfile({
      name: "My Custom Profile",
      dimension_weights: { specificity: 0.5, outputSpecification: 0.5 },
    });
    expect(result.profile.name).toBe("My Custom Profile");
    expect(result.profile.id).toBeTruthy();
  });
});

describe("createMockClient — AI endpoints", () => {
  it("rewrite returns rewritten prompt with [REWRITTEN] prefix", async () => {
    const client = createMockClient();
    const result = await client.ai.rewrite({ prompt: "explain recursion" });
    expect(result.rewritten).toContain("[REWRITTEN]");
    expect(result.scoreBefore).toBeLessThan(result.scoreAfter);
  });

  it("getCoachingTip returns a non-empty tip", async () => {
    const client = createMockClient();
    const result = await client.ai.getCoachingTip({ prompt: "write some code" });
    expect(result.tip).toBeTruthy();
    expect(typeof result.estimatedImpact).toBe("number");
  });

  it("forecastDimension returns forecast array with correct length", async () => {
    const client = createMockClient();
    const result = await client.ai.forecastDimension({
      token: "t",
      dimension: "specificity",
      horizon: 10,
    });
    expect(result.dimension).toBe("specificity");
    expect(result.forecast).toHaveLength(10);
    expect(result.trend).toBe("improving");
  });

  it("coachingCascade returns ordered steps", async () => {
    const client = createMockClient();
    const result = await client.ai.coachingCascade("write a function");
    expect(Array.isArray(result.steps)).toBe(true);
    expect(result.steps.length).toBeGreaterThan(0);
  });
});

describe("createMockClient — SSE stream", () => {
  it("streamDimensionInsights yields a done event", async () => {
    const client = createMockClient();
    const events = [];
    for await (const ev of client.analytics.streamDimensionInsights({
      prompt: "test prompt for streaming",
      dimension: "specificity",
    })) {
      events.push(ev);
    }
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe("done");
  });
});

describe("createMockClient — makes no HTTP calls", () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, "fetch");
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it("never calls fetch for any mock client operation", async () => {
    const client = createMockClient();
    await client.scorePrompt("a long enough test prompt string here");
    await client.getBatchAnalytics(["prompt one here", "prompt two here"]);
    await client.fetchLeaderboardEntry();
    await client.templates.list();
    await client.profiles.list();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
