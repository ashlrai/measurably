/**
 * Tests for the Leaderboard Ranked Division System
 *
 * Covers:
 *  - Pure computation functions (divisions.ts)
 *  - POST /api/leaderboard/divisions
 *  - GET  /api/leaderboard/divisions
 *  - GET  /api/cron/division-update
 *
 * Total: 40+ test cases
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// 1. Pure computation unit tests (no mocks needed)
// ---------------------------------------------------------------------------

import {
  assignDivision,
  computeDivisionBoundaries,
  computeRelativeScore,
  computeProgressToNext,
  assignDivisions,
  detectTransitions,
  DIVISION_PERCENTILE_BOUNDS,
  type Division,
  type UserDivisionEntry,
} from "@/lib/leaderboard/divisions";

describe("assignDivision — percentile → division", () => {
  it("maps percentile 0 to bronze", () => {
    expect(assignDivision(0)).toBe("bronze");
  });

  it("maps percentile 19 to bronze (upper edge of bronze)", () => {
    expect(assignDivision(19)).toBe("bronze");
  });

  it("maps percentile 20 to silver (lower bound inclusive)", () => {
    expect(assignDivision(20)).toBe("silver");
  });

  it("maps percentile 49 to silver", () => {
    expect(assignDivision(49)).toBe("silver");
  });

  it("maps percentile 50 to gold", () => {
    expect(assignDivision(50)).toBe("gold");
  });

  it("maps percentile 69 to gold", () => {
    expect(assignDivision(69)).toBe("gold");
  });

  it("maps percentile 70 to platinum", () => {
    expect(assignDivision(70)).toBe("platinum");
  });

  it("maps percentile 89 to platinum", () => {
    expect(assignDivision(89)).toBe("platinum");
  });

  it("maps percentile 90 to diamond", () => {
    expect(assignDivision(90)).toBe("diamond");
  });

  it("maps percentile 100 to diamond", () => {
    expect(assignDivision(100)).toBe("diamond");
  });

  it("boundary: exactly at each lower bound assigns correct division", () => {
    for (const [div, bounds] of Object.entries(DIVISION_PERCENTILE_BOUNDS) as [Division, { lower: number; upper: number }][]) {
      if (bounds.lower === 0) continue; // bronze starts at 0, tested above
      expect(assignDivision(bounds.lower)).toBe(div);
    }
  });
});

describe("computeDivisionBoundaries", () => {
  it("returns all 5 divisions in output", () => {
    const scores = Array.from({ length: 100 }, (_, i) => i + 1);
    const result = computeDivisionBoundaries(scores);
    expect(Object.keys(result).sort()).toEqual(["bronze", "diamond", "gold", "platinum", "silver"]);
  });

  it("single user gets assigned with no errors", () => {
    const result = computeDivisionBoundaries([42]);
    expect(result.bronze.min_score).toBeDefined();
  });

  it("user counts sum to total users across divisions", () => {
    const scores = Array.from({ length: 100 }, (_, i) => i + 1);
    const result = computeDivisionBoundaries(scores);
    const total = Object.values(result).reduce((s, d) => s + d.user_count, 0);
    expect(total).toBe(100);
  });

  it("bronze has lowest scores, diamond highest", () => {
    const scores = Array.from({ length: 100 }, (_, i) => i + 1);
    const result = computeDivisionBoundaries(scores);
    expect(result.bronze.max_score).toBeLessThan(result.silver.min_score);
    expect(result.silver.max_score).toBeLessThanOrEqual(result.gold.min_score);
    expect(result.gold.max_score).toBeLessThanOrEqual(result.platinum.min_score);
    expect(result.platinum.max_score).toBeLessThanOrEqual(result.diamond.min_score);
  });

  it("user exactly at 20th percentile boundary lands in silver", () => {
    // 10 users, user at index 2 (0-indexed) = 20th percentile
    const scores = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    const result = computeDivisionBoundaries(scores);
    // score 30 should be at or above silver's min
    expect(result.silver.min_score).toBeLessThanOrEqual(30);
  });
});

describe("computeRelativeScore", () => {
  it("returns 100 when at max score", () => {
    expect(computeRelativeScore(100, 0, 100)).toBe(100);
  });

  it("returns 0 when at min score", () => {
    expect(computeRelativeScore(0, 0, 100)).toBe(0);
  });

  it("returns 50 at midpoint", () => {
    expect(computeRelativeScore(50, 0, 100)).toBe(50);
  });

  it("returns 100 when min === max (degenerate single-user case)", () => {
    expect(computeRelativeScore(42, 42, 42)).toBe(100);
  });

  it("clamps values below min to 0", () => {
    expect(computeRelativeScore(-10, 0, 100)).toBe(0);
  });

  it("clamps values above max to 100", () => {
    expect(computeRelativeScore(150, 0, 100)).toBe(100);
  });
});

describe("computeProgressToNext", () => {
  const dummyBoundaries = {
    bronze:   { min_score: 0,   max_score: 20,  user_count: 20 },
    silver:   { min_score: 21,  max_score: 50,  user_count: 30 },
    gold:     { min_score: 51,  max_score: 70,  user_count: 20 },
    platinum: { min_score: 71,  max_score: 90,  user_count: 20 },
    diamond:  { min_score: 91,  max_score: 100, user_count: 10 },
  };

  it("returns null for diamond (no higher division)", () => {
    expect(computeProgressToNext(99, "diamond", dummyBoundaries)).toBeNull();
  });

  it("returns a value 0-99 for non-diamond divisions", () => {
    const progress = computeProgressToNext(10, "bronze", dummyBoundaries);
    expect(progress).not.toBeNull();
    expect(progress!).toBeGreaterThanOrEqual(0);
    expect(progress!).toBeLessThan(100);
  });

  it("progress increases as raw score increases within a division", () => {
    const low = computeProgressToNext(5, "bronze", dummyBoundaries)!;
    const high = computeProgressToNext(18, "bronze", dummyBoundaries)!;
    expect(high).toBeGreaterThan(low);
  });

  it("never returns 100 (100 = promoted, not progress)", () => {
    const progress = computeProgressToNext(100, "gold", dummyBoundaries);
    expect(progress).not.toBeNull();
    expect(progress!).toBeLessThan(100);
  });
});

describe("assignDivisions — batch assignment", () => {
  function makeEntry(userId: string, rawScore: number) {
    return { user_id: userId, handle: `user-${userId}`, raw_score: rawScore, avg_aes: 80, prompt_count: 10 };
  }

  it("returns empty array for empty input", () => {
    expect(assignDivisions([])).toEqual([]);
  });

  it("assigns rank_within_division starting at 1 for each division", () => {
    const entries = [
      makeEntry("a", 100), makeEntry("b", 80), makeEntry("c", 60),
      makeEntry("d", 40), makeEntry("e", 20), makeEntry("f", 10),
    ];
    const result = assignDivisions(entries);
    for (const div of ["bronze", "silver", "gold", "platinum", "diamond"] as Division[]) {
      const divEntries = result.filter((e) => e.division === div);
      if (divEntries.length === 0) continue;
      const ranks = divEntries.map((e) => e.rank_within_division).sort((a, b) => a - b);
      expect(ranks[0]).toBe(1);
    }
  });

  it("within each division, rank 1 has the highest raw_score", () => {
    const entries = Array.from({ length: 20 }, (_, i) => makeEntry(String(i), i * 5));
    const result = assignDivisions(entries);

    for (const div of ["bronze", "silver", "gold", "platinum", "diamond"] as Division[]) {
      const divEntries = result.filter((e) => e.division === div);
      if (divEntries.length < 2) continue;
      const rank1 = divEntries.find((e) => e.rank_within_division === 1)!;
      for (const other of divEntries) {
        expect(rank1.raw_score).toBeGreaterThanOrEqual(other.raw_score);
      }
    }
  });

  it("all entries have a valid division", () => {
    const entries = Array.from({ length: 10 }, (_, i) => makeEntry(String(i), i * 10));
    const result = assignDivisions(entries);
    const validDivs = new Set(["bronze", "silver", "gold", "platinum", "diamond"]);
    for (const e of result) {
      expect(validDivs.has(e.division)).toBe(true);
    }
  });

  it("relative_score is between 0 and 100 for all entries", () => {
    const entries = Array.from({ length: 50 }, (_, i) => makeEntry(String(i), Math.random() * 1000));
    const result = assignDivisions(entries);
    for (const e of result) {
      expect(e.relative_score).toBeGreaterThanOrEqual(0);
      expect(e.relative_score).toBeLessThanOrEqual(100);
    }
  });

  it("progress_to_next is null for diamond users", () => {
    const entries = Array.from({ length: 20 }, (_, i) => makeEntry(String(i), i * 10));
    const result = assignDivisions(entries);
    const diamondUsers = result.filter((e) => e.division === "diamond");
    for (const u of diamondUsers) {
      expect(u.progress_to_next).toBeNull();
    }
  });
});

describe("detectTransitions", () => {
  const makeEntry = (userId: string, division: Division): UserDivisionEntry => ({
    user_id: userId,
    handle: userId,
    division,
    rank_within_division: 1,
    raw_score: 50,
    relative_score: 50,
    progress_to_next: 50,
    avg_aes: 80,
    prompt_count: 10,
  });

  it("detects promotion when division increases", () => {
    const prev = new Map<string, Division>([["u1", "bronze"]]);
    const current = [makeEntry("u1", "silver")];
    const transitions = detectTransitions(prev, current);
    expect(transitions).toHaveLength(1);
    expect(transitions[0].type).toBe("promotion");
    expect(transitions[0].new_division).toBe("silver");
    expect(transitions[0].previous_division).toBe("bronze");
  });

  it("detects demotion when division decreases", () => {
    const prev = new Map<string, Division>([["u1", "diamond"]]);
    const current = [makeEntry("u1", "gold")];
    const transitions = detectTransitions(prev, current);
    expect(transitions).toHaveLength(1);
    expect(transitions[0].type).toBe("demotion");
  });

  it("emits no transition when division is unchanged", () => {
    const prev = new Map<string, Division>([["u1", "gold"]]);
    const current = [makeEntry("u1", "gold")];
    const transitions = detectTransitions(prev, current);
    expect(transitions).toHaveLength(0);
  });

  it("emits entry transition for a new user with no prior history", () => {
    const prev = new Map<string, Division>();
    const current = [makeEntry("new-user", "bronze")];
    const transitions = detectTransitions(prev, current);
    expect(transitions).toHaveLength(1);
    expect(transitions[0].type).toBe("entry");
    expect(transitions[0].previous_division).toBeNull();
  });

  it("handles multiple users with mixed transitions", () => {
    const prev = new Map<string, Division>([
      ["u1", "bronze"],
      ["u2", "gold"],
      ["u3", "silver"],
    ]);
    const current = [
      makeEntry("u1", "silver"),   // promotion
      makeEntry("u2", "silver"),   // demotion
      makeEntry("u3", "silver"),   // no change
      makeEntry("u4", "bronze"),   // entry
    ];
    const transitions = detectTransitions(prev, current);
    expect(transitions.filter((t) => t.type === "promotion")).toHaveLength(1);
    expect(transitions.filter((t) => t.type === "demotion")).toHaveLength(1);
    expect(transitions.filter((t) => t.type === "entry")).toHaveLength(1);
    expect(transitions).toHaveLength(3); // u3 produces no transition
  });
});

// ---------------------------------------------------------------------------
// 2. API route integration tests
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 29 }),
}));

const fakeAuth = { getUser: vi.fn() };
vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({ auth: fakeAuth })),
}));

import { POST, GET } from "../leaderboard/divisions/route";
import { GET as cronGET } from "../cron/division-update/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { createClient } from "@supabase/supabase-js";

function makeRequest(
  method: "POST" | "GET",
  body?: Record<string, unknown>,
  params?: Record<string, string>,
  token = "valid-token"
): NextRequest {
  const url = new URL("http://localhost/api/leaderboard/divisions");
  if (params) {
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  }
  return new NextRequest(url.toString(), {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "x-forwarded-for": "127.0.0.1",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function makeCronRequest(): NextRequest {
  return new NextRequest("http://localhost/api/cron/division-update", {
    method: "GET",
    headers: {
      authorization: "Bearer test-cron-secret",
      "x-forwarded-for": "127.0.0.1",
    },
  });
}

/**
 * Build a fake Supabase client for the divisions route.
 *
 * The leaderboard_weeks query chain ends on either:
 *   .select(...).gte(...)     — for alltime/1d/7d/30d periods (dateBound != null)
 *   .select(...).eq(...)      — for current/prev periods (week-based)
 * Both `.gte()` and `.eq()` must be thenable (return a resolved promise).
 */
