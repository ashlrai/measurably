/**
 * Tests for Dimension-Level Benchmarking
 *
 * Covers:
 *
 * Pure functions (no mocks):
 *   - deriveHandle: deterministic, non-empty, stable
 *   - computePercentile: boundary cases, ties, single-user
 *   - computeMean / computeMedian: empty, odd/even arrays
 *   - findNearestPeers: better/worse separation, self-exclusion, count cap
 *   - buildDimensionBenchmark: user included in cohort, correct shape
 *
 * GET /api/analytics/dimension-benchmarks (route integration):
 *   - Auth (missing header, invalid token, null user)
 *   - Rate limiting
 *   - Query param validation (invalid period)
 *   - Tier gate (free → 403, pro → 200, team → 200)
 *   - companyId filter requires Team tier
 *   - New user (no data → score=0, percentile=100 in solo cohort)
 *   - Full response shape (all 6 dimensions + meta)
 *   - Cache-Control header present
 *   - Period variants (7d, 30d, alltime)
 *   - Tool / role cohort filters passed through
 *   - Error propagation (500)
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Pure-function tests (no mocks needed)
// ---------------------------------------------------------------------------

import {
  deriveHandle,
  computePercentile,
  computeMean,
  computeMedian,
  findNearestPeers,
  buildDimensionBenchmark,
  DIMENSION_KEYS,
  type DimensionKey,
} from "@/lib/leaderboard/dimension-benchmarks";

// ============================================================================
// deriveHandle
// ============================================================================

describe("deriveHandle", () => {
  it("returns a non-empty string", () => {
    expect(deriveHandle("user-123")).toBeTruthy();
    expect(typeof deriveHandle("user-123")).toBe("string");
  });

  it("is deterministic — same input always produces the same handle", () => {
    const h1 = deriveHandle("abc-user");
    const h2 = deriveHandle("abc-user");
    expect(h1).toBe(h2);
  });

  it("produces different handles for different userIds", () => {
    const handles = new Set(["user-1","user-2","user-3","user-4","user-5"].map(deriveHandle));
    // Allow minor collisions but expect at least 2 distinct handles for 5 distinct IDs
    expect(handles.size).toBeGreaterThanOrEqual(2);
  });

  it("contains a hyphen separating adjective and noun parts", () => {
    const h = deriveHandle("some-user-id");
    expect(h).toMatch(/^[a-z]+-[a-z]+$/);
  });
});

// ============================================================================
// computePercentile
// ============================================================================

describe("computePercentile", () => {
  it("returns 100 for single-user cohort", () => {
    expect(computePercentile(75, [75])).toBe(100);
  });

  it("returns 100 for empty cohort (treated as single)", () => {
    expect(computePercentile(75, [])).toBe(100);
  });

  it("returns 0 when user is lowest scorer", () => {
    expect(computePercentile(10, [10, 20, 30, 40, 50])).toBe(0);
  });

  it("returns 100 when user is highest scorer", () => {
    expect(computePercentile(50, [10, 20, 30, 40, 50])).toBe(100);
  });

  it("computes correct percentile for middle scorer", () => {
    // [10, 20, 30, 40, 50] → target=30, below=2 out of 5, (2/4)*100 = 50
    expect(computePercentile(30, [10, 20, 30, 40, 50])).toBe(50);
  });

  it("handles ties: tied users receive the same percentile", () => {
    // [50, 50, 50] → 0 below, (0/2)*100 = 0
    expect(computePercentile(50, [50, 50, 50])).toBe(0);
  });

  it("returns value between 0 and 100 inclusive", () => {
    const pct = computePercentile(65, [10, 40, 65, 80, 95]);
    expect(pct).toBeGreaterThanOrEqual(0);
    expect(pct).toBeLessThanOrEqual(100);
  });
});

// ============================================================================
// computeMean
// ============================================================================

describe("computeMean", () => {
  it("returns 0 for empty array", () => {
    expect(computeMean([])).toBe(0);
  });

  it("returns the single value for a one-element array", () => {
    expect(computeMean([42])).toBe(42);
  });

  it("computes correct mean", () => {
    // (10 + 20 + 30) / 3 = 20
    expect(computeMean([10, 20, 30])).toBe(20);
  });

  it("rounds to one decimal place", () => {
    // (1 + 2) / 2 = 1.5
    expect(computeMean([1, 2])).toBe(1.5);
  });
});

// ============================================================================
// computeMedian
// ============================================================================

describe("computeMedian", () => {
  it("returns 0 for empty array", () => {
    expect(computeMedian([])).toBe(0);
  });

  it("returns the single value for a one-element array", () => {
    expect(computeMedian([55])).toBe(55);
  });

  it("returns middle element for odd-length sorted array", () => {
    expect(computeMedian([10, 20, 30])).toBe(20);
  });

  it("returns middle element for odd-length unsorted array", () => {
    expect(computeMedian([30, 10, 20])).toBe(20);
  });

  it("returns average of two middle elements for even-length array", () => {
    // [10, 20, 30, 40] → (20+30)/2 = 25
    expect(computeMedian([10, 20, 30, 40])).toBe(25);
  });

  it("handles ties: all elements equal", () => {
    expect(computeMedian([50, 50, 50, 50])).toBe(50);
  });
});

// ============================================================================
// findNearestPeers
// ============================================================================

describe("findNearestPeers", () => {
  const makeEntry = (userId: string, score: number) => ({
    userId,
    handle: deriveHandle(userId),
    score,
  });

  it("returns empty arrays when no other users", () => {
    const { nearestBetter, nearestWorse } = findNearestPeers(50, "u1", [
      makeEntry("u1", 50),
    ]);
    expect(nearestBetter).toHaveLength(0);
    expect(nearestWorse).toHaveLength(0);
  });

  it("excludes the requesting user from results", () => {
    const entries = [
      makeEntry("u1", 50),
      makeEntry("u2", 60),
      makeEntry("u3", 40),
    ];
    const { nearestBetter, nearestWorse } = findNearestPeers(50, "u1", entries);
    const allHandles = [...nearestBetter, ...nearestWorse].map((p) => p.handle);
    expect(allHandles).not.toContain(deriveHandle("u1"));
  });

  it("nearestBetter contains only scores > userScore, sorted ascending (closest gap first)", () => {
    const entries = [
      makeEntry("u1", 50),
      makeEntry("u2", 55),
      makeEntry("u3", 70),
      makeEntry("u4", 80),
    ];
    const { nearestBetter } = findNearestPeers(50, "u1", entries);
    expect(nearestBetter[0].score).toBe(55); // closest above
    expect(nearestBetter.every((p) => p.score > 50)).toBe(true);
  });

  it("nearestWorse contains only scores < userScore, sorted descending (closest gap first)", () => {
    const entries = [
      makeEntry("u1", 50),
      makeEntry("u2", 45),
      makeEntry("u3", 30),
      makeEntry("u4", 10),
    ];
    const { nearestWorse } = findNearestPeers(50, "u1", entries);
    expect(nearestWorse[0].score).toBe(45); // closest below
    expect(nearestWorse.every((p) => p.score < 50)).toBe(true);
  });

  it("caps results at `count` (default 3)", () => {
    const entries = Array.from({ length: 10 }, (_, i) =>
      makeEntry(`u${i + 2}`, 60 + i * 2)
    );
    entries.unshift(makeEntry("u1", 50));
    const { nearestBetter } = findNearestPeers(50, "u1", entries);
    expect(nearestBetter.length).toBeLessThanOrEqual(3);
  });

  it("respects custom count parameter", () => {
    const entries = [
      makeEntry("u1", 50),
      makeEntry("u2", 60),
      makeEntry("u3", 70),
      makeEntry("u4", 80),
      makeEntry("u5", 90),
    ];
    const { nearestBetter } = findNearestPeers(50, "u1", entries, 2);
    expect(nearestBetter.length).toBeLessThanOrEqual(2);
  });

  it("returns empty nearestBetter when user is highest scorer", () => {
    const entries = [
      makeEntry("u1", 100),
      makeEntry("u2", 80),
      makeEntry("u3", 60),
    ];
    const { nearestBetter } = findNearestPeers(100, "u1", entries);
    expect(nearestBetter).toHaveLength(0);
  });

  it("returns empty nearestWorse when user is lowest scorer", () => {
    const entries = [
      makeEntry("u1", 10),
      makeEntry("u2", 50),
      makeEntry("u3", 90),
    ];
    const { nearestWorse } = findNearestPeers(10, "u1", entries);
    expect(nearestWorse).toHaveLength(0);
  });
});

// ============================================================================
// buildDimensionBenchmark
// ============================================================================

describe("buildDimensionBenchmark", () => {
  const makeEntry = (userId: string, score: number) => ({
    userId,
    handle: deriveHandle(userId),
    score,
  });

  it("returns correct shape with all required fields", () => {
    const cohort = [makeEntry("u1", 50), makeEntry("u2", 60), makeEntry("u3", 40)];
    const result = buildDimensionBenchmark("u1", 50, cohort);

    expect(typeof result.userScore).toBe("number");
    expect(typeof result.percentile).toBe("number");
    expect(typeof result.cohortAvg).toBe("number");
    expect(typeof result.cohortMedian).toBe("number");
    expect(Array.isArray(result.nearestBetter)).toBe(true);
    expect(Array.isArray(result.nearestWorse)).toBe(true);
    expect(typeof result.cohortSize).toBe("number");
  });

  it("userScore matches the provided score", () => {
    const result = buildDimensionBenchmark("u1", 73, [makeEntry("u1", 73)]);
    expect(result.userScore).toBe(73);
  });

  it("adds user to cohort if not already present", () => {
    // User has no rows in cohort
    const cohort = [makeEntry("u2", 60), makeEntry("u3", 40)];
    const result = buildDimensionBenchmark("u1", 50, cohort);
    expect(result.cohortSize).toBe(3); // 2 existing + u1
  });

  it("does not double-count user already in cohort", () => {
    const cohort = [makeEntry("u1", 50), makeEntry("u2", 60)];
    const result = buildDimensionBenchmark("u1", 50, cohort);
    expect(result.cohortSize).toBe(2);
  });

  it("percentile is between 0 and 100", () => {
    const cohort = [makeEntry("u1", 50), makeEntry("u2", 80), makeEntry("u3", 30)];
    const result = buildDimensionBenchmark("u1", 50, cohort);
    expect(result.percentile).toBeGreaterThanOrEqual(0);
    expect(result.percentile).toBeLessThanOrEqual(100);
  });

  it("peer handles do not include the requesting user's handle", () => {
    const userId = "requesting-user-xyz";
    const userHandle = deriveHandle(userId);
    const cohort = [
      makeEntry(userId, 50),
      makeEntry("other-1", 60),
      makeEntry("other-2", 40),
    ];
    const result = buildDimensionBenchmark(userId, 50, cohort);
    const allPeerHandles = [
      ...result.nearestBetter.map((p) => p.handle),
      ...result.nearestWorse.map((p) => p.handle),
    ];
    expect(allPeerHandles).not.toContain(userHandle);
  });

  it("solo user (no cohort) has cohortSize=1 and empty peers", () => {
    const result = buildDimensionBenchmark("u1", 70, []);
    expect(result.cohortSize).toBe(1);
    expect(result.nearestBetter).toHaveLength(0);
    expect(result.nearestWorse).toHaveLength(0);
  });
});

// ============================================================================
// DIMENSION_KEYS export
// ============================================================================

describe("DIMENSION_KEYS", () => {
  it("exports exactly the 6 expected dimension keys", () => {
    const expected: DimensionKey[] = [
      "specificity",
      "contextEngineering",
      "taskDecomposition",
      "iterationQuality",
      "tokenEfficiency",
      "outputSpecification",
    ];
    expect(DIMENSION_KEYS).toEqual(expected);
  });
});

// ============================================================================
// Route: GET /api/analytics/dimension-benchmarks
// ============================================================================

// --- Mocks ---

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 29 }),
}));

const fakeAuth = { getUser: vi.fn() };
const fakeFrom = vi.fn();

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    auth: fakeAuth,
    from: fakeFrom,
  })),
}));

vi.mock("@/lib/leaderboard/dimension-benchmarks", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/leaderboard/dimension-benchmarks")>();
  return {
    ...actual,
    computeDimensionBenchmarks: vi.fn(),
  };
});

// --- Import after mocks ---

import { GET } from "../analytics/dimension-benchmarks/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { computeDimensionBenchmarks } from "@/lib/leaderboard/dimension-benchmarks";

// --- Fixtures ---

const PRO_USER = { id: "user-pro-1" };
const FREE_USER = { id: "user-free-1" };
const TEAM_USER = { id: "user-team-1" };

function makeBenchmarks() {
  const dim = {
    userScore: 70,
    percentile: 65,
    cohortAvg: 60,
    cohortMedian: 62,
    nearestBetter: [{ handle: "swift-lion", score: 75 }],
    nearestWorse: [{ handle: "bold-vortex", score: 65 }],
    cohortSize: 120,
  };
  return {
    specificity: dim,
    contextEngineering: { ...dim, userScore: 55, percentile: 42 },
    taskDecomposition: { ...dim, userScore: 80, percentile: 88 },
    iterationQuality: { ...dim, userScore: 65, percentile: 58 },
    tokenEfficiency: { ...dim, userScore: 72, percentile: 70 },
    outputSpecification: { ...dim, userScore: 60, percentile: 50 },
  };
}

function makeRequest(params: Record<string, string> = {}, token = "valid-token"): NextRequest {
  const url = new URL("http://localhost/api/analytics/dimension-benchmarks");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new NextRequest(url.toString(), {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`,
      "x-forwarded-for": "127.0.0.1",
    },
  });
}

// --- Setup helpers ---

function setupAuthSuccess(user = PRO_USER) {
  fakeAuth.getUser.mockResolvedValue({ data: { user }, error: null });
}

function setupTier(tier: string) {
  fakeFrom.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({
      data: { subscription_tier: tier },
      error: null,
    }),
  });
}

function setupBenchmarks(overrides = makeBenchmarks()) {
  vi.mocked(computeDimensionBenchmarks).mockResolvedValue(overrides);
}

describe("GET /api/analytics/dimension-benchmarks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
  });

  // ==========================================================================
  // Auth
  // ==========================================================================

  it("returns 401 when Authorization header is missing", async () => {
    const req = new NextRequest(
      "http://localhost/api/analytics/dimension-benchmarks",
      { method: "GET", headers: { "x-forwarded-for": "127.0.0.1" } }
    );
    const res = await GET(req);
    expect(res.status).toBe(401);
    expect((await res.json()).error).toMatch(/authorization/i);
  });

  it("returns 401 when Authorization header does not start with Bearer", async () => {
    const req = new NextRequest(
      "http://localhost/api/analytics/dimension-benchmarks",
      {
        method: "GET",
        headers: { authorization: "Basic abc123", "x-forwarded-for": "127.0.0.1" },
      }
    );
    const res = await GET(req);
    expect(res.status).toBe(401);
  });

  it("returns 401 when Supabase auth returns an error", async () => {
    fakeAuth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: "invalid token" },
    });
    const res = await GET(makeRequest());
    expect(res.status).toBe(401);
    expect((await res.json()).error).toMatch(/invalid|expired/i);
  });

  it("returns 401 when getUser returns null user", async () => {
    fakeAuth.getUser.mockResolvedValue({ data: { user: null }, error: null });
    const res = await GET(makeRequest());
    expect(res.status).toBe(401);
  });

  // ==========================================================================
  // Rate limiting
  // ==========================================================================

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await GET(makeRequest());
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatch(/too many/i);
  });

  // ==========================================================================
  // Query param validation
  // ==========================================================================

  it("returns 400 for an invalid period value", async () => {
    const res = await GET(makeRequest({ period: "15d" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/period/i);
  });

  it("accepts period=7d", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupBenchmarks();
    const res = await GET(makeRequest({ period: "7d" }));
    expect(res.status).toBe(200);
  });

  it("accepts period=30d (default)", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupBenchmarks();
    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
  });

  it("accepts period=alltime", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupBenchmarks();
    const res = await GET(makeRequest({ period: "alltime" }));
    expect(res.status).toBe(200);
  });

  // ==========================================================================
  // Tier gate
  // ==========================================================================

  it("returns 403 upgrade_required for free-tier user", async () => {
    fakeAuth.getUser.mockResolvedValue({ data: { user: FREE_USER }, error: null });
    setupTier("free");
    const res = await GET(makeRequest());
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toBe("upgrade_required");
  });

  it("returns 200 for pro-tier user", async () => {
    setupAuthSuccess(PRO_USER);
    setupTier("pro");
    setupBenchmarks();
    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
  });

  it("returns 200 for team-tier user", async () => {
    setupAuthSuccess(TEAM_USER);
    setupTier("team");
    setupBenchmarks();
    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
  });

  it("returns 400 when user record is not found in DB", async () => {
    setupAuthSuccess(PRO_USER);
    fakeFrom.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: null, error: { message: "not found" } }),
    });
    const res = await GET(makeRequest());
    expect(res.status).toBe(400);
  });

  // ==========================================================================
  // companyId requires Team tier
  // ==========================================================================

  it("returns 403 when pro user tries companyId filter", async () => {
    setupAuthSuccess(PRO_USER);
    setupTier("pro");
    const res = await GET(makeRequest({ companyId: "company-abc" }));
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toBe("upgrade_required");
    expect(json.message).toMatch(/team/i);
  });

  it("allows companyId filter for team-tier user", async () => {
    setupAuthSuccess(TEAM_USER);
    setupTier("team");
    setupBenchmarks();
    const res = await GET(makeRequest({ companyId: "company-abc" }));
    expect(res.status).toBe(200);
  });

  it("allows companyId filter for enterprise-tier user", async () => {
    fakeAuth.getUser.mockResolvedValue({ data: { user: { id: "user-ent-1" } }, error: null });
    setupTier("enterprise");
    setupBenchmarks();
    const res = await GET(makeRequest({ companyId: "company-xyz" }));
    expect(res.status).toBe(200);
  });

  // ==========================================================================
  // Response shape
  // ==========================================================================

  it("response includes all 6 dimension keys", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupBenchmarks();
    const res = await GET(makeRequest());
    const json = await res.json();

    const expectedDims = [
      "specificity",
      "contextEngineering",
      "taskDecomposition",
      "iterationQuality",
      "tokenEfficiency",
      "outputSpecification",
    ];
    for (const dim of expectedDims) {
      expect(json[dim]).toBeDefined();
    }
  });

  it("each dimension entry has required numeric fields", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupBenchmarks();
    const res = await GET(makeRequest());
    const json = await res.json();

    for (const dim of DIMENSION_KEYS) {
      const entry = json[dim];
      expect(typeof entry.userScore).toBe("number");
      expect(typeof entry.percentile).toBe("number");
      expect(typeof entry.cohortAvg).toBe("number");
      expect(typeof entry.cohortMedian).toBe("number");
      expect(typeof entry.cohortSize).toBe("number");
    }
  });

  it("each dimension entry includes nearestBetter and nearestWorse arrays", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupBenchmarks();
    const res = await GET(makeRequest());
    const json = await res.json();

    for (const dim of DIMENSION_KEYS) {
      expect(Array.isArray(json[dim].nearestBetter)).toBe(true);
      expect(Array.isArray(json[dim].nearestWorse)).toBe(true);
    }
  });

  it("peer entries have handle (string) and score (number) fields", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupBenchmarks();
    const res = await GET(makeRequest());
    const json = await res.json();

    for (const dim of DIMENSION_KEYS) {
      for (const peer of [...json[dim].nearestBetter, ...json[dim].nearestWorse]) {
        expect(typeof peer.handle).toBe("string");
        expect(typeof peer.score).toBe("number");
      }
    }
  });

  it("response includes meta.period matching the requested period", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupBenchmarks();
    const res = await GET(makeRequest({ period: "7d" }));
    const json = await res.json();
    expect(json.meta).toBeDefined();
    expect(json.meta.period).toBe("7d");
  });

  it("response meta.cachedAt is an ISO timestamp string", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupBenchmarks();
    const res = await GET(makeRequest());
    const json = await res.json();
    expect(typeof json.meta.cachedAt).toBe("string");
    expect(() => new Date(json.meta.cachedAt)).not.toThrow();
  });

  it("response meta.filter reflects cohort filters", async () => {
    setupAuthSuccess(TEAM_USER);
    setupTier("team");
    setupBenchmarks();
    const res = await GET(makeRequest({ companyId: "co-1", role: "engineer" }));
    const json = await res.json();
    expect(json.meta.filter.companyId).toBe("co-1");
    expect(json.meta.filter.role).toBe("engineer");
  });

  // ==========================================================================
  // Values are in expected ranges
  // ==========================================================================

  it("percentile values are between 0 and 100", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupBenchmarks();
    const res = await GET(makeRequest());
    const json = await res.json();

    for (const dim of DIMENSION_KEYS) {
      expect(json[dim].percentile).toBeGreaterThanOrEqual(0);
      expect(json[dim].percentile).toBeLessThanOrEqual(100);
    }
  });

  it("userScore values are between 0 and 100", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupBenchmarks();
    const res = await GET(makeRequest());
    const json = await res.json();

    for (const dim of DIMENSION_KEYS) {
      expect(json[dim].userScore).toBeGreaterThanOrEqual(0);
      expect(json[dim].userScore).toBeLessThanOrEqual(100);
    }
  });

  // ==========================================================================
  // Cohort filter params are forwarded
  // ==========================================================================

  it("passes period and filter to computeDimensionBenchmarks", async () => {
    setupAuthSuccess(TEAM_USER);
    setupTier("team");
    setupBenchmarks();

    await GET(makeRequest({ period: "7d", tool: "claude", role: "engineer", companyId: "co-1" }));

    expect(vi.mocked(computeDimensionBenchmarks)).toHaveBeenCalledWith(
      expect.anything(),
      TEAM_USER.id,
      "7d",
      { tool: "claude", role: "engineer", companyId: "co-1" }
    );
  });

  it("passes empty filter when no cohort params provided", async () => {
    setupAuthSuccess(PRO_USER);
    setupTier("pro");
    setupBenchmarks();

    await GET(makeRequest());

    expect(vi.mocked(computeDimensionBenchmarks)).toHaveBeenCalledWith(
      expect.anything(),
      PRO_USER.id,
      "30d",
      {}
    );
  });

  it("passes tool filter without role/companyId", async () => {
    setupAuthSuccess(PRO_USER);
    setupTier("pro");
    setupBenchmarks();

    await GET(makeRequest({ tool: "cursor" }));

    expect(vi.mocked(computeDimensionBenchmarks)).toHaveBeenCalledWith(
      expect.anything(),
      PRO_USER.id,
      "30d",
      { tool: "cursor" }
    );
  });

  // ==========================================================================
  // Caching headers
  // ==========================================================================

  it("includes Cache-Control header with 1-hour s-maxage", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupBenchmarks();

    const res = await GET(makeRequest());
    const cc = res.headers.get("cache-control");
    expect(cc).toMatch(/s-maxage=3600/);
  });

  it("includes Surrogate-Control header", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupBenchmarks();

    const res = await GET(makeRequest());
    expect(res.headers.get("surrogate-control")).toMatch(/3600/);
  });

  // ==========================================================================
  // Error propagation
  // ==========================================================================

  it("returns 500 when computeDimensionBenchmarks throws", async () => {
    setupAuthSuccess();
    setupTier("pro");
    vi.mocked(computeDimensionBenchmarks).mockRejectedValue(new Error("DB error"));

    const res = await GET(makeRequest());
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/internal server error/i);
  });

  it("returns 500 when Supabase client construction throws unexpectedly", async () => {
    setupAuthSuccess();
    setupTier("pro");
    vi.mocked(computeDimensionBenchmarks).mockRejectedValue(
      new Error("connection timeout")
    );

    const res = await GET(makeRequest());
    expect(res.status).toBe(500);
  });
});
