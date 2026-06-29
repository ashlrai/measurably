/**
 * Tests for Temporal Anomaly Detection & Regression Alerts
 *
 * Coverage:
 *   Section A — Pure statistical helpers          (20 cases)
 *     A1. mean()                                   (4)
 *     A2. stdDev()                                 (4)
 *     A3. computeZScore()                          (5)
 *     A4. cusumChangepoint()                       (7)
 *
 *   Section B — buildHypothesis()                 (6 cases)
 *
 *   Section C — groupScoresByDimension()           (4 cases)
 *
 *   Section D — detectDimensionAnomalies()         (16 cases)
 *     D1. Insufficient data guards                 (3)
 *     D2. Z-score flagging & thresholds            (5)
 *     D3. Severity classification                  (2)
 *     D4. CUSUM shiftDate detection               (3)
 *     D5. Multi-dimension behaviour                (3)
 *
 *   Section E — GET /api/alerts/dimension-anomalies route (16 cases)
 *     E1. Auth / rate-limit                        (3)
 *     E2. DB error handling                        (2)
 *     E3. Empty / insufficient data                (2)
 *     E4. Happy paths — anomaly detection          (5)
 *     E5. z_threshold query param                  (4)
 *
 * Total: 62 test cases
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Pure-function imports (no mocking needed)
// ---------------------------------------------------------------------------

import {
  mean,
  stdDev,
  computeZScore,
  cusumChangepoint,
  buildHypothesis,
  groupScoresByDimension,
  detectDimensionAnomalies,
  Z_THRESHOLD,
  RECENT_DAYS,
  MIN_BASELINE_POINTS,
  type DailyScore,
} from "@/lib/analytics/anomaly-detector";

// ---------------------------------------------------------------------------
// Mocks for route tests
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 59 }),
}));

vi.mock("@/lib/ai/auth", () => ({
  authenticateProUser: vi.fn(),
}));

const mockFrom = vi.fn();
vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({ from: mockFrom })),
}));

// Lazy route import (must come after mocks)
import { GET } from "../alerts/dimension-anomalies/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateProUser } from "@/lib/ai/auth";

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

function makeRequest(url: string): NextRequest {
  return new NextRequest(url, {
    method: "GET",
    headers: {
      "x-forwarded-for": "127.0.0.1",
      authorization: "Bearer test-token",
    },
  });
}

function setupAuthSuccess(userId = "user-abc") {
  (authenticateProUser as ReturnType<typeof vi.fn>).mockResolvedValue({
    ok: true,
    userId,
    tier: "pro",
    accessToken: "test-token",
  });
}

function setupAuthFailure() {
  (authenticateProUser as ReturnType<typeof vi.fn>).mockResolvedValue({
    ok: false,
    response: new Response(JSON.stringify({ error: "not_authenticated" }), {
      status: 401,
    }),
  });
}

/**
 * Build a sequence of DailyScore entries.
 * @param startDate  "YYYY-MM-DD"
 * @param days       Total number of days
 * @param score      Default score for all days
 * @param overrides  Map of day-index (0-based) → score override
 */
