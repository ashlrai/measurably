/**
 * Integration tests for GET /api/leaderboard/seasons
 * and POST /api/cron/complete-season
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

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

vi.mock("@/lib/leaderboard/seasons", () => ({
  getCurrentSeason: vi.fn(),
  getArchivedSeasons: vi.fn(),
  buildSeasonSummary: vi.fn(),
  completeSeason: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Import AFTER mocks
// ---------------------------------------------------------------------------

import { GET as seasonsGET } from "../leaderboard/seasons/route";
import { GET as cronGET, POST as cronPOST } from "../cron/complete-season/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import {
  getCurrentSeason,
  getArchivedSeasons,
  buildSeasonSummary,
  completeSeason,
} from "@/lib/leaderboard/seasons";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeAuthedRequest(url: string, method = "GET"): NextRequest {
  return new NextRequest(url, {
    method,
    headers: {
      authorization: "Bearer valid-token",
      "x-forwarded-for": "127.0.0.1",
    },
  });
}

function makeCronRequest(url: string, method = "GET"): NextRequest {
  return new NextRequest(url, {
    method,
    headers: {
      authorization: "Bearer test-cron-secret",
      "x-forwarded-for": "127.0.0.1",
    },
  });
}

function setupAuthSuccess(userId = "user-1") {
  fakeAuth.getUser.mockResolvedValue({ data: { user: { id: userId } }, error: null });
}

// ---------------------------------------------------------------------------
// GET /api/leaderboard/seasons
// ---------------------------------------------------------------------------

const FAKE_SEASON = {
  id: "s1",
  name: "Season 1 — June 2026",
  start_date: "2026-06-01",
  end_date: "2026-06-30",
  status: "active" as const,
  participant_count: null,
  meta: {},
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

const FAKE_SUMMARY = {
  season_id: "s1",
  name: "Season 1 — June 2026",
  start_date: "2026-06-01",
  end_date: "2026-06-30",
  status: "active" as const,
  user_rank: 5,
  tier: "gold" as const,
  rewards_earned: [],
  next_season: null,
};

describe("GET /api/leaderboard/seasons", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
  });

  it("returns 401 when Authorization header is missing", async () => {
    const req = new NextRequest("http://localhost/api/leaderboard/seasons", { method: "GET" });
    const res = await seasonsGET(req);
    expect(res.status).toBe(401);
  });

  it("returns 401 when token is invalid", async () => {
    fakeAuth.getUser.mockResolvedValue({ data: { user: null }, error: { message: "invalid" } });
    const req = makeAuthedRequest("http://localhost/api/leaderboard/seasons");
    const res = await seasonsGET(req);
    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const req = makeAuthedRequest("http://localhost/api/leaderboard/seasons");
    const res = await seasonsGET(req);
    expect(res.status).toBe(429);
  });

  it("returns 200 with current and history when auth succeeds", async () => {
    setupAuthSuccess();
    vi.mocked(getCurrentSeason).mockResolvedValue(FAKE_SEASON);
    vi.mocked(getArchivedSeasons).mockResolvedValue([]);
    vi.mocked(buildSeasonSummary).mockResolvedValue(FAKE_SUMMARY);

    const req = makeAuthedRequest("http://localhost/api/leaderboard/seasons");
    const res = await seasonsGET(req);
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json).toHaveProperty("current");
    expect(json).toHaveProperty("history");
    expect(Array.isArray(json.history)).toBe(true);
  });

  it("returns current: null when no active season", async () => {
    setupAuthSuccess();
    vi.mocked(getCurrentSeason).mockResolvedValue(null);
    vi.mocked(getArchivedSeasons).mockResolvedValue([]);

    const req = makeAuthedRequest("http://localhost/api/leaderboard/seasons");
    const res = await seasonsGET(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.current).toBeNull();
  });

  it("returns 500 when getCurrentSeason throws", async () => {
    setupAuthSuccess();
    vi.mocked(getCurrentSeason).mockRejectedValue(new Error("DB error"));

    const req = makeAuthedRequest("http://localhost/api/leaderboard/seasons");
    const res = await seasonsGET(req);
    expect(res.status).toBe(500);
  });
});

// ---------------------------------------------------------------------------
// POST /api/cron/complete-season
// ---------------------------------------------------------------------------

describe("POST /api/cron/complete-season", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = "test-cron-secret";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
  });

  it("returns 401 when cron secret is missing", async () => {
    const req = new NextRequest("http://localhost/api/cron/complete-season", {
      method: "POST",
      headers: { "x-forwarded-for": "127.0.0.1" },
    });
    const res = await cronPOST(req);
    expect(res.status).toBe(401);
  });

  it("returns 401 when cron secret is wrong", async () => {
    const req = new NextRequest("http://localhost/api/cron/complete-season", {
      method: "POST",
      headers: {
        authorization: "Bearer wrong-secret",
        "x-forwarded-for": "127.0.0.1",
      },
    });
    const res = await cronPOST(req);
    expect(res.status).toBe(401);
  });

  it("returns 404 when no active season and no season_id provided", async () => {
    vi.mocked(getCurrentSeason).mockResolvedValue(null);
    const req = makeCronRequest("http://localhost/api/cron/complete-season", "POST");
    const res = await cronPOST(req);
    expect(res.status).toBe(404);
  });

  it("returns 200 with success result when season completes", async () => {
    vi.mocked(getCurrentSeason).mockResolvedValue(FAKE_SEASON);
    vi.mocked(completeSeason).mockResolvedValue({
      seasonId: "s1",
      ranked: 25,
      tierBreakdown: { bronze: 5, silver: 3, gold: 2, platinum: 1 },
      rewardsDistributed: 11,
      nextSeasonId: "s2",
    });

    const req = makeCronRequest("http://localhost/api/cron/complete-season", "POST");
    const res = await cronPOST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.ranked).toBe(25);
    expect(json.rewardsDistributed).toBe(11);
  });

  it("passes season_id from body when provided", async () => {
    vi.mocked(completeSeason).mockResolvedValue({
      seasonId: "explicit-season",
      ranked: 10,
      tierBreakdown: { bronze: 2, silver: 1, gold: 0, platinum: 0 },
      rewardsDistributed: 3,
      nextSeasonId: null,
    });

    const req = new NextRequest("http://localhost/api/cron/complete-season", {
      method: "POST",
      headers: {
        authorization: "Bearer test-cron-secret",
        "content-type": "application/json",
      },
      body: JSON.stringify({ season_id: "explicit-season" }),
    });
    const res = await cronPOST(req);
    expect(res.status).toBe(200);
    expect(vi.mocked(completeSeason)).toHaveBeenCalledWith(
      expect.anything(),
      "explicit-season",
      expect.any(Object)
    );
  });

  it("returns 500 when completeSeason throws", async () => {
    vi.mocked(getCurrentSeason).mockResolvedValue(FAKE_SEASON);
    vi.mocked(completeSeason).mockRejectedValue(new Error("DB error"));

    const req = makeCronRequest("http://localhost/api/cron/complete-season", "POST");
    const res = await cronPOST(req);
    expect(res.status).toBe(500);
  });
});

// ---------------------------------------------------------------------------
// GET /api/cron/complete-season
// ---------------------------------------------------------------------------

describe("GET /api/cron/complete-season", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = "test-cron-secret";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
  });

  it("returns 401 without cron secret", async () => {
    const req = new NextRequest("http://localhost/api/cron/complete-season", { method: "GET" });
    const res = await cronGET(req);
    expect(res.status).toBe(401);
  });

  it("returns 404 when no active season", async () => {
    vi.mocked(getCurrentSeason).mockResolvedValue(null);
    const req = makeCronRequest("http://localhost/api/cron/complete-season");
    const res = await cronGET(req);
    expect(res.status).toBe(404);
  });

  it("returns 200 and success result when season exists", async () => {
    vi.mocked(getCurrentSeason).mockResolvedValue(FAKE_SEASON);
    vi.mocked(completeSeason).mockResolvedValue({
      seasonId: "s1",
      ranked: 30,
      tierBreakdown: { bronze: 6, silver: 3, gold: 1, platinum: 1 },
      rewardsDistributed: 11,
      nextSeasonId: "s2",
    });

    const req = makeCronRequest("http://localhost/api/cron/complete-season");
    const res = await cronGET(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
  });
});
