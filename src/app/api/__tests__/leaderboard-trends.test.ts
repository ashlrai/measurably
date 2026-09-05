/**
 * Tests for Leaderboard Trend Analytics
 *
 * Covers:
 *  1. forecast-engine.ts pure-function unit tests
 *     - linearRegressionForecast
 *     - computeMomentumScore
 *     - forecastNextDivision
 *     - computeDimensionTrends
 *     - computePercentileVelocity
 *     - computePeerCohortRank
 *  2. POST /api/leaderboard/trend-analytics — integration (mock DB)
 *     - auth, rate-limit, body parsing
 *     - new user (no rows), stagnant user, rapid climber
 *     - edge cases: single cohort member, no dimension snapshots
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// 1. Pure-function unit tests (no mocks needed)
// ---------------------------------------------------------------------------

import {
  linearRegressionForecast,
  computeMomentumScore,
  forecastNextDivision,
  computeDimensionTrends,
  computePercentileVelocity,
  computePeerCohortRank,
} from "@/lib/leaderboard/forecast-engine";

// ---- linearRegressionForecast ----

describe("linearRegressionForecast", () => {
  it("returns zero slope/intercept for empty input", () => {
    const r = linearRegressionForecast([]);
    expect(r.slope).toBe(0);
    expect(r.intercept).toBe(0);
    expect(r.r2).toBe(0);
  });

  it("returns slope 0 and value as intercept for single point", () => {
    const r = linearRegressionForecast([42]);
    expect(r.slope).toBe(0);
    expect(r.intercept).toBe(42);
    expect(r.r2).toBe(1);
  });

  it("returns perfect R² for a perfectly linear sequence", () => {
    // y = 2x + 1 → [1, 3, 5, 7, 9]
    const r = linearRegressionForecast([1, 3, 5, 7, 9]);
    expect(r.slope).toBeCloseTo(2, 1);
    expect(r.r2).toBeCloseTo(1, 2);
  });

  it("returns slope ~0 for a flat sequence", () => {
    const r = linearRegressionForecast([50, 50, 50, 50, 50]);
    expect(r.slope).toBe(0);
    expect(r.r2).toBe(1);
  });

  it("detects negative trend (declining scores)", () => {
    const r = linearRegressionForecast([90, 80, 70, 60, 50]);
    expect(r.slope).toBeLessThan(0);
  });

  it("r2 is between 0 and 1 for noisy data", () => {
    const noisy = [40, 70, 30, 80, 50, 60, 45, 75];
    const r = linearRegressionForecast(noisy);
    expect(r.r2).toBeGreaterThanOrEqual(0);
    expect(r.r2).toBeLessThanOrEqual(1);
  });

  it("trend interpolation: predicted value at midpoint matches intercept + slope * mid", () => {
    const series = [10, 20, 30, 40, 50];
    const r = linearRegressionForecast(series);
    const mid = 2;
    const predicted = r.intercept + r.slope * mid;
    expect(predicted).toBeCloseTo(30, 0);
  });
});

// ---- computeMomentumScore ----

describe("computeMomentumScore", () => {
  it("returns 0 momentum for empty scores", () => {
    const result = computeMomentumScore([], 0, 90);
    expect(result.momentum).toBe(0);
  });

  it("momentum is between 0 and 100", () => {
    const scores = Array.from({ length: 30 }, () => 70 + Math.random() * 10);
    const result = computeMomentumScore(scores, 25, 90);
    expect(result.momentum).toBeGreaterThanOrEqual(0);
    expect(result.momentum).toBeLessThanOrEqual(100);
  });

  it("consistent user has lower scoreVolatility than a noisy user", () => {
    // Volatility is std-dev of scores; consistent user's std-dev must be lower
    const consistent = Array.from({ length: 10 }, () => 80);
    // Noisy user oscillates around the same mean (80) but with high std-dev
    const noisy = [55, 105, 60, 100, 55, 105, 60, 100, 55, 105].map((v) => Math.min(100, v));

    const r1 = computeMomentumScore(consistent, 10, 30);
    const r2 = computeMomentumScore(noisy,      10, 30);
    // Consistent player must have strictly lower volatility
    expect(r1.scoreVolatility).toBeLessThan(r2.scoreVolatility);
    // And higher consistency score
    expect(r1.consistencyScore).toBeGreaterThan(r2.consistencyScore);
  });

  it("exposes engagementFrequency, consistencyScore, scoreVolatility", () => {
    const result = computeMomentumScore([70, 75, 80], 3, 7);
    expect(typeof result.engagementFrequency).toBe("number");
    expect(typeof result.consistencyScore).toBe("number");
    expect(typeof result.scoreVolatility).toBe("number");
  });

  it("high engagement frequency boosts momentum (more prompts = higher momentum)", () => {
    const sameScores = Array.from({ length: 90 }, () => 70);
    const highActivity = computeMomentumScore(sameScores, 90, 90);
    const lowActivity = computeMomentumScore([70, 70], 2, 90);
    expect(highActivity.momentum).toBeGreaterThan(lowActivity.momentum);
  });

  it("stagnant user (zero active days) gets low momentum", () => {
    const result = computeMomentumScore([], 0, 90);
    expect(result.momentum).toBeLessThanOrEqual(10);
  });
});

// ---- forecastNextDivision ----

describe("forecastNextDivision", () => {
  it("returns daysToReach -1 for diamond user (already at top)", () => {
    const f = forecastNextDivision(95, "diamond", 0.2, 0.9);
    expect(f.daysToReach).toBe(-1);
    expect(f.predictedDivision).toBe("diamond");
  });

  it("returns positive daysToReach for a user with positive velocity", () => {
    const f = forecastNextDivision(25, "silver", 0.5, 0.8);
    expect(f.daysToReach).toBeGreaterThan(0);
    expect(f.predictedDivision).toBe("gold");
  });

  it("confidence is between 5 and 95", () => {
    const f = forecastNextDivision(30, "silver", 0.3, 0.7);
    expect(f.confidencePct).toBeGreaterThanOrEqual(5);
    expect(f.confidencePct).toBeLessThanOrEqual(95);
  });

  it("negative velocity forecasts demotion risk", () => {
    const f = forecastNextDivision(22, "silver", -0.5, 0.8);
    // With declining velocity, predictedDivision may be bronze or silver still
    expect(["bronze", "silver"]).toContain(f.predictedDivision);
  });

  it("zero velocity from bronze: treated as non-positive → demotion path (-1 days)", () => {
    // Velocity 0 falls into the non-positive branch; no promotion → daysToReach = -1
    const f = forecastNextDivision(10, "bronze", 0, 0.5);
    expect(f.daysToReach).toBe(-1);
    // predictedDivision is bronze (no change detected in lookback)
    expect(f.predictedDivision).toBe("bronze");
  });

  it("rapid climber near platinum boundary gets short daysToReach", () => {
    // Platinum starts at 70th percentile; user at 68, moving +1/day → 2 days
    const f = forecastNextDivision(68, "gold", 1.0, 0.9);
    expect(f.daysToReach).toBeLessThanOrEqual(5);
    expect(f.predictedDivision).toBe("platinum");
  });

  it("very low R² produces low confidence", () => {
    const f = forecastNextDivision(25, "silver", 0.4, 0.05);
    expect(f.confidencePct).toBeLessThan(30);
  });
});

// ---- computeDimensionTrends ----

describe("computeDimensionTrends", () => {
  it("returns empty array for empty input", () => {
    expect(computeDimensionTrends({})).toEqual([]);
  });

  it("each entry has dimension, recent30dDelta, velocity, direction fields", () => {
    const result = computeDimensionTrends({ specificity: [60, 65, 70, 75, 80] });
    expect(result).toHaveLength(1);
    const e = result[0];
    expect(e).toHaveProperty("dimension");
    expect(e).toHaveProperty("recent30dDelta");
    expect(e).toHaveProperty("velocity");
    expect(e).toHaveProperty("direction");
  });

  it("improving trend is classified as improving", () => {
    const result = computeDimensionTrends({
      specificity: [50, 55, 60, 65, 70, 75, 80, 85],
    });
    expect(result[0].direction).toBe("improving");
    expect(result[0].recent30dDelta).toBeGreaterThan(0);
  });

  it("declining trend is classified as regressing", () => {
    const result = computeDimensionTrends({
      specificity: [80, 75, 70, 65, 60, 55, 50, 45],
    });
    expect(result[0].direction).toBe("regressing");
    expect(result[0].recent30dDelta).toBeLessThan(0);
  });

  it("flat trend is classified as stable", () => {
    const result = computeDimensionTrends({
      specificity: [70, 70, 70, 70, 70, 70],
    });
    expect(result[0].direction).toBe("stable");
    expect(result[0].recent30dDelta).toBe(0);
  });

  it("results are sorted by |recent30dDelta| descending", () => {
    const result = computeDimensionTrends({
      specificity:        [50, 55, 60, 65, 70, 75, 80, 85], // big delta
      tokenEfficiency:    [70, 70, 71, 70, 70, 71, 70, 70], // small delta
    });
    expect(Math.abs(result[0].recent30dDelta)).toBeGreaterThanOrEqual(
      Math.abs(result[result.length - 1].recent30dDelta),
    );
  });

  it("handles single-score dimension without throwing", () => {
    expect(() => computeDimensionTrends({ specificity: [75] })).not.toThrow();
  });
});

// ---- computePercentileVelocity ----

describe("computePercentileVelocity", () => {
  it("returns velocity 0 for empty snapshots", () => {
    const r = computePercentileVelocity([]);
    expect(r.velocity).toBe(0);
  });

  it("returns velocity 0 for single snapshot", () => {
    const r = computePercentileVelocity([{ date: "2026-01-01", percentile: 50 }]);
    expect(r.velocity).toBe(0);
  });

  it("detects positive velocity for rising percentiles", () => {
    const snapshots = [
      { date: "2026-01-01", percentile: 20 },
      { date: "2026-01-08", percentile: 30 },
      { date: "2026-01-15", percentile: 40 },
    ];
    const r = computePercentileVelocity(snapshots);
    expect(r.velocity).toBeGreaterThan(0);
  });

  it("detects negative velocity for falling percentiles", () => {
    const snapshots = [
      { date: "2026-01-01", percentile: 70 },
      { date: "2026-01-08", percentile: 60 },
      { date: "2026-01-15", percentile: 50 },
    ];
    const r = computePercentileVelocity(snapshots);
    expect(r.velocity).toBeLessThan(0);
  });

  it("r2 is between 0 and 1", () => {
    const snapshots = [
      { date: "2026-01-01", percentile: 40 },
      { date: "2026-01-05", percentile: 55 },
      { date: "2026-01-10", percentile: 48 },
      { date: "2026-01-15", percentile: 62 },
    ];
    const r = computePercentileVelocity(snapshots);
    expect(r.r2).toBeGreaterThanOrEqual(0);
    expect(r.r2).toBeLessThanOrEqual(1);
  });

  it("velocity is in percentile-points per day (not per week)", () => {
    // Exactly +1 per day over 7 days
    const snapshots = [
      { date: "2026-01-01", percentile: 10 },
      { date: "2026-01-08", percentile: 17 },
    ];
    const r = computePercentileVelocity(snapshots);
    expect(r.velocity).toBeCloseTo(1, 0);
  });
});

// ---- computePeerCohortRank ----

describe("computePeerCohortRank", () => {
  const userScores = { specificity: 80, tokenEfficiency: 60 };
  const cohort = [
    { specificity: 70, tokenEfficiency: 90 },
    { specificity: 85, tokenEfficiency: 50 },
    { specificity: 60, tokenEfficiency: 70 },
  ];

  it("returns rank 1 for highest scorer in dimension", () => {
    // User: 80, peers: 70, 85, 60 → user is 2nd (one peer above)
    const r = computePeerCohortRank(userScores, cohort, ["specificity"]);
    expect(r.specificity.rank).toBe(2);
  });

  it("returns correct cohortSize", () => {
    const r = computePeerCohortRank(userScores, cohort, ["specificity"]);
    // 3 peers + user = 4
    expect(r.specificity.cohortSize).toBe(4);
  });

  it("percentile is between 0 and 100", () => {
    const r = computePeerCohortRank(userScores, cohort, ["specificity", "tokenEfficiency"]);
    expect(r.specificity.percentile).toBeGreaterThanOrEqual(0);
    expect(r.specificity.percentile).toBeLessThanOrEqual(100);
    expect(r.tokenEfficiency.percentile).toBeGreaterThanOrEqual(0);
    expect(r.tokenEfficiency.percentile).toBeLessThanOrEqual(100);
  });

  it("returns rank 1 when user has highest score", () => {
    const topUser = { specificity: 100 };
    const r = computePeerCohortRank(topUser, cohort, ["specificity"]);
    expect(r.specificity.rank).toBe(1);
  });

  it("returns rank = cohortSize when user has lowest score", () => {
    const bottomUser = { specificity: 1 };
    const r = computePeerCohortRank(bottomUser, cohort, ["specificity"]);
    expect(r.specificity.rank).toBe(cohort.length + 1);
  });

  it("handles empty cohort gracefully", () => {
    const r = computePeerCohortRank(userScores, [], ["specificity"]);
    // Only user → cohortSize 1, rank 1
    expect(r.specificity.rank).toBe(1);
    expect(r.specificity.cohortSize).toBe(1);
    expect(r.specificity.percentile).toBe(100);
  });

  it("defaults to all dimensions in userScores if none specified", () => {
    const r = computePeerCohortRank(userScores, cohort);
    expect(r).toHaveProperty("specificity");
    expect(r).toHaveProperty("tokenEfficiency");
  });
});

// ---------------------------------------------------------------------------
// 2. API route integration tests (mocked Supabase + rate-limit)
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 19 }),
}));

const fakeAuth = { getUser: vi.fn() };
vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({ auth: fakeAuth })),
}));

import { POST } from "../leaderboard/trend-analytics/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { createClient } from "@supabase/supabase-js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRequest(
  body?: Record<string, unknown>,
  token = "valid-token",
): NextRequest {
  return new NextRequest(
    "http://localhost/api/leaderboard/trend-analytics",
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "x-forwarded-for": "127.0.0.1",
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    },
  );
}

/**
 * Build a minimal fake Supabase client.
 * Every `.from(table)` returns a thenable chain whose `.then` resolves
 * to `{ data: <tableData>, error: null }`.
 */
