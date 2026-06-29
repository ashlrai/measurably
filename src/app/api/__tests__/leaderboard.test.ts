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

    expect(vi.mocked(getLeaderboardData)).toHaveBeenCalledWith(expect.anything(), "current", expect.any(Number));
  });

  it("passes period=prev when requested", async () => {
    setupAuthSuccess();
    setupLeaderboardData();

    await GET(makeRequest({ period: "prev" }));

    expect(vi.mocked(getLeaderboardData)).toHaveBeenCalledWith(expect.anything(), "prev", expect.any(Number));
  });

  it("uses default limit of 100", async () => {
    setupAuthSuccess();
    setupLeaderboardData();

    await GET(makeRequest());

    expect(vi.mocked(getLeaderboardData)).toHaveBeenCalledWith(expect.anything(), expect.any(String), 100);
  });

  it("respects limit param (capped at 500)", async () => {
    setupAuthSuccess();
    setupLeaderboardData();

    await GET(makeRequest({ limit: "50" }));
    expect(vi.mocked(getLeaderboardData)).toHaveBeenCalledWith(expect.anything(), expect.any(String), 50);

    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
    setupAuthSuccess();
    setupLeaderboardData();
    await GET(makeRequest({ limit: "9999" }));
    expect(vi.mocked(getLeaderboardData)).toHaveBeenCalledWith(expect.anything(), expect.any(String), 500);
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
});
