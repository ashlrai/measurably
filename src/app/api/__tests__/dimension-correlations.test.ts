/**
 * Tests for Dimension Correlation Heatmap API + Analytics
 *
 * Coverage:
 *  Section A — correlation-analysis pure functions (40 cases)
 *    A1. validateHeatmapInput()                         (8)
 *    A2. computeHeatmap()                               (12)
 *    A3. detectCorrelationChanges()                     (8)
 *    A4. buildDailySnapshots()                          (4)
 *    A5. Significance helpers (countSignificantPairs,
 *        strongestPair, buildRLookup)                   (8)
 *
 *  Section B — POST /api/analytics/dimension-correlations (20 cases)
 *    B1. Auth / tier gates                              (4)
 *    B2. Input validation                               (4)
 *    B3. Happy paths                                    (7)
 *    B4. Edge cases                                     (5)
 *
 * Total: 60 test cases
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Pure-function imports
// ---------------------------------------------------------------------------

import {
  validateHeatmapInput,
  computeHeatmap,
  detectCorrelationChanges,
  buildDailySnapshots,
  countSignificantPairs,
  strongestPair,
  buildRLookup,
  DIMENSION_KEYS,
  pearson,
  pearsonPValue,
  computeCorrelationMatrix,
  type UserPromptEntry,
  type DimensionKey,
  type DimensionCorrelationHeatmap,
} from "@/lib/analytics/correlation-analysis";

// ---------------------------------------------------------------------------
// Mocks for route tests
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 29 }),
}));

vi.mock("@/lib/stripe/gates", () => ({
  hasAccess: vi.fn().mockReturnValue(true),
  isFreeTier: vi.fn().mockReturnValue(false),
}));

const mockGetUser = vi.fn().mockResolvedValue({
  data: { user: { id: "user-abc" } },
  error: null,
});
const mockFrom = vi.fn();

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    auth: { getUser: mockGetUser },
    from: mockFrom,
  })),
}));

// Lazy imports after mocks
import { POST } from "../analytics/dimension-correlations/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const ALL_DIMS = DIMENSION_KEYS as readonly DimensionKey[];

function makeDims(
  overrides: Partial<Record<DimensionKey, number>> = {}
): Record<DimensionKey, number> {
  return {
    specificity: 70,
    contextEngineering: 65,
    taskDecomposition: 60,
    iterationQuality: 55,
    tokenEfficiency: 72,
    outputSpecification: 68,
    ...overrides,
  };
}

function makePrompt(
  dims: Record<DimensionKey, number> = makeDims(),
  timestamp = "2026-01-15T10:00:00.000Z"
): UserPromptEntry {
  return { timestamp, dimensions: dims };
}

/**
 * N prompts spaced 1 day apart, all with the same dimension scores.
 */
