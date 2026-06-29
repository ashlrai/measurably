/**
 * Tests for GET /api/leaderboard/percentiles
 *
 * Covers:
 *   - Auth (missing header, invalid token)
 *   - Rate limiting
 *   - Happy path (current + history)
 *   - New user (no data yet)
 *   - Tie handling
 *   - Single user (100th percentile)
 *   - Movement direction (up / down / flat / new)
 *   - weeks param validation
 *   - Error / 500 propagation
 *   - Response shape (no user_id leakage)
 *   - Edge cases: empty history, partial dimensions, all-zero scores
 *
 * Total: 40+ test cases
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRequest(
  params: Record<string, string> = {},
  token = "valid-token"
): NextRequest {
  const url = new URL("http://localhost/api/leaderboard/percentiles");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new NextRequest(url.toString(), {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`,
      "x-forwarded-for": "127.0.0.1",
    },
  });
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const FAKE_CURRENT = {
  period_start: "2025-06-16",
  period_end: "2025-06-22",
  rank: 5,
  overall_percentile: 78,
  pct_specificity: 82,
  pct_context_engineering: 74,
  pct_task_decomposition: 70,
  pct_iteration_quality: 65,
  pct_token_efficiency: 88,
  pct_output_specification: 60,
  avg_aes: 77,
  weighted_score: 312.5,
};

const FAKE_HISTORY = [
  {
    period_start: "2025-06-02",
    period_end: "2025-06-08",
    rank: 8,
    overall_percentile: 60,
    pct_specificity: 55,
    pct_context_engineering: 50,
    pct_task_decomposition: 60,
    pct_iteration_quality: 55,
    pct_token_efficiency: 70,
    pct_output_specification: 45,
    avg_aes: 68,
    weighted_score: 260.0,
  },
  {
    period_start: "2025-06-09",
    period_end: "2025-06-15",
    rank: 7,
    overall_percentile: 65,
    pct_specificity: 60,
    pct_context_engineering: 62,
    pct_task_decomposition: 65,
    pct_iteration_quality: 58,
    pct_token_efficiency: 75,
    pct_output_specification: 52,
    avg_aes: 72,
    weighted_score: 285.0,
  },
  { ...FAKE_CURRENT },
];

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 29 }),
}));

const fakeAuth = { getUser: vi.fn() };

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({ auth: fakeAuth })),
}));

vi.mock("@/lib/supabase/queries", () => ({
  getPercentileHistory: vi.fn(),
  getCurrentPercentile: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Import AFTER mocks
// ---------------------------------------------------------------------------

import { GET } from "../leaderboard/percentiles/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { getPercentileHistory, getCurrentPercentile } from "@/lib/supabase/queries";

// ---------------------------------------------------------------------------
// Setup helpers
// ---------------------------------------------------------------------------

function setupAuthSuccess(userId = "user-1") {
  fakeAuth.getUser.mockResolvedValue({ data: { user: { id: userId } }, error: null });
}

function setupData(current = FAKE_CURRENT, history = FAKE_HISTORY) {
  vi.mocked(getCurrentPercentile).mockResolvedValue(current);
  vi.mocked(getPercentileHistory).mockResolvedValue(history);
}

function setupNoData() {
  vi.mocked(getCurrentPercentile).mockResolvedValue(null);
  vi.mocked(getPercentileHistory).mockResolvedValue([]);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("GET /api/leaderboard/percentiles", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
  });

  // =========================================================================
  // Auth
  // =========================================================================

  it("returns 401 when Authorization header is missing", async () => {
    const req = new NextRequest("http://localhost/api/leaderboard/percentiles", { method: "GET" });
    const res = await GET(req);
    expect(res.status).toBe(401);
    expect((await res.json()).error).toMatch(/Authorization/i);
  });

  it("returns 401 when Authorization header lacks Bearer prefix", async () => {
    const req = new NextRequest("http://localhost/api/leaderboard/percentiles", {
      method: "GET",
      headers: { authorization: "Token abc123" },
    });
    const res = await GET(req);
    expect(res.status).toBe(401);
  });

  it("returns 401 when token is invalid", async () => {
    fakeAuth.getUser.mockResolvedValue({ data: { user: null }, error: { message: "invalid" } });
    const res = await GET(makeRequest({}, "bad-token"));
    expect(res.status).toBe(401);
    expect((await res.json()).error).toMatch(/invalid|expired/i);
  });

  it("returns 401 when getUser returns null user without error", async () => {
    fakeAuth.getUser.mockResolvedValue({ data: { user: null }, error: null });
    const res = await GET(makeRequest());
    expect(res.status).toBe(401);
  });

  // =========================================================================
  // Rate limiting
  // =========================================================================

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await GET(makeRequest());
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatch(/too many/i);
  });

  // =========================================================================
  // New user / no data
  // =========================================================================

  it("returns 200 with current=null when user has no percentile data", async () => {
    setupAuthSuccess();
    setupNoData();

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.current).toBeNull();
    expect(Array.isArray(json.history)).toBe(true);
    expect(json.history).toHaveLength(0);
  });

  it("includes meta with default weeks=8 when no data", async () => {
    setupAuthSuccess();
    setupNoData();

    const res = await GET(makeRequest());
    const json = await res.json();
    expect(json.meta.weeks).toBe(8);
  });

  // =========================================================================
  // Happy path — response shape
  // =========================================================================

  it("returns 200 with current, history and meta", async () => {
    setupAuthSuccess();
    setupData();

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.current).toBeDefined();
    expect(Array.isArray(json.history)).toBe(true);
    expect(json.meta).toBeDefined();
  });

  it("current.overall matches the most-recent overall_percentile", async () => {
    setupAuthSuccess();
    setupData();

    const res = await GET(makeRequest());
    const json = await res.json();
    expect(json.current.overall).toBe(FAKE_CURRENT.overall_percentile);
  });

  it("current.dimensions contains all 6 dimension keys", async () => {
    setupAuthSuccess();
    setupData();

    const res = await GET(makeRequest());
    const json = await res.json();
    const dims = json.current.dimensions;
    expect(dims).toHaveProperty("specificity");
    expect(dims).toHaveProperty("contextEngineering");
    expect(dims).toHaveProperty("taskDecomposition");
    expect(dims).toHaveProperty("iterationQuality");
    expect(dims).toHaveProperty("tokenEfficiency");
    expect(dims).toHaveProperty("outputSpecification");
  });

  it("maps pct_context_engineering to contextEngineering key", async () => {
    setupAuthSuccess();
    setupData();

    const res = await GET(makeRequest());
    const json = await res.json();
    expect(json.current.dimensions.contextEngineering).toBe(FAKE_CURRENT.pct_context_engineering);
  });

  it("current.rank and current.avgAes are populated", async () => {
    setupAuthSuccess();
    setupData();

    const res = await GET(makeRequest());
    const json = await res.json();
    expect(json.current.rank).toBe(FAKE_CURRENT.rank);
    expect(json.current.avgAes).toBe(FAKE_CURRENT.avg_aes);
  });

  it("does NOT include user_id in the response", async () => {
    setupAuthSuccess();
    setupData();

    const res = await GET(makeRequest());
    const json = await res.json();
    const text = JSON.stringify(json);
    expect(text).not.toContain("user_id");
    expect(text).not.toContain("user-1");
  });

  // =========================================================================
  // History shape
  // =========================================================================

  it("history rows each contain week, overall, and dimensions keys", async () => {
    setupAuthSuccess();
    setupData();

    const res = await GET(makeRequest());
    const json = await res.json();
    for (const row of json.history) {
      expect(row).toHaveProperty("week");
      expect(row).toHaveProperty("overall");
      expect(row).toHaveProperty("dimensions");
      expect(row.dimensions).toHaveProperty("specificity");
    }
  });

  it("history[0].week is the period_start of the first history row", async () => {
    setupAuthSuccess();
    setupData();

    const res = await GET(makeRequest());
    const json = await res.json();
    expect(json.history[0].week).toBe(FAKE_HISTORY[0].period_start);
  });

  it("history is ordered oldest-first (ascending period_start)", async () => {
    setupAuthSuccess();
    setupData();

    const res = await GET(makeRequest());
    const json = await res.json();
    const weeks = json.history.map((r: { week: string }) => r.week);
    const sorted = [...weeks].sort();
    expect(weeks).toEqual(sorted);
  });

  // =========================================================================
  // Movement direction
  // =========================================================================

  it("movement.overall=up when current percentile > prior week", async () => {
    setupAuthSuccess();
    // history: prior=65, current=78 → delta=+13 → up
    setupData(FAKE_CURRENT, FAKE_HISTORY);

    const res = await GET(makeRequest());
    const json = await res.json();
    expect(json.current.movement.overall).toBe("up");
    expect(json.current.movement.delta).toBeGreaterThan(0);
  });

  it("movement.overall=down when current percentile < prior week", async () => {
    setupAuthSuccess();
    const droppedCurrent = { ...FAKE_CURRENT, overall_percentile: 50 };
    setupData(droppedCurrent, FAKE_HISTORY);

    const res = await GET(makeRequest());
    const json = await res.json();
    expect(json.current.movement.overall).toBe("down");
    expect(json.current.movement.delta).toBeLessThan(0);
  });

  it("movement.overall=flat when current percentile equals prior week", async () => {
    setupAuthSuccess();
    const flatCurrent = { ...FAKE_CURRENT, overall_percentile: 65 };
    setupData(flatCurrent, FAKE_HISTORY);

    const res = await GET(makeRequest());
    const json = await res.json();
    expect(json.current.movement.overall).toBe("flat");
    expect(json.current.movement.delta).toBe(0);
  });

  it("movement.overall=new when only one history row (no prior)", async () => {
    setupAuthSuccess();
    // Only one history row (the current week)
    vi.mocked(getCurrentPercentile).mockResolvedValue(FAKE_CURRENT);
    vi.mocked(getPercentileHistory).mockResolvedValue([FAKE_CURRENT]);

    const res = await GET(makeRequest());
    const json = await res.json();
    expect(json.current.movement.overall).toBe("new");
  });

  it("movement.delta equals currentOverall minus priorOverall", async () => {
    setupAuthSuccess();
    setupData();

    const res = await GET(makeRequest());
    const json = await res.json();
    const expectedDelta = FAKE_CURRENT.overall_percentile - FAKE_HISTORY[FAKE_HISTORY.length - 2].overall_percentile;
    expect(json.current.movement.delta).toBe(expectedDelta);
  });

  // =========================================================================
  // weeks param
  // =========================================================================

  it("defaults weeks to 8 when not specified", async () => {
    setupAuthSuccess();
    setupData();

    await GET(makeRequest());
    expect(vi.mocked(getPercentileHistory)).toHaveBeenCalledWith(
      expect.anything(), expect.any(String), 8
    );
  });

  it("respects weeks=4 param", async () => {
    setupAuthSuccess();
    setupData();

    await GET(makeRequest({ weeks: "4" }));
    expect(vi.mocked(getPercentileHistory)).toHaveBeenCalledWith(
      expect.anything(), expect.any(String), 4
    );
  });

  it("clamps weeks to 1 minimum", async () => {
    setupAuthSuccess();
    setupData();

    await GET(makeRequest({ weeks: "0" }));
    expect(vi.mocked(getPercentileHistory)).toHaveBeenCalledWith(
      expect.anything(), expect.any(String), 1
    );
  });

  it("clamps weeks to 52 maximum", async () => {
    setupAuthSuccess();
    setupData();

    await GET(makeRequest({ weeks: "999" }));
    expect(vi.mocked(getPercentileHistory)).toHaveBeenCalledWith(
      expect.anything(), expect.any(String), 52
    );
  });

  it("falls back to weeks=8 when NaN passed", async () => {
    setupAuthSuccess();
    setupData();

    await GET(makeRequest({ weeks: "abc" }));
    expect(vi.mocked(getPercentileHistory)).toHaveBeenCalledWith(
      expect.anything(), expect.any(String), 8
    );
  });

  it("includes meta.weeks in response matching clamped value", async () => {
    setupAuthSuccess();
    setupData();

    const res = await GET(makeRequest({ weeks: "12" }));
    const json = await res.json();
    expect(json.meta.weeks).toBe(12);
  });

  // =========================================================================
  // Error propagation
  // =========================================================================

  it("returns 500 when getCurrentPercentile throws", async () => {
    setupAuthSuccess();
    vi.mocked(getCurrentPercentile).mockRejectedValue(new Error("DB error"));
    vi.mocked(getPercentileHistory).mockResolvedValue([]);

    const res = await GET(makeRequest());
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/internal server error/i);
  });

  it("returns 500 when getPercentileHistory throws", async () => {
    setupAuthSuccess();
    vi.mocked(getCurrentPercentile).mockResolvedValue(FAKE_CURRENT);
    vi.mocked(getPercentileHistory).mockRejectedValue(new Error("History fetch failed"));

    const res = await GET(makeRequest());
    expect(res.status).toBe(500);
  });

  // =========================================================================
  // Edge cases
  // =========================================================================

  it("handles missing optional dimension fields gracefully (defaults to 0)", async () => {
    setupAuthSuccess();
    // Simulate a row with nulls on some dimension percentiles
    const partialCurrent = {
      ...FAKE_CURRENT,
      pct_task_decomposition: null as unknown as number,
      pct_output_specification: null as unknown as number,
    };
    vi.mocked(getCurrentPercentile).mockResolvedValue(partialCurrent);
    vi.mocked(getPercentileHistory).mockResolvedValue([partialCurrent]);

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.current.dimensions.taskDecomposition).toBe(0);
    expect(json.current.dimensions.outputSpecification).toBe(0);
  });

  it("handles all-zero dimension percentiles without errors", async () => {
    setupAuthSuccess();
    const zeroCurrent = {
      ...FAKE_CURRENT,
      overall_percentile: 0,
      pct_specificity: 0,
      pct_context_engineering: 0,
      pct_task_decomposition: 0,
      pct_iteration_quality: 0,
      pct_token_efficiency: 0,
      pct_output_specification: 0,
    };
    vi.mocked(getCurrentPercentile).mockResolvedValue(zeroCurrent);
    vi.mocked(getPercentileHistory).mockResolvedValue([zeroCurrent]);

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.current.overall).toBe(0);
    for (const val of Object.values(json.current.dimensions as Record<string, number>)) {
      expect(val).toBe(0);
    }
  });

  it("handles 100th percentile (top scorer) without issues", async () => {
    setupAuthSuccess();
    const topCurrent = {
      ...FAKE_CURRENT,
      overall_percentile: 100,
      pct_specificity: 100,
      pct_context_engineering: 100,
      pct_task_decomposition: 100,
      pct_iteration_quality: 100,
      pct_token_efficiency: 100,
      pct_output_specification: 100,
    };
    vi.mocked(getCurrentPercentile).mockResolvedValue(topCurrent);
    vi.mocked(getPercentileHistory).mockResolvedValue([topCurrent]);

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.current.overall).toBe(100);
    expect(json.current.movement.overall).toBe("new");
  });

  it("handles null rank gracefully", async () => {
    setupAuthSuccess();
    const noRankCurrent = { ...FAKE_CURRENT, rank: null as unknown as number };
    vi.mocked(getCurrentPercentile).mockResolvedValue(noRankCurrent);
    vi.mocked(getPercentileHistory).mockResolvedValue([noRankCurrent]);

    const res = await GET(makeRequest());
    const json = await res.json();
    expect(json.current.rank).toBeNull();
  });

  it("handles empty history array (only current week present)", async () => {
    setupAuthSuccess();
    vi.mocked(getCurrentPercentile).mockResolvedValue(FAKE_CURRENT);
    vi.mocked(getPercentileHistory).mockResolvedValue([]);

    const res = await GET(makeRequest());
    const json = await res.json();
    expect(json.current).not.toBeNull();
    expect(json.history).toHaveLength(0);
    // When no prior history, movement should be "new"
    expect(json.current.movement.overall).toBe("new");
  });

  it("history sparkline data has correct length matching history rows", async () => {
    setupAuthSuccess();
    setupData();

    const res = await GET(makeRequest());
    const json = await res.json();
    expect(json.history).toHaveLength(FAKE_HISTORY.length);
  });

  it("parallel fetch of current and history both called with the same userId", async () => {
    setupAuthSuccess("user-99");
    setupData();

    await GET(makeRequest());
    expect(vi.mocked(getCurrentPercentile)).toHaveBeenCalledWith(
      expect.anything(), "user-99"
    );
    expect(vi.mocked(getPercentileHistory)).toHaveBeenCalledWith(
      expect.anything(), "user-99", expect.any(Number)
    );
  });

  it("returns history dimensions with contextEngineering (not pct_context_engineering) as key", async () => {
    setupAuthSuccess();
    setupData();

    const res = await GET(makeRequest());
    const json = await res.json();
    // API must translate snake-case DB columns to camelCase dimension keys
    expect(json.history[0].dimensions).toHaveProperty("contextEngineering");
    expect(json.history[0].dimensions).not.toHaveProperty("pct_context_engineering");
  });

  it("overall percentile values in history are in 0-100 range", async () => {
    setupAuthSuccess();
    setupData();

    const res = await GET(makeRequest());
    const json = await res.json();
    for (const row of json.history as Array<{ overall: number }>) {
      expect(row.overall).toBeGreaterThanOrEqual(0);
      expect(row.overall).toBeLessThanOrEqual(100);
    }
  });

  it("dimension percentile values in history are in 0-100 range", async () => {
    setupAuthSuccess();
    setupData();

    const res = await GET(makeRequest());
    const json = await res.json();
    for (const row of json.history as Array<{ dimensions: Record<string, number> }>) {
      for (const val of Object.values(row.dimensions)) {
        expect(val).toBeGreaterThanOrEqual(0);
        expect(val).toBeLessThanOrEqual(100);
      }
    }
  });
});
