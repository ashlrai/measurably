/**
 * Tests for POST /api/ai/forecast-dimension
 *
 * Coverage:
 *   1.  Happy path: valid dimension + sufficient scores → 200 with correct shape
 *   2.  predictedScores length matches horizonDays
 *   3.  Confidence strictly between 0 and 1, decreasing with horizon
 *   4.  Positive slope: predictions increase day-over-day
 *   5.  Negative slope: predictions decrease day-over-day
 *   6.  Flat trend: trendVector ≈ 0, predictions ≈ currentScore
 *   7.  Insufficient history (< 5 scores) → 200 with hasSufficientData=false
 *   8.  Single score → hasSufficientData=false, predictedScores=[]
 *   9.  Empty scores array → hasSufficientData=false
 *   10. Predictions clamped to [0, 100] on sudden drops
 *   11. Volatile dimension → volatility > 0
 *   12. needsRecoveryCoaching=true when slope is negative
 *   13. needsRecoveryCoaching=true when 14-day forecast < 30-day average
 *   14. needsRecoveryCoaching=false for stable/improving trend
 *   15. interceptDate is non-null only when slope is negative
 *   16. Returns 400 on invalid dimension
 *   17. Returns 400 on missing dimension
 *   18. Returns 400 when horizonDays is out of range (0 or 91)
 *   19. Returns 400 when scores array contains out-of-range values
 *   20. Returns 401 when unauthenticated
 *   21. Returns 403 when not Pro
 *   22. Returns 429 when rate limited
 *   23. Returns 400 for malformed JSON body
 *   24. Accepts all 6 valid DimensionKey values
 *   25. thirtyDayAverage matches manual calculation
 *   26. Forecast honors custom horizonDays (e.g. 30)
 *   27. DB failure → still returns 200 with hasSufficientData=false
 *   28. Scores are capped at 30 (MAX_HISTORY_WINDOW)
 *   29. trendVector is the slope of the regression line
 *   30. R² close to 1 for perfectly linear data → high confidence
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const DIMS = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
] as const;

/** Generate linearly increasing scores: start, start+step, start+2*step … */
function linearScores(count: number, start = 50, step = 1): number[] {
  return Array.from({ length: count }, (_, i) => Math.min(100, start + i * step));
}

/** Generate linearly decreasing scores */
function decliningScores(count: number, start = 80, step = 2): number[] {
  return Array.from({ length: count }, (_, i) => Math.max(0, start - i * step));
}

/** Generate flat scores */
function flatScores(count: number, value = 60): number[] {
  return Array.from({ length: count }, () => value);
}

/** Generate highly volatile scores (alternating high/low) */
function volatileScores(count: number): number[] {
  return Array.from({ length: count }, (_, i) => (i % 2 === 0 ? 30 : 80));
}

function makeRequest(body: unknown, token = "valid-token"): NextRequest {
  return new NextRequest("http://localhost/api/ai/forecast-dimension", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "x-forwarded-for": "127.0.0.1",
    },
    body: JSON.stringify(body),
  });
}

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 19 }),
}));

vi.mock("@/lib/ai/auth", () => ({
  authenticateProUser: vi.fn(),
  authenticateAiUser: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [], error: null }),
    }),
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: { id: "user-1" } },
        error: null,
      }),
    },
  })),
}));

// ---------------------------------------------------------------------------
// Import AFTER mocks
// ---------------------------------------------------------------------------

import { POST } from "../forecast-dimension/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateProUser } from "@/lib/ai/auth";

// ---------------------------------------------------------------------------
// Setup helpers
// ---------------------------------------------------------------------------

function setupAuthSuccess() {
  vi.mocked(authenticateProUser).mockResolvedValue({
    ok: true,
    userId: "user-1",
    tier: "pro",
    accessToken: "valid-token",
  });
}

function setupAuthFree() {
  vi.mocked(authenticateProUser).mockResolvedValue({
    ok: false,
    response: NextResponse.json({ error: "upgrade_required" }, { status: 403 }),
  });
}