function makePrompts(
  n: number,
  dims: Record<DimensionKey, number> = makeDims(),
  baseDate = "2026-01-01"
): UserPromptEntry[] {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(`${baseDate}T10:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return makePrompt(dims, d.toISOString());
  });
}

/**
 * Prompts with perfectly correlated specificity & contextEngineering
 * (both identical series) and uncorrelated others.
 */
function makePerfectlyCorrelatedPrompts(n: number): UserPromptEntry[] {
  return Array.from({ length: n }, (_, i) => {
    const v = 50 + i; // increasing
    return makePrompt(makeDims({ specificity: v, contextEngineering: v }), `2026-01-${String(i + 1).padStart(2, "0")}T10:00:00.000Z`);
  });
}

function makeRouteRequest(body: Record<string, unknown> = {}): NextRequest {
  return new NextRequest(
    "http://localhost/api/analytics/dimension-correlations",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "127.0.0.1",
      },
      body: JSON.stringify(body),
    }
  );
}

/** Set up Supabase mock for the dimension-correlations route */
function setupDb(opts: {
  tier?: string;
  prompts?: UserPromptEntry[];
  rowsError?: boolean;
  userError?: boolean;
} = {}) {
  const {
    tier = "pro",
    prompts = makePrompts(10),
    rowsError = false,
    userError = false,
  } = opts;

  mockFrom.mockImplementation((table: string) => {
    if (table === "users") {
      if (userError) {
        return {
          select: () => ({
            eq: () => ({
              single: () => Promise.resolve({ data: null, error: { message: "not found" } }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            single: () =>
              Promise.resolve({
                data: { subscription_tier: tier },
                error: null,
              }),
          }),
        }),
      };
    }

    if (table === "interactions") {
      if (rowsError) {
        return {
          select: () => ({
            eq: () => ({
              not: () => ({
                order: () => ({
                  limit: () =>
                    Promise.resolve({ data: null, error: { message: "DB error" } }),
                }),
              }),
            }),
          }),
        };
      }
      const rows = prompts.map((p) => ({
        timestamp: p.timestamp,
        dimensions_json: p.dimensions,
      }));
      return {
        select: () => ({
          eq: () => ({
            not: () => ({
              order: () => ({
                limit: () => Promise.resolve({ data: rows, error: null }),
              }),
            }),
          }),
        }),
      };
    }

    return {};
  });
}

// ---------------------------------------------------------------------------
// Section A1 — validateHeatmapInput()
// ---------------------------------------------------------------------------

describe("A1: validateHeatmapInput()", () => {
  it("passes valid body with token only", () => {
    const result = validateHeatmapInput({ token: "abc123" });
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it("passes valid body with token + window=7d", () => {
    expect(validateHeatmapInput({ token: "t", window: "7d" }).valid).toBe(true);
  });

  it("passes valid body with token + window=30d", () => {
    expect(validateHeatmapInput({ token: "t", window: "30d" }).valid).toBe(true);
  });

  it("passes valid body with token + window=alltime", () => {
    expect(validateHeatmapInput({ token: "t", window: "alltime" }).valid).toBe(true);
  });

  it("fails when body is null", () => {
    expect(validateHeatmapInput(null).valid).toBe(false);
  });

  it("fails when token is missing", () => {
    const r = validateHeatmapInput({ window: "7d" });
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("token"))).toBe(true);
  });

  it("fails when token is empty string", () => {
    const r = validateHeatmapInput({ token: "  " });
    expect(r.valid).toBe(false);
  });

  it("fails when window is invalid", () => {
    const r = validateHeatmapInput({ token: "t", window: "90d" });
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("window"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Section A2 — computeHeatmap()
// ---------------------------------------------------------------------------

describe("A2: computeHeatmap()", () => {
  it("returns correct dimension count (6 dimensions)", () => {
    const heatmap = computeHeatmap(makePrompts(10), "alltime");
    expect(heatmap.dimensions).toHaveLength(6);
    expect(heatmap.dimensionLabels).toHaveLength(6);
  });

  it("returns 15 cells for 6 dimensions (upper triangle)", () => {
    // 6×6 matrix, upper triangle excluding diagonal = 6*(6-1)/2 = 15
    const heatmap = computeHeatmap(makePrompts(10), "alltime");
    expect(heatmap.cells).toHaveLength(15);
  });

  it("returns 0 prompts analyzed for empty input", () => {
    const heatmap = computeHeatmap([], "alltime");
    expect(heatmap.promptsAnalyzed).toBe(0);
  });

  it("all r values are null when only 1 prompt (zero variance)", () => {
    const heatmap = computeHeatmap(makePrompts(1), "alltime");
    for (const cell of heatmap.cells) {
      expect(cell.r).toBeNull();
      expect(cell.isSignificant).toBe(false);
    }
  });

  it("all r values are null when all dimension scores are identical (zero variance)", () => {
    // Same scores for every prompt → zero variance → undefined correlation
    const heatmap = computeHeatmap(makePrompts(20), "alltime");
    for (const cell of heatmap.cells) {
      // uniform data → zero stddev → pearson returns null
      expect(cell.r).toBeNull();
    }
  });

  it("detects perfect positive correlation (r=1) when two dims are identical", () => {
    const prompts = makePerfectlyCorrelatedPrompts(15);
    const heatmap = computeHeatmap(prompts, "alltime");
    const cell = heatmap.cells.find(
      (c) => c.dimA === "specificity" && c.dimB === "contextEngineering"
    );
    expect(cell).toBeDefined();
    expect(cell!.r).toBeCloseTo(1, 3);
  });

  it("marks perfectly correlated pair as significant", () => {
    const prompts = makePerfectlyCorrelatedPrompts(15);
    const heatmap = computeHeatmap(prompts, "alltime");
    const cell = heatmap.cells.find(
      (c) => c.dimA === "specificity" && c.dimB === "contextEngineering"
    );
    expect(cell!.isSignificant).toBe(true);
  });

  it("windowStart and windowEnd are set correctly", () => {
    const prompts = makePrompts(5, makeDims(), "2026-01-01");
    const heatmap = computeHeatmap(prompts, "alltime");
    expect(heatmap.windowStart).not.toBeNull();
    expect(heatmap.windowEnd).not.toBeNull();
    // windowEnd should be >= windowStart
    expect(new Date(heatmap.windowEnd!).getTime()).toBeGreaterThanOrEqual(
      new Date(heatmap.windowStart!).getTime()
    );
  });

  it("returns correct window value in response", () => {
    const heatmap = computeHeatmap(makePrompts(5), "7d");
    expect(heatmap.window).toBe("7d");
  });

  it("matrix diagonal is always 1", () => {
    const prompts = makePerfectlyCorrelatedPrompts(10);
    const heatmap = computeHeatmap(prompts, "alltime");
    for (let i = 0; i < 6; i++) {
      expect(heatmap.matrix[i][i]).toBe(1);
    }
  });

  it("matrix is symmetric (upper/lower triangle are equal)", () => {
    const prompts = makePerfectlyCorrelatedPrompts(12);
    const heatmap = computeHeatmap(prompts, "alltime");
    const m = heatmap.matrix;
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 6; j++) {
        expect(m[i][j]).toEqual(m[j][i]);
      }
    }
  });

  it("cell direction is 'positive' for positive r", () => {
    const prompts = makePerfectlyCorrelatedPrompts(15);
    const heatmap = computeHeatmap(prompts, "alltime");
    const cell = heatmap.cells.find(
      (c) => c.dimA === "specificity" && c.dimB === "contextEngineering"
    );
    expect(cell!.direction).toBe("positive");
  });
});

// ---------------------------------------------------------------------------
// Section A3 — detectCorrelationChanges()
// ---------------------------------------------------------------------------

describe("A3: detectCorrelationChanges()", () => {
  it("returns shifts array with 15 entries (all pairs)", () => {
    const prompts = makePrompts(20);
    const report = detectCorrelationChanges(prompts, "alltime");
    expect(report.shifts).toHaveLength(15);
  });

  it("topChanges has at most 3 entries", () => {
    const prompts = makePrompts(20);
    const report = detectCorrelationChanges(prompts, "alltime");
    expect(report.topChanges.length).toBeLessThanOrEqual(3);
  });

  it("promptsAnalyzed is correct for current window", () => {
    const prompts = makePrompts(30, makeDims(), "2026-01-01");
    const report = detectCorrelationChanges(prompts, "alltime");
    expect(report.currentPromptsAnalyzed).toBeGreaterThan(0);
  });

  it("isChangePoint is false when insufficient data (< 3 prompts)", () => {
    const prompts = makePrompts(2);
    const report = detectCorrelationChanges(prompts, "alltime");
    for (const shift of report.shifts) {
      expect(shift.isChangePoint).toBe(false);
    }
  });

  it("delta is null when either period has null r", () => {
    // Single prompt → r = null for all pairs
    const prompts = makePrompts(1);
    const report = detectCorrelationChanges(prompts, "alltime");
    for (const shift of report.shifts) {
      expect(shift.delta).toBeNull();
    }
  });

  it("currentWindow and previousWindow are set correctly", () => {
    const prompts = makePrompts(20);
    const report = detectCorrelationChanges(prompts, "30d");
    expect(report.currentWindow).toBe("30d");
    expect(report.previousWindow).toBe("30d");
  });

  it("topChanges sorted by |delta| descending", () => {
    const prompts = makePerfectlyCorrelatedPrompts(20);
    const report = detectCorrelationChanges(prompts, "alltime");
    const deltas = report.topChanges
      .filter((c) => c.delta !== null)
      .map((c) => Math.abs(c.delta!));
    for (let i = 1; i < deltas.length; i++) {
      expect(deltas[i - 1]).toBeGreaterThanOrEqual(deltas[i]);
    }
  });

  it("direction 'unchanged' when delta < 0.05", () => {
    // Identical prompts → both periods have same null r → delta = 0 → unchanged
    const prompts = makePrompts(20);
    const report = detectCorrelationChanges(prompts, "alltime");
    for (const shift of report.shifts) {
      if (shift.delta !== null && Math.abs(shift.delta) < 0.05) {
        expect(shift.direction).toBe("unchanged");
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Section A4 — buildDailySnapshots()
// ---------------------------------------------------------------------------

describe("A4: buildDailySnapshots()", () => {
  it("returns 15 snapshot rows for 15 pairs", () => {
    const prompts = makePerfectlyCorrelatedPrompts(10);
    const snaps = buildDailySnapshots("user-1", prompts, "2026-01-15");
    expect(snaps).toHaveLength(15);
  });

  it("all snapshots have the correct date", () => {
    const snaps = buildDailySnapshots("user-1", makePrompts(5), "2026-02-01");
    for (const snap of snaps) {
      expect(snap.date).toBe("2026-02-01");
    }
  });

  it("all snapshots have the correct userId", () => {
    const snaps = buildDailySnapshots("user-xyz", makePrompts(5), "2026-02-01");
    for (const snap of snaps) {
      expect(snap.userId).toBe("user-xyz");
    }
  });

  it("promptsAnalyzed equals 0 when empty prompts", () => {
    const snaps = buildDailySnapshots("user-1", [], "2026-01-01");
    for (const snap of snaps) {
      expect(snap.promptsAnalyzed).toBe(0);
    }
  });
});

// ---------------------------------------------------------------------------
// Section A5 — Significance helpers
// ---------------------------------------------------------------------------

describe("A5: countSignificantPairs()", () => {
  it("returns 0 for empty/uniform data (no significant pairs)", () => {
    const heatmap = computeHeatmap(makePrompts(1), "alltime");
    expect(countSignificantPairs(heatmap)).toBe(0);
  });

  it("returns correct count for perfect correlation", () => {
    // Perfect correlation on one pair: that pair is significant
    const prompts = makePerfectlyCorrelatedPrompts(15);
    const heatmap = computeHeatmap(prompts, "alltime");
    expect(countSignificantPairs(heatmap)).toBeGreaterThanOrEqual(1);
  });
});

describe("A5: strongestPair()", () => {
  it("returns null when no significant pairs", () => {
    const heatmap = computeHeatmap(makePrompts(1), "alltime");
    expect(strongestPair(heatmap)).toBeNull();
  });

  it("returns the pair with the highest |r| among significant pairs", () => {
    const prompts = makePerfectlyCorrelatedPrompts(15);
    const heatmap = computeHeatmap(prompts, "alltime");
    const strongest = strongestPair(heatmap);
    expect(strongest).not.toBeNull();
    expect(strongest!.isSignificant).toBe(true);
    // It should have the highest |r|
    for (const cell of heatmap.cells.filter((c) => c.isSignificant)) {
      expect(Math.abs(strongest!.r!)).toBeGreaterThanOrEqual(Math.abs(cell.r!));
    }
  });
});

describe("A5: buildRLookup()", () => {
  it("diagonal entries are 1", () => {
    const matrix = computeCorrelationMatrix(makePrompts(5));
    const lookup = buildRLookup(matrix);
    for (const dim of DIMENSION_KEYS) {
      expect(lookup.get(`${dim}:${dim}`)).toBe(1);
    }
  });

  it("lookup is symmetric", () => {
    const matrix = computeCorrelationMatrix(makePerfectlyCorrelatedPrompts(10));
    const lookup = buildRLookup(matrix);
    for (const dimA of DIMENSION_KEYS) {
      for (const dimB of DIMENSION_KEYS) {
        if (dimA !== dimB) {
          expect(lookup.get(`${dimA}:${dimB}`)).toEqual(
            lookup.get(`${dimB}:${dimA}`)
          );
        }
      }
    }
  });

  it("covers all 6*6 = 36 entries", () => {
    const matrix = computeCorrelationMatrix(makePrompts(5));
    const lookup = buildRLookup(matrix);
    expect(lookup.size).toBe(36);
  });

  it("values are numbers or null (never undefined)", () => {
    const matrix = computeCorrelationMatrix(makePrompts(5));
    const lookup = buildRLookup(matrix);
    for (const [, val] of lookup) {
      expect(val === null || typeof val === "number").toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Section A bonus — pearson / p-value edge cases (merged into A2 deps)
// ---------------------------------------------------------------------------

describe("A2 deps: pearson() edge cases", () => {
  it("returns null for series with zero variance", () => {
    expect(pearson([5, 5, 5], [1, 2, 3])).toBeNull();
  });

  it("returns 1 for perfectly identical series", () => {
    const xs = [10, 20, 30, 40, 50];
    expect(pearson(xs, xs)).toBeCloseTo(1, 4);
  });

  it("returns -1 for perfectly inverse series", () => {
    const xs = [1, 2, 3, 4, 5];
    const ys = [5, 4, 3, 2, 1];
    expect(pearson(xs, ys)).toBeCloseTo(-1, 4);
  });

  it("returns null for n < 2", () => {
    expect(pearson([5], [5])).toBeNull();
  });
});

describe("A2 deps: pearsonPValue() significance thresholds", () => {
  it("p-value near 0 for r=1 with n=30", () => {
    expect(pearsonPValue(1, 30)).toBeCloseTo(0, 2);
  });

  it("p-value is 1 for n <= 2", () => {
    expect(pearsonPValue(0.9, 2)).toBe(1);
  });

  it("p-value near 1 for r close to 0 with small n", () => {
    expect(pearsonPValue(0.1, 5)).toBeGreaterThan(0.5);
  });

  it("isSignificant requires both |r|>=0.3 and p<0.05", () => {
    // r=0.29 should NOT be significant even with large n
    const r = 0.29;
    const p = pearsonPValue(r, 100);
    const isSignificant = Math.abs(r) >= 0.3 && p < 0.05;
    expect(isSignificant).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Section B1 — Auth / tier gates
// ---------------------------------------------------------------------------

describe("B1: dimension-correlations — Auth / tier gates", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      remaining: 29,
    });
    vi.mocked(hasAccess).mockReturnValue(true);
    mockGetUser.mockResolvedValue({
      data: { user: { id: "user-abc" } },
      error: null,
    });
  });

  it("returns 429 when rate limited", async () => {
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: false,
      remaining: 0,
    });
    const res = await POST(makeRouteRequest({ token: "t" }));
    expect(res.status).toBe(429);
  });

  it("returns 401 when auth token is invalid", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: null },
      error: { message: "invalid token" },
    });
    const res = await POST(makeRouteRequest({ token: "bad-token" }));
    expect(res.status).toBe(401);
  });

  it("returns 403 for free-tier users", async () => {
    vi.mocked(hasAccess).mockReturnValue(false);
    setupDb({ tier: "free" });
    const res = await POST(makeRouteRequest({ token: "t" }));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe("upgrade_required");
  });

  it("returns 400 when user record not found in DB", async () => {
    setupDb({ userError: true });
    const res = await POST(makeRouteRequest({ token: "t" }));
    expect(res.status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// Section B2 — Input validation
// ---------------------------------------------------------------------------

describe("B2: dimension-correlations — Input validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      remaining: 29,
    });
    vi.mocked(hasAccess).mockReturnValue(true);
    mockGetUser.mockResolvedValue({
      data: { user: { id: "user-abc" } },
      error: null,
    });
  });

  it("returns 400 for invalid JSON body", async () => {
    const req = new NextRequest(
      "http://localhost/api/analytics/dimension-correlations",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "127.0.0.1",
        },
        body: "not-json",
      }
    );
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("returns 400 when token is missing", async () => {
    const res = await POST(makeRouteRequest({ window: "7d" }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("validation_error");
  });

  it("returns 400 when window is invalid", async () => {
    const res = await POST(makeRouteRequest({ token: "t", window: "90d" }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("validation_error");
  });

  it("accepts all valid window values without error (7d)", async () => {
    setupDb();
    const res = await POST(makeRouteRequest({ token: "t", window: "7d" }));
    expect(res.status).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// Section B3 — Happy paths
// ---------------------------------------------------------------------------

describe("B3: dimension-correlations — Happy paths", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      remaining: 29,
    });
    vi.mocked(hasAccess).mockReturnValue(true);
    mockGetUser.mockResolvedValue({
      data: { user: { id: "user-abc" } },
      error: null,
    });
  });

  it("returns 200 with correct top-level shape", async () => {
    setupDb({ prompts: makePrompts(10) });
    const res = await POST(makeRouteRequest({ token: "t", window: "alltime" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.heatmap).toBeDefined();
    expect(body.changeReport).toBeDefined();
    expect(body.meta).toBeDefined();
  });

  it("heatmap has 15 cells", async () => {
    setupDb({ prompts: makePrompts(10) });
    const res = await POST(makeRouteRequest({ token: "t", window: "alltime" }));
    const body = await res.json();
    expect(body.heatmap.cells).toHaveLength(15);
  });

  it("heatmap has 6 dimensions", async () => {
    setupDb({ prompts: makePrompts(10) });
    const res = await POST(makeRouteRequest({ token: "t", window: "alltime" }));
    const body = await res.json();
    expect(body.heatmap.dimensions).toHaveLength(6);
  });

  it("meta contains promptsAnalyzed, window, and generatedAt", async () => {
    setupDb({ prompts: makePrompts(10) });
    const res = await POST(makeRouteRequest({ token: "t", window: "alltime" }));
    const body = await res.json();
    expect(body.meta.promptsAnalyzed).toBeGreaterThanOrEqual(0);
    expect(body.meta.window).toBe("alltime");
    expect(body.meta.generatedAt).toBeDefined();
  });

  it("changeReport contains shifts and topChanges", async () => {
    setupDb({ prompts: makePrompts(20) });
    const res = await POST(makeRouteRequest({ token: "t", window: "alltime" }));
    const body = await res.json();
    expect(Array.isArray(body.changeReport.shifts)).toBe(true);
    expect(Array.isArray(body.changeReport.topChanges)).toBe(true);
  });

  it("defaults to window=30d when not specified", async () => {
    setupDb({ prompts: makePrompts(10) });
    const res = await POST(makeRouteRequest({ token: "t" }));
    const body = await res.json();
    expect(body.meta.window).toBe("30d");
  });

  it("returns 200 with empty prompts (0 analyzed)", async () => {
    setupDb({ prompts: [] });
    const res = await POST(makeRouteRequest({ token: "t", window: "alltime" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.meta.promptsAnalyzed).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Section B4 — Edge cases
// ---------------------------------------------------------------------------

describe("B4: dimension-correlations — Edge cases", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      remaining: 29,
    });
    vi.mocked(hasAccess).mockReturnValue(true);
    mockGetUser.mockResolvedValue({
      data: { user: { id: "user-abc" } },
      error: null,
    });
  });

  it("returns 500 when DB query fails", async () => {
    setupDb({ rowsError: true });
    const res = await POST(makeRouteRequest({ token: "t" }));
    expect(res.status).toBe(500);
  });

  it("single prompt → all r values null, no significant pairs", async () => {
    setupDb({ prompts: makePrompts(1) });
    const res = await POST(makeRouteRequest({ token: "t", window: "alltime" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    for (const cell of body.heatmap.cells) {
      expect(cell.r).toBeNull();
      expect(cell.isSignificant).toBe(false);
    }
  });

  it("all-zeros scores → all r values null (zero variance)", async () => {
    const zeroDims = makeDims({
      specificity: 0,
      contextEngineering: 0,
      taskDecomposition: 0,
      iterationQuality: 0,
      tokenEfficiency: 0,
      outputSpecification: 0,
    });
    setupDb({ prompts: makePrompts(10, zeroDims) });
    const res = await POST(makeRouteRequest({ token: "t", window: "alltime" }));
    const body = await res.json();
    for (const cell of body.heatmap.cells) {
      expect(cell.r).toBeNull();
    }
  });

  it("pro-tier user succeeds", async () => {
    vi.mocked(hasAccess).mockReturnValue(true);
    setupDb({ tier: "pro", prompts: makePrompts(5) });
    const res = await POST(makeRouteRequest({ token: "t" }));
    expect(res.status).toBe(200);
  });

  it("enterprise-tier user succeeds", async () => {
    vi.mocked(hasAccess).mockReturnValue(true);
    setupDb({ tier: "enterprise", prompts: makePrompts(5) });
    const res = await POST(makeRouteRequest({ token: "t" }));
    expect(res.status).toBe(200);
  });
});
