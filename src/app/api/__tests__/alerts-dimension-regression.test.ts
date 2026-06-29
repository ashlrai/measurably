/**
 * Tests for Dimension Regression Detection & Alert API
 *
 * Coverage:
 *  Section A — DimensionRegressionDetector pure-function tests (22 cases)
 *    A1. computeRollingAverage()                         (6)
 *    A2. classifyPercentSeverity()                       (4)
 *    A3. DimensionRegressionDetector.evaluate() — core  (12)
 *
 *  Section B — validateDimensionRegressionConfigInput()  (8 cases)
 *
 *  Section C — POST /api/alerts/dimension-regression/config (8 cases)
 *    C1. Auth / rate-limit                               (3)
 *    C2. Validation errors                               (2)
 *    C3. Happy paths                                     (3)
 *
 *  Section D — GET /api/alerts/dimension-regression/status  (12 cases)
 *    D1. Auth / rate-limit                               (3)
 *    D2. Query-param handling                            (3)
 *    D3. Happy paths — regression detection              (4)
 *    D4. False-positive avoidance                        (2)
 *
 *  Section E — Multi-dimension transitions & edge cases  (5 cases)
 *
 * Total: 55 test cases (exceeds the 45 minimum)
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Pure-function imports (no mocking needed)
// ---------------------------------------------------------------------------

import {
  computeRollingAverage,
  classifyPercentSeverity,
  DimensionRegressionDetector,
  detectDimensionRegressions,
  DEFAULT_PERCENT_DROP_THRESHOLD,
  DIMENSION_KEYS,
  type DailyDimensionScore,
  type DimensionThresholdRule,
  type DimensionKey,
} from "@/lib/insights/regression-engine";

import {
  validateDimensionRegressionConfigInput,
  validateDimensionRegressionRuleInput,
  DIMENSION_METRICS,
} from "@/lib/alerts/rule-engine";

// ---------------------------------------------------------------------------
// Mocks for route tests
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 29 }),
}));

vi.mock("@/lib/ai/auth", () => ({
  authenticateProUser: vi.fn(),
}));

const mockFrom = vi.fn();
vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({ from: mockFrom })),
}));

// Lazy route imports (must come after mocks)
import { POST as configPost, GET as statusGet } from "../alerts/dimension-regression/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateProUser } from "@/lib/ai/auth";

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function makeRequest(
  method: string,
  url: string,
  body?: unknown
): NextRequest {
  return new NextRequest(url, {
    method,
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "127.0.0.1",
      authorization: "Bearer test-token",
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function setupAuthSuccess(userId = "user-123") {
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
 * Build a sequence of daily scores for a dimension.
 * startDate: "YYYY-MM-DD", score is constant for all days unless overridden.
 */