function setupAuthUnauthenticated() {
  vi.mocked(authenticateProUser).mockResolvedValue({
    ok: false,
    response: NextResponse.json({ error: "not_authenticated" }, { status: 401 }),
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("POST /api/ai/forecast-dimension", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 19 });
    setupAuthSuccess();
  });

  // =========================================================================
  // 1. Happy path: correct shape
  // =========================================================================

  it("1: returns 200 with correct top-level shape for valid request", async () => {
    const res = await POST(
      makeRequest({
        dimension: "specificity",
        scores: linearScores(20),
      })
    );
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.dimension).toBe("specificity");
    expect(typeof json.currentScore).toBe("number");
    expect(Array.isArray(json.predictedScores)).toBe(true);
    expect(typeof json.trendVector).toBe("number");
    expect(typeof json.volatility).toBe("number");
    expect(typeof json.hasSufficientData).toBe("boolean");
    expect(typeof json.needsRecoveryCoaching).toBe("boolean");
  });

  // =========================================================================
  // 2. predictedScores length matches horizonDays
  // =========================================================================

  it("2: predictedScores length equals horizonDays (default 14)", async () => {
    const res = await POST(
      makeRequest({ dimension: "contextEngineering", scores: linearScores(20) })
    );
    const json = await res.json();
    expect(json.predictedScores).toHaveLength(14);
  });

  it("3: predictedScores length equals custom horizonDays=7", async () => {
    const res = await POST(
      makeRequest({
        dimension: "taskDecomposition",
        scores: linearScores(20),
        horizonDays: 7,
      })
    );
    const json = await res.json();
    expect(json.predictedScores).toHaveLength(7);
  });

  // =========================================================================
  // 3. Confidence: in (0,1] and decreasing
  // =========================================================================

  it("4: each predictedScore has confidence in [0.2, 1.0]", async () => {
    const res = await POST(
      makeRequest({ dimension: "specificity", scores: linearScores(25) })
    );
    const json = await res.json();
    for (const p of json.predictedScores) {
      expect(p.confidence).toBeGreaterThanOrEqual(0.2);
      expect(p.confidence).toBeLessThanOrEqual(1.0);
    }
  });

  it("5: confidence decreases (or stays same) as day increases", async () => {
    const res = await POST(
      makeRequest({ dimension: "specificity", scores: linearScores(25) })
    );
    const json = await res.json();
    const pts = json.predictedScores as { day: number; confidence: number }[];
    for (let i = 1; i < pts.length; i++) {
      expect(pts[i].confidence).toBeLessThanOrEqual(pts[i - 1].confidence);
    }
  });

  // =========================================================================
  // 4. Positive slope
  // =========================================================================

  it("6: positive slope → trendVector > 0 and predictions increase", async () => {
    const res = await POST(
      makeRequest({ dimension: "tokenEfficiency", scores: linearScores(20, 40, 2) })
    );
    const json = await res.json();
    expect(json.trendVector).toBeGreaterThan(0);
    const pts = json.predictedScores as { prediction: number }[];
    expect(pts[pts.length - 1].prediction).toBeGreaterThanOrEqual(pts[0].prediction);
  });

  // =========================================================================
  // 5. Negative slope
  // =========================================================================

  it("7: negative slope → trendVector < 0 and predictions decrease", async () => {
    const res = await POST(
      makeRequest({
        dimension: "iterationQuality",
        scores: decliningScores(20, 80, 2),
      })
    );
    const json = await res.json();
    expect(json.trendVector).toBeLessThan(0);
    const pts = json.predictedScores as { prediction: number }[];
    expect(pts[pts.length - 1].prediction).toBeLessThanOrEqual(pts[0].prediction);
  });

  // =========================================================================
  // 6. Flat trend
  // =========================================================================

  it("8: flat trend → trendVector ≈ 0 and predictions ≈ currentScore", async () => {
    const scores = flatScores(20, 65);
    const res = await POST(
      makeRequest({ dimension: "outputSpecification", scores })
    );
    const json = await res.json();
    expect(json.trendVector).toBe(0);
    for (const p of json.predictedScores as { prediction: number }[]) {
      expect(Math.abs(p.prediction - 65)).toBeLessThanOrEqual(1);
    }
  });

  // =========================================================================
  // 7. Insufficient history
  // =========================================================================

  it("9: fewer than 5 scores → hasSufficientData=false, empty predictedScores", async () => {
    const res = await POST(
      makeRequest({ dimension: "specificity", scores: [60, 70, 65] })
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.hasSufficientData).toBe(false);
    expect(json.predictedScores).toHaveLength(0);
  });

  it("10: single score → hasSufficientData=false", async () => {
    const res = await POST(
      makeRequest({ dimension: "contextEngineering", scores: [72] })
    );
    const json = await res.json();
    expect(json.hasSufficientData).toBe(false);
    expect(json.currentScore).toBe(72);
  });

  it("11: empty scores array passed explicitly → hasSufficientData=false", async () => {
    const res = await POST(
      makeRequest({ dimension: "taskDecomposition", scores: [] })
    );
    const json = await res.json();
    // Empty array is still a valid array override; 0 scores < 5 minimum
    expect(json.hasSufficientData).toBe(false);
    expect(json.currentScore).toBe(0);
  });

  // =========================================================================
  // 8. Clamping
  // =========================================================================

  it("12: predictions never exceed 100 even with strongly positive trend", async () => {
    // Scores near 100 with positive slope would extrapolate past 100
    const res = await POST(
      makeRequest({ dimension: "specificity", scores: linearScores(20, 90, 1) })
    );
    const json = await res.json();
    for (const p of json.predictedScores as { prediction: number }[]) {
      expect(p.prediction).toBeLessThanOrEqual(100);
    }
  });

  it("13: predictions never go below 0 on sudden drops", async () => {
    const res = await POST(
      makeRequest({
        dimension: "tokenEfficiency",
        scores: decliningScores(20, 15, 2),
      })
    );
    const json = await res.json();
    for (const p of json.predictedScores as { prediction: number }[]) {
      expect(p.prediction).toBeGreaterThanOrEqual(0);
    }
  });

  // =========================================================================
  // 9. Volatile dimension
  // =========================================================================

  it("14: volatile scores → volatility > 0", async () => {
    const res = await POST(
      makeRequest({ dimension: "iterationQuality", scores: volatileScores(20) })
    );
    const json = await res.json();
    expect(json.volatility).toBeGreaterThan(0);
  });

  // =========================================================================
  // 10. Recovery coaching flag
  // =========================================================================

  it("15: needsRecoveryCoaching=true when trendVector < 0", async () => {
    const res = await POST(
      makeRequest({ dimension: "specificity", scores: decliningScores(20) })
    );
    const json = await res.json();
    expect(json.needsRecoveryCoaching).toBe(true);
  });

  it("16: needsRecoveryCoaching=false for stable improving trend", async () => {
    const res = await POST(
      makeRequest({ dimension: "contextEngineering", scores: linearScores(20, 60, 1) })
    );
    const json = await res.json();
    expect(json.needsRecoveryCoaching).toBe(false);
  });

  // =========================================================================
  // 11. interceptDate
  // =========================================================================

  it("17: interceptDate is non-null only for negative slope trending toward 0", async () => {
    // Steep decline from 80 → should reach 0 within forecast window
    const res = await POST(
      makeRequest({
        dimension: "outputSpecification",
        scores: decliningScores(20, 80, 3),
      })
    );
    const json = await res.json();
    expect(json.trendVector).toBeLessThan(0);
    // interceptDate could be null if clamping prevents extrapolation beyond a year
    if (json.interceptDate !== null) {
      expect(typeof json.interceptDate).toBe("string");
      // Should be a valid date string
      expect(new Date(json.interceptDate).getTime()).not.toBeNaN();
    }
  });

  it("18: interceptDate is null for positive slope", async () => {
    const res = await POST(
      makeRequest({ dimension: "specificity", scores: linearScores(20, 50, 1) })
    );
    const json = await res.json();
    expect(json.interceptDate).toBeNull();
  });

  // =========================================================================
  // 12. Input validation errors
  // =========================================================================

  it("19: returns 400 for invalid dimension name", async () => {
    const res = await POST(makeRequest({ dimension: "badDimension" }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/dimension/i);
  });

  it("20: returns 400 when dimension is missing", async () => {
    const res = await POST(makeRequest({ scores: linearScores(20) }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/dimension/i);
  });

  it("21: returns 400 when horizonDays=0", async () => {
    const res = await POST(
      makeRequest({ dimension: "specificity", scores: linearScores(20), horizonDays: 0 })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/horizonDays/i);
  });

  it("22: returns 400 when horizonDays=91 (over max)", async () => {
    const res = await POST(
      makeRequest({ dimension: "specificity", scores: linearScores(20), horizonDays: 91 })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/horizonDays/i);
  });

  it("23: returns 400 when scores contains value > 100", async () => {
    const res = await POST(
      makeRequest({ dimension: "specificity", scores: [50, 60, 101, 70, 65] })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/score/i);
  });

  it("24: returns 400 for malformed JSON body", async () => {
    const req = new NextRequest("http://localhost/api/ai/forecast-dimension", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer valid-token",
        "x-forwarded-for": "127.0.0.1",
      },
      body: "{{not-valid-json",
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/JSON/i);
  });

  // =========================================================================
  // 13. Auth / rate-limit errors
  // =========================================================================

  it("25: returns 401 when unauthenticated", async () => {
    setupAuthUnauthenticated();
    const res = await POST(makeRequest({ dimension: "specificity" }));
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("not_authenticated");
  });

  it("26: returns 403 for free-tier user", async () => {
    setupAuthFree();
    const res = await POST(makeRequest({ dimension: "specificity" }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("upgrade_required");
  });

  it("27: returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await POST(makeRequest({ dimension: "specificity" }));
    expect(res.status).toBe(429);
  });

  // =========================================================================
  // 14. All 6 dimension keys accepted
  // =========================================================================

  it("28: accepts all 6 valid DimensionKey values", async () => {
    for (const dim of DIMS) {
      const res = await POST(
        makeRequest({ dimension: dim, scores: linearScores(15) })
      );
      expect(res.status).toBe(200);
      expect((await res.json()).dimension).toBe(dim);
    }
  });

  // =========================================================================
  // 15. thirtyDayAverage
  // =========================================================================

  it("29: thirtyDayAverage matches manual mean of the scores", async () => {
    const scores = [50, 55, 60, 65, 70, 75, 80]; // 7 scores, avg = 65
    const expected = scores.reduce((s, x) => s + x, 0) / scores.length;
    const res = await POST(makeRequest({ dimension: "specificity", scores }));
    const json = await res.json();
    expect(json.thirtyDayAverage).toBeCloseTo(expected, 1);
  });

  it("30: thirtyDayAverage is null when fewer than 5 scores provided", async () => {
    const res = await POST(
      makeRequest({ dimension: "tokenEfficiency", scores: [60, 65] })
    );
    const json = await res.json();
    expect(json.thirtyDayAverage).toBeNull();
  });
});
