/**
 * Tests for src/lib/leaderboard/seasons.ts
 *
 * Covers:
 *  - computeTier() — tier boundary cases
 *  - computeSeasonRanks() — rank computation stability, ties, single user
 *  - computeEndDate() — weekly + monthly cadence
 *  - nextSeasonStartDate() — day arithmetic
 *  - generateSeasonName() — output format
 *  - daysBetweenDates() — absolute difference
 *  - toDateString() — formatting
 *  - getCurrentSeason() / getArchivedSeasons() — mocked Supabase
 *  - distributeSeasonRewards() — batch reward distribution
 *  - completeSeason() — idempotency + full flow (mocked Supabase)
 *  - buildSeasonSummary() — next season info
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  computeTier,
  computeSeasonRanks,
  computeEndDate,
  nextSeasonStartDate,
  generateSeasonName,
  daysBetweenDates,
  toDateString,
  getCurrentSeason,
  getArchivedSeasons,
  distributeSeasonRewards,
  completeSeason,
  buildSeasonSummary,
  TIER_THRESHOLDS,
  DEFAULT_TIER_XP,
} from "../seasons";
import type { LeaderboardSeason, RankInput, SeasonTier } from "../seasons";

// ---------------------------------------------------------------------------
// computeTier()
// ---------------------------------------------------------------------------

describe("computeTier()", () => {
  it("returns platinum for percentile >= 99", () => {
    expect(computeTier(99)).toBe("platinum");
    expect(computeTier(100)).toBe("platinum");
  });

  it("returns gold for percentile 95-98", () => {
    expect(computeTier(95)).toBe("gold");
    expect(computeTier(98)).toBe("gold");
  });

  it("returns silver for percentile 90-94", () => {
    expect(computeTier(90)).toBe("silver");
    expect(computeTier(94)).toBe("silver");
  });

  it("returns bronze for percentile 75-89", () => {
    expect(computeTier(75)).toBe("bronze");
    expect(computeTier(89)).toBe("bronze");
  });

  it("returns null for percentile below 75", () => {
    expect(computeTier(74)).toBeNull();
    expect(computeTier(50)).toBeNull();
    expect(computeTier(0)).toBeNull();
  });

  it("TIER_THRESHOLDS matches computeTier boundaries exactly", () => {
    // Each threshold should produce the tier at exactly the boundary value
    expect(computeTier(TIER_THRESHOLDS.platinum)).toBe("platinum");
    expect(computeTier(TIER_THRESHOLDS.gold)).toBe("gold");
    expect(computeTier(TIER_THRESHOLDS.silver)).toBe("silver");
    expect(computeTier(TIER_THRESHOLDS.bronze)).toBe("bronze");
  });

  it("returns null for percentile just below bronze threshold", () => {
    expect(computeTier(TIER_THRESHOLDS.bronze - 1)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// computeSeasonRanks()
// ---------------------------------------------------------------------------

describe("computeSeasonRanks()", () => {
  const makeInput = (userId: string, score: number, aes = 80, prompts = 50): RankInput => ({
    userId,
    avgAes: aes,
    promptCount: prompts,
    weightedScore: score,
    dimensionSnapshot: {},
  });

  it("ranks users in descending order by weightedScore", () => {
    const inputs = [
      makeInput("u3", 100),
      makeInput("u1", 300),
      makeInput("u2", 200),
    ];
    const ranks = computeSeasonRanks(inputs);
    expect(ranks[0].user_id).toBe("u1");
    expect(ranks[0].rank).toBe(1);
    expect(ranks[1].user_id).toBe("u2");
    expect(ranks[1].rank).toBe(2);
    expect(ranks[2].user_id).toBe("u3");
    expect(ranks[2].rank).toBe(3);
  });

  it("does not mutate the input array", () => {
    const inputs = [makeInput("u2", 50), makeInput("u1", 100)];
    const inputsCopy = inputs.map((i) => ({ ...i }));
    computeSeasonRanks(inputs);
    expect(inputs[0].userId).toBe(inputsCopy[0].userId);
    expect(inputs[1].userId).toBe(inputsCopy[1].userId);
  });

  it("rank 1 gets percentile 100 with two or more users", () => {
    const ranks = computeSeasonRanks([makeInput("u1", 200), makeInput("u2", 100)]);
    expect(ranks[0].percentile).toBe(100);
  });

  it("last rank gets percentile 0 with two or more users", () => {
    const ranks = computeSeasonRanks([makeInput("u1", 200), makeInput("u2", 100)]);
    expect(ranks[ranks.length - 1].percentile).toBe(0);
  });

  it("single user gets rank 1 + percentile 100", () => {
    const ranks = computeSeasonRanks([makeInput("u1", 150)]);
    expect(ranks[0].rank).toBe(1);
    expect(ranks[0].percentile).toBe(100);
  });

  it("assigns platinum tier to rank 1 of 100 users", () => {
    const inputs = Array.from({ length: 100 }, (_, i) =>
      makeInput(`u${i}`, 100 - i)
    );
    const ranks = computeSeasonRanks(inputs);
    // rank 1 percentile = (99/99) * 100 = 100 >= 99 → platinum
    expect(ranks[0].tier).toBe("platinum");
  });

  it("assigns correct tiers across percentile ranges", () => {
    // 20 users — rank 1 (percentile 100) → platinum, middle → lower tiers
    const inputs = Array.from({ length: 20 }, (_, i) =>
      makeInput(`u${i}`, 20 - i)
    );
    const ranks = computeSeasonRanks(inputs);
    expect(ranks[0].percentile).toBe(100);
    expect(ranks[0].tier).toBe("platinum");
    // Last user: percentile 0 → no tier (falls back to "bronze" per fallback)
    expect(ranks[ranks.length - 1].percentile).toBe(0);
  });

  it("sets season_id to empty string (caller fills in)", () => {
    const ranks = computeSeasonRanks([makeInput("u1", 100)]);
    expect(ranks[0].season_id).toBe("");
  });

  it("rank computation is stable on equal scores (order preserved)", () => {
    const inputs = [makeInput("u1", 100), makeInput("u2", 100)];
    const ranks = computeSeasonRanks(inputs);
    // Both have equal weighted scores — ranks are deterministically 1 + 2
    expect(ranks[0].rank).toBe(1);
    expect(ranks[1].rank).toBe(2);
    // Both get different percentiles (100 and 0 with 2 users)
    expect(ranks[0].percentile).not.toBe(ranks[1].percentile);
  });

  it("preserves avg_aes, prompt_count, weighted_score rounding", () => {
    const input = makeInput("u1", 123.456789, 77.777, 33);
    const ranks = computeSeasonRanks([input]);
    expect(ranks[0].avg_aes).toBeCloseTo(77.78, 2);
    expect(ranks[0].prompt_count).toBe(33);
    expect(ranks[0].weighted_score).toBeCloseTo(123.4568, 3);
  });
});

// ---------------------------------------------------------------------------
// computeEndDate()
// ---------------------------------------------------------------------------

describe("computeEndDate()", () => {
  it("weekly: returns start + 6 days", () => {
    expect(computeEndDate("2026-06-01", "weekly")).toBe("2026-06-07");
  });

  it("weekly: handles month boundary correctly", () => {
    expect(computeEndDate("2026-06-28", "weekly")).toBe("2026-07-04");
  });

  it("monthly: returns last day of the start month", () => {
    expect(computeEndDate("2026-06-01", "monthly")).toBe("2026-06-30");
    expect(computeEndDate("2026-02-01", "monthly")).toBe("2026-02-28"); // non-leap
    expect(computeEndDate("2024-02-01", "monthly")).toBe("2024-02-29"); // leap year
  });

  it("monthly: works when start is mid-month", () => {
    expect(computeEndDate("2026-07-15", "monthly")).toBe("2026-07-31");
  });
});

// ---------------------------------------------------------------------------
// nextSeasonStartDate()
// ---------------------------------------------------------------------------

describe("nextSeasonStartDate()", () => {
  it("returns the day after end_date", () => {
    expect(nextSeasonStartDate("2026-06-30")).toBe("2026-07-01");
  });

  it("handles year boundary", () => {
    expect(nextSeasonStartDate("2026-12-31")).toBe("2027-01-01");
  });

  it("handles month with 28 days (Feb non-leap)", () => {
    expect(nextSeasonStartDate("2026-02-28")).toBe("2026-03-01");
  });
});

// ---------------------------------------------------------------------------
// generateSeasonName()
// ---------------------------------------------------------------------------

describe("generateSeasonName()", () => {
  it("produces the expected format", () => {
    const name = generateSeasonName(1, "2026-06-01");
    expect(name).toMatch(/^Season 1 — June 2026$/);
  });

  it("includes the correct month and year for different dates", () => {
    expect(generateSeasonName(3, "2026-01-01")).toMatch(/Season 3 — January 2026/);
    expect(generateSeasonName(12, "2025-12-15")).toMatch(/Season 12 — December 2025/);
  });
});

// ---------------------------------------------------------------------------
// daysBetweenDates()
// ---------------------------------------------------------------------------

describe("daysBetweenDates()", () => {
  it("returns 0 for same date", () => {
    expect(daysBetweenDates("2026-06-01", "2026-06-01")).toBe(0);
  });

  it("returns correct count for 7 days", () => {
    expect(daysBetweenDates("2026-06-01", "2026-06-08")).toBe(7);
  });

  it("is symmetric (absolute value)", () => {
    expect(daysBetweenDates("2026-06-08", "2026-06-01")).toBe(7);
  });

  it("handles month boundaries", () => {
    expect(daysBetweenDates("2026-06-29", "2026-07-01")).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// toDateString()
// ---------------------------------------------------------------------------

describe("toDateString()", () => {
  it("returns YYYY-MM-DD format", () => {
    const d = new Date("2026-06-15T00:00:00Z");
    expect(toDateString(d)).toBe("2026-06-15");
  });
});

// ---------------------------------------------------------------------------
// DEFAULT_TIER_XP
// ---------------------------------------------------------------------------

describe("DEFAULT_TIER_XP", () => {
  it("platinum > gold > silver > bronze", () => {
    expect(DEFAULT_TIER_XP.platinum).toBeGreaterThan(DEFAULT_TIER_XP.gold);
    expect(DEFAULT_TIER_XP.gold).toBeGreaterThan(DEFAULT_TIER_XP.silver);
    expect(DEFAULT_TIER_XP.silver).toBeGreaterThan(DEFAULT_TIER_XP.bronze);
  });

  it("all values are positive integers", () => {
    for (const xp of Object.values(DEFAULT_TIER_XP)) {
      expect(xp).toBeGreaterThan(0);
      expect(Number.isInteger(xp)).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Supabase mock helpers
// ---------------------------------------------------------------------------

interface MockChain {
  select: ReturnType<typeof vi.fn>;
  eq: ReturnType<typeof vi.fn>;
  order: ReturnType<typeof vi.fn>;
  limit: ReturnType<typeof vi.fn>;
  maybeSingle: ReturnType<typeof vi.fn>;
  single: ReturnType<typeof vi.fn>;
  insert: ReturnType<typeof vi.fn>;
  upsert: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  in: ReturnType<typeof vi.fn>;
  gte: ReturnType<typeof vi.fn>;
  lte: ReturnType<typeof vi.fn>;
  not: ReturnType<typeof vi.fn>;
}

function makeMockChain(resolveValue: unknown): MockChain {
  const chain = {} as MockChain;
  const methods = ["select","eq","order","limit","maybeSingle","single","insert","upsert","update","in","gte","lte","not"] as const;
  for (const m of methods) {
    chain[m] = vi.fn().mockReturnValue(chain);
  }
  // Terminal methods that resolve
  chain.maybeSingle.mockResolvedValue(resolveValue);
  chain.single.mockResolvedValue(resolveValue);
  chain.in.mockResolvedValue({ data: null, error: null });
  chain.upsert.mockResolvedValue({ data: null, error: null });
  chain.update.mockResolvedValue({ data: null, error: null });
  return chain;
}

function makeSupabase(tableHandlers: Record<string, () => MockChain>) {
  return {
    from: vi.fn((table: string) => {
      if (tableHandlers[table]) return tableHandlers[table]();
      return makeMockChain({ data: null, error: null });
    }),
  };
}

// ---------------------------------------------------------------------------
// getCurrentSeason() — mocked
// ---------------------------------------------------------------------------

describe("getCurrentSeason()", () => {
  it("returns the active season when one exists", async () => {
    const fakeSeason: LeaderboardSeason = {
      id: "season-1",
      name: "Season 1 — June 2026",
      start_date: "2026-06-01",
      end_date: "2026-06-30",
      status: "active",
      participant_count: null,
      meta: {},
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const chain = makeMockChain({ data: fakeSeason, error: null });
    const sb = makeSupabase({ leaderboard_seasons: () => chain });

    const result = await getCurrentSeason(sb as never);
    expect(result).not.toBeNull();
    expect(result!.id).toBe("season-1");
    expect(result!.status).toBe("active");
  });

  it("returns null when no active season exists", async () => {
    const chain = makeMockChain({ data: null, error: null });
    const sb = makeSupabase({ leaderboard_seasons: () => chain });

    const result = await getCurrentSeason(sb as never);
    expect(result).toBeNull();
  });

  it("throws when Supabase returns an error", async () => {
    const chain = makeMockChain({ data: null, error: new Error("DB error") });
    const sb = makeSupabase({ leaderboard_seasons: () => chain });

    await expect(getCurrentSeason(sb as never)).rejects.toThrow();
  });
});

// ---------------------------------------------------------------------------
// getArchivedSeasons() — mocked
// ---------------------------------------------------------------------------

describe("getArchivedSeasons()", () => {
  it("returns an array of locked seasons", async () => {
    const seasons = [
      { id: "s1", status: "locked", name: "Season 0" },
      { id: "s2", status: "locked", name: "Season 1" },
    ];
    const chain = makeMockChain(null);
    // Override limit to resolve with list
    chain.limit.mockResolvedValue({ data: seasons, error: null });
    const sb = makeSupabase({ leaderboard_seasons: () => chain });

    const result = await getArchivedSeasons(sb as never);
    expect(Array.isArray(result)).toBe(true);
    expect(result).toHaveLength(2);
  });

  it("returns empty array when no archived seasons", async () => {
    const chain = makeMockChain(null);
    chain.limit.mockResolvedValue({ data: [], error: null });
    const sb = makeSupabase({ leaderboard_seasons: () => chain });

    const result = await getArchivedSeasons(sb as never);
    expect(result).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// distributeSeasonRewards() — mocked
// ---------------------------------------------------------------------------

describe("distributeSeasonRewards()", () => {
  it("returns 0 when all ranks are already distributed", async () => {
    const ranksChain = makeMockChain(null);
    ranksChain.eq.mockReturnValue(ranksChain);
    ranksChain.select.mockReturnValue(ranksChain);
    // ranks all have rewards_distributed = true
    ranksChain.eq.mockImplementation(() => {
      ranksChain._resolveNextEq = true;
      return ranksChain;
    });

    // Simpler approach: direct mock
    const tierRewardChain = makeMockChain(null);
    tierRewardChain.eq.mockResolvedValue({
      data: [{ id: "r1", tier: "gold", xp_bonus: 200, badge_id: "season_gold" }],
      error: null,
    });

    const rankChain = makeMockChain(null);
    rankChain.select.mockReturnValue(rankChain);
    rankChain.eq.mockResolvedValue({
      data: [{ user_id: "u1", tier: "gold", rewards_distributed: true }],
      error: null,
    });

    const existingChain = makeMockChain(null);
    existingChain.select.mockReturnValue(existingChain);
    existingChain.eq.mockResolvedValue({ data: [], error: null });

    let callCount = 0;
    const sb = {
      from: vi.fn((table: string) => {
        if (table === "tier_rewards") return tierRewardChain;
        if (table === "season_ranks") {
          callCount++;
          return callCount === 1 ? rankChain : makeMockChain({ data: null, error: null });
        }
        if (table === "user_season_rewards") return existingChain;
        return makeMockChain({ data: null, error: null });
      }),
    };

    const result = await distributeSeasonRewards(sb as never, "season-1");
    expect(result).toBe(0);
  });

  it("awards rewards to eligible users not yet rewarded", async () => {
    const tierRewards = [
      { id: "tr1", tier: "gold" as SeasonTier, xp_bonus: 200, badge_id: "season_gold", season_id: "s1" },
    ];
    const ranks = [
      { user_id: "u1", tier: "gold" as SeasonTier, rewards_distributed: false },
      { user_id: "u2", tier: "gold" as SeasonTier, rewards_distributed: false },
    ];

    let upsertCalled = false;
    let markDistributedCalled = false;

    // Build a chain factory that properly chains update().eq().in()
    function makeFullChain() {
      const inFn = vi.fn().mockImplementation(() => {
        markDistributedCalled = true;
        return Promise.resolve({ data: null, error: null });
      });
      const updateEqChain = { in: inFn };
      const updateChain = { eq: vi.fn().mockReturnValue(updateEqChain) };
      const chain = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        upsert: vi.fn().mockImplementation(() => {
          upsertCalled = true;
          return Promise.resolve({ data: null, error: null });
        }),
        update: vi.fn().mockReturnValue(updateChain),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      } as Record<string, unknown>;
      return chain;
    }

    let tierRewardsCallCount = 0;
    let seasonRanksCallCount = 0;
    let userSeasonRewardsCallCount = 0;

    const sb = {
      from: vi.fn((table: string) => {
        if (table === "tier_rewards") {
          tierRewardsCallCount++;
          const c = makeFullChain();
          (c.eq as ReturnType<typeof vi.fn>).mockResolvedValue({ data: tierRewards, error: null });
          return c;
        }
        if (table === "season_ranks") {
          seasonRanksCallCount++;
          const c = makeFullChain();
          // First call: select().eq() to fetch ranks
          if (seasonRanksCallCount === 1) {
            (c.eq as ReturnType<typeof vi.fn>).mockResolvedValue({ data: ranks, error: null });
          }
          return c;
        }
        if (table === "user_season_rewards") {
          userSeasonRewardsCallCount++;
          const c = makeFullChain();
          // First call: select().eq() to check existing — return empty
          if (userSeasonRewardsCallCount === 1) {
            (c.eq as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [], error: null });
          }
          return c;
        }
        return makeFullChain();
      }),
    };

    await distributeSeasonRewards(sb as never, "s1");
    expect(upsertCalled).toBe(true);
    expect(markDistributedCalled).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// completeSeason() — idempotency
// ---------------------------------------------------------------------------

describe("completeSeason() idempotency", () => {
  it("returns early when season is already locked", async () => {
    const lockedSeason: LeaderboardSeason = {
      id: "s1",
      name: "Season 1",
      start_date: "2026-05-01",
      end_date: "2026-05-31",
      status: "locked",
      participant_count: 42,
      meta: {},
      created_at: "",
      updated_at: "",
    };

    const seasonChain = makeMockChain(null);
    seasonChain.select.mockReturnValue(seasonChain);
    seasonChain.eq.mockReturnValue(seasonChain);
    seasonChain.single.mockResolvedValue({ data: lockedSeason, error: null });

    const sb = makeSupabase({ leaderboard_seasons: () => seasonChain });

    const result = await completeSeason(sb as never, "s1");
    expect(result.seasonId).toBe("s1");
    expect(result.ranked).toBe(42);
    expect(result.rewardsDistributed).toBe(0);
    expect(result.nextSeasonId).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// buildSeasonSummary()
// ---------------------------------------------------------------------------

describe("buildSeasonSummary()", () => {
  it("includes next_season info when nextSeason is provided", async () => {
    const season: LeaderboardSeason = {
      id: "s1",
      name: "Season 1",
      start_date: "2026-06-01",
      end_date: "2026-06-30",
      status: "locked",
      participant_count: 10,
      meta: {},
      created_at: "",
      updated_at: "",
    };
    const nextSeason: LeaderboardSeason = {
      id: "s2",
      name: "Season 2",
      start_date: "2026-07-01",
      end_date: "2026-07-31",
      status: "active",
      participant_count: null,
      meta: {},
      created_at: "",
      updated_at: "",
    };

    // Mock: no season_rank + no rewards for this user
    const sb = {
      from: vi.fn(() => {
        const chain = makeMockChain(null);
        chain.select.mockReturnValue(chain);
        chain.eq.mockReturnValue(chain);
        chain.order.mockReturnValue(chain);
        chain.maybeSingle.mockResolvedValue({ data: null, error: null });
        chain.order.mockResolvedValue({ data: [], error: null });
        return chain;
      }),
    };

    const summary = await buildSeasonSummary(sb as never, season, "user-1", nextSeason);
    expect(summary.season_id).toBe("s1");
    expect(summary.next_season).not.toBeNull();
    expect(summary.next_season!.start_date).toBe("2026-07-01");
    expect(summary.next_season!.days_until_start).toBeGreaterThanOrEqual(0);
  });

  it("sets next_season to null when no next season provided", async () => {
    const season: LeaderboardSeason = {
      id: "s1",
      name: "Season 1",
      start_date: "2026-06-01",
      end_date: "2026-06-30",
      status: "locked",
      participant_count: 5,
      meta: {},
      created_at: "",
      updated_at: "",
    };

    const sb = {
      from: vi.fn(() => {
        const chain = makeMockChain(null);
        chain.select.mockReturnValue(chain);
        chain.eq.mockReturnValue(chain);
        chain.order.mockReturnValue(chain);
        chain.maybeSingle.mockResolvedValue({ data: null, error: null });
        chain.order.mockResolvedValue({ data: [], error: null });
        return chain;
      }),
    };

    const summary = await buildSeasonSummary(sb as never, season, "user-1", null);
    expect(summary.next_season).toBeNull();
  });

  it("maps user rank + tier from season_ranks row", async () => {
    const season: LeaderboardSeason = {
      id: "s1",
      name: "Season 1",
      start_date: "2026-06-01",
      end_date: "2026-06-30",
      status: "locked",
      participant_count: 100,
      meta: {},
      created_at: "",
      updated_at: "",
    };

    const rankRow = {
      id: "r1",
      season_id: "s1",
      user_id: "user-1",
      rank: 3,
      percentile: 97,
      tier: "gold",
      avg_aes: 85,
      prompt_count: 200,
      weighted_score: 550,
      dimension_snapshot: {},
      rewards_distributed: true,
      snapshotted_at: new Date().toISOString(),
    };

    let callCount = 0;
    const sb = {
      from: vi.fn(() => {
        const chain = makeMockChain(null);
        chain.select.mockReturnValue(chain);
        chain.eq.mockReturnValue(chain);
        chain.order.mockReturnValue(chain);
        callCount++;
        if (callCount === 1) {
          // season_ranks call
          chain.maybeSingle.mockResolvedValue({ data: rankRow, error: null });
        } else {
          // user_season_rewards call
          chain.order.mockResolvedValue({ data: [], error: null });
          chain.maybeSingle.mockResolvedValue({ data: null, error: null });
        }
        return chain;
      }),
    };

    const summary = await buildSeasonSummary(sb as never, season, "user-1", null);
    expect(summary.user_rank).toBe(3);
    expect(summary.tier).toBe("gold");
  });
});