function makeDailyScores(
  startDate: string,
  days: number,
  score: number,
  overrides: Record<number, number> = {}  // key = day index (0-based)
): DailyDimensionScore[] {
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(`${startDate}T00:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return {
      date: d.toISOString().slice(0, 10),
      score: overrides[i] ?? score,
    };
  });
}

// ---------------------------------------------------------------------------
// Section A — Pure function tests
// ---------------------------------------------------------------------------

describe("A1: computeRollingAverage()", () => {
  it("returns null when fewer than 2 data points exist in the window", () => {
    const scores = makeDailyScores("2026-01-01", 1, 70);
    expect(computeRollingAverage(scores, "2026-01-02", 7)).toBeNull();
  });

  it("returns correct average for 7-day window with uniform scores", () => {
    // 7 days at 70, todayDate is the 8th day
    const scores = makeDailyScores("2026-01-01", 8, 70);
    const avg = computeRollingAverage(scores, "2026-01-08", 7);
    expect(avg).toBeCloseTo(70, 2);
  });

  it("excludes today's score from the rolling average", () => {
    // Days 0-6 at 70, day 7 (today) at 50 — avg should still be 70
    const scores = makeDailyScores("2026-01-01", 7, 70);
    scores.push({ date: "2026-01-08", score: 50 });
    const avg = computeRollingAverage(scores, "2026-01-08", 7);
    expect(avg).toBeCloseTo(70, 2);
  });

  it("computes correct average for mixed scores", () => {
    const scores: DailyDimensionScore[] = [
      { date: "2026-01-01", score: 60 },
      { date: "2026-01-02", score: 80 },
      { date: "2026-01-03", score: 70 },
    ];
    // window is 7d before 2026-01-04, includes all three → avg = 70
    const avg = computeRollingAverage(scores, "2026-01-04", 7);
    expect(avg).toBeCloseTo(70, 2);
  });

  it("uses only scores within the window (excludes older data)", () => {
    // Day 0 is 40 days ago (outside 30d window), rest are within
    const old: DailyDimensionScore = { date: "2025-12-01", score: 10 };
    const recent = makeDailyScores("2026-01-01", 7, 80);
    const all = [old, ...recent];
    const avg = computeRollingAverage(all, "2026-01-08", 7);
    // The old score (10) should be excluded; avg should be ~80
    expect(avg).toBeCloseTo(80, 2);
  });

  it("returns null when no scores exist before todayDate", () => {
    const scores: DailyDimensionScore[] = [
      { date: "2026-01-10", score: 75 },
    ];
    expect(computeRollingAverage(scores, "2026-01-08", 7)).toBeNull();
  });
});

describe("A2: classifyPercentSeverity()", () => {
  it("returns 'moderate' for drops below 20%", () => {
    expect(classifyPercentSeverity(15)).toBe("moderate");
    expect(classifyPercentSeverity(19)).toBe("moderate");
  });

  it("returns 'severe' at exactly 20% drop", () => {
    expect(classifyPercentSeverity(20)).toBe("severe");
  });

  it("returns 'severe' between 20% and 30%", () => {
    expect(classifyPercentSeverity(25)).toBe("severe");
    expect(classifyPercentSeverity(29)).toBe("severe");
  });

  it("returns 'critical' at 30% or above", () => {
    expect(classifyPercentSeverity(30)).toBe("critical");
    expect(classifyPercentSeverity(50)).toBe("critical");
  });
});

describe("A3: DimensionRegressionDetector.evaluate()", () => {
  const TODAY = "2026-01-15";

  it("emits no alertFired when scores are stable at rolling avg", () => {
    // 14 days of 70, today also 70 → no drop
    const scores = makeDailyScores("2026-01-01", 15, 70);
    const report = detectDimensionRegressions(
      { specificity: scores },
      TODAY
    );
    const spec = report.results.find((r) => r.dimension === "specificity");
    expect(spec?.alertFired).toBe(false);
    expect(spec?.percentDrop).toBeCloseTo(0, 1);
  });

  it("fires alert when percent drop exceeds default 15% threshold", () => {
    // Rolling avg = 70, today = 55 → drop = 15/70 ≈ 21.4% > 15%
    const history = makeDailyScores("2026-01-01", 14, 70);
    const today: DailyDimensionScore = { date: TODAY, score: 55 };
    const scores = [...history, today];
    const report = detectDimensionRegressions(
      { specificity: scores },
      TODAY
    );
    const spec = report.results.find((r) => r.dimension === "specificity");
    expect(spec?.alertFired).toBe(true);
    expect(spec?.triggers).toContain("percent_drop");
  });

  it("does NOT fire alert when drop equals threshold exactly (boundary)", () => {
    // Rolling avg = 100, today = 85 → 15% drop = exactly DEFAULT_PERCENT_DROP_THRESHOLD
    // Should NOT fire (must be strictly greater than)
    const history = makeDailyScores("2026-01-01", 14, 100);
    const today: DailyDimensionScore = { date: TODAY, score: 85 };
    const scores = [...history, today];
    const report = detectDimensionRegressions(
      { specificity: scores },
      TODAY,
      { defaultPercentDrop: 15 }
    );
    const spec = report.results.find((r) => r.dimension === "specificity");
    // 15/100 = 15% = threshold → should NOT fire
    expect(spec?.alertFired).toBe(false);
  });

  it("fires absolute_threshold trigger when score falls below configured minimum", () => {
    const rule: DimensionThresholdRule = {
      dimension: "tokenEfficiency",
      windowDays: 7,
      percentDropThreshold: 50, // high threshold — won't trigger on its own
      absoluteThreshold: 60,    // today's score 55 < 60 → triggers
      severity: "severe",
      enabled: true,
    };
    const history = makeDailyScores("2026-01-01", 14, 70);
    const today: DailyDimensionScore = { date: TODAY, score: 55 };
    const scores = [...history, today];
    const report = detectDimensionRegressions(
      { tokenEfficiency: scores },
      TODAY,
      { rules: [rule] }
    );
    const te = report.results.find((r) => r.dimension === "tokenEfficiency");
    expect(te?.alertFired).toBe(true);
    expect(te?.triggers).toContain("absolute_threshold");
  });

  it("fires both triggers simultaneously when both thresholds are exceeded", () => {
    const rule: DimensionThresholdRule = {
      dimension: "specificity",
      windowDays: 7,
      percentDropThreshold: 10,
      absoluteThreshold: 65,
      severity: "critical",
      enabled: true,
    };
    // Rolling avg 80, today 55 → 31% drop AND below 65
    const history = makeDailyScores("2026-01-01", 14, 80);
    const today: DailyDimensionScore = { date: TODAY, score: 55 };
    const scores = [...history, today];
    const report = detectDimensionRegressions(
      { specificity: scores },
      TODAY,
      { rules: [rule] }
    );
    const spec = report.results.find((r) => r.dimension === "specificity");
    expect(spec?.triggers).toContain("percent_drop");
    expect(spec?.triggers).toContain("absolute_threshold");
  });

  it("respects per-dimension enabled=false rule (suppresses alert)", () => {
    const rule: DimensionThresholdRule = {
      dimension: "specificity",
      windowDays: 7,
      percentDropThreshold: 5,   // very low — would normally fire
      enabled: false,             // but disabled
      severity: "moderate",
    };
    const history = makeDailyScores("2026-01-01", 14, 70);
    const today: DailyDimensionScore = { date: TODAY, score: 40 };
    const scores = [...history, today];
    const report = detectDimensionRegressions(
      { specificity: scores },
      TODAY,
      { rules: [rule] }
    );
    const spec = report.results.find((r) => r.dimension === "specificity");
    expect(spec?.alertFired).toBe(false);
  });

  it("respects globalEnabled=false (suppresses all alerts)", () => {
    const history = makeDailyScores("2026-01-01", 14, 80);
    const today: DailyDimensionScore = { date: TODAY, score: 40 };
    const scores = [...history, today];
    const report = detectDimensionRegressions(
      { specificity: scores },
      TODAY,
      { globalEnabled: false }
    );
    expect(report.meta.globalEnabled).toBe(false);
    const spec = report.results.find((r) => r.dimension === "specificity");
    expect(spec?.alertFired).toBe(false);
    expect(report.firedAlerts).toHaveLength(0);
  });

  it("detects regressions across multiple dimensions simultaneously", () => {
    const history = makeDailyScores("2026-01-01", 14, 80);
    const todaySpec: DailyDimensionScore = { date: TODAY, score: 50 };
    const todayCE: DailyDimensionScore = { date: TODAY, score: 45 };
    const scores = { specificity: [...history, todaySpec] };
    const ceScores = makeDailyScores("2026-01-01", 14, 80);
    ceScores.push(todayCE);
    const report = detectDimensionRegressions(
      { specificity: [...history, todaySpec], contextEngineering: ceScores },
      TODAY
    );
    expect(report.firedAlerts.length).toBeGreaterThanOrEqual(2);
    const dims = report.firedAlerts.map((r) => r.dimension);
    expect(dims).toContain("specificity");
    expect(dims).toContain("contextEngineering");
  });

  it("firedAlerts are sorted by percentDrop descending", () => {
    // specificity: 80→50 = 37.5% drop; contextEngineering: 80→60 = 25% drop
    const histSpec = makeDailyScores("2026-01-01", 14, 80);
    histSpec.push({ date: TODAY, score: 50 });
    const histCE = makeDailyScores("2026-01-01", 14, 80);
    histCE.push({ date: TODAY, score: 60 });
    const report = detectDimensionRegressions(
      { specificity: histSpec, contextEngineering: histCE },
      TODAY
    );
    if (report.firedAlerts.length > 1) {
      for (let i = 1; i < report.firedAlerts.length; i++) {
        expect(report.firedAlerts[i - 1].percentDrop).toBeGreaterThanOrEqual(
          report.firedAlerts[i].percentDrop
        );
      }
    }
  });

  it("emits 'down' trend for significant drop, 'up' for improvement", () => {
    const histDown = makeDailyScores("2026-01-01", 14, 80);
    histDown.push({ date: TODAY, score: 50 });
    const reportDown = detectDimensionRegressions(
      { specificity: histDown },
      TODAY
    );
    const downSpec = reportDown.results.find((r) => r.dimension === "specificity");
    expect(downSpec?.trend).toBe("down");

    const histUp = makeDailyScores("2026-01-01", 14, 60);
    histUp.push({ date: TODAY, score: 90 });
    const reportUp = detectDimensionRegressions(
      { specificity: histUp },
      TODAY
    );
    const upSpec = reportUp.results.find((r) => r.dimension === "specificity");
    expect(upSpec?.trend).toBe("up");
  });

  it("emits 'stable' trend when score is within ±3% of rolling avg", () => {
    const hist = makeDailyScores("2026-01-01", 14, 70);
    hist.push({ date: TODAY, score: 71 }); // +1.4% → within stable band
    const report = detectDimensionRegressions({ specificity: hist }, TODAY);
    const spec = report.results.find((r) => r.dimension === "specificity");
    expect(spec?.trend).toBe("stable");
  });

  it("skips dimension when no data is present for todayDate", () => {
    const hist = makeDailyScores("2026-01-01", 7, 70);
    // No entry for TODAY (2026-01-15)
    const report = detectDimensionRegressions({ specificity: hist }, TODAY);
    const spec = report.results.find((r) => r.dimension === "specificity");
    expect(spec).toBeUndefined(); // skipped — no today entry
  });

  it("uses 30-day window when rule specifies window_days=30", () => {
    const rule: DimensionThresholdRule = {
      dimension: "specificity",
      windowDays: 30,
      percentDropThreshold: 20,
      severity: "moderate",
      enabled: true,
    };
    // 30 days history at 70, today at 50 → 28.6% drop > 20%
    const hist = makeDailyScores("2025-12-15", 30, 70);
    hist.push({ date: TODAY, score: 50 });
    const report = detectDimensionRegressions(
      { specificity: hist },
      TODAY,
      { rules: [rule] }
    );
    const spec = report.results.find((r) => r.dimension === "specificity");
    expect(spec?.windowDays).toBe(30);
    expect(spec?.alertFired).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Section B — validateDimensionRegressionConfigInput()
// ---------------------------------------------------------------------------

describe("B: validateDimensionRegressionConfigInput()", () => {
  it("passes with only global_enabled", () => {
    const r = validateDimensionRegressionConfigInput({ global_enabled: false });
    expect(r.valid).toBe(true);
  });

  it("passes with only default_percent_drop", () => {
    const r = validateDimensionRegressionConfigInput({ default_percent_drop: 20 });
    expect(r.valid).toBe(true);
  });

  it("passes with a valid rules array", () => {
    const r = validateDimensionRegressionConfigInput({
      rules: [{ dimension: "specificity", percent_drop_threshold: 20, window_days: 7 }],
    });
    expect(r.valid).toBe(true);
  });

  it("fails when body has no recognized fields", () => {
    const r = validateDimensionRegressionConfigInput({ unknown_field: true });
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("At least one"))).toBe(true);
  });

  it("fails when global_enabled is not a boolean", () => {
    const r = validateDimensionRegressionConfigInput({ global_enabled: "yes" });
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("global_enabled"))).toBe(true);
  });

  it("fails when default_percent_drop is out of range", () => {
    const r = validateDimensionRegressionConfigInput({ default_percent_drop: 150 });
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("default_percent_drop"))).toBe(true);
  });

  it("fails when a rule has an invalid dimension", () => {
    const r = validateDimensionRegressionConfigInput({
      rules: [{ dimension: "not_a_dim", percent_drop_threshold: 15 }],
    });
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("dimension"))).toBe(true);
  });

  it("fails gracefully for non-object input", () => {
    expect(validateDimensionRegressionConfigInput(null).valid).toBe(false);
    expect(validateDimensionRegressionConfigInput("string").valid).toBe(false);
    expect(validateDimensionRegressionConfigInput([]).valid).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Section C — POST /api/alerts/dimension-regression/config
// ---------------------------------------------------------------------------

describe("C1: POST config — Auth / rate-limit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      remaining: 29,
    });
  });

  it("returns 401 when unauthenticated", async () => {
    setupAuthFailure();
    const req = makeRequest("POST", "http://localhost/api/alerts/dimension-regression/config", {
      global_enabled: true,
    });
    const res = await configPost(req);
    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited", async () => {
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: false,
      remaining: 0,
    });
    const req = makeRequest("POST", "http://localhost/api/alerts/dimension-regression/config", {
      global_enabled: true,
    });
    const res = await configPost(req);
    expect(res.status).toBe(429);
  });

  it("returns 400 for invalid JSON body", async () => {
    setupAuthSuccess();
    const req = new NextRequest(
      "http://localhost/api/alerts/dimension-regression/config",
      {
        method: "POST",
        headers: { authorization: "Bearer test-token", "content-type": "application/json" },
        body: "not-json",
      }
    );
    const res = await configPost(req);
    expect(res.status).toBe(400);
  });
});

describe("C2: POST config — Validation errors", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupAuthSuccess();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      remaining: 29,
    });
  });

  it("returns 400 when body has no recognized fields", async () => {
    const req = makeRequest(
      "POST",
      "http://localhost/api/alerts/dimension-regression/config",
      { foo: "bar" }
    );
    const res = await configPost(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("validation_error");
  });

  it("returns 400 when a rule contains an invalid dimension", async () => {
    const req = makeRequest(
      "POST",
      "http://localhost/api/alerts/dimension-regression/config",
      { rules: [{ dimension: "unknownDim", percent_drop_threshold: 10 }] }
    );
    const res = await configPost(req);
    expect(res.status).toBe(400);
  });
});

describe("C3: POST config — Happy paths", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupAuthSuccess();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      remaining: 29,
    });
  });

  it("updates global_enabled to false and returns 200", async () => {
    mockFrom.mockReturnValue({
      upsert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: { user_id: "user-123", global_enabled: false, default_percent_drop: 15 },
            error: null,
          }),
        }),
      }),
    });
    const req = makeRequest(
      "POST",
      "http://localhost/api/alerts/dimension-regression/config",
      { global_enabled: false }
    );
    const res = await configPost(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.globalConfig).toBeDefined();
    expect(body.globalConfig.global_enabled).toBe(false);
  });

  it("upserts a per-dimension rule and returns it", async () => {
    mockFrom.mockReturnValue({
      upsert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: {
              user_id: "user-123",
              dimension: "tokenEfficiency",
              percent_drop_threshold: 20,
              window_days: 7,
              severity: "severe",
              enabled: true,
            },
            error: null,
          }),
        }),
      }),
    });
    const req = makeRequest(
      "POST",
      "http://localhost/api/alerts/dimension-regression/config",
      {
        rules: [{
          dimension: "tokenEfficiency",
          percent_drop_threshold: 20,
          window_days: 7,
          severity: "severe",
        }],
      }
    );
    const res = await configPost(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.rules).toHaveLength(1);
    expect(body.rules[0].dimension).toBe("tokenEfficiency");
  });

  it("updates both global config and per-dimension rules in one call", async () => {
    const upsertMock = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({ data: { id: "x" }, error: null }),
      }),
    });
    mockFrom.mockReturnValue({ upsert: upsertMock });
    const req = makeRequest(
      "POST",
      "http://localhost/api/alerts/dimension-regression/config",
      {
        global_enabled: true,
        default_percent_drop: 25,
        rules: [{ dimension: "specificity", percent_drop_threshold: 25 }],
      }
    );
    const res = await configPost(req);
    expect(res.status).toBe(200);
    // upsert called twice: once for global, once for the rule
    expect(upsertMock).toHaveBeenCalledTimes(2);
  });
});

// ---------------------------------------------------------------------------
// Section D — GET /api/alerts/dimension-regression/status
// ---------------------------------------------------------------------------

function mockStatusDb(opts: {
  dailyRows?: Array<{ date: string; dimension: string; avg_score: number }>;
  ruleRows?: unknown[];
  globalRow?: { global_enabled: boolean; default_percent_drop: number } | null;
  dailyError?: boolean;
} = {}) {
  const {
    dailyRows = [],
    ruleRows = [],
    globalRow = null,
    dailyError = false,
  } = opts;

  mockFrom.mockImplementation((table: string) => {
    if (table === "daily_dimension_scores") {
      if (dailyError) {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockReturnThis(),
            order: vi.fn().mockResolvedValue({ data: null, error: { message: "db error" } }),
          }),
        };
      }
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnThis(),
          gte: vi.fn().mockReturnThis(),
          lte: vi.fn().mockReturnThis(),
          order: vi.fn().mockResolvedValue({ data: dailyRows, error: null }),
        }),
      };
    }

    if (table === "dimension_regression_rules") {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValue({ data: ruleRows, error: null }),
        }),
      };
    }

    if (table === "dimension_regression_global_config") {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: globalRow, error: null }),
        }),
      };
    }

    return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnThis() }) };
  });
}

describe("D1: GET status — Auth / rate-limit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, remaining: 59 });
  });

  it("returns 401 when unauthenticated", async () => {
    setupAuthFailure();
    const req = makeRequest("GET", "http://localhost/api/alerts/dimension-regression/status");
    const res = await statusGet(req);
    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited", async () => {
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: false, remaining: 0 });
    const req = makeRequest("GET", "http://localhost/api/alerts/dimension-regression/status");
    const res = await statusGet(req);
    expect(res.status).toBe(429);
  });

  it("returns 500 when DB fetch fails", async () => {
    setupAuthSuccess();
    mockStatusDb({ dailyError: true });
    const req = makeRequest("GET", "http://localhost/api/alerts/dimension-regression/status");
    const res = await statusGet(req);
    expect(res.status).toBe(500);
  });
});

describe("D2: GET status — Query-param handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupAuthSuccess();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, remaining: 59 });
    mockStatusDb();
  });

  it("defaults to window_days=7 when not specified", async () => {
    const req = makeRequest("GET", "http://localhost/api/alerts/dimension-regression/status");
    const res = await statusGet(req);
    const body = await res.json();
    expect(body.windowDays).toBe(7);
  });

  it("accepts window_days=30 query param", async () => {
    const req = makeRequest(
      "GET",
      "http://localhost/api/alerts/dimension-regression/status?window_days=30"
    );
    const res = await statusGet(req);
    const body = await res.json();
    expect(body.windowDays).toBe(30);
  });

  it("uses custom date query param when provided", async () => {
    const req = makeRequest(
      "GET",
      "http://localhost/api/alerts/dimension-regression/status?date=2026-01-10"
    );
    const res = await statusGet(req);
    const body = await res.json();
    expect(body.evaluationDate).toBe("2026-01-10");
  });
});

describe("D3: GET status — Happy paths (regression detection)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupAuthSuccess();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, remaining: 59 });
  });

  it("returns 200 with correct response shape when no data", async () => {
    mockStatusDb();
    const req = makeRequest(
      "GET",
      "http://localhost/api/alerts/dimension-regression/status?date=2026-01-15"
    );
    const res = await statusGet(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.evaluationDate).toBe("2026-01-15");
    expect(Array.isArray(body.dimensions)).toBe(true);
    expect(Array.isArray(body.firedAlerts)).toBe(true);
    expect(body.meta).toBeDefined();
  });

  it("detects a regression and includes it in firedAlerts", async () => {
    // 14 days history at 80, today at 50 → ~37.5% drop
    const dailyRows = [];
    for (let i = 0; i < 14; i++) {
      const d = new Date("2026-01-01T00:00:00Z");
      d.setUTCDate(d.getUTCDate() + i);
      dailyRows.push({ date: d.toISOString().slice(0, 10), dimension: "specificity", avg_score: 80 });
    }
    dailyRows.push({ date: "2026-01-15", dimension: "specificity", avg_score: 50 });

    mockStatusDb({ dailyRows });
    const req = makeRequest(
      "GET",
      "http://localhost/api/alerts/dimension-regression/status?date=2026-01-15"
    );
    const res = await statusGet(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    const fired = body.firedAlerts;
    expect(fired.length).toBeGreaterThan(0);
    expect(fired[0].dimension).toBe("specificity");
    expect(fired[0].alertFired).toBe(true);
  });

  it("respects custom per-dimension rule from DB (lower threshold triggers earlier)", async () => {
    // Drop of 10% — only fires with 5% threshold, not default 15%
    const dailyRows = [];
    for (let i = 0; i < 14; i++) {
      const d = new Date("2026-01-01T00:00:00Z");
      d.setUTCDate(d.getUTCDate() + i);
      dailyRows.push({ date: d.toISOString().slice(0, 10), dimension: "contextEngineering", avg_score: 100 });
    }
    dailyRows.push({ date: "2026-01-15", dimension: "contextEngineering", avg_score: 90 }); // 10% drop

    const ruleRows = [{
      dimension: "contextEngineering",
      window_days: 7,
      percent_drop_threshold: 5,
      absolute_threshold: null,
      severity: "moderate",
      enabled: true,
    }];

    mockStatusDb({ dailyRows, ruleRows });
    const req = makeRequest(
      "GET",
      "http://localhost/api/alerts/dimension-regression/status?date=2026-01-15"
    );
    const res = await statusGet(req);
    const body = await res.json();
    const fired = body.firedAlerts;
    expect(fired.some((f: { dimension: string }) => f.dimension === "contextEngineering")).toBe(true);
  });

  it("returns globalEnabled=false when DB has global config disabled", async () => {
    mockStatusDb({
      globalRow: { global_enabled: false, default_percent_drop: 15 },
    });
    const req = makeRequest(
      "GET",
      "http://localhost/api/alerts/dimension-regression/status?date=2026-01-15"
    );
    const res = await statusGet(req);
    const body = await res.json();
    expect(body.globalEnabled).toBe(false);
    expect(body.firedAlerts).toHaveLength(0);
  });
});

describe("D4: GET status — False-positive avoidance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupAuthSuccess();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, remaining: 59 });
  });

  it("does NOT fire alert when score improvement makes drop < threshold", async () => {
    // Rolling avg 70, today 65 → 7.1% drop < default 15%
    const dailyRows = [];
    for (let i = 0; i < 14; i++) {
      const d = new Date("2026-01-01T00:00:00Z");
      d.setUTCDate(d.getUTCDate() + i);
      dailyRows.push({ date: d.toISOString().slice(0, 10), dimension: "iterationQuality", avg_score: 70 });
    }
    dailyRows.push({ date: "2026-01-15", dimension: "iterationQuality", avg_score: 65 });

    mockStatusDb({ dailyRows });
    const req = makeRequest(
      "GET",
      "http://localhost/api/alerts/dimension-regression/status?date=2026-01-15"
    );
    const res = await statusGet(req);
    const body = await res.json();
    const fired = body.firedAlerts;
    const iq = fired.find((f: { dimension: string }) => f.dimension === "iterationQuality");
    expect(iq).toBeUndefined();
  });

  it("does NOT fire when dimension score improves above rolling avg", async () => {
    const dailyRows = [];
    for (let i = 0; i < 14; i++) {
      const d = new Date("2026-01-01T00:00:00Z");
      d.setUTCDate(d.getUTCDate() + i);
      dailyRows.push({ date: d.toISOString().slice(0, 10), dimension: "outputSpecification", avg_score: 60 });
    }
    dailyRows.push({ date: "2026-01-15", dimension: "outputSpecification", avg_score: 85 });

    mockStatusDb({ dailyRows });
    const req = makeRequest(
      "GET",
      "http://localhost/api/alerts/dimension-regression/status?date=2026-01-15"
    );
    const res = await statusGet(req);
    const body = await res.json();
    const fired = body.firedAlerts;
    const os = fired.find((f: { dimension: string }) => f.dimension === "outputSpecification");
    expect(os).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Section E — Multi-dimension transitions & edge cases
// ---------------------------------------------------------------------------

describe("E: Multi-dimension transitions & edge cases", () => {
  it("all 6 DIMENSION_KEYS are present in DIMENSION_METRICS", () => {
    for (const dim of DIMENSION_KEYS) {
      expect(DIMENSION_METRICS).toContain(dim);
    }
  });

  it("detector skips all dimensions when no scores are provided", () => {
    const report = detectDimensionRegressions({}, "2026-01-15");
    expect(report.results).toHaveLength(0);
    expect(report.firedAlerts).toHaveLength(0);
    expect(report.meta.alertsFired).toBe(0);
  });

  it("handles perfect score recovery (score equals rolling avg exactly — no alert)", () => {
    const hist = makeDailyScores("2026-01-01", 14, 75);
    hist.push({ date: "2026-01-15", score: 75 }); // exactly at avg
    const report = detectDimensionRegressions({ specificity: hist }, "2026-01-15");
    const spec = report.results.find((r) => r.dimension === "specificity");
    expect(spec?.alertFired).toBe(false);
    expect(spec?.trend).toBe("stable");
  });

  it("detector reports correct meta counts", () => {
    const histDown = makeDailyScores("2026-01-01", 14, 80);
    histDown.push({ date: "2026-01-15", score: 50 });
    const histStable = makeDailyScores("2026-01-01", 14, 70);
    histStable.push({ date: "2026-01-15", score: 70 });
    const report = detectDimensionRegressions(
      { specificity: histDown, contextEngineering: histStable },
      "2026-01-15"
    );
    expect(report.meta.dimensionsEvaluated).toBe(2);
    expect(report.meta.alertsFired).toBe(1);
  });

  it("validateDimensionRegressionRuleInput rejects absolute_threshold > 100", () => {
    const r = validateDimensionRegressionRuleInput({
      dimension: "specificity",
      absolute_threshold: 150,
    });
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("absolute_threshold"))).toBe(true);
  });
});
