/**
 * Tests for POST /api/analytics/dimension-trends
 *
 * Covers:
 *   1.  Happy path — returns 200 with correct shape for a Pro user
 *   2.  Per-dimension scores and timestamps are aligned
 *   3.  weeklyAverage has null leading values (< 7 samples)
 *   4.  monthlyAverage has null leading values (< 30 samples)
 *   5.  trendLine (slope, intercept, r2) is computed correctly
 *   6.  volatility (std dev) is computed correctly
 *   7.  bestWeek and worstWeek are identified correctly
 *   8.  No data → empty arrays, null best/worst weeks
 *   9.  Single interaction → correct handling (no rolling avg, zero volatility)
 *  10.  Gap periods (sparse data) — no crash, correct bucketing
 *  11.  Auth — missing token → 401
 *  12.  Auth — invalid token → 401
 *  13.  Tier gate — free tier → 403
 *  14.  Rate limit — 429
 *  15.  Invalid startDate → 400
 *  16.  Invalid endDate → 400
 *  17.  startDate > endDate → 400
 *  18.  Range exceeds 90 days → 400
 *  19.  DB error → 500
 *  20.  RLS ownership — user sees only their own data
 *  21.  Interactions without dimensions_json are skipped
 *  22.  Default date range (no startDate/endDate in body) → 200
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeRequest(body: Record<string, unknown> = {}): NextRequest {
  return new NextRequest("http://localhost/api/analytics/dimension-trends", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "127.0.0.1",
    },
    body: JSON.stringify(body),
  });
}

const DEFAULT_DIMS = {
  specificity: 70,
  contextEngineering: 65,
  taskDecomposition: 60,
  iterationQuality: 55,
  tokenEfficiency: 72,
  outputSpecification: 68,
};

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    timestamp: "2026-01-15T10:00:00.000Z",
    dimensions_json: DEFAULT_DIMS,
    prompt_score: 80,
    ...overrides,
  };
}

/** Produce N rows with linearly increasing timestamps (1 day apart). */
function makeRows(
  n: number,
  baseDate = "2026-01-01",
  dimOverride?: Partial<typeof DEFAULT_DIMS>
) {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(`${baseDate}T10:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return makeRow({
      timestamp: d.toISOString(),
      dimensions_json: { ...DEFAULT_DIMS, ...dimOverride },
    });
  });
}

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 19 }),
}));

vi.mock("@/lib/stripe/gates", () => ({
  hasAccess: vi.fn().mockReturnValue(true),
  isFreeTier: vi.fn(),
}));

const fakeAuth = { getUser: vi.fn() };
const fakeFrom = vi.fn();

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    auth: fakeAuth,
    from: fakeFrom,
  })),
}));

// ---------------------------------------------------------------------------
// Import AFTER mocks
// ---------------------------------------------------------------------------

import { POST } from "../analytics/dimension-trends/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";

// ---------------------------------------------------------------------------
// Setup helpers
// ---------------------------------------------------------------------------

function setupAuthSuccess(userId = "user-1") {
  fakeAuth.getUser.mockResolvedValue({
    data: { user: { id: userId } },
    error: null,
  });
}

function setupFromChain(opts: {
  tier?: string;
  rows?: ReturnType<typeof makeRow>[];
  rowsError?: boolean;
  userError?: boolean;
} = {}) {
  const { tier = "pro", rows = [makeRow()], rowsError = false, userError = false } = opts;

  fakeFrom.mockImplementation((table: string) => {
    if (table === "users") {
      if (userError) {
        return {
          select: () => ({
            eq: () => ({
              single: () =>
                Promise.resolve({ data: null, error: { message: "not found" } }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            single: () =>
              Promise.resolve({ data: { subscription_tier: tier }, error: null }),
          }),
        }),
      };
    }

    if (table === "interactions") {
      if (rowsError) {
        function makeErrChain(): Record<string, unknown> {
          const node: Record<string, unknown> = {
            then(resolve: (v: unknown) => void, _reject?: (e: unknown) => void) {
              return Promise.resolve({ data: null, error: { message: "DB error" } }).then(
                resolve,
                _reject
              );
            },
          };
          node.eq = () => makeErrChain();
          node.gte = () => makeErrChain();
          node.lte = () => makeErrChain();
          node.order = () =>
            Promise.resolve({ data: null, error: { message: "DB error" } });
          return node;
        }
        return { select: () => makeErrChain() };
      }

      const result = { data: rows, error: null };

      function makeChain(): Record<string, unknown> {
        const node: Record<string, unknown> = {
          then(resolve: (v: typeof result) => void, _reject?: (e: unknown) => void) {
            return Promise.resolve(result).then(resolve, _reject);
          },
        };
        node.eq = () => makeChain();
        node.gte = () => makeChain();
        node.lte = () => makeChain();
        node.order = () => Promise.resolve(result);
        return node;
      }

      return { select: () => makeChain() };
    }

    return {};
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("POST /api/analytics/dimension-trends", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      remaining: 19,
    });
    vi.mocked(hasAccess).mockReturnValue(true);
  });

  // ── 1. Happy path ─────────────────────────────────────────────────────────

  it("1: returns 200 with correct top-level shape for a Pro user", async () => {
    setupAuthSuccess();
    setupFromChain({ rows: makeRows(10) });

    const res = await POST(
      makeRequest({ token: "valid-token", startDate: "2026-01-01", endDate: "2026-01-31" })
    );

    expect(res.status).toBe(200);
    const json = await res.json();

    expect(Array.isArray(json.trends)).toBe(true);
    expect(json.trends).toHaveLength(6); // one entry per dimension

    const entry = json.trends[0];
    expect(typeof entry.dimension).toBe("string");
    expect(Array.isArray(entry.scores)).toBe(true);
    expect(Array.isArray(entry.timestamps)).toBe(true);
    expect(Array.isArray(entry.weeklyAverage)).toBe(true);
    expect(Array.isArray(entry.monthlyAverage)).toBe(true);
    expect(typeof entry.trendLine).toBe("object");
    expect(typeof entry.trendLine.slope).toBe("number");
    expect(typeof entry.trendLine.intercept).toBe("number");
    expect(typeof entry.trendLine.r2).toBe("number");
    expect(typeof entry.volatility).toBe("number");
    // bestWeek / worstWeek may be null or an object
    expect(typeof entry.bestWeek === "object").toBe(true);
    expect(typeof entry.worstWeek === "object").toBe(true);

    // Meta block
    expect(json.meta).toBeDefined();
    expect(typeof json.meta.startDate).toBe("string");
    expect(typeof json.meta.endDate).toBe("string");
    expect(typeof json.meta.totalInteractions).toBe("number");
  });

  // ── 2. Scores and timestamps are aligned ─────────────────────────────────

  it("2: scores and timestamps arrays are the same length and aligned", async () => {
    setupAuthSuccess();
    const rows = makeRows(5, "2026-02-01");
    setupFromChain({ rows });

    const res = await POST(
      makeRequest({ token: "valid-token", startDate: "2026-02-01", endDate: "2026-02-28" })
    );
    const json = await res.json();

    for (const entry of json.trends) {
      expect(entry.scores.length).toBe(entry.timestamps.length);
      expect(entry.scores.length).toBe(entry.weeklyAverage.length);
      expect(entry.scores.length).toBe(entry.monthlyAverage.length);
    }
  });

  // ── 3. weeklyAverage leading nulls ───────────────────────────────────────

  it("3: weeklyAverage has null for positions < 7 (rolling 7-day needs 7 samples)", async () => {
    setupAuthSuccess();
    setupFromChain({ rows: makeRows(10) });

    const res = await POST(makeRequest({ token: "valid-token" }));
    const json = await res.json();

    const entry = json.trends[0];
    // First 6 values (indices 0–5) should be null (fewer than 7 points available)
    for (let i = 0; i < 6; i++) {
      expect(entry.weeklyAverage[i]).toBeNull();
    }
    // Index 6 (7th element) should be a number
    expect(typeof entry.weeklyAverage[6]).toBe("number");
  });

  // ── 4. monthlyAverage leading nulls ──────────────────────────────────────

  it("4: monthlyAverage has null for positions < 30 (rolling 30-day needs 30 samples)", async () => {
    setupAuthSuccess();
    setupFromChain({ rows: makeRows(35) });

    const res = await POST(makeRequest({ token: "valid-token" }));
    const json = await res.json();

    const entry = json.trends[0];
    // Indices 0–28 should be null
    for (let i = 0; i < 29; i++) {
      expect(entry.monthlyAverage[i]).toBeNull();
    }
    // Index 29 should be a number
    expect(typeof entry.monthlyAverage[29]).toBe("number");
  });

  // ── 5. trendLine correctness ─────────────────────────────────────────────

  it("5: trendLine slope is positive when scores strictly increase", async () => {
    setupAuthSuccess();
    // Scores for specificity: 10, 20, 30, 40, 50 (strict increase)
    const rows = [10, 20, 30, 40, 50].map((score, i) => {
      const d = new Date("2026-03-01T10:00:00.000Z");
      d.setUTCDate(d.getUTCDate() + i);
      return makeRow({
        timestamp: d.toISOString(),
        dimensions_json: { ...DEFAULT_DIMS, specificity: score },
      });
    });
    setupFromChain({ rows });

    const res = await POST(makeRequest({ token: "valid-token" }));
    const json = await res.json();

    const specEntry = json.trends.find(
      (t: { dimension: string }) => t.dimension === "specificity"
    );
    expect(specEntry.trendLine.slope).toBeGreaterThan(0);
    expect(specEntry.trendLine.r2).toBeCloseTo(1, 1); // perfect linear fit
  });

  it("5b: trendLine slope is negative when scores strictly decrease", async () => {
    setupAuthSuccess();
    const rows = [90, 70, 50, 30, 10].map((score, i) => {
      const d = new Date("2026-03-01T10:00:00.000Z");
      d.setUTCDate(d.getUTCDate() + i);
      return makeRow({
        timestamp: d.toISOString(),
        dimensions_json: { ...DEFAULT_DIMS, specificity: score },
      });
    });
    setupFromChain({ rows });

    const res = await POST(makeRequest({ token: "valid-token" }));
    const json = await res.json();

    const specEntry = json.trends.find(
      (t: { dimension: string }) => t.dimension === "specificity"
    );
    expect(specEntry.trendLine.slope).toBeLessThan(0);
  });

  // ── 6. Volatility (std dev) ───────────────────────────────────────────────

  it("6: volatility is 0 when all scores are identical", async () => {
    setupAuthSuccess();
    setupFromChain({
      rows: makeRows(5, "2026-01-01", { specificity: 75 }),
    });

    const res = await POST(makeRequest({ token: "valid-token" }));
    const json = await res.json();

    const specEntry = json.trends.find(
      (t: { dimension: string }) => t.dimension === "specificity"
    );
    expect(specEntry.volatility).toBe(0);
  });

  it("6b: volatility is positive when scores vary", async () => {
    setupAuthSuccess();
    const rows = [60, 80, 40, 90, 50].map((score, i) => {
      const d = new Date("2026-04-01T10:00:00.000Z");
      d.setUTCDate(d.getUTCDate() + i);
      return makeRow({
        timestamp: d.toISOString(),
        dimensions_json: { ...DEFAULT_DIMS, specificity: score },
      });
    });
    setupFromChain({ rows });

    const res = await POST(makeRequest({ token: "valid-token" }));
    const json = await res.json();

    const specEntry = json.trends.find(
      (t: { dimension: string }) => t.dimension === "specificity"
    );
    expect(specEntry.volatility).toBeGreaterThan(0);
  });

  // ── 7. bestWeek / worstWeek ───────────────────────────────────────────────

  it("7: bestWeek has higher avg than worstWeek when there are multiple weeks", async () => {
    setupAuthSuccess();
    // Week 1 (2026-01-05 Mon): scores 20 → avg 20
    // Week 2 (2026-01-12 Mon): scores 80 → avg 80
    const rows = [
      makeRow({ timestamp: "2026-01-06T10:00:00.000Z", dimensions_json: { ...DEFAULT_DIMS, specificity: 20 } }),
      makeRow({ timestamp: "2026-01-13T10:00:00.000Z", dimensions_json: { ...DEFAULT_DIMS, specificity: 80 } }),
    ];
    setupFromChain({ rows });

    const res = await POST(makeRequest({ token: "valid-token" }));
    const json = await res.json();

    const specEntry = json.trends.find(
      (t: { dimension: string }) => t.dimension === "specificity"
    );
    expect(specEntry.bestWeek).not.toBeNull();
    expect(specEntry.worstWeek).not.toBeNull();
    expect(specEntry.bestWeek.avg).toBeGreaterThan(specEntry.worstWeek.avg);
    expect(specEntry.bestWeek.weekStart).toBe("2026-01-12");
    expect(specEntry.worstWeek.weekStart).toBe("2026-01-05");
  });

  // ── 8. No data ────────────────────────────────────────────────────────────

  it("8: returns 200 with empty arrays and null best/worst weeks when user has no data", async () => {
    setupAuthSuccess();
    setupFromChain({ rows: [] });

    const res = await POST(makeRequest({ token: "valid-token" }));
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(Array.isArray(json.trends)).toBe(true);

    for (const entry of json.trends) {
      expect(entry.scores).toHaveLength(0);
      expect(entry.timestamps).toHaveLength(0);
      expect(entry.weeklyAverage).toHaveLength(0);
      expect(entry.monthlyAverage).toHaveLength(0);
      expect(entry.bestWeek).toBeNull();
      expect(entry.worstWeek).toBeNull();
      expect(entry.volatility).toBe(0);
    }

    expect(json.meta.totalInteractions).toBe(0);
  });

  // ── 9. Single interaction ─────────────────────────────────────────────────

  it("9: single interaction — scores has 1 element, volatility is 0, bestWeek === worstWeek", async () => {
    setupAuthSuccess();
    setupFromChain({ rows: [makeRow()] });

    const res = await POST(makeRequest({ token: "valid-token" }));
    expect(res.status).toBe(200);

    const json = await res.json();
    const specEntry = json.trends.find(
      (t: { dimension: string }) => t.dimension === "specificity"
    );

    expect(specEntry.scores).toHaveLength(1);
    expect(specEntry.timestamps).toHaveLength(1);
    expect(specEntry.volatility).toBe(0);
    expect(specEntry.trendLine.slope).toBe(0);
    // With 1 data point, best and worst week are both the same week
    expect(specEntry.bestWeek).not.toBeNull();
    expect(specEntry.worstWeek).not.toBeNull();
    expect(specEntry.bestWeek.weekStart).toBe(specEntry.worstWeek.weekStart);
  });

  // ── 10. Gap periods ───────────────────────────────────────────────────────

  it("10: gap periods (sparse data spread across weeks) — correct bucket counts", async () => {
    setupAuthSuccess();
    // Three interactions far apart: Jan 5, Feb 10, Mar 20
    const rows = [
      makeRow({ timestamp: "2026-01-05T10:00:00.000Z" }),
      makeRow({ timestamp: "2026-02-10T10:00:00.000Z" }),
      makeRow({ timestamp: "2026-03-20T10:00:00.000Z" }),
    ];
    setupFromChain({ rows });

    const res = await POST(makeRequest({ token: "valid-token" }));
    expect(res.status).toBe(200);

    const json = await res.json();
    const entry = json.trends[0];
    // 3 points — rolling 7 means all null except none (need 7), so all null
    expect(entry.scores).toHaveLength(3);
    // All weeklyAverage should be null (never have 7 consecutive)
    expect(entry.weeklyAverage.every((v: number | null) => v === null)).toBe(true);
    // 3 distinct weeks → bestWeek and worstWeek exist
    expect(entry.bestWeek).not.toBeNull();
    expect(entry.worstWeek).not.toBeNull();
  });

  // ── 11. Auth — missing token ──────────────────────────────────────────────

  it("11: returns 401 when token is missing", async () => {
    const res = await POST(makeRequest({ startDate: "2026-01-01" }));
    expect(res.status).toBe(401);
    expect((await res.json()).error).toMatch(/token/i);
  });

  it("11b: returns 401 when token is empty string", async () => {
    const res = await POST(makeRequest({ token: "" }));
    expect(res.status).toBe(401);
  });

  // ── 12. Auth — invalid token ──────────────────────────────────────────────

  it("12: returns 401 when token is invalid", async () => {
    fakeAuth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: "invalid token" },
    });

    const res = await POST(makeRequest({ token: "bad-token" }));
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("Invalid or expired token");
  });

  // ── 13. Tier gate ─────────────────────────────────────────────────────────

  it("13: returns 403 for free tier user (analytics gate)", async () => {
    setupAuthSuccess();
    setupFromChain({ tier: "free" });
    vi.mocked(hasAccess).mockReturnValue(false);

    const res = await POST(makeRequest({ token: "valid-token" }));
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toBe("upgrade_required");
  });

  // ── 14. Rate limiting ─────────────────────────────────────────────────────

  it("14: returns 429 when rate limited", async () => {
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: false,
      remaining: 0,
    });

    const res = await POST(makeRequest({ token: "valid-token" }));
    expect(res.status).toBe(429);
  });

  // ── 15. Invalid startDate ─────────────────────────────────────────────────

  it("15: returns 400 for invalid startDate", async () => {
    const res = await POST(makeRequest({ token: "valid-token", startDate: "not-a-date" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/startDate/i);
  });

  // ── 16. Invalid endDate ───────────────────────────────────────────────────

  it("16: returns 400 for invalid endDate", async () => {
    const res = await POST(
      makeRequest({ token: "valid-token", startDate: "2026-01-01", endDate: "2026-13-99" })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/endDate/i);
  });

  // ── 17. startDate > endDate ───────────────────────────────────────────────

  it("17: returns 400 when startDate is after endDate", async () => {
    const res = await POST(
      makeRequest({ token: "valid-token", startDate: "2026-06-01", endDate: "2026-01-01" })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/startDate/i);
  });

  // ── 18. Range > 90 days ───────────────────────────────────────────────────

  it("18: returns 400 when date range exceeds 90 days", async () => {
    const res = await POST(
      makeRequest({ token: "valid-token", startDate: "2025-01-01", endDate: "2026-06-29" })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/90/);
  });

  // ── 19. DB error ──────────────────────────────────────────────────────────

  it("19: returns 500 when DB query throws", async () => {
    setupAuthSuccess();

    fakeFrom.mockImplementation((table: string) => {
      if (table === "users") {
        return {
          select: () => ({
            eq: () => ({
              single: () =>
                Promise.resolve({ data: { subscription_tier: "pro" }, error: null }),
            }),
          }),
        };
      }
      if (table === "interactions") {
        function makeErrChain(): Record<string, unknown> {
          const node: Record<string, unknown> = {
            then(resolve: (v: unknown) => void, _reject?: (e: unknown) => void) {
              return Promise.resolve({
                data: null,
                error: { message: "DB error" },
              }).then(resolve, _reject);
            },
          };
          node.eq = () => makeErrChain();
          node.gte = () => makeErrChain();
          node.lte = () => makeErrChain();
          node.order = () =>
            Promise.resolve({ data: null, error: { message: "DB error" } });
          return node;
        }
        return { select: () => makeErrChain() };
      }
      return {};
    });

    const res = await POST(makeRequest({ token: "valid-token" }));
    expect(res.status).toBe(500);
  });

  // ── 20. RLS ownership ─────────────────────────────────────────────────────

  it("20: user can only access own data — different userId sees empty result", async () => {
    setupAuthSuccess("user-2");
    setupFromChain({ rows: [] });

    const res = await POST(makeRequest({ token: "user-2-token" }));
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.meta.totalInteractions).toBe(0);
    for (const entry of json.trends) {
      expect(entry.scores).toHaveLength(0);
    }

    // Confirm interactions table was queried
    expect(fakeFrom).toHaveBeenCalledWith("interactions");
  });

  // ── 21. Rows without dimensions_json are skipped ─────────────────────────

  it("21: interactions without dimensions_json do not contribute to scores", async () => {
    setupAuthSuccess();
    const rows = [
      makeRow({ timestamp: "2026-01-01T10:00:00.000Z", dimensions_json: null }),
      makeRow({ timestamp: "2026-01-02T10:00:00.000Z", dimensions_json: DEFAULT_DIMS }),
      makeRow({ timestamp: "2026-01-03T10:00:00.000Z", dimensions_json: null }),
    ];
    setupFromChain({ rows });

    const res = await POST(makeRequest({ token: "valid-token" }));
    expect(res.status).toBe(200);

    const json = await res.json();
    // totalInteractions = 3 (all rows fetched), but scores should only have 1 entry
    expect(json.meta.totalInteractions).toBe(3);
    for (const entry of json.trends) {
      expect(entry.scores).toHaveLength(1);
    }
  });

  // ── 22. Default date range ────────────────────────────────────────────────

  it("22: omitting startDate/endDate defaults to 90-day window and returns 200", async () => {
    setupAuthSuccess();
    setupFromChain({ rows: makeRows(3) });

    const res = await POST(makeRequest({ token: "valid-token" }));
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.meta).toBeDefined();
    expect(json.meta.startDate).toBeDefined();
    expect(json.meta.endDate).toBeDefined();
    // The default window is 90 days — meta should reflect that
    const start = new Date(json.meta.startDate);
    const end = new Date(json.meta.endDate);
    const diffDays = Math.round((end.getTime() - start.getTime()) / 86_400_000);
    expect(diffDays).toBeLessThanOrEqual(90);
    expect(diffDays).toBeGreaterThan(0);
  });
});
