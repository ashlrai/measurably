/**
 * Tests for POST /api/analytics/peer-percentiles
 *
 * Covers:
 *   - Auth (missing token, invalid token, null user)
 *   - Rate limiting
 *   - Input validation (userId, dimension, period, role)
 *   - Tier gate (free user blocked, pro user allowed)
 *   - New user (no rank data)
 *   - Tied scores (same percentile)
 *   - Missing dimension (defaults to overall)
 *   - Role filtering (role rank present/absent)
 *   - Trend arrow (improving / stable / declining)
 *   - Response shape (meta, caching headers)
 *   - Error propagation (500)
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRequest(
  body: Record<string, unknown> = {},
  token = "valid-token"
): NextRequest {
  return new NextRequest("http://localhost/api/analytics/peer-percentiles", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "127.0.0.1",
    },
    body: JSON.stringify({ token, ...body }),
  });
}

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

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

vi.mock("@/lib/supabase/queries", () => ({
  getPeerPercentileData: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Import AFTER mocks
// ---------------------------------------------------------------------------

import { POST } from "../analytics/peer-percentiles/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { getPeerPercentileData } from "@/lib/supabase/queries";
import type { PeerPercentileRaw } from "@/lib/supabase/queries";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const PRO_USER = { id: "user-pro-1" };
const FREE_USER = { id: "user-free-1" };

const DEFAULT_RESULT: PeerPercentileRaw = {
  score: 77,
  percentile: 78,
  cohortSize: 250,
  trend: "improving",
  roleRank: undefined,
};

// ---------------------------------------------------------------------------
// Setup helpers
// ---------------------------------------------------------------------------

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

function setupData(result = DEFAULT_RESULT) {
  vi.mocked(getPeerPercentileData).mockResolvedValue(result);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("POST /api/analytics/peer-percentiles", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
  });

  // =========================================================================
  // Auth
  // =========================================================================

  it("returns 401 when token is missing", async () => {
    const req = new NextRequest(
      "http://localhost/api/analytics/peer-percentiles",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: "u1" }),
      }
    );
    const res = await POST(req);
    expect(res.status).toBe(401);
    expect((await res.json()).error).toMatch(/token/i);
  });

  it("returns 401 when token is empty string", async () => {
    const res = await POST(makeRequest({ userId: "u1" }, ""));
    expect(res.status).toBe(401);
  });

  it("returns 401 when Supabase auth returns error", async () => {
    fakeAuth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: "invalid token" },
    });
    const res = await POST(makeRequest({ userId: "u1" }));
    expect(res.status).toBe(401);
    expect((await res.json()).error).toMatch(/invalid|expired/i);
  });

  it("returns 401 when getUser returns null user without error", async () => {
    fakeAuth.getUser.mockResolvedValue({ data: { user: null }, error: null });
    const res = await POST(makeRequest({ userId: "u1" }));
    expect(res.status).toBe(401);
  });

  // =========================================================================
  // Rate limiting
  // =========================================================================

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await POST(makeRequest({ userId: "u1" }));
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatch(/too many/i);
  });

  // =========================================================================
  // Input validation
  // =========================================================================

  it("returns 400 when body is not valid JSON", async () => {
    const req = new NextRequest(
      "http://localhost/api/analytics/peer-percentiles",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "not-json{{{",
      }
    );
    const res = await POST(req);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/invalid json/i);
  });

  it("returns 400 when userId is missing", async () => {
    setupAuthSuccess();
    setupTier("pro");
    // No userId in body
    const req = new NextRequest(
      "http://localhost/api/analytics/peer-percentiles",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "valid-token" }),
      }
    );
    const res = await POST(req);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/userId/i);
  });

  it("returns 400 when userId is empty string", async () => {
    const req = new NextRequest(
      "http://localhost/api/analytics/peer-percentiles",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "valid-token", userId: "   " }),
      }
    );
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("returns 400 when dimension is invalid", async () => {
    const res = await POST(
      makeRequest({ userId: "u1", dimension: "invalidDim" })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/dimension/i);
  });

  it("returns 400 when period is invalid", async () => {
    const res = await POST(makeRequest({ userId: "u1", period: "15d" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/period/i);
  });

  // =========================================================================
  // Tier gate
  // =========================================================================

  it("returns 403 for free-tier user", async () => {
    fakeAuth.getUser.mockResolvedValue({
      data: { user: FREE_USER },
      error: null,
    });
    setupTier("free");
    const res = await POST(makeRequest({ userId: FREE_USER.id }));
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toBe("upgrade_required");
  });

  it("returns 400 when user record not found in DB", async () => {
    fakeAuth.getUser.mockResolvedValue({
      data: { user: PRO_USER },
      error: null,
    });
    fakeFrom.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi
        .fn()
        .mockResolvedValue({ data: null, error: { message: "not found" } }),
    });
    const res = await POST(makeRequest({ userId: PRO_USER.id }));
    expect(res.status).toBe(400);
  });

  // =========================================================================
  // New user (no rank data)
  // =========================================================================

  it("returns 200 with score=0 and percentile=0 for new user", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData({ score: 0, percentile: 0, cohortSize: 1, trend: "stable" });

    const res = await POST(makeRequest({ userId: PRO_USER.id }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.score).toBe(0);
    expect(json.percentile).toBe(0);
    expect(json.cohortSize).toBe(1);
    expect(json.trend).toBe("stable");
  });

  it("does NOT include roleRank for new user with no data", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData({ score: 0, percentile: 0, cohortSize: 1, trend: "stable" });

    const res = await POST(makeRequest({ userId: PRO_USER.id }));
    const json = await res.json();
    expect(json.roleRank).toBeUndefined();
  });

  // =========================================================================
  // Happy path — response shape
  // =========================================================================

  it("returns 200 with all required fields for pro user", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData();

    const res = await POST(makeRequest({ userId: PRO_USER.id }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(typeof json.score).toBe("number");
    expect(typeof json.percentile).toBe("number");
    expect(typeof json.cohortSize).toBe("number");
    expect(["improving", "stable", "declining"]).toContain(json.trend);
    expect(json.meta).toBeDefined();
    expect(json.meta.dimension).toBe("overall");
    expect(json.meta.period).toBe("30d");
    expect(typeof json.meta.cachedAt).toBe("string");
  });

  it("percentile is between 0 and 100", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData({ ...DEFAULT_RESULT, percentile: 78 });

    const res = await POST(makeRequest({ userId: PRO_USER.id }));
    const json = await res.json();
    expect(json.percentile).toBeGreaterThanOrEqual(0);
    expect(json.percentile).toBeLessThanOrEqual(100);
  });

  it("returns correct score from getPeerPercentileData", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData({ ...DEFAULT_RESULT, score: 83, percentile: 91 });

    const res = await POST(makeRequest({ userId: PRO_USER.id }));
    const json = await res.json();
    expect(json.score).toBe(83);
    expect(json.percentile).toBe(91);
  });

  // =========================================================================
  // Tied scores
  // =========================================================================

  it("handles tied scores without crashing (same percentile for tied users)", async () => {
    setupAuthSuccess();
    setupTier("pro");
    // Simulate a tie: user is at 50th percentile with score=75
    setupData({ score: 75, percentile: 50, cohortSize: 100, trend: "stable" });

    const res = await POST(makeRequest({ userId: PRO_USER.id }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.percentile).toBe(50);
    expect(json.cohortSize).toBe(100);
  });

  // =========================================================================
  // Missing dimension (defaults to "overall")
  // =========================================================================

  it("defaults dimension to overall when not provided", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData();

    await POST(makeRequest({ userId: PRO_USER.id }));
    expect(vi.mocked(getPeerPercentileData)).toHaveBeenCalledWith(
      expect.anything(),
      PRO_USER.id,
      "overall",
      "30d",
      null
    );
  });

  it("passes specified dimension to getPeerPercentileData", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData();

    await POST(makeRequest({ userId: PRO_USER.id, dimension: "specificity" }));
    expect(vi.mocked(getPeerPercentileData)).toHaveBeenCalledWith(
      expect.anything(),
      PRO_USER.id,
      "specificity",
      "30d",
      null
    );
  });

  it("meta.dimension reflects the requested dimension", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData();

    const res = await POST(
      makeRequest({ userId: PRO_USER.id, dimension: "tokenEfficiency" })
    );
    const json = await res.json();
    expect(json.meta.dimension).toBe("tokenEfficiency");
  });

  // =========================================================================
  // Role filtering
  // =========================================================================

  it("returns roleRank when role provided and result includes it", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData({
      ...DEFAULT_RESULT,
      roleRank: { rank: 3, cohortSize: 40, role: "engineer" },
    });

    const res = await POST(
      makeRequest({ userId: PRO_USER.id, role: "engineer" })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.roleRank).toBeDefined();
    expect(json.roleRank.rank).toBe(3);
    expect(json.roleRank.cohortSize).toBe(40);
    expect(json.roleRank.role).toBe("engineer");
  });

  it("passes role param to getPeerPercentileData", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData({ ...DEFAULT_RESULT, roleRank: undefined });

    await POST(makeRequest({ userId: PRO_USER.id, role: "designer" }));
    expect(vi.mocked(getPeerPercentileData)).toHaveBeenCalledWith(
      expect.anything(),
      PRO_USER.id,
      "overall",
      "30d",
      "designer"
    );
  });

  it("omits roleRank from response when query returns undefined", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData({ ...DEFAULT_RESULT, roleRank: undefined });

    const res = await POST(
      makeRequest({ userId: PRO_USER.id, role: "unknown-role" })
    );
    const json = await res.json();
    expect(json.roleRank).toBeUndefined();
  });

  it("passes null role to getPeerPercentileData when role not provided", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData();

    await POST(makeRequest({ userId: PRO_USER.id }));
    expect(vi.mocked(getPeerPercentileData)).toHaveBeenCalledWith(
      expect.anything(),
      PRO_USER.id,
      "overall",
      "30d",
      null
    );
  });

  // =========================================================================
  // Trend arrow
  // =========================================================================

  it("returns trend=improving when result trend is improving", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData({ ...DEFAULT_RESULT, trend: "improving" });

    const res = await POST(makeRequest({ userId: PRO_USER.id }));
    const json = await res.json();
    expect(json.trend).toBe("improving");
  });

  it("returns trend=declining when result trend is declining", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData({ ...DEFAULT_RESULT, trend: "declining" });

    const res = await POST(makeRequest({ userId: PRO_USER.id }));
    const json = await res.json();
    expect(json.trend).toBe("declining");
  });

  it("returns trend=stable when result trend is stable", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData({ ...DEFAULT_RESULT, trend: "stable" });

    const res = await POST(makeRequest({ userId: PRO_USER.id }));
    const json = await res.json();
    expect(json.trend).toBe("stable");
  });

  // =========================================================================
  // Period param
  // =========================================================================

  it("defaults period to 30d", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData();

    await POST(makeRequest({ userId: PRO_USER.id }));
    expect(vi.mocked(getPeerPercentileData)).toHaveBeenCalledWith(
      expect.anything(),
      PRO_USER.id,
      "overall",
      "30d",
      null
    );
  });

  it("passes period=7d to getPeerPercentileData", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData();

    await POST(makeRequest({ userId: PRO_USER.id, period: "7d" }));
    expect(vi.mocked(getPeerPercentileData)).toHaveBeenCalledWith(
      expect.anything(),
      PRO_USER.id,
      "overall",
      "7d",
      null
    );
  });

  it("passes period=alltime to getPeerPercentileData", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData();

    await POST(makeRequest({ userId: PRO_USER.id, period: "alltime" }));
    expect(vi.mocked(getPeerPercentileData)).toHaveBeenCalledWith(
      expect.anything(),
      PRO_USER.id,
      "overall",
      "alltime",
      null
    );
  });

  it("meta.period reflects the requested period", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData();

    const res = await POST(makeRequest({ userId: PRO_USER.id, period: "7d" }));
    const json = await res.json();
    expect(json.meta.period).toBe("7d");
  });

  // =========================================================================
  // Caching headers
  // =========================================================================

  it("includes Cache-Control header with 1-hour TTL", async () => {
    setupAuthSuccess();
    setupTier("pro");
    setupData();

    const res = await POST(makeRequest({ userId: PRO_USER.id }));
    const cc = res.headers.get("cache-control");
    expect(cc).toMatch(/s-maxage=3600/);
  });

  // =========================================================================
  // Error propagation
  // =========================================================================

  it("returns 500 when getPeerPercentileData throws", async () => {
    setupAuthSuccess();
    setupTier("pro");
    vi.mocked(getPeerPercentileData).mockRejectedValue(new Error("DB failure"));

    const res = await POST(makeRequest({ userId: PRO_USER.id }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/internal server error/i);
  });
});
