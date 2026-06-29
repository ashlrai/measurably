/**
 * Integration tests for GET /api/leaderboard
 *
 * Mocks:
 *   - @/lib/rate-limit-db        — allow / deny
 *   - @supabase/supabase-js      — createClient with fake auth
 *   - @/lib/supabase/queries     — getLeaderboardData, getUserLeaderboardEntry, getNearbyEntries
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRequest(params: Record<string, string> = {}, token = "valid-token"): NextRequest {
  const url = new URL("http://localhost/api/leaderboard");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new NextRequest(url.toString(), {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`,
      "x-forwarded-for": "127.0.0.1",
    },
  });
}

const FAKE_ENTRY = {
  user_id: "user-1",
  handle: "promptwizard",
  avg_pes: 82,
  total_prompts: 150,
  rank: 3,
  period: "current",
};

const FAKE_NEARBY = [
  { user_id: "user-99", handle: "neighbor1", avg_pes: 80, total_prompts: 140, rank: 2 },
  { user_id: "user-1",  handle: "promptwizard", avg_pes: 82, total_prompts: 150, rank: 3 },
  { user_id: "user-88", handle: "neighbor2", avg_pes: 79, total_prompts: 130, rank: 4 },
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
  getLeaderboardData: vi.fn(),
  getUserLeaderboardEntry: vi.fn(),
  getNearbyEntries: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Import AFTER mocks
// ---------------------------------------------------------------------------

import { GET } from "../leaderboard/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { getLeaderboardData, getUserLeaderboardEntry, getNearbyEntries } from "@/lib/supabase/queries";

// ---------------------------------------------------------------------------
// Setup helpers
// ---------------------------------------------------------------------------

function setupAuthSuccess(userId = "user-1") {
  fakeAuth.getUser.mockResolvedValue({ data: { user: { id: userId } }, error: null });
}

function setupLeaderboardData(entries = [FAKE_ENTRY], userEntry = FAKE_ENTRY, nearby = FAKE_NEARBY) {
  vi.mocked(getLeaderboardData).mockResolvedValue(entries);
  vi.mocked(getUserLeaderboardEntry).mockResolvedValue(userEntry);
  vi.mocked(getNearbyEntries).mockResolvedValue(nearby);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("GET /api/leaderboard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
  });

  // --- Happy path -----------------------------------------------------------

  it("returns 200 with entries, userEntry, and nearby", async () => {
    setupAuthSuccess();
    setupLeaderboardData();

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(Array.isArray(json.entries)).toBe(true);
    expect(json.entries).toHaveLength(1);
    expect(json.userEntry).toBeDefined();
    expect(Array.isArray(json.nearby)).toBe(true);
  });

  it("strips user_id from all returned entries", async () => {
    setupAuthSuccess();
    setupLeaderboardData();

    const res = await GET(makeRequest());
    const json = await res.json();

    for (const entry of json.entries) {
      expect(entry).not.toHaveProperty("user_id");
    }
    expect(json.userEntry).not.toHaveProperty("user_id");
    for (const entry of json.nearby) {
      expect(entry).not.toHaveProperty("user_id");
    }
  });

  it("passes period=current by default", async () => {
    setupAuthSuccess();
    setupLeaderboardData();

    await GET(makeRequest());

    expect(vi.mocked(getLeaderboardData)).toHaveBeenCalledWith(
      expect.anything(), "current", expect.any(Number), expect.any(Object)
    );
  });

  it("passes period=prev when requested", async () => {
    setupAuthSuccess();
    setupLeaderboardData();

    await GET(makeRequest({ period: "prev" }));

    expect(vi.mocked(getLeaderboardData)).toHaveBeenCalledWith(
      expect.anything(), "prev", expect.any(Number), expect.any(Object)
    );
  });

  it("uses default limit of 100", async () => {
    setupAuthSuccess();
    setupLeaderboardData();

    await GET(makeRequest());

    expect(vi.mocked(getLeaderboardData)).toHaveBeenCalledWith(
      expect.anything(), expect.any(String), 100, expect.any(Object)
    );
  });

  it("respects limit param (capped at 500)", async () => {
    setupAuthSuccess();
    setupLeaderboardData();

    await GET(makeRequest({ limit: "50" }));
    expect(vi.mocked(getLeaderboardData)).toHaveBeenCalledWith(
      expect.anything(), expect.any(String), 50, expect.any(Object)
    );

    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
    setupAuthSuccess();
    setupLeaderboardData();
    await GET(makeRequest({ limit: "9999" }));
    expect(vi.mocked(getLeaderboardData)).toHaveBeenCalledWith(
      expect.anything(), expect.any(String), 500, expect.any(Object)
    );
  });

  it("returns null userEntry when user has no entry yet", async () => {
    setupAuthSuccess();
    vi.mocked(getLeaderboardData).mockResolvedValue([]);
    vi.mocked(getUserLeaderboardEntry).mockResolvedValue(null);
    vi.mocked(getNearbyEntries).mockResolvedValue([]);

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.userEntry).toBeNull();
  });

  // --- Auth rejections ------------------------------------------------------

  it("returns 401 when Authorization header is missing", async () => {
    const req = new NextRequest("http://localhost/api/leaderboard", {
      method: "GET",
    });
    const res = await GET(req);
    expect(res.status).toBe(401);
    expect((await res.json()).error).toMatch(/Authorization/i);
  });

  it("returns 401 when token is invalid", async () => {
    fakeAuth.getUser.mockResolvedValue({ data: { user: null }, error: { message: "invalid" } });

    const res = await GET(makeRequest({}, "bad-token"));
    expect(res.status).toBe(401);
    expect((await res.json()).error).toMatch(/invalid|expired/i);
  });

  // --- Rate limiting --------------------------------------------------------

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });

    const res = await GET(makeRequest());
    expect(res.status).toBe(429);
  });

  // --- Error degradation ----------------------------------------------------

  it("returns 500 when getLeaderboardData throws", async () => {
    setupAuthSuccess();
    vi.mocked(getLeaderboardData).mockRejectedValue(new Error("DB error"));
    vi.mocked(getUserLeaderboardEntry).mockResolvedValue(null);
    vi.mocked(getNearbyEntries).mockResolvedValue([]);

    const res = await GET(makeRequest());
    expect(res.status).toBe(500);
  });

  // =========================================================================
  // New tests: dimension filter, cross-period queries, decay math, tie-breaking
  // =========================================================================

  // --- Dimension filter (6 dimensions + overall) ----------------------------

  it("passes dimension=specificity filter to getLeaderboardData", async () => {
    setupAuthSuccess();
    setupLeaderboardData();

    await GET(makeRequest({ dimension: "specificity" }));

    expect(vi.mocked(getLeaderboardData)).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(String),
      expect.any(Number),
      expect.objectContaining({ dimension: "specificity" })
    );
  });

  it("passes dimension=contextEngineering filter correctly", async () => {
    setupAuthSuccess();
    setupLeaderboardData();

    await GET(makeRequest({ dimension: "contextEngineering" }));

    expect(vi.mocked(getLeaderboardData)).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(String),
      expect.any(Number),
      expect.objectContaining({ dimension: "contextEngineering" })
    );
  });

  it("does NOT send dimension filter when dimension=overall", async () => {
    setupAuthSuccess();
    setupLeaderboardData();

    await GET(makeRequest({ dimension: "overall" }));

    // dimension: undefined means "overall" (no dimension key in filters)
    expect(vi.mocked(getLeaderboardData)).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(String),
      expect.any(Number),
      expect.not.objectContaining({ dimension: expect.any(String) })
    );
  });

  it("falls back to dimension=overall for unknown dimension values", async () => {
    setupAuthSuccess();
    setupLeaderboardData();

    await GET(makeRequest({ dimension: "notARealDimension" }));

    const call = vi.mocked(getLeaderboardData).mock.calls[0];
    const filtersArg = call[3] as Record<string, unknown>;
    expect(filtersArg?.dimension).toBeUndefined();
  });

  // --- Cross-period queries --------------------------------------------------

  it("accepts period=7d and passes it through", async () => {
    setupAuthSuccess();
    setupLeaderboardData();

    await GET(makeRequest({ period: "7d" }));

    expect(vi.mocked(getLeaderboardData)).toHaveBeenCalledWith(
      expect.anything(),
      "7d",
      expect.any(Number),
      expect.any(Object)
    );
  });

  it("accepts period=30d and passes it through", async () => {
    setupAuthSuccess();
    setupLeaderboardData();

    await GET(makeRequest({ period: "30d" }));

    expect(vi.mocked(getLeaderboardData)).toHaveBeenCalledWith(
      expect.anything(),
      "30d",
      expect.any(Number),
      expect.any(Object)
    );
  });

  it("accepts period=alltime and passes it through", async () => {
    setupAuthSuccess();
    setupLeaderboardData();

    await GET(makeRequest({ period: "alltime" }));

    expect(vi.mocked(getLeaderboardData)).toHaveBeenCalledWith(
      expect.anything(),
      "alltime",
      expect.any(Number),
      expect.any(Object)
    );
  });

  it("falls back to period=current for unknown period values", async () => {
    setupAuthSuccess();
    setupLeaderboardData();

    await GET(makeRequest({ period: "biennial" }));

    expect(vi.mocked(getLeaderboardData)).toHaveBeenCalledWith(
      expect.anything(),
      "current",
      expect.any(Number),
      expect.any(Object)
    );
  });

  // --- scoreMinimum filter --------------------------------------------------

  it("passes scoreMinimum filter when provided", async () => {
    setupAuthSuccess();
    setupLeaderboardData();

    await GET(makeRequest({ scoreMinimum: "70" }));

    expect(vi.mocked(getLeaderboardData)).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(String),
      expect.any(Number),
      expect.objectContaining({ scoreMinimum: 70 })
    );
  });

  // --- Decay math edge-cases ------------------------------------------------

  it("includes momentum_score in returned entries", async () => {
    setupAuthSuccess();
    const entryWithDates = {
      ...FAKE_ENTRY,
      avg_aes: 80,
      prompt_count: 50,
      period_end: new Date().toISOString().split("T")[0], // today — no decay
    };
    setupLeaderboardData([entryWithDates]);

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.entries[0]).toHaveProperty("momentum_score");
    expect(typeof json.entries[0].momentum_score).toBe("number");
    expect(json.entries[0].momentum_score).toBeGreaterThan(0);
  });

  it("momentum_score is lower for entries with old activity dates (decay applied)", async () => {
    // Two identical entries differing only in last activity date
    const recentEntry = {
      ...FAKE_ENTRY,
      avg_aes: 80,
      prompt_count: 50,
      period_end: new Date().toISOString().split("T")[0], // today
    };
    const staleDate = new Date();
    staleDate.setDate(staleDate.getDate() - 28); // 28 days ago = 2 half-lives
    const staleEntry = {
      ...FAKE_ENTRY,
      avg_aes: 80,
      prompt_count: 50,
      period_end: staleDate.toISOString().split("T")[0],
    };

    // Test recent
    setupAuthSuccess();
    setupLeaderboardData([recentEntry]);
    const resRecent = await GET(makeRequest());
    const recentScore = (await resRecent.json()).entries[0].momentum_score as number;

    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
    setupAuthSuccess();
    setupLeaderboardData([staleEntry]);
    const resStale = await GET(makeRequest());
    const staleScore = (await resStale.json()).entries[0].momentum_score as number;

    // After 2 half-lives the stale score should be ~25% of the recent one
    expect(recentScore).toBeGreaterThan(staleScore);
    // stale ≈ recent * 0.25 (2 half-lives); allow ±10% tolerance
    expect(staleScore).toBeCloseTo(recentScore * 0.25, 0);
  });

  // --- Response meta field --------------------------------------------------

  it("response includes meta object with period, dimension, scoreMinimum, limit", async () => {
    setupAuthSuccess();
    setupLeaderboardData();

    const res = await GET(makeRequest({ period: "7d", dimension: "specificity", scoreMinimum: "60", limit: "25" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.meta).toMatchObject({
      period: "7d",
      dimension: "specificity",
      scoreMinimum: 60,
      limit: 25,
    });
  });
});