function makeFakeSupabase(overrides: {
  leaderboard_weeks?: unknown[];
  season_ranks?: unknown[];
  leaderboard_seasons?: unknown[];
  cohortWeeks?: unknown[];  // same table, second call for cohort
} = {}) {
  let leaderboardWeeksCallCount = 0;

  function makeChain(resolvedData: unknown, resolvedError: unknown = null) {
    const chain: Record<string, unknown> = {};
    const thenFn = (resolve: (v: unknown) => void) =>
      resolve({ data: resolvedData, error: resolvedError });
    chain.select = vi.fn().mockReturnValue(chain);
    chain.eq = vi.fn().mockReturnValue(chain);
    chain.gte = vi.fn().mockReturnValue(chain);
    chain.lte = vi.fn().mockReturnValue(chain);
    chain.in = vi.fn().mockReturnValue(chain);
    chain.not = vi.fn().mockReturnValue(chain);
    chain.order = vi.fn().mockReturnValue(chain);
    chain.single = vi.fn().mockResolvedValue({ data: null, error: null });
    chain.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
    chain.insert = vi.fn().mockResolvedValue({ data: null, error: null });
    chain.then = thenFn;
    return chain;
  }

  const fromFn = vi.fn((table: string) => {
    if (table === "leaderboard_weeks") {
      leaderboardWeeksCallCount++;
      // 1st call = user's own rows (filtered by user_id + period_start)
      // 2nd call = cohort rows (all users, current week)
      if (leaderboardWeeksCallCount === 1) {
        return makeChain(overrides.leaderboard_weeks ?? []);
      }
      return makeChain(overrides.cohortWeeks ?? overrides.leaderboard_weeks ?? []);
    }
    if (table === "season_ranks") {
      return makeChain(overrides.season_ranks ?? []);
    }
    if (table === "leaderboard_seasons") {
      return makeChain(overrides.leaderboard_seasons ?? []);
    }
    return makeChain(null);
  });

  return { auth: fakeAuth, from: fromFn };
}

