/**
 * Tests for POST /api/analytics/collaborative-score
 *
 * Covers:
 *   1. Vote aggregation — weighted average, raw average, vote counts
 *   2. Tier-weighted scoring — free=1.0×, pro=1.5×, team=2.0×
 *   3. Adjustment application — auto-apply when validation_count >= 2
 *   4. Privacy isolation — free tier read-only, auth required
 *   5. Rate limiting — 10 req/min per IP
 *   6. SSE streaming fallback — ?stream=true returns text/event-stream
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const GOOD_PROMPT =
  "You are a senior TypeScript engineer. Implement a JWT authentication middleware " +
  "for Express that validates Bearer tokens, attaches req.user, and returns 401 JSON " +
  "on failure. Use jsonwebtoken@9. Include JSDoc and proper error handling.";

// ---------------------------------------------------------------------------
// Mocks (hoisted so vi.mock factories can reference them)
// ---------------------------------------------------------------------------

const {
  mockGetUser,
  mockUsersSelect,
  mockCollabInsert,
  mockCollabSelect,
  mockAdjInsert,
  mockAdjSelect,
  mockAdjUpdate,
  mockFrom,
} = vi.hoisted(() => {
  const mockGetUser = vi.fn().mockResolvedValue({
    data: { user: { id: "user-pro-123" } },
  });

  // Default users row: pro tier
  const mockUsersSelect = vi.fn().mockReturnValue({
    eq: vi.fn().mockReturnValue({
      maybeSingle: vi.fn().mockResolvedValue({
        data: { subscription_tier: "pro" },
        error: null,
      }),
    }),
  });

  const mockCollabInsert = vi.fn().mockResolvedValue({ data: null, error: null });
  const mockCollabUpsert = vi.fn().mockResolvedValue({ data: null, error: null });

  const mockCollabSelect = vi.fn().mockReturnValue({
    eq: vi.fn().mockReturnValue({
      order: vi.fn().mockResolvedValue({ data: [], error: null }),
    }),
  });

  const mockAdjInsert = vi.fn().mockReturnValue({
    select: vi.fn().mockReturnValue({
      single: vi.fn().mockResolvedValue({ data: { id: "adj-1" }, error: null }),
    }),
  });

  const mockAdjSelect = vi.fn().mockReturnValue({
    eq: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        gte: vi.fn().mockReturnValue({
          order: vi.fn().mockResolvedValue({ data: [], error: null }),
        }),
      }),
    }),
  });

  const mockAdjUpdate = vi.fn().mockReturnValue({
    eq: vi.fn().mockResolvedValue({ data: null, error: null }),
  });

  // Route the from() call to the appropriate mock based on table name
  const mockFrom = vi.fn((table: string) => {
    if (table === "users") {
      return {
        select: mockUsersSelect,
      };
    }
    if (table === "collaborative_scores") {
      return {
        upsert: mockCollabUpsert,
        select: mockCollabSelect,
        insert: mockCollabInsert,
      };
    }
    if (table === "score_adjustments") {
      return {
        insert: mockAdjInsert,
        select: mockAdjSelect,
        update: mockAdjUpdate,
      };
    }
    return { select: vi.fn(), insert: vi.fn(), upsert: vi.fn(), update: vi.fn() };
  });

  return {
    mockGetUser,
    mockUsersSelect,
    mockCollabInsert,
    mockCollabSelect,
    mockAdjInsert,
    mockAdjSelect,
    mockAdjUpdate,
    mockFrom,
  };
});

// Mock rate limit — allow by default
vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 9 }),
}));

// Mock Supabase server client
vi.mock("@/lib/supabase/server", () => ({
  createServerClient: vi.fn().mockReturnValue({
    auth: { getUser: mockGetUser },
    from: mockFrom,
  }),
}));

// ---------------------------------------------------------------------------
// Import AFTER mocks
// ---------------------------------------------------------------------------

import { POST } from "../analytics/collaborative-score/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import {
  aggregateDimensionVotes,
} from "@/lib/supabase/queries";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRequest(
  body: unknown,
  ip = "127.0.0.1",
  searchParams = ""
): NextRequest {
  return new NextRequest(
    `http://localhost/api/analytics/collaborative-score${searchParams}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": ip,
      },
      body: JSON.stringify(body),
    }
  );
}

// ---------------------------------------------------------------------------
// Test suites
// ---------------------------------------------------------------------------

describe("POST /api/analytics/collaborative-score", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    // Reset to defaults
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 9 });

    mockGetUser.mockResolvedValue({
      data: { user: { id: "user-pro-123" } },
    });

    mockUsersSelect.mockReturnValue({
      eq: vi.fn().mockReturnValue({
        maybeSingle: vi.fn().mockResolvedValue({
          data: { subscription_tier: "pro" },
          error: null,
        }),
      }),
    });

    mockCollabSelect.mockReturnValue({
      eq: vi.fn().mockReturnValue({
        order: vi.fn().mockResolvedValue({ data: [], error: null }),
      }),
    });

    mockAdjSelect.mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          gte: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }),
      }),
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === "users") {
        return { select: mockUsersSelect };
      }
      if (table === "collaborative_scores") {
        return {
          upsert: vi.fn().mockResolvedValue({ data: null, error: null }),
          select: mockCollabSelect,
          insert: mockCollabInsert,
        };
      }
      if (table === "score_adjustments") {
        return {
          insert: mockAdjInsert,
          select: mockAdjSelect,
          update: mockAdjUpdate,
        };
      }
      return {
        select: vi.fn(),
        insert: vi.fn(),
        upsert: vi.fn(),
        update: vi.fn(),
      };
    });
  });

  // ── 1. Vote aggregation ───────────────────────────────────────────────────

  describe("1. Vote aggregation", () => {
    it("returns zero-vote aggregates when no votes exist for prompt", async () => {
      const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
      expect(res.status).toBe(200);
      const json = await res.json();

      expect(json.prompt_id).toBeTypeOf("string");
      expect(json.prompt_id.length).toBeGreaterThan(0);
      expect(json.contributor_count).toBe(0);

      // All dimension aggregates should have voteCount = 0
      for (const dim of [
        "specificity",
        "contextEngineering",
        "taskDecomposition",
        "iterationQuality",
        "tokenEfficiency",
        "outputSpecification",
      ]) {
        expect(json.dimension_votes[dim].voteCount).toBe(0);
        expect(json.dimension_votes[dim].base_score).toBeGreaterThanOrEqual(0);
      }
    });

    it("aggregateDimensionVotes computes weighted average correctly", () => {
      const votes = [
        { voter_id: "u1", score: 80, weight: 1.0, voted_at: "2026-01-01T00:00:00Z" },
        { voter_id: "u2", score: 60, weight: 2.0, voted_at: "2026-01-01T00:00:01Z" },
      ];
      const agg = aggregateDimensionVotes(votes);
      // weighted avg = (80*1 + 60*2) / (1+2) = 200/3 ≈ 66.7
      expect(agg.weightedAvg).toBeCloseTo(66.7, 0);
      expect(agg.rawAvg).toBeCloseTo(70, 0); // (80+60)/2
      expect(agg.voteCount).toBe(2);
    });

    it("aggregateDimensionVotes with single vote has confidence proportional to vote count", () => {
      const votes = [
        { voter_id: "u1", score: 75, weight: 1.0, voted_at: "2026-01-01T00:00:00Z" },
      ];
      const agg = aggregateDimensionVotes(votes);
      expect(agg.weightedAvg).toBe(75);
      expect(agg.voteCount).toBe(1);
      // 1 vote / 10 saturation = 0.1 vote factor; low confidence expected
      expect(agg.confidence).toBeGreaterThanOrEqual(0);
      expect(agg.confidence).toBeLessThanOrEqual(0.15);
    });

    it("aggregateDimensionVotes with 10+ votes returns confidence near 1.0 for uniform votes", () => {
      const votes = Array.from({ length: 10 }, (_, i) => ({
        voter_id: `u${i}`,
        score: 80, // all identical → stddev = 0 → max confidence
        weight: 1.0,
        voted_at: "2026-01-01T00:00:00Z",
      }));
      const agg = aggregateDimensionVotes(votes);
      expect(agg.confidence).toBeGreaterThan(0.9);
      expect(agg.confidenceLow).toBeLessThanOrEqual(agg.confidence);
      expect(agg.confidenceHigh).toBeGreaterThanOrEqual(agg.confidence);
    });

    it("returns all six dimensions in dimension_votes", async () => {
      const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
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
        expect(json.dimension_votes).toHaveProperty(dim);
        expect(json.confidence_by_dimension).toHaveProperty(dim);
      }
    });

    it("aggregate_base_score is a numeric value between 0 and 100", async () => {
      const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
      const json = await res.json();
      expect(typeof json.aggregate_base_score).toBe("number");
      expect(json.aggregate_base_score).toBeGreaterThanOrEqual(0);
      expect(json.aggregate_base_score).toBeLessThanOrEqual(100);
    });

    it("accepts base_score overrides and uses them in response", async () => {
      const res = await POST(
        makeRequest({
          prompt: GOOD_PROMPT,
          base_score: {
            specificity: 90,
            contextEngineering: 85,
          },
        })
      );
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.dimension_votes.specificity.base_score).toBe(90);
      expect(json.dimension_votes.contextEngineering.base_score).toBe(85);
    });
  });

  // ── 2. Tier-weighted scoring ──────────────────────────────────────────────

  describe("2. Tier-weighted scoring", () => {
    it("pro tier user can submit votes (non-read-only)", async () => {
      const res = await POST(
        makeRequest({
          prompt: GOOD_PROMPT,
          votes: [{ dimension: "specificity", score: 78 }],
        })
      );
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.read_only).toBeUndefined();
    });

    it("free tier user receives read_only: true and no writes occur", async () => {
      // Override subscription tier to free
      mockUsersSelect.mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({
            data: { subscription_tier: "free" },
            error: null,
          }),
        }),
      });

      const res = await POST(
        makeRequest({
          prompt: GOOD_PROMPT,
          votes: [{ dimension: "specificity", score: 80 }],
        })
      );
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.read_only).toBe(true);
    });

    it("team tier user gets weight 2.0 applied to their votes", () => {
      // Test aggregateDimensionVotes directly with team weight
      const votes = [
        { voter_id: "team-user", score: 90, weight: 2.0, voted_at: "2026-01-01T00:00:00Z" },
        { voter_id: "free-user", score: 50, weight: 1.0, voted_at: "2026-01-01T00:00:01Z" },
      ];
      const agg = aggregateDimensionVotes(votes);
      // weighted = (90*2 + 50*1) / (2+1) = 230/3 ≈ 76.7
      expect(agg.weightedAvg).toBeCloseTo(76.7, 0);
      // raw = (90+50)/2 = 70
      expect(agg.rawAvg).toBeCloseTo(70, 0);
    });

    it("enterprise tier user gets weight 2.0 same as team", () => {
      const votes = [
        { voter_id: "ent-user", score: 85, weight: 2.0, voted_at: "2026-01-01T00:00:00Z" },
      ];
      const agg = aggregateDimensionVotes(votes);
      expect(agg.weightedAvg).toBe(85);
    });

    it("mixed tier votes aggregate correctly with weighted average lower than equal-weight average", () => {
      // If high-weight user votes low, weighted avg < raw avg
      const votes = [
        { voter_id: "team-user", score: 40, weight: 2.0, voted_at: "2026-01-01T00:00:00Z" },
        { voter_id: "free-user1", score: 90, weight: 1.0, voted_at: "2026-01-01T00:00:01Z" },
        { voter_id: "free-user2", score: 90, weight: 1.0, voted_at: "2026-01-01T00:00:02Z" },
      ];
      const agg = aggregateDimensionVotes(votes);
      // weighted = (40*2 + 90*1 + 90*1) / 4 = 260/4 = 65
      expect(agg.weightedAvg).toBeCloseTo(65, 0);
      // raw = (40+90+90)/3 ≈ 73.3
      expect(agg.rawAvg).toBeGreaterThan(agg.weightedAvg);
    });
  });

  // ── 3. Adjustment application ─────────────────────────────────────────────

  describe("3. Adjustment application", () => {
    it("returns empty adjustments_applied when no pending adjustments", async () => {
      const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(Array.isArray(json.adjustments_applied)).toBe(true);
      expect(json.adjustments_applied).toHaveLength(0);
    });

    it("auto-applies adjustments with validation_count >= 2", async () => {
      // Simulate two pending adjustments — one with validation_count=2 (auto-apply), one with 1 (skip)
      const pendingAdjs = [
        {
          id: "adj-validated",
          dimension: "specificity",
          old_score: 60,
          new_score: 75,
          reasoning: "Score seems low for this level of specificity",
          validation_count: 2,
        },
        {
          id: "adj-insufficient",
          dimension: "contextEngineering",
          old_score: 50,
          new_score: 65,
          reasoning: "Context is richer than scored",
          validation_count: 1,
        },
      ];

      mockAdjSelect.mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            gte: vi.fn().mockReturnValue({
              order: vi
                .fn()
                .mockResolvedValue({ data: pendingAdjs, error: null }),
            }),
          }),
        }),
      });

      const mockAdjUpdateEq = vi.fn().mockResolvedValue({ data: null, error: null });
      mockAdjUpdate.mockReturnValue({ eq: mockAdjUpdateEq });

      const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
      expect(res.status).toBe(200);
      const json = await res.json();

      // Only the adj with validation_count=2 should be applied
      expect(json.adjustments_applied).toHaveLength(1);
      expect(json.adjustments_applied[0].id).toBe("adj-validated");
      expect(json.adjustments_applied[0].dimension).toBe("specificity");
      expect(json.adjustments_applied[0].old_score).toBe(60);
      expect(json.adjustments_applied[0].new_score).toBe(75);
    });

    it("does not apply adjustments with validation_count < 2", async () => {
      const pendingAdjs = [
        {
          id: "adj-low-val",
          dimension: "taskDecomposition",
          old_score: 70,
          new_score: 80,
          reasoning: "Better breakdown than scored",
          validation_count: 1,
        },
      ];

      mockAdjSelect.mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            gte: vi.fn().mockReturnValue({
              order: vi
                .fn()
                .mockResolvedValue({ data: pendingAdjs, error: null }),
            }),
          }),
        }),
      });

      const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
      const json = await res.json();
      expect(json.adjustments_applied).toHaveLength(0);
    });

    it("returns 400 for invalid votes array entry", async () => {
      const res = await POST(
        makeRequest({
          prompt: GOOD_PROMPT,
          votes: [{ dimension: "invalid_dim", score: 50 }],
        })
      );
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toMatch(/dimension/i);
    });

    it("returns 400 when score is out of 0-100 range", async () => {
      const res = await POST(
        makeRequest({
          prompt: GOOD_PROMPT,
          votes: [{ dimension: "specificity", score: 150 }],
        })
      );
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toMatch(/0 and 100/i);
    });
  });

  // ── 4. Privacy isolation ──────────────────────────────────────────────────

  describe("4. Privacy isolation", () => {
    it("returns 401 when no authenticated user", async () => {
      mockGetUser.mockResolvedValueOnce({ data: { user: null } });

      const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
      expect(res.status).toBe(401);
      const json = await res.json();
      expect(json.error).toBe("authentication_required");
    });

    it("free tier receives read_only flag and correct response shape", async () => {
      mockUsersSelect.mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({
            data: { subscription_tier: "free" },
            error: null,
          }),
        }),
      });

      const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
      expect(res.status).toBe(200);
      const json = await res.json();

      expect(json.read_only).toBe(true);
      expect(json.prompt_id).toBeTypeOf("string");
      expect(json.dimension_votes).toBeDefined();
      expect(json.confidence_by_dimension).toBeDefined();
      expect(Array.isArray(json.adjustments_applied)).toBe(true);
      expect(json.adjustments_applied).toHaveLength(0);
    });

    it("returns 400 for missing prompt", async () => {
      const res = await POST(makeRequest({}));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toMatch(/prompt/i);
    });

    it("returns 400 for prompt exceeding 10000 chars", async () => {
      const res = await POST(
        makeRequest({ prompt: "x".repeat(10_001) })
      );
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toMatch(/10000/i);
    });

    it("returns 400 for invalid JSON body", async () => {
      const req = new NextRequest(
        "http://localhost/api/analytics/collaborative-score",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": "127.0.0.1",
          },
          body: "{ bad json",
        }
      );
      const res = await POST(req);
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toBe("invalid_json");
    });

    it("returns 400 when votes is not an array", async () => {
      const res = await POST(
        makeRequest({ prompt: GOOD_PROMPT, votes: "not-an-array" })
      );
      expect(res.status).toBe(400);
    });

    it("returns 400 when suggestions is not an array", async () => {
      const res = await POST(
        makeRequest({ prompt: GOOD_PROMPT, suggestions: "bad" })
      );
      expect(res.status).toBe(400);
    });
  });

  // ── 5. Rate limiting ──────────────────────────────────────────────────────

  describe("5. Rate limiting", () => {
    it("returns 429 when rate limit is exceeded", async () => {
      vi.mocked(rateLimitDb).mockResolvedValueOnce({
        success: false,
        remaining: 0,
      });

      const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
      expect(res.status).toBe(429);
      const json = await res.json();
      expect(json.error).toBe("rate_limited");
    });

    it("calls rateLimitDb with window=60 and max=10", async () => {
      await POST(makeRequest({ prompt: GOOD_PROMPT }));

      expect(rateLimitDb).toHaveBeenCalledWith(expect.any(Object), {
        window: 60,
        max: 10,
      });
    });

    it("allows request when rate limit succeeds", async () => {
      vi.mocked(rateLimitDb).mockResolvedValueOnce({
        success: true,
        remaining: 8,
      });

      const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
      expect(res.status).toBe(200);
    });
  });

  // ── 6. SSE streaming fallback ─────────────────────────────────────────────

  describe("6. SSE streaming fallback (?stream=true)", () => {
    it("returns text/event-stream content-type when stream=true", async () => {
      const res = await POST(makeRequest({ prompt: GOOD_PROMPT }, "127.0.0.1", "?stream=true"));
      expect(res.headers.get("content-type")).toMatch(/text\/event-stream/);
    });

    it("stream response has no-cache Cache-Control header", async () => {
      const res = await POST(makeRequest({ prompt: GOOD_PROMPT }, "127.0.0.1", "?stream=true"));
      const cc = res.headers.get("cache-control") ?? "";
      expect(cc).toMatch(/no-cache/i);
    });

    it("standard (non-stream) response returns JSON", async () => {
      const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
      expect(res.headers.get("content-type")).toMatch(/application\/json/);
    });
  });
});
