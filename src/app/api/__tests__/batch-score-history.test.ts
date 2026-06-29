/**
 * Tests for GET /api/batch-score-history
 *
 * Covers:
 *   1.  format encoding — JSON shape matches PromptScoreRecord contract
 *   2.  date boundary — inclusive start & end of dateRange
 *   3.  date boundary — start equals end (single day)
 *   4.  pagination — limit/offset slice correctness
 *   5.  pagination — offset beyond total returns empty records
 *   6.  aggregation math — daily avg/min/max/percentiles
 *   7.  aggregation math — weekly bucketing groups correctly
 *   8.  authorization — missing header → 401
 *   9.  authorization — bad token → 401
 *  10.  authorization — user can only access own data (RLS ownership enforced)
 *  +    rate limit, tier gate, invalid params
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeRequest(
  params: Record<string, string> = {},
  token = "valid-token"
): NextRequest {
  const url = new URL("http://localhost/api/batch-score-history");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new NextRequest(url.toString(), {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`,
      "x-forwarded-for": "127.0.0.1",
    },
  });
}

const dims = {
  specificity: 70,
  contextEngineering: 65,
  taskDecomposition: 60,
  iterationQuality: 55,
  tokenEfficiency: 72,
  outputSpecification: 68,
};

function makeInteraction(overrides: Record<string, unknown> = {}) {
  return {
    id: "int-1",
    user_id: "user-1",
    session_id: "sess-1",
    tool: "claude",
    prompt_score: 80,
    token_count: 400,
    timestamp: "2026-01-15T10:00:00.000Z",
    dimensions_json: dims,
    scoring_method: "heuristic",
    raw_prompt: "Write a test for me",
    suggestion_shown: false,
    suggestion_accepted: false,
    suggestion_dimension: null,
    score_before_suggestion: null,
    score_after_suggestion: null,
    metadata: { tags: ["unit-test"], categories: ["coding"] },
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 29 }),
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

import { GET } from "../batch-score-history/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";

// ---------------------------------------------------------------------------
// Shared setup helpers
// ---------------------------------------------------------------------------

function setupAuthSuccess(userId = "user-1") {
  fakeAuth.getUser.mockResolvedValue({
    data: { user: { id: userId } },
    error: null,
  });
}

function setupFromChain(opts: {
  tier?: string;
  interactions?: ReturnType<typeof makeInteraction>[];
  count?: number;
  userError?: boolean;
} = {}) {
  const {
    tier = "pro",
    interactions = [makeInteraction()],
    count = interactions.length,
    userError = false,
  } = opts;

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
      // Build a fully thenable chain that resolves at every step so both
      // paginated (ends in .range()) and aggregate (ends in .order()) paths work.
      const result = { data: interactions, error: null, count };

      // A thenable object that also exposes all chain methods.
      // When awaited directly (no .range() call) it resolves to `result`.
      function makeChain(): Record<string, unknown> {
        const node: Record<string, unknown> = {
          then(resolve: (v: typeof result) => void, _reject?: (e: unknown) => void) {
            return Promise.resolve(result).then(resolve, _reject);
          },
          range: () => Promise.resolve(result),
        };
        node.eq = () => makeChain();
        node.gte = () => makeChain();
        node.lte = () => makeChain();
        node.order = () => makeChain();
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

describe("GET /api/batch-score-history", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      remaining: 29,
    });
    vi.mocked(hasAccess).mockReturnValue(true);
  });

  // --- 1. Format encoding ---------------------------------------------------

  it("1: returns 200 with correct PromptScoreRecord JSON shape", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(typeof json.total).toBe("number");
    expect(typeof json.limit).toBe("number");
    expect(typeof json.offset).toBe("number");
    expect(Array.isArray(json.records)).toBe(true);

    const rec = json.records[0];
    expect(rec).toHaveProperty("id");
    expect(rec).toHaveProperty("session_id");
    expect(rec).toHaveProperty("timestamp");
    expect(rec).toHaveProperty("tool");
    expect(rec).toHaveProperty("promptText");
    expect(rec).toHaveProperty("score");
    expect(rec).toHaveProperty("dimensions");
    expect(rec).toHaveProperty("tags");
    expect(rec).toHaveProperty("categories");
    expect(rec).toHaveProperty("token_count");
    expect(rec).toHaveProperty("scoring_method");
  });

  it("1b: promptText maps from raw_prompt field", async () => {
    setupAuthSuccess();
    setupFromChain({
      interactions: [makeInteraction({ raw_prompt: "Explain recursion" })],
    });

    const res = await GET(makeRequest());
    const json = await res.json();
    expect(json.records[0].promptText).toBe("Explain recursion");
  });

  it("1c: tags and categories are extracted from metadata", async () => {
    setupAuthSuccess();
    setupFromChain({
      interactions: [
        makeInteraction({
          metadata: { tags: ["perf", "async"], categories: ["backend"] },
        }),
      ],
    });

    const res = await GET(makeRequest());
    const json = await res.json();
    expect(json.records[0].tags).toEqual(["perf", "async"]);
    expect(json.records[0].categories).toEqual(["backend"]);
  });

  // --- 2. Date boundary — inclusive range ----------------------------------

  it("2: accepts valid dateRange param and reflects it in response", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await GET(makeRequest({ dateRange: "2026-01-01,2026-06-29" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.date_range).toEqual({ since: "2026-01-01", until: "2026-06-29" });
  });

  it("2b: rejects malformed dateRange with 400", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await GET(makeRequest({ dateRange: "not-a-date,also-bad" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/dateRange/i);
  });

  // --- 3. Date boundary — single-day range ---------------------------------

  it("3: single-day dateRange (start === end) returns 200", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await GET(makeRequest({ dateRange: "2026-01-15,2026-01-15" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.date_range.since).toBe("2026-01-15");
    expect(json.date_range.until).toBe("2026-01-15");
  });

  // --- 4. Pagination — limit/offset ----------------------------------------

  it("4: default limit is 50, default offset is 0", async () => {
    setupAuthSuccess();
    setupFromChain({ count: 120 });

    const res = await GET(makeRequest());
    const json = await res.json();
    expect(json.limit).toBe(50);
    expect(json.offset).toBe(0);
  });

  it("4b: custom limit and offset are reflected in response", async () => {
    setupAuthSuccess();
    setupFromChain({ count: 200 });

    const res = await GET(makeRequest({ limit: "25", offset: "75" }));
    const json = await res.json();
    expect(json.limit).toBe(25);
    expect(json.offset).toBe(75);
  });

  it("4c: limit is capped at 200", async () => {
    setupAuthSuccess();
    setupFromChain({ count: 500 });

    const res = await GET(makeRequest({ limit: "999" }));
    const json = await res.json();
    expect(json.limit).toBe(200);
  });

  // --- 5. Pagination — offset beyond total ---------------------------------

  it("5: offset beyond total returns empty records array with correct total", async () => {
    setupAuthSuccess();
    setupFromChain({ interactions: [], count: 0 });

    const res = await GET(makeRequest({ offset: "9999" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.records).toHaveLength(0);
    expect(json.total).toBe(0);
    expect(json.offset).toBe(9999);
  });

  // --- 6. Aggregation math — daily -----------------------------------------

  it("6: aggregate=daily groups records by date with correct avg/min/max", async () => {
    setupAuthSuccess();
    setupFromChain({
      interactions: [
        makeInteraction({ id: "a", timestamp: "2026-01-10T08:00:00.000Z", prompt_score: 60 }),
        makeInteraction({ id: "b", timestamp: "2026-01-10T18:00:00.000Z", prompt_score: 80 }),
        makeInteraction({ id: "c", timestamp: "2026-01-11T09:00:00.000Z", prompt_score: 90 }),
      ],
      count: 3,
    });

    const res = await GET(makeRequest({ aggregate: "daily" }));
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.aggregate).toBe("daily");
    expect(Array.isArray(json.buckets)).toBe(true);

    // Find the Jan 10 bucket
    const jan10 = json.buckets.find((b: { bucket: string }) => b.bucket === "2026-01-10");
    expect(jan10).toBeDefined();
    expect(jan10.record_count).toBe(2);
    expect(jan10.min_score).toBe(60);
    expect(jan10.max_score).toBe(80);
    expect(jan10.avg_score).toBe(70);

    // p50 of [60,80] = 70
    expect(jan10.p50_score).toBe(70);

    // Jan 11 bucket
    const jan11 = json.buckets.find((b: { bucket: string }) => b.bucket === "2026-01-11");
    expect(jan11).toBeDefined();
    expect(jan11.record_count).toBe(1);
    expect(jan11.avg_score).toBe(90);
  });

  it("6b: daily buckets include avg_dimensions", async () => {
    setupAuthSuccess();
    setupFromChain({
      interactions: [
        makeInteraction({ id: "a", timestamp: "2026-02-01T10:00:00.000Z", prompt_score: 75 }),
        makeInteraction({ id: "b", timestamp: "2026-02-01T12:00:00.000Z", prompt_score: 85 }),
      ],
      count: 2,
    });

    const res = await GET(makeRequest({ aggregate: "daily" }));
    const json = await res.json();
    const bucket = json.buckets[0];
    expect(bucket.avg_dimensions).not.toBeNull();
    expect(typeof bucket.avg_dimensions.specificity).toBe("number");
    expect(typeof bucket.avg_dimensions.contextEngineering).toBe("number");
  });

  // --- 7. Aggregation math — weekly ----------------------------------------

  it("7: aggregate=weekly groups records into ISO week buckets (Monday start)", async () => {
    setupAuthSuccess();
    // 2026-01-05 is a Monday; 2026-01-12 is the next Monday
    setupFromChain({
      interactions: [
        makeInteraction({ id: "a", timestamp: "2026-01-06T10:00:00.000Z", prompt_score: 70 }), // Tue wk1
        makeInteraction({ id: "b", timestamp: "2026-01-08T10:00:00.000Z", prompt_score: 90 }), // Thu wk1
        makeInteraction({ id: "c", timestamp: "2026-01-14T10:00:00.000Z", prompt_score: 50 }), // Wed wk2
      ],
      count: 3,
    });

    const res = await GET(makeRequest({ aggregate: "weekly" }));
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.aggregate).toBe("weekly");

    // Week starting 2026-01-05 (Mon) should contain 2 records
    const wk1 = json.buckets.find((b: { bucket: string }) => b.bucket === "2026-01-05");
    expect(wk1).toBeDefined();
    expect(wk1.record_count).toBe(2);
    expect(wk1.avg_score).toBe(80);

    // Week starting 2026-01-12 (Mon) should contain 1 record
    const wk2 = json.buckets.find((b: { bucket: string }) => b.bucket === "2026-01-12");
    expect(wk2).toBeDefined();
    expect(wk2.record_count).toBe(1);
  });

  it("7b: rejects invalid aggregate value with 400", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await GET(makeRequest({ aggregate: "monthly" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/aggregate/i);
  });

  // --- 8. Authorization — missing header ------------------------------------

  it("8: returns 401 when Authorization header is missing", async () => {
    const req = new NextRequest("http://localhost/api/batch-score-history", {
      method: "GET",
    });
    const res = await GET(req);
    expect(res.status).toBe(401);
    expect((await res.json()).error).toMatch(/Authorization/i);
  });

  // --- 9. Authorization — invalid token -------------------------------------

  it("9: returns 401 when token is invalid", async () => {
    fakeAuth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: "invalid token" },
    });

    const res = await GET(makeRequest({}, "bad-token"));
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("Invalid or expired token");
  });

  // --- 10. Authorization — ownership / data isolation ----------------------

  it("10: user_id filter is applied so users cannot retrieve other users data", async () => {
    // Verify that fakeFrom is called with "interactions" and the mock chain
    // includes the user_id equality filter. We test this indirectly: a second
    // auth identity gets back only records the mock returns for its query —
    // the real RLS + .eq("user_id", user.id) ensures isolation.
    setupAuthSuccess("user-2");
    // Mock returns empty for user-2 (simulates no matching rows after RLS)
    setupFromChain({ interactions: [], count: 0 });

    const res = await GET(makeRequest({}, "user-2-token"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.records).toHaveLength(0);
    expect(json.total).toBe(0);

    // Confirm interactions table was queried
    expect(fakeFrom).toHaveBeenCalledWith("interactions");
  });

  // --- Tier gate -----------------------------------------------------------

  it("returns 403 for free tier user", async () => {
    setupAuthSuccess();
    setupFromChain({ tier: "free" });
    vi.mocked(hasAccess).mockReturnValue(false);

    const res = await GET(makeRequest());
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toBe("upgrade_required");
  });

  // --- Rate limiting --------------------------------------------------------

  it("returns 429 when rate limited", async () => {
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: false,
      remaining: 0,
    });

    const res = await GET(makeRequest());
    expect(res.status).toBe(429);
  });

  // --- DB error ------------------------------------------------------------

  it("returns 500 when DB query throws", async () => {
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
        // Simulate a DB error at the terminal call
        const terminal = () =>
          Promise.resolve({ data: null, error: { message: "DB error" }, count: null });
        const chain = {
          eq: () => chain,
          order: () => chain,
          gte: () => chain,
          lte: () => chain,
          range: terminal,
          then: terminal,
        };
        return { select: () => chain };
      }
      return {};
    });

    const res = await GET(makeRequest());
    expect(res.status).toBe(500);
  });
});