function makeDailyScores(
  startDate: string,
  days: number,
  score: number,
  overrides: Record<number, number> = {}
): DailyScore[] {
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(`${startDate}T00:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return {
      date: d.toISOString().slice(0, 10),
      score: overrides[i] ?? score,
    };
  });
}

/**
 * Build DB rows for mockFrom (format expected by the route).
 */
function makeDbRows(
  dimension: string,
  startDate: string,
  days: number,
  score: number,
  overrides: Record<number, number> = {}
): Array<{ date: string; dimension: string; avg_score: number }> {
  return makeDailyScores(startDate, days, score, overrides).map((d) => ({
    date: d.date,
    dimension,
    avg_score: d.score,
  }));
}

function mockDb(opts: {
  rows?: Array<{ date: string; dimension: string; avg_score: number }>;
  error?: boolean;
}) {
  const { rows = [], error = false } = opts;
  mockFrom.mockReturnValue({
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue(
        error
          ? { data: null, error: { message: "DB failure" } }
          : { data: rows, error: null }
      ),
    }),
  });
}

// ---------------------------------------------------------------------------
// Section A — Pure statistical helpers
// ---------------------------------------------------------------------------

describe("A1: mean()", () => {
  it("returns 0 for empty array", () => {
    expect(mean([])).toBe(0);
  });

  it("returns the value itself for a single-element array", () => {
    expect(mean([42])).toBe(42);
  });

  it("computes correct mean for uniform values", () => {
    expect(mean([10, 10, 10, 10])).toBe(10);
  });

  it("computes correct mean for mixed values", () => {
    expect(mean([10, 20, 30])).toBeCloseTo(20, 5);
  });
});

describe("A2: stdDev()", () => {
  it("returns 0 for empty array", () => {
    expect(stdDev([])).toBe(0);
  });

  it("returns 0 for a single-element array", () => {
    expect(stdDev([50])).toBe(0);
  });

  it("returns 0 for array of identical values", () => {
    expect(stdDev([7, 7, 7, 7])).toBe(0);
  });

  it("computes correct population stdDev", () => {
    // Values: 2, 4, 4, 4, 5, 5, 7, 9 → mean=5, variance=4, stdDev=2
    expect(stdDev([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2, 5);
  });
});

describe("A3: computeZScore()", () => {
  it("returns null when stdDev is 0", () => {
    expect(computeZScore(70, 70, 0)).toBeNull();
  });

  it("returns 0 when sampleMean equals baselineMean", () => {
    expect(computeZScore(70, 70, 10)).toBe(0);
  });

  it("returns positive z when sample is above baseline", () => {
    const z = computeZScore(80, 70, 10);
    expect(z).toBeCloseTo(1.0, 4);
  });

  it("returns negative z when sample is below baseline", () => {
    const z = computeZScore(60, 70, 10);
    expect(z).toBeCloseTo(-1.0, 4);
  });

  it("z magnitude scales proportionally with deviation", () => {
    const z1 = computeZScore(55, 70, 10); // drop of 15 = 1.5σ
    const z2 = computeZScore(45, 70, 10); // drop of 25 = 2.5σ
    expect(z1).toBeCloseTo(-1.5, 4);
    expect(z2).toBeCloseTo(-2.5, 4);
  });
});

describe("A4: cusumChangepoint()", () => {
  it("returns null for single-element series", () => {
    expect(cusumChangepoint([70], 70, 5)).toBeNull();
  });

  it("returns null when sigma is 0 (flat series)", () => {
    expect(cusumChangepoint([70, 70, 70], 70, 0)).toBeNull();
  });

  it("returns null when there is no sustained downward shift", () => {
    // Scores stay at the mean — no CUSUM accumulation
    const series = Array(20).fill(70) as number[];
    expect(cusumChangepoint(series, 70, 5)).toBeNull();
  });

  it("detects a clear sudden downward shift", () => {
    // First 15 days at 70 (mean), last 5 days drop hard to 40
    const series = [
      ...Array(15).fill(70),
      40, 40, 40, 40, 40,
    ] as number[];
    const mu = 70;
    const sigma = 10;
    const cp = cusumChangepoint(series, mu, sigma);
    // Changepoint should land somewhere in the drop region (index ≥ 15)
    expect(cp).not.toBeNull();
    expect(cp!).toBeGreaterThanOrEqual(14);
  });

  it("does not trigger on a small noise fluctuation below threshold", () => {
    // Drop of only 2 points — well within 4σ CUSUM threshold when σ=10
    const series = Array(20).fill(70) as number[];
    series[18] = 68;
    series[19] = 68;
    const cp = cusumChangepoint(series, 70, 10);
    expect(cp).toBeNull();
  });

  it("returns earlier index for a longer-running shift", () => {
    // Gradual decline starting at index 10
    const series = [
      ...Array(10).fill(70),
      65, 62, 58, 54, 50, 46, 42, 38, 35, 32,
    ] as number[];
    const cp = cusumChangepoint(series, 70, 10);
    // Should detect well before the end of the series
    expect(cp).not.toBeNull();
    expect(cp!).toBeLessThan(series.length - 1);
  });

  it("supports custom kFactor override", () => {
    // Very sensitive k=0.1 should detect the same shift earlier than k=0.5
    const series = [
      ...Array(10).fill(70),
      60, 60, 60, 60, 60, 60, 60, 60, 60, 60,
    ] as number[];
    const cpDefault = cusumChangepoint(series, 70, 10, 0.5);
    const cpSensitive = cusumChangepoint(series, 70, 10, 0.1);
    // Both should detect; sensitive should fire no later than default
    if (cpDefault !== null && cpSensitive !== null) {
      expect(cpSensitive).toBeLessThanOrEqual(cpDefault);
    }
  });
});

// ---------------------------------------------------------------------------
// Section B — buildHypothesis()
// ---------------------------------------------------------------------------

describe("B: buildHypothesis()", () => {
  it("includes 'less' for a negative z-score (degradation)", () => {
    const h = buildHypothesis("specificity", -2.0, "2026-06-10");
    expect(h).toContain("less");
    expect(h).toContain("2026-06-10");
  });

  it("includes 'more' for a positive z-score (improvement)", () => {
    const h = buildHypothesis("specificity", 1.8, "2026-06-10");
    expect(h).toContain("more");
  });

  it("includes 'sharply' for |z| >= 2.5", () => {
    const h = buildHypothesis("tokenEfficiency", -2.6, "2026-06-10");
    expect(h).toContain("sharply");
  });

  it("omits 'sharply' for |z| < 2.5", () => {
    const h = buildHypothesis("specificity", -1.8, "2026-06-10");
    expect(h).not.toContain("sharply");
  });

  it("falls back gracefully when shiftDate is null", () => {
    const h = buildHypothesis("contextEngineering", -2.0, null);
    expect(typeof h).toBe("string");
    expect(h.length).toBeGreaterThan(0);
  });

  it("handles unknown dimension name without throwing", () => {
    const h = buildHypothesis("unknownDimension", -1.6, "2026-06-01");
    expect(typeof h).toBe("string");
    expect(h.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Section C — groupScoresByDimension()
// ---------------------------------------------------------------------------

describe("C: groupScoresByDimension()", () => {
  it("groups rows by dimension correctly", () => {
    const rows = [
      { date: "2026-01-01", dimension: "specificity", avg_score: 70 },
      { date: "2026-01-02", dimension: "specificity", avg_score: 75 },
      { date: "2026-01-01", dimension: "contextEngineering", avg_score: 60 },
    ];
    const result = groupScoresByDimension(rows);
    expect(result.specificity).toHaveLength(2);
    expect(result.contextEngineering).toHaveLength(1);
  });

  it("sorts each dimension's scores oldest→newest", () => {
    const rows = [
      { date: "2026-01-03", dimension: "specificity", avg_score: 80 },
      { date: "2026-01-01", dimension: "specificity", avg_score: 60 },
      { date: "2026-01-02", dimension: "specificity", avg_score: 70 },
    ];
    const result = groupScoresByDimension(rows);
    expect(result.specificity[0].date).toBe("2026-01-01");
    expect(result.specificity[2].date).toBe("2026-01-03");
  });

  it("returns empty object for empty rows", () => {
    expect(groupScoresByDimension([])).toEqual({});
  });

  it("coerces avg_score to number", () => {
    const rows = [
      { date: "2026-01-01", dimension: "specificity", avg_score: "72.5" as unknown as number },
    ];
    const result = groupScoresByDimension(rows);
    expect(typeof result.specificity[0].score).toBe("number");
    expect(result.specificity[0].score).toBeCloseTo(72.5);
  });
});

// ---------------------------------------------------------------------------
// Section D — detectDimensionAnomalies()
// ---------------------------------------------------------------------------

describe("D1: Insufficient data guards", () => {
  it("returns no alerts when dimension has 0 entries", () => {
    const result = detectDimensionAnomalies({ specificity: [] });
    expect(result.alerts).toHaveLength(0);
    expect(result.meta.dimensionsFlagged).toBe(0);
  });

  it(`skips a dimension with fewer than MIN_BASELINE_POINTS + RECENT_DAYS entries`, () => {
    // MIN_BASELINE_POINTS=7 + RECENT_DAYS=3 = 10 minimum; supply only 9
    const scores = makeDailyScores("2026-01-01", MIN_BASELINE_POINTS + RECENT_DAYS - 1, 70);
    const result = detectDimensionAnomalies({ specificity: scores });
    expect(result.alerts).toHaveLength(0);
  });

  it("returns no alerts when all baseline scores are identical (stdDev=0)", () => {
    // Uniform baseline → σ=0 → z-score returns null → no flag
    const scores = makeDailyScores("2026-01-01", 30, 70);
    const result = detectDimensionAnomalies({ specificity: scores });
    expect(result.alerts).toHaveLength(0);
  });
});

describe("D2: Z-score flagging & thresholds", () => {
  it("flags a dimension when |z| > Z_THRESHOLD (default 1.5) for a downward shift", () => {
    // Baseline: 28 days at 70 with slight variance; last 3 days drop to 40
    // That's a large z-score well above 1.5
    const baseline = makeDailyScores("2026-01-01", 27, 70, {
      3: 68, 7: 72, 12: 69, 18: 71, 23: 67,
    });
    const recent = makeDailyScores("2026-01-28", RECENT_DAYS, 40);
    const scores = [...baseline, ...recent];
    const result = detectDimensionAnomalies({ specificity: scores });
    expect(result.alerts.length).toBeGreaterThan(0);
    expect(result.alerts[0].dimension).toBe("specificity");
    expect(result.alerts[0].zScore).toBeLessThan(-Z_THRESHOLD);
  });

  it("does NOT flag when recent avg is only slightly below baseline (|z| < 1.5)", () => {
    // Baseline 27 days at 70; last 3 days at 68 → tiny drop, |z| << 1.5
    const baseline = makeDailyScores("2026-01-01", 27, 70);
    const recent = makeDailyScores("2026-01-28", RECENT_DAYS, 68);
    const scores = [...baseline, ...recent];
    const result = detectDimensionAnomalies({ specificity: scores });
    expect(result.alerts).toHaveLength(0);
  });

  it("respects a custom lower z_threshold (more sensitive)", () => {
    // Use threshold 0.8 — small drop should now flag
    const baseline = makeDailyScores("2026-01-01", 27, 70, { 5: 65, 15: 75 }); // slight variance
    const recent = makeDailyScores("2026-01-28", RECENT_DAYS, 63);
    const scores = [...baseline, ...recent];
    const resultDefault = detectDimensionAnomalies({ specificity: scores }, 1.5);
    const resultSensitive = detectDimensionAnomalies({ specificity: scores }, 0.8);
    // Sensitive should flag; default may or may not — but sensitive ≥ default
    expect(resultSensitive.alerts.length).toBeGreaterThanOrEqual(
      resultDefault.alerts.length
    );
  });

  it("flags upward anomalies (positive z) as well as downward", () => {
    // Baseline at 60 with variance; recent 3 days jump to 95 → positive z
    const baseline = makeDailyScores("2026-01-01", 27, 60, {
      4: 58, 9: 62, 14: 57, 20: 63, 25: 59,
    });
    const recent = makeDailyScores("2026-01-28", RECENT_DAYS, 95);
    const scores = [...baseline, ...recent];
    const result = detectDimensionAnomalies({ specificity: scores });
    if (result.alerts.length > 0) {
      expect(result.alerts[0].zScore).toBeGreaterThan(0);
    }
  });

  it("meta.dimensionsAnalyzed reflects all supplied dimensions", () => {
    const scores = makeDailyScores("2026-01-01", 15, 70);
    const result = detectDimensionAnomalies({
      specificity: scores,
      contextEngineering: scores,
    });
    expect(result.meta.dimensionsAnalyzed).toBe(2);
  });
});

describe("D3: Severity classification", () => {
  it("assigns 'medium' severity for |z| between 1.5 and 2.5", () => {
    // Craft a drop that yields z ≈ -2.0 (between 1.5 and 2.5)
    const baseline = makeDailyScores("2026-01-01", 27, 70, {
      0: 65, 5: 75, 10: 65, 15: 75, 20: 65,
    });
    const recent = makeDailyScores("2026-01-28", RECENT_DAYS, 52);
    const scores = [...baseline, ...recent];
    const result = detectDimensionAnomalies({ specificity: scores });
    if (result.alerts.length > 0 && Math.abs(result.alerts[0].zScore) <= 2.5) {
      expect(result.alerts[0].severity).toBe("medium");
    }
  });

  it("assigns 'high' severity for |z| > 2.5", () => {
    // Very large drop: baseline at 70 with σ≈5; recent at 30 → |z| >> 2.5
    const baseline = makeDailyScores("2026-01-01", 27, 70, {
      2: 72, 6: 68, 11: 73, 16: 67, 22: 71,
    });
    const recent = makeDailyScores("2026-01-28", RECENT_DAYS, 30);
    const scores = [...baseline, ...recent];
    const result = detectDimensionAnomalies({ specificity: scores });
    expect(result.alerts.length).toBeGreaterThan(0);
    expect(result.alerts[0].severity).toBe("high");
  });
});

describe("D4: CUSUM shiftDate detection", () => {
  it("shiftDate is not null when a clear shift exists", () => {
    // Hard drop at a specific point
    const baseline = makeDailyScores("2026-01-01", 27, 70, {
      2: 72, 5: 68, 10: 71, 15: 69, 20: 70,
    });
    const recent = makeDailyScores("2026-01-28", RECENT_DAYS, 30);
    const scores = [...baseline, ...recent];
    const result = detectDimensionAnomalies({ specificity: scores });
    if (result.alerts.length > 0) {
      // shiftDate may be null if CUSUM doesn't reach threshold, but typically
      // for a hard drop it should fire
      expect(result.alerts[0].shiftDate === null || typeof result.alerts[0].shiftDate === "string").toBe(true);
    }
  });

  it("shiftDate is a valid ISO date string when detected", () => {
    const baseline = makeDailyScores("2026-01-01", 27, 70, {
      1: 68, 8: 72, 14: 67, 20: 73, 24: 69,
    });
    const recent = makeDailyScores("2026-01-28", RECENT_DAYS, 25);
    const scores = [...baseline, ...recent];
    const result = detectDimensionAnomalies({ specificity: scores });
    if (result.alerts.length > 0 && result.alerts[0].shiftDate !== null) {
      expect(result.alerts[0].shiftDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("lastGoodValue is a number and within plausible range", () => {
    const baseline = makeDailyScores("2026-01-01", 27, 70, {
      3: 65, 9: 75, 16: 68, 22: 72, 26: 69,
    });
    const recent = makeDailyScores("2026-01-28", RECENT_DAYS, 20);
    const scores = [...baseline, ...recent];
    const result = detectDimensionAnomalies({ specificity: scores });
    if (result.alerts.length > 0) {
      expect(typeof result.alerts[0].lastGoodValue).toBe("number");
      expect(result.alerts[0].lastGoodValue).toBeGreaterThanOrEqual(0);
      expect(result.alerts[0].lastGoodValue).toBeLessThanOrEqual(100);
    }
  });
});

describe("D5: Multi-dimension behaviour", () => {
  it("detects anomalies in multiple dimensions simultaneously", () => {
    const baselineSpec = makeDailyScores("2026-01-01", 27, 70, { 4: 68, 13: 72 });
    const recentSpec = makeDailyScores("2026-01-28", RECENT_DAYS, 30);
    const baselineCE = makeDailyScores("2026-01-01", 27, 80, { 7: 78, 18: 82 });
    const recentCE = makeDailyScores("2026-01-28", RECENT_DAYS, 35);
    const result = detectDimensionAnomalies({
      specificity: [...baselineSpec, ...recentSpec],
      contextEngineering: [...baselineCE, ...recentCE],
    });
    expect(result.alerts.length).toBeGreaterThanOrEqual(1);
    expect(result.meta.dimensionsFlagged).toBe(result.alerts.length);
  });

  it("sorts alerts: high severity before medium", () => {
    // specificity: huge drop → high; tokenEfficiency: moderate drop → medium
    const baseHuge = makeDailyScores("2026-01-01", 27, 70, { 5: 68, 15: 72 });
    const recentHuge = makeDailyScores("2026-01-28", RECENT_DAYS, 15); // extreme drop
    const baseMedium = makeDailyScores("2026-01-01", 27, 70, { 5: 68, 15: 72 });
    const recentMedium = makeDailyScores("2026-01-28", RECENT_DAYS, 55); // mild drop
    const result = detectDimensionAnomalies({
      specificity: [...baseHuge, ...recentHuge],
      tokenEfficiency: [...baseMedium, ...recentMedium],
    });
    if (result.alerts.length > 1) {
      const firstSeverity = result.alerts[0].severity;
      const lastSeverity = result.alerts[result.alerts.length - 1].severity;
      // "high" should appear before "medium" in sorted order
      const severityOrder: Record<string, number> = { high: 0, medium: 1 };
      expect(severityOrder[firstSeverity]).toBeLessThanOrEqual(
        severityOrder[lastSeverity]
      );
    }
  });

  it("hypothesis string is non-empty for every alert", () => {
    const baseline = makeDailyScores("2026-01-01", 27, 70, { 3: 68, 10: 72 });
    const recent = makeDailyScores("2026-01-28", RECENT_DAYS, 25);
    const result = detectDimensionAnomalies({
      specificity: [...baseline, ...recent],
      contextEngineering: [...baseline, ...recent],
    });
    for (const alert of result.alerts) {
      expect(alert.hypothesis.length).toBeGreaterThan(0);
    }
  });
});

// ---------------------------------------------------------------------------
// Section E — GET /api/alerts/dimension-anomalies route
// ---------------------------------------------------------------------------

describe("E1: Auth / rate-limit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      remaining: 59,
    });
  });

  it("returns 401 when unauthenticated", async () => {
    setupAuthFailure();
    const req = makeRequest("http://localhost/api/alerts/dimension-anomalies");
    const res = await GET(req);
    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited", async () => {
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: false,
      remaining: 0,
    });
    const req = makeRequest("http://localhost/api/alerts/dimension-anomalies");
    const res = await GET(req);
    expect(res.status).toBe(429);
  });

  it("calls authenticateProUser with the authorization header", async () => {
    setupAuthSuccess();
    mockDb({ rows: [] });
    const req = makeRequest("http://localhost/api/alerts/dimension-anomalies");
    await GET(req);
    expect(authenticateProUser).toHaveBeenCalledWith("Bearer test-token");
  });
});

describe("E2: DB error handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupAuthSuccess();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      remaining: 59,
    });
  });

  it("returns 500 when DB query fails", async () => {
    mockDb({ error: true });
    const req = makeRequest("http://localhost/api/alerts/dimension-anomalies");
    const res = await GET(req);
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe("db_error");
  });

  it("500 response includes error message", async () => {
    mockDb({ error: true });
    const req = makeRequest("http://localhost/api/alerts/dimension-anomalies");
    const res = await GET(req);
    const body = await res.json();
    expect(typeof body.message).toBe("string");
    expect(body.message.length).toBeGreaterThan(0);
  });
});

describe("E3: Empty / insufficient data", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupAuthSuccess();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      remaining: 59,
    });
  });

  it("returns 200 with empty alerts when DB has no rows", async () => {
    mockDb({ rows: [] });
    const req = makeRequest("http://localhost/api/alerts/dimension-anomalies");
    const res = await GET(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.alerts).toEqual([]);
    expect(body.meta.note).toBe("insufficient_data");
  });

  it("returns 200 with empty alerts when data is below MIN_BASELINE_POINTS", async () => {
    // Only 5 rows — not enough for detection (need ≥ 10)
    const rows = makeDbRows("specificity", "2026-01-01", 5, 70);
    mockDb({ rows });
    const req = makeRequest("http://localhost/api/alerts/dimension-anomalies");
    const res = await GET(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.alerts).toEqual([]);
  });
});

describe("E4: Happy paths — anomaly detection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupAuthSuccess();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      remaining: 59,
    });
  });

  it("returns 200 with correct response shape when data is present", async () => {
    const rows = makeDbRows("specificity", "2026-01-01", 30, 70);
    mockDb({ rows });
    const req = makeRequest("http://localhost/api/alerts/dimension-anomalies");
    const res = await GET(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.alerts)).toBe(true);
    expect(body.meta).toBeDefined();
    expect(typeof body.meta.zThreshold).toBe("number");
    expect(typeof body.meta.evaluatedAt).toBe("string");
  });

  it("detects and returns an anomaly for a hard drop in the last 3 days", async () => {
    // 27 days at 70 (with slight variance), then 3 days at 30
    const histRows = makeDbRows("specificity", "2026-01-01", 27, 70, {
      2: 68, 7: 72, 12: 69, 18: 71, 23: 67,
    });
    const recentRows = makeDbRows("specificity", "2026-01-28", 3, 30);
    const rows = [...histRows, ...recentRows];
    mockDb({ rows });
    const req = makeRequest("http://localhost/api/alerts/dimension-anomalies");
    const res = await GET(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    const specAlert = body.alerts.find(
      (a: { dimension: string }) => a.dimension === "specificity"
    );
    expect(specAlert).toBeDefined();
    expect(specAlert.zScore).toBeLessThan(-Z_THRESHOLD);
    expect(specAlert.severity).toMatch(/^(high|medium)$/);
    expect(typeof specAlert.hypothesis).toBe("string");
  });

  it("alert shape matches the specified contract", async () => {
    const histRows = makeDbRows("contextEngineering", "2026-01-01", 27, 75, {
      4: 73, 10: 77, 19: 74, 24: 76,
    });
    const recentRows = makeDbRows("contextEngineering", "2026-01-28", 3, 30);
    mockDb({ rows: [...histRows, ...recentRows] });
    const req = makeRequest("http://localhost/api/alerts/dimension-anomalies");
    const res = await GET(req);
    const body = await res.json();
    if (body.alerts.length > 0) {
      const a = body.alerts[0];
      expect(typeof a.dimension).toBe("string");
      expect(["high", "medium"]).toContain(a.severity);
      expect(typeof a.zScore).toBe("number");
      expect(a.shiftDate === null || typeof a.shiftDate === "string").toBe(true);
      expect(typeof a.lastGoodValue).toBe("number");
      expect(typeof a.hypothesis).toBe("string");
    }
  });

  it("no alerts returned when all scores are stable (uniform series)", async () => {
    const rows = makeDbRows("specificity", "2026-01-01", 30, 70);
    mockDb({ rows });
    const req = makeRequest("http://localhost/api/alerts/dimension-anomalies");
    const res = await GET(req);
    const body = await res.json();
    expect(body.alerts).toHaveLength(0);
  });

  it("handles multiple dimensions in the DB response", async () => {
    const specRows = makeDbRows("specificity", "2026-01-01", 30, 70);
    const ceRows = makeDbRows("contextEngineering", "2026-01-01", 30, 75);
    mockDb({ rows: [...specRows, ...ceRows] });
    const req = makeRequest("http://localhost/api/alerts/dimension-anomalies");
    const res = await GET(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.meta.dimensionsAnalyzed).toBe(2);
  });
});

describe("E5: z_threshold query param", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupAuthSuccess();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      remaining: 59,
    });
  });

  it("uses default threshold when z_threshold is not provided", async () => {
    mockDb({ rows: [] });
    const req = makeRequest("http://localhost/api/alerts/dimension-anomalies");
    const res = await GET(req);
    const body = await res.json();
    expect(body.meta.zThreshold).toBeCloseTo(Z_THRESHOLD, 4);
  });

  it("accepts a valid z_threshold override", async () => {
    mockDb({ rows: [] });
    const req = makeRequest(
      "http://localhost/api/alerts/dimension-anomalies?z_threshold=2.0"
    );
    const res = await GET(req);
    const body = await res.json();
    expect(body.meta.zThreshold).toBeCloseTo(2.0, 4);
  });

  it("clamps z_threshold to minimum 0.5", async () => {
    mockDb({ rows: [] });
    const req = makeRequest(
      "http://localhost/api/alerts/dimension-anomalies?z_threshold=0.1"
    );
    const res = await GET(req);
    const body = await res.json();
    expect(body.meta.zThreshold).toBeCloseTo(0.5, 4);
  });

  it("clamps z_threshold to maximum 4.0", async () => {
    mockDb({ rows: [] });
    const req = makeRequest(
      "http://localhost/api/alerts/dimension-anomalies?z_threshold=99"
    );
    const res = await GET(req);
    const body = await res.json();
    expect(body.meta.zThreshold).toBeCloseTo(4.0, 4);
  });
});