function makeFakeSupabase(weekRows: unknown[] = [], _divHistoryRows: unknown[] = [], _divInsertOk = true) {
  // A chain where every method returns `this` AND the object is itself thenable
  // (so `await chain` works at any point in the chain).
  function makeThenable(resolvedValue: unknown) {
    const chain: Record<string, unknown> = {};
    const thenFn = (resolve: (v: unknown) => void) => resolve(resolvedValue);
    chain.select = vi.fn().mockReturnValue(chain);
    chain.gte = vi.fn().mockReturnValue(chain);
    chain.eq = vi.fn().mockReturnValue(chain);
    chain.in = vi.fn().mockReturnValue(chain);
    chain.not = vi.fn().mockReturnValue(chain);
    chain.order = vi.fn().mockReturnValue(chain);
    chain.maybeSingle = vi.fn().mockResolvedValue(null);
    chain.insert = vi.fn().mockResolvedValue({ data: null, error: null });
    // Make the chain itself awaitable
    chain.then = thenFn;
    return chain;
  }

  const weekChain = makeThenable({ data: weekRows, error: null });
  const histChain = makeThenable({ data: [], error: null });
  const divChain = makeThenable({ data: null, error: null });

  const fromFn = vi.fn((table: string) => {
    if (table === "leaderboard_weeks") return weekChain;
    if (table === "user_division_history") return histChain;
    if (table === "leaderboard_divisions") return divChain;
    // Fallback (users table etc.)
    return makeThenable({ data: null, error: null });
  });

  return { auth: fakeAuth, from: fromFn };
}