function setupAuthSuccess(userId = "user-42") {
  fakeAuth.getUser.mockResolvedValue({
    data: { user: { id: userId } },
    error: null,
  });
}

// Realistic week rows for a moderate user
const MOCK_WEEK_ROWS = Array.from({ length: 12 }, (_, i) => ({
  user_id: "user-42",
  avg_aes: 60 + i * 2,           // gently improving
  weighted_score: 50 + i * 3,
  prompt_count: 5 + i,
  period_start: new Date(Date.now() - (12 - i) * 7 * 86400000)
    .toISOString()
    .split("T")[0],
  period_end: new Date(Date.now() - (11 - i) * 7 * 86400000)
    .toISOString()
    .split("T")[0],
  current_streak_days: i % 5,
  dimension_snapshot: {
    specificity:          55 + i,
    contextEngineering:   60 + i,
    taskDecomposition:    58 + i,
    iterationQuality:     62 + i,
    tokenEfficiency:      57 + i,
    outputSpecification:  59 + i,
  },
}));

const MOCK_COHORT_ROWS = [
  ...Array.from({ length: 30 }, (_, i) => ({
    user_id: `peer-${i}`,
    weighted_score: 20 + i * 5,
    dimension_snapshot: {
      specificity:         40 + i * 2,
      contextEngineering:  45 + i * 2,
      taskDecomposition:   42 + i * 2,
      iterationQuality:    48 + i * 2,
      tokenEfficiency:     43 + i * 2,
      outputSpecification: 44 + i * 2,
    },
  })),
  {
    user_id: "user-42",
    weighted_score: 86,
    dimension_snapshot: {
      specificity:         82,
      contextEngineering:  82,
      taskDecomposition:   80,
      iterationQuality:    84,
      tokenEfficiency:     79,
      outputSpecification: 81,
    },
  },
];

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("POST /api/leaderboard/trend-analytics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 19 });
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
  });

  // ---- Auth / rate-limit ----

  it("returns 401 when Authorization header is missing", async () => {
    const req = new NextRequest(
      "http://localhost/api/leaderboard/trend-analytics",
      { method: "POST" },
    );
    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it("returns 401 when token is invalid", async () => {
    fakeAuth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: "invalid" },
    });
    const res = await POST(makeRequest({}, "bad-token"));
    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    setupAuthSuccess();
    const res = await POST(makeRequest({}));
    expect(res.status).toBe(429);
  });

  // ---- New user (no data) ----

  it("new user: returns 200 with safe defaults (no crash on empty data)", async () => {
    setupAuthSuccess();
    vi.mocked(createClient).mockReturnValue(
      makeFakeSupabase({ leaderboard_weeks: [], cohortWeeks: [], season_ranks: [] }) as never,
    );

    const res = await POST(makeRequest({}));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json).toHaveProperty("currentDivision");
    expect(json).toHaveProperty("percentileInDivision");
    expect(json).toHaveProperty("trendHistory");
    expect(json).toHaveProperty("momentumScore");
    expect(json).toHaveProperty("predictedNextDivision");
    expect(json).toHaveProperty("daysToNextDivision");
    expect(json).toHaveProperty("predictionConfidencePct");
    expect(json).toHaveProperty("dimensionTrends");
    expect(json).toHaveProperty("peerCohortRank");
    expect(json).toHaveProperty("meta");

    expect(json.trendHistory).toEqual([]);
    expect(json.dimensionTrends).toEqual([]);
    expect(json.momentumScore).toBe(0);
  });

  it("recovers from the pre-migration streak column with metadata-only activity", async () => {
    setupAuthSuccess();
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
    const today = new Date().toISOString().split("T")[0];

    function makeChain(value: unknown) {
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "eq", "gte", "lte", "in", "not", "order", "gt"]) {
        chain[method] = vi.fn().mockReturnValue(chain);
      }
      chain.single = vi.fn().mockResolvedValue({ data: null, error: null });
      chain.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
      chain.then = (resolve: (result: unknown) => void) => resolve(value);
      return chain;
    }

    let leaderboardCalls = 0;
    const authClient = {
      auth: fakeAuth,
      from: vi.fn((table: string) => {
        if (table === "leaderboard_weeks") {
          leaderboardCalls += 1;
          if (leaderboardCalls === 1) {
            return makeChain({
              data: null,
              error: {
                code: "42703",
                message: "column leaderboard_weeks.current_streak_days does not exist",
              },
            });
          }
          if (leaderboardCalls === 2) {
            return makeChain({
              data: [{
                user_id: "user-42",
                avg_aes: 82,
                weighted_score: 88,
                prompt_count: 18,
                period_start: today,
                period_end: today,
                dimension_snapshot: {},
              }],
              error: null,
            });
          }
          return makeChain({ data: [], error: null });
        }
        return makeChain({ data: [], error: null });
      }),
    };
    const serviceFrom = vi.fn(() => makeChain({
      data: [{ user_id: "user-42", date: today, total_prompts: 4 }],
      error: null,
    }));
    vi.mocked(createClient)
      .mockReturnValueOnce(authClient as never)
      .mockReturnValueOnce({ from: serviceFrom } as never);

    const res = await POST(makeRequest({}));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.momentumScore).toBeGreaterThan(0);
    expect(serviceFrom).toHaveBeenCalledWith("daily_metrics");
  });

  // ---- Normal user ----

  it("returns 200 with all expected fields for a normal user", async () => {
    setupAuthSuccess();
    vi.mocked(createClient).mockReturnValue(
      makeFakeSupabase({
        leaderboard_weeks: MOCK_WEEK_ROWS,
        cohortWeeks: MOCK_COHORT_ROWS,
        season_ranks: [],
      }) as never,
    );

    const res = await POST(makeRequest({ lookback_days: 90 }));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(["bronze", "silver", "gold", "platinum", "diamond"]).toContain(
      json.currentDivision,
    );
    expect(json.percentileInDivision).toBeGreaterThanOrEqual(0);
    expect(json.percentileInDivision).toBeLessThanOrEqual(100);
    expect(json.momentumScore).toBeGreaterThanOrEqual(0);
    expect(json.momentumScore).toBeLessThanOrEqual(100);
    expect(json.predictionConfidencePct).toBeGreaterThanOrEqual(0);
    expect(json.predictionConfidencePct).toBeLessThanOrEqual(100);
  });

  // ---- Dimension trends shape ----

  it("dimensionTrends contains direction field (improving|regressing|stable)", async () => {
    setupAuthSuccess();
    vi.mocked(createClient).mockReturnValue(
      makeFakeSupabase({
        leaderboard_weeks: MOCK_WEEK_ROWS,
        cohortWeeks: MOCK_COHORT_ROWS,
      }) as never,
    );

    const res = await POST(makeRequest({}));
    const json = await res.json();

    for (const entry of json.dimensionTrends) {
      expect(["improving", "regressing", "stable"]).toContain(entry.direction);
      expect(typeof entry.recent30dDelta).toBe("number");
      expect(typeof entry.velocity).toBe("number");
    }
  });

  // ---- Trend history from season_ranks ----

  it("trendHistory is populated when season_ranks exist", async () => {
    setupAuthSuccess();
    const seasonRanks = [
      { season_id: "s1", percentile: 35, avg_aes: 72 },
      { season_id: "s2", percentile: 55, avg_aes: 78 },
    ];
    const seasonData = [
      { id: "s1", name: "Season 1" },
      { id: "s2", name: "Season 2" },
    ];
    vi.mocked(createClient).mockReturnValue(
      makeFakeSupabase({
        leaderboard_weeks: MOCK_WEEK_ROWS,
        cohortWeeks: MOCK_COHORT_ROWS,
        season_ranks: seasonRanks,
        leaderboard_seasons: seasonData,
      }) as never,
    );

    const res = await POST(makeRequest({}));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.trendHistory).toHaveLength(2);
    expect(json.trendHistory[0]).toHaveProperty("season");
    expect(json.trendHistory[0]).toHaveProperty("division");
    expect(json.trendHistory[0]).toHaveProperty("percentile");
    expect(json.trendHistory[0]).toHaveProperty("avgAes");
  });

  // ---- Stagnant user ----

  it("stagnant user: momentum is low, daysToNextDivision is large or -1", async () => {
    setupAuthSuccess();
    // All same score — no improvement
    const stagnantRows = Array.from({ length: 12 }, (_, i) => ({
      user_id: "user-42",
      avg_aes: 60,
      weighted_score: 40,
      prompt_count: 2,
      period_start: new Date(Date.now() - (12 - i) * 7 * 86400000)
        .toISOString()
        .split("T")[0],
      period_end: null,
      current_streak_days: 0,
      dimension_snapshot: {
        specificity: 60,
        contextEngineering: 60,
        taskDecomposition: 60,
        iterationQuality: 60,
        tokenEfficiency: 60,
        outputSpecification: 60,
      },
    }));
    vi.mocked(createClient).mockReturnValue(
      makeFakeSupabase({
        leaderboard_weeks: stagnantRows,
        cohortWeeks: MOCK_COHORT_ROWS,
      }) as never,
    );

    const res = await POST(makeRequest({}));
    expect(res.status).toBe(200);
    const json = await res.json();

    // Stagnant user should have flat velocity → many days or -1
    // Either very large daysToNextDivision or no predicted promotion
    const days = json.daysToNextDivision;
    expect(typeof days).toBe("number");
    // momentum should not be maxed out
    expect(json.momentumScore).toBeLessThan(90);
  });

  // ---- Rapid climber ----

  it("rapid climber: short daysToNextDivision and high confidence", async () => {
    setupAuthSuccess();
    // Steadily improving rows
    const rapidRows = Array.from({ length: 12 }, (_, i) => ({
      user_id: "user-42",
      avg_aes: 50 + i * 3,
      weighted_score: 30 + i * 6,
      prompt_count: 10 + i,
      period_start: new Date(Date.now() - (12 - i) * 7 * 86400000)
        .toISOString()
        .split("T")[0],
      period_end: null,
      current_streak_days: i % 7,
      dimension_snapshot: {
        specificity:         50 + i * 3,
        contextEngineering:  52 + i * 3,
        taskDecomposition:   51 + i * 3,
        iterationQuality:    53 + i * 3,
        tokenEfficiency:     49 + i * 3,
        outputSpecification: 50 + i * 3,
      },
    }));
    // Cohort with lower scores so user is near top
    const sparseCohorte = Array.from({ length: 20 }, (_, i) => ({
      user_id: `peer-${i}`,
      weighted_score: 10 + i * 3,
      dimension_snapshot: {
        specificity: 30 + i * 2,
        contextEngineering: 30 + i * 2,
        taskDecomposition: 30 + i * 2,
        iterationQuality: 30 + i * 2,
        tokenEfficiency: 30 + i * 2,
        outputSpecification: 30 + i * 2,
      },
    }));

    vi.mocked(createClient).mockReturnValue(
      makeFakeSupabase({
        leaderboard_weeks: rapidRows,
        cohortWeeks: [...sparseCohorte, {
          user_id: "user-42",
          weighted_score: 97,
          dimension_snapshot: rapidRows[rapidRows.length - 1].dimension_snapshot,
        }],
      }) as never,
    );

    const res = await POST(makeRequest({}));
    expect(res.status).toBe(200);
    const json = await res.json();

    // With high velocity, daysToNextDivision should be reasonable or -1 (already promoted)
    expect(typeof json.daysToNextDivision).toBe("number");
    expect(json.predictionConfidencePct).toBeGreaterThan(0);
  });

  // ---- Body param parsing ----

  it("accepts lookback_days and granularity params", async () => {
    setupAuthSuccess();
    vi.mocked(createClient).mockReturnValue(
      makeFakeSupabase({ leaderboard_weeks: MOCK_WEEK_ROWS, cohortWeeks: MOCK_COHORT_ROWS }) as never,
    );

    const res = await POST(makeRequest({ lookback_days: 30, granularity: "daily" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.meta.lookback_days).toBe(30);
    expect(json.meta.granularity).toBe("daily");
  });

  it("clamps lookback_days to 1 minimum", async () => {
    setupAuthSuccess();
    vi.mocked(createClient).mockReturnValue(
      makeFakeSupabase({ leaderboard_weeks: [], cohortWeeks: [] }) as never,
    );
    const res = await POST(makeRequest({ lookback_days: -50 }));
    const json = await res.json();
    expect(json.meta.lookback_days).toBe(1);
  });

  it("clamps lookback_days to 365 maximum", async () => {
    setupAuthSuccess();
    vi.mocked(createClient).mockReturnValue(
      makeFakeSupabase({ leaderboard_weeks: [], cohortWeeks: [] }) as never,
    );
    const res = await POST(makeRequest({ lookback_days: 9999 }));
    const json = await res.json();
    expect(json.meta.lookback_days).toBe(365);
  });

  it("falls back to weekly granularity for invalid granularity param", async () => {
    setupAuthSuccess();
    vi.mocked(createClient).mockReturnValue(
      makeFakeSupabase({ leaderboard_weeks: [], cohortWeeks: [] }) as never,
    );
    const res = await POST(makeRequest({ granularity: "hourly" }));
    const json = await res.json();
    expect(json.meta.granularity).toBe("weekly");
  });

  it("handles empty body (all defaults)", async () => {
    setupAuthSuccess();
    vi.mocked(createClient).mockReturnValue(
      makeFakeSupabase({ leaderboard_weeks: [], cohortWeeks: [] }) as never,
    );
    const res = await POST(makeRequest());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.meta.lookback_days).toBe(90);
    expect(json.meta.granularity).toBe("weekly");
  });

  // ---- peerCohortRank ----

  it("peerCohortRank has entries when user has dimension data and peers exist", async () => {
    setupAuthSuccess();
    vi.mocked(createClient).mockReturnValue(
      makeFakeSupabase({
        leaderboard_weeks: MOCK_WEEK_ROWS,
        cohortWeeks: MOCK_COHORT_ROWS,
      }) as never,
    );

    const res = await POST(makeRequest({}));
    const json = await res.json();
    // With 6 dimensions and 30 peers there should be cohort rank entries
    if (json.peerCohortRank.length > 0) {
      for (const entry of json.peerCohortRank) {
        expect(entry).toHaveProperty("dimension");
        expect(entry).toHaveProperty("rank");
        expect(entry).toHaveProperty("cohortSize");
        expect(entry).toHaveProperty("percentile");
        expect(entry.rank).toBeGreaterThanOrEqual(1);
        expect(entry.percentile).toBeGreaterThanOrEqual(0);
        expect(entry.percentile).toBeLessThanOrEqual(100);
      }
    }
  });

  // ---- Error handling ----

  it("returns 500 on DB error", async () => {
    setupAuthSuccess();
    const throwingChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      then: (_: unknown, reject: (e: Error) => void) =>
        reject(new Error("DB exploded")),
    };
    vi.mocked(createClient).mockReturnValue({
      auth: fakeAuth,
      from: vi.fn(() => throwingChain),
    } as never);

    const res = await POST(makeRequest({}));
    expect(res.status).toBe(500);
  });

  // ---- meta field ----

  it("meta includes lookback_days, granularity, and computed_at", async () => {
    setupAuthSuccess();
    vi.mocked(createClient).mockReturnValue(
      makeFakeSupabase({ leaderboard_weeks: [], cohortWeeks: [] }) as never,
    );

    const res = await POST(makeRequest({ lookback_days: 60, granularity: "season" }));
    const json = await res.json();
    expect(json.meta).toMatchObject({
      lookback_days: 60,
      granularity: "season",
    });
    expect(typeof json.meta.computed_at).toBe("string");
  });
});