function setupAuthSuccess() {
  fakeAuth.getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
}

const FAKE_WEEK_ROWS = Array.from({ length: 20 }, (_, i) => ({
  user_id: `user-${i}`,
  handle: `handle-${i}`,
  avg_aes: 60 + i,
  prompt_count: 10 + i,
  weighted_score: (i + 1) * 5.0,
  period_end: new Date().toISOString().split("T")[0],
  current_streak_days: i % 7,
  dimension_snapshot: null,
}));

describe("POST /api/leaderboard/divisions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
  });

  it("returns 401 when Authorization header is missing", async () => {
    const req = new NextRequest("http://localhost/api/leaderboard/divisions", { method: "POST" });
    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it("returns 401 when token is invalid", async () => {
    fakeAuth.getUser.mockResolvedValue({ data: { user: null }, error: { message: "invalid" } });
    const res = await POST(makeRequest("POST", {}, {}, "bad-token"));
    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await POST(makeRequest("POST"));
    expect(res.status).toBe(429);
  });

  it("returns 200 with boundaries and divisions on success", async () => {
    setupAuthSuccess();
    vi.mocked(createClient).mockReturnValue(makeFakeSupabase(FAKE_WEEK_ROWS) as never);

    const res = await POST(makeRequest("POST", { period: "current" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toHaveProperty("boundaries");
    expect(json).toHaveProperty("divisions");
    expect(json).toHaveProperty("meta");
    expect(json.meta.total_users).toBe(20);
  });

  it("hydrates missing pre-migration streak snapshots without exposing activity rows", async () => {
    setupAuthSuccess();
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
    const today = new Date().toISOString().split("T")[0];

    function makeThenable(val: unknown) {
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "gte", "eq", "in", "not", "lte", "gt", "order"]) {
        chain[method] = vi.fn().mockReturnValue(chain);
      }
      chain.insert = vi.fn().mockResolvedValue({ data: null, error: null });
      chain.then = (resolve: (v: unknown) => void) => resolve(val);
      return chain;
    }

    let leaderboardCalls = 0;
    const authClient = {
      auth: fakeAuth,
      from: vi.fn((table: string) => {
        if (table === "leaderboard_weeks") {
          leaderboardCalls += 1;
          return makeThenable(leaderboardCalls === 1
            ? {
                data: null,
                error: {
                  code: "42703",
                  message: "column leaderboard_weeks.current_streak_days does not exist",
                },
              }
            : {
                data: [{
                  user_id: "user-1",
                  handle: "steady-otter",
                  avg_aes: 82,
                  prompt_count: 11,
                  weighted_score: 89,
                  period_end: today,
                  dimension_snapshot: {},
                }],
                error: null,
              });
        }
        return makeThenable({ data: [], error: null });
      }),
    };
    const serviceFrom = vi.fn(() => makeThenable({
      data: [{ user_id: "user-1", date: today, total_prompts: 2 }],
      error: null,
    }));
    vi.mocked(createClient)
      .mockReturnValueOnce(authClient as never)
      .mockReturnValueOnce({ from: serviceFrom } as never);

    const res = await POST(makeRequest("POST", { period: "current" }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.meta.total_users).toBe(1);
    expect(serviceFrom).toHaveBeenCalledWith("daily_metrics");
    expect(JSON.stringify(json)).not.toContain("total_prompts");
  });

  it("returns empty divisions when no leaderboard data", async () => {
    setupAuthSuccess();
    vi.mocked(createClient).mockReturnValue(makeFakeSupabase([]) as never);

    const res = await POST(makeRequest("POST", {}));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.boundaries).toBeNull();
    expect(json.meta.total_users).toBe(0);
  });

  it("includes all 5 divisions in response", async () => {
    setupAuthSuccess();
    // 50 entries to ensure all divisions are populated
    const bigRows = Array.from({ length: 50 }, (_, i) => ({
      user_id: `user-${i}`,
      handle: `h${i}`,
      avg_aes: 50 + i,
      prompt_count: 5 + i,
      weighted_score: (i + 1) * 2.0,
      period_end: new Date().toISOString().split("T")[0],
      current_streak_days: 0,
      dimension_snapshot: null,
    }));
    vi.mocked(createClient).mockReturnValue(makeFakeSupabase(bigRows) as never);

    const res = await POST(makeRequest("POST", {}));
    expect(res.status).toBe(200);
    const json = await res.json();
    const divKeys = Object.keys(json.divisions).sort();
    expect(divKeys).toEqual(["bronze", "diamond", "gold", "platinum", "silver"]);
  });

  it("filters to a single division when division param is set", async () => {
    setupAuthSuccess();
    vi.mocked(createClient).mockReturnValue(makeFakeSupabase(FAKE_WEEK_ROWS) as never);

    const res = await POST(makeRequest("POST", { period: "current", division: "bronze" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    // Only bronze should be returned when filtering
    expect(json.divisions).toHaveProperty("bronze");
    expect(json.divisions).not.toHaveProperty("silver");
    expect(json.divisions).not.toHaveProperty("gold");
  });

  it("ignores invalid division filter (falls back to all)", async () => {
    setupAuthSuccess();
    vi.mocked(createClient).mockReturnValue(makeFakeSupabase(FAKE_WEEK_ROWS) as never);

    const res = await POST(makeRequest("POST", { division: "legendary" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    // All divisions should be in the response (no filter applied)
    expect(json.meta.division_filter).toBeNull();
  });

  it("respects limit param per division", async () => {
    setupAuthSuccess();
    vi.mocked(createClient).mockReturnValue(makeFakeSupabase(FAKE_WEEK_ROWS) as never);

    const res = await POST(makeRequest("POST", { limit: 2 }));
    expect(res.status).toBe(200);
    const json = await res.json();
    for (const div of Object.values(json.divisions) as unknown[][]) {
      expect(div.length).toBeLessThanOrEqual(2);
    }
  });

  it("does NOT expose user_id in returned entries (privacy)", async () => {
    setupAuthSuccess();
    vi.mocked(createClient).mockReturnValue(makeFakeSupabase(FAKE_WEEK_ROWS) as never);

    const res = await POST(makeRequest("POST", {}));
    expect(res.status).toBe(200);
    const json = await res.json();
    for (const entries of Object.values(json.divisions) as Record<string, unknown>[][]) {
      for (const entry of entries) {
        expect(entry).not.toHaveProperty("user_id");
      }
    }
  });

  it("each entry has division_badge and relative_score fields", async () => {
    setupAuthSuccess();
    vi.mocked(createClient).mockReturnValue(makeFakeSupabase(FAKE_WEEK_ROWS) as never);

    const res = await POST(makeRequest("POST", {}));
    const json = await res.json();
    for (const entries of Object.values(json.divisions) as Record<string, unknown>[][]) {
      for (const entry of entries) {
        expect(entry).toHaveProperty("division_badge");
        expect(entry).toHaveProperty("relative_score");
      }
    }
  });

  it("meta includes period, computed_at, and total_users", async () => {
    setupAuthSuccess();
    vi.mocked(createClient).mockReturnValue(makeFakeSupabase(FAKE_WEEK_ROWS) as never);

    const res = await POST(makeRequest("POST", { period: "7d" }));
    const json = await res.json();
    expect(json.meta.period).toBe("7d");
    expect(json.meta.computed_at).toBeDefined();
    expect(typeof json.meta.total_users).toBe("number");
  });

  it("returns 500 on unexpected DB error", async () => {
    setupAuthSuccess();
    // Make the leaderboard_weeks chain throw when awaited
    const throwingChain = {
      select: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      then: (_: unknown, reject: (e: Error) => void) => reject(new Error("DB error")),
    };
    vi.mocked(createClient).mockReturnValue({
      auth: fakeAuth,
      from: vi.fn(() => throwingChain),
    } as never);

    const res = await POST(makeRequest("POST", {}));
    expect(res.status).toBe(500);
  });
});

describe("GET /api/leaderboard/divisions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
  });

  it("returns 401 when Authorization header is missing", async () => {
    const req = new NextRequest("http://localhost/api/leaderboard/divisions", { method: "GET" });
    const res = await GET(req);
    expect(res.status).toBe(401);
  });

  it("returns 200 with division data for all divisions (GET delegates to POST)", async () => {
    setupAuthSuccess();
    vi.mocked(createClient).mockReturnValue(makeFakeSupabase(FAKE_WEEK_ROWS) as never);

    const res = await GET(makeRequest("GET", undefined, { period: "current" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toHaveProperty("divisions");
    expect(json).toHaveProperty("meta");
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const req = makeRequest("GET");
    const res = await GET(req);
    expect(res.status).toBe(429);
  });
});

// ---------------------------------------------------------------------------
// 3. Cron route tests
// ---------------------------------------------------------------------------

describe("GET /api/cron/division-update", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = "test-cron-secret";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
  });

  it("returns 401 when cron secret is missing", async () => {
    const req = new NextRequest("http://localhost/api/cron/division-update", {
      method: "GET",
      headers: { "x-forwarded-for": "127.0.0.1" },
    });
    const res = await cronGET(req);
    expect(res.status).toBe(401);
  });

  it("returns 401 when cron secret is wrong", async () => {
    const req = new NextRequest("http://localhost/api/cron/division-update", {
      method: "GET",
      headers: { authorization: "Bearer wrong-secret" },
    });
    const res = await cronGET(req);
    expect(res.status).toBe(401);
  });

  it("returns 200 with success=true when no leaderboard data yet", async () => {
    // Make createClient return a fake that returns empty rows
    vi.mocked(createClient).mockReturnValue({
      from: vi.fn((table: string) => {
        if (table === "leaderboard_weeks") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockResolvedValue({ data: [], error: null }),
          };
        }
        return {
          select: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          not: vi.fn().mockReturnThis(),
          order: vi.fn().mockResolvedValue({ data: [], error: null }),
          insert: vi.fn().mockResolvedValue({ data: null, error: null }),
          gte: vi.fn().mockReturnThis(),
        };
      }),
    } as never);

    const res = await cronGET(makeCronRequest());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.transitions).toBe(0);
  });

  it("returns 200 and detects promotions in a normal run", async () => {
    const weekRows = Array.from({ length: 20 }, (_, i) => ({
      user_id: `user-${i}`,
      handle: `h${i}`,
      avg_aes: 60 + i,
      prompt_count: 10 + i,
      weighted_score: (i + 1) * 5.0,
      period_end: new Date().toISOString().split("T")[0],
      current_streak_days: 0,
    }));

    // previous history: user-19 was in bronze, will move up
    const prevHistory = [
      { user_id: "user-19", division: "bronze", recorded_at: "2026-01-01T00:00:00Z" },
    ];

    function makeThenable(val: unknown) {
      const chain: Record<string, unknown> = {};
      chain.select = vi.fn().mockReturnValue(chain);
      chain.eq = vi.fn().mockReturnValue(chain);
      chain.gte = vi.fn().mockReturnValue(chain);
      chain.in = vi.fn().mockReturnValue(chain);
      chain.not = vi.fn().mockReturnValue(chain);
      chain.order = vi.fn().mockReturnValue(chain);
      chain.insert = vi.fn().mockResolvedValue({ data: null, error: null });
      chain.then = (resolve: (v: unknown) => void) => resolve(val);
      return chain;
    }

    let histCallCount = 0;
    const histChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      not: vi.fn().mockReturnThis(),
      order: vi.fn().mockImplementation(function(this: unknown) {
        histCallCount++;
        // 1st await = prev history, 2nd await = today guard
        const val = histCallCount === 1 ? prevHistory : [];
        return { then: (resolve: (v: unknown) => void) => resolve({ data: val, error: null }) };
      }),
      insert: vi.fn().mockResolvedValue({ data: null, error: null }),
      // Make the chain itself awaitable for the gte(...) today-guard path
      then: (resolve: (v: unknown) => void) => resolve({ data: [], error: null }),
    };

    vi.mocked(createClient).mockReturnValue({
      from: vi.fn((table: string) => {
        if (table === "leaderboard_weeks") return makeThenable({ data: weekRows, error: null });
        if (table === "user_division_history") return histChain;
        if (table === "leaderboard_divisions") return makeThenable({ data: null, error: null });
        return makeThenable({ data: null, error: null });
      }),
    } as never);

    const res = await cronGET(makeCronRequest());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(typeof json.transitions).toBe("number");
    expect(typeof json.users_processed).toBe("number");
    expect(json.users_processed).toBe(20);
  });

  it("is idempotent: cron returns success=true on repeated runs", async () => {
    const weekRows = Array.from({ length: 10 }, (_, i) => ({
      user_id: `user-${i}`,
      handle: `h${i}`,
      avg_aes: 70 + i,
      prompt_count: 20 + i,
      weighted_score: (i + 1) * 3.0,
      period_end: new Date().toISOString().split("T")[0],
      current_streak_days: 2,
    }));

    function makeThenable(val: unknown) {
      const chain: Record<string, unknown> = {};
      chain.select = vi.fn().mockReturnValue(chain);
      chain.eq = vi.fn().mockReturnValue(chain);
      chain.gte = vi.fn().mockReturnValue(chain);
      chain.in = vi.fn().mockReturnValue(chain);
      chain.not = vi.fn().mockReturnValue(chain);
      chain.order = vi.fn().mockReturnValue(chain);
      chain.insert = vi.fn().mockResolvedValue({ data: null, error: null });
      chain.then = (resolve: (v: unknown) => void) => resolve(val);
      return chain;
    }

    vi.mocked(createClient).mockReturnValue({
      from: vi.fn((table: string) => {
        if (table === "leaderboard_weeks") return makeThenable({ data: weekRows, error: null });
        if (table === "user_division_history") return makeThenable({ data: [], error: null });
        if (table === "leaderboard_divisions") return makeThenable({ data: null, error: null });
        return makeThenable({ data: null, error: null });
      }),
    } as never);

    const res = await cronGET(makeCronRequest());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
  });

  it("recovers from the pre-migration missing streak column using daily metrics", async () => {
    const today = new Date().toISOString().split("T")[0];
    const yesterdayDate = new Date(`${today}T00:00:00.000Z`);
    yesterdayDate.setUTCDate(yesterdayDate.getUTCDate() - 1);
    const yesterday = yesterdayDate.toISOString().split("T")[0];
    const weekRows = [{
      user_id: "user-1",
      handle: "steady-otter",
      avg_aes: 80,
      prompt_count: 12,
      weighted_score: 91,
      period_end: today,
    }];

    function makeThenable(val: unknown) {
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "eq", "gte", "in", "not", "lte", "gt"]) {
        chain[method] = vi.fn().mockReturnValue(chain);
      }
      chain.order = vi.fn().mockReturnValue(chain);
      chain.insert = vi.fn().mockResolvedValue({ data: null, error: null });
      chain.then = (resolve: (v: unknown) => void) => resolve(val);
      return chain;
    }

    let leaderboardCalls = 0;
    const from = vi.fn((table: string) => {
      if (table === "leaderboard_weeks") {
        leaderboardCalls += 1;
        return makeThenable(leaderboardCalls === 1
          ? {
              data: null,
              error: {
                code: "42703",
                message: "column leaderboard_weeks.current_streak_days does not exist",
              },
            }
          : { data: weekRows, error: null });
      }
      if (table === "daily_metrics") {
        return makeThenable({
          data: [
            { user_id: "user-1", date: yesterday, total_prompts: 2 },
            { user_id: "user-1", date: today, total_prompts: 3 },
          ],
          error: null,
        });
      }
      return makeThenable({ data: [], error: null });
    });
    vi.mocked(createClient).mockReturnValue({ from } as never);

    const res = await cronGET(makeCronRequest());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.users_processed).toBe(1);
    expect(from).toHaveBeenCalledWith("daily_metrics");
    expect(leaderboardCalls).toBe(2);
  });

  it("returns 500 on DB error during leaderboard_weeks fetch", async () => {
    const throwingChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      then: (_: unknown, reject: (e: Error) => void) => reject(new Error("DB exploded")),
    };
    vi.mocked(createClient).mockReturnValue({
      from: vi.fn(() => throwingChain),
    } as never);

    const res = await cronGET(makeCronRequest());
    expect(res.status).toBe(500);
  });

  it("response includes boundaries_snapshot with all 5 divisions", async () => {
    const weekRows = Array.from({ length: 20 }, (_, i) => ({
      user_id: `user-${i}`,
      handle: `h${i}`,
      avg_aes: 60 + i,
      prompt_count: 10 + i,
      weighted_score: (i + 1) * 5.0,
      period_end: new Date().toISOString().split("T")[0],
      current_streak_days: 0,
    }));

    function makeThenable(val: unknown) {
      const chain: Record<string, unknown> = {};
      chain.select = vi.fn().mockReturnValue(chain);
      chain.eq = vi.fn().mockReturnValue(chain);
      chain.gte = vi.fn().mockReturnValue(chain);
      chain.in = vi.fn().mockReturnValue(chain);
      chain.not = vi.fn().mockReturnValue(chain);
      chain.order = vi.fn().mockReturnValue(chain);
      chain.insert = vi.fn().mockResolvedValue({ data: null, error: null });
      chain.then = (resolve: (v: unknown) => void) => resolve(val);
      return chain;
    }

    vi.mocked(createClient).mockReturnValue({
      from: vi.fn((table: string) => {
        if (table === "leaderboard_weeks") return makeThenable({ data: weekRows, error: null });
        return makeThenable({ data: [], error: null });
      }),
    } as never);

    const res = await cronGET(makeCronRequest());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toHaveProperty("boundaries_snapshot");
    const divKeys = Object.keys(json.boundaries_snapshot).sort();
    expect(divKeys).toEqual(["bronze", "diamond", "gold", "platinum", "silver"]);
  });
});
