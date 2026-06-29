/**
 * Tests for src/lib/leaderboard/streak-engine.ts
 *
 * Covers:
 *   - streakMultiplier() formula
 *   - isStreakBroken() logic
 *   - daysBetween() helper
 *   - todayUTC() shape
 *   - recordStreakActivity() via mocked Supabase
 *   - checkStreakBroken() via mocked Supabase
 *   - getStreakStats() via mocked Supabase
 *   - momentumScore() streak multiplier integration (from @/lib/leaderboard)
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  streakMultiplier,
  isStreakBroken,
  daysBetween,
  todayUTC,
  recordStreakActivity,
  checkStreakBroken,
  getStreakStats,
} from "../streak-engine";
import { momentumScore } from "@/lib/leaderboard";

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

describe("todayUTC()", () => {
  it("returns a YYYY-MM-DD string", () => {
    expect(todayUTC()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("daysBetween()", () => {
  it("returns 0 for the same date", () => {
    expect(daysBetween("2025-01-01", "2025-01-01")).toBe(0);
  });

  it("returns 1 for consecutive days", () => {
    expect(daysBetween("2025-01-01", "2025-01-02")).toBe(1);
  });

  it("returns 7 for a week apart", () => {
    expect(daysBetween("2025-01-01", "2025-01-08")).toBe(7);
  });

  it("returns a negative number when from > to", () => {
    expect(daysBetween("2025-01-10", "2025-01-08")).toBe(-2);
  });
});

describe("isStreakBroken()", () => {
  it("returns false when lastActivityDate is null (streak never started)", () => {
    expect(isStreakBroken(null, "2025-06-10")).toBe(false);
  });

  it("returns false when last activity is today", () => {
    expect(isStreakBroken("2025-06-10", "2025-06-10")).toBe(false);
  });

  it("returns false when last activity is yesterday (gap = 1)", () => {
    expect(isStreakBroken("2025-06-09", "2025-06-10")).toBe(false);
  });

  it("returns true when last activity is 2 days ago (gap = 2)", () => {
    expect(isStreakBroken("2025-06-08", "2025-06-10")).toBe(true);
  });

  it("returns true when last activity is much older", () => {
    expect(isStreakBroken("2025-01-01", "2025-06-10")).toBe(true);
  });
});

describe("streakMultiplier()", () => {
  it("returns 1.0 for 0 streak days", () => {
    expect(streakMultiplier(0)).toBe(1.0);
  });

  it("returns 1.1 for 1 streak day", () => {
    expect(streakMultiplier(1)).toBeCloseTo(1.1);
  });

  it("returns 1.7 for 7 streak days", () => {
    expect(streakMultiplier(7)).toBeCloseTo(1.7);
  });

  it("returns 2.0 for 10 streak days", () => {
    expect(streakMultiplier(10)).toBeCloseTo(2.0);
  });

  it("returns 4.0 for exactly 30 streak days", () => {
    expect(streakMultiplier(30)).toBeCloseTo(4.0);
  });

  it("caps at 4.0 for streak days > 30", () => {
    expect(streakMultiplier(31)).toBeCloseTo(4.0);
    expect(streakMultiplier(100)).toBeCloseTo(4.0);
  });

  it("clamps negative values to 1.0", () => {
    expect(streakMultiplier(-5)).toBe(1.0);
  });
});

// ---------------------------------------------------------------------------
// momentumScore integration: streak multiplier baked in
// ---------------------------------------------------------------------------

describe("momentumScore() with streakDays", () => {
  it("returns same result as before when streakDays = 0 (backward-compat)", () => {
    const today = new Date().toISOString().split("T")[0];
    const withoutStreak = momentumScore(80, 50, today, 0);
    const withoutStreakOld = momentumScore(80, 50, today); // default streakDays=0
    expect(withoutStreak).toBeCloseTo(withoutStreakOld);
  });

  it("is strictly greater with a 7-day streak than with no streak", () => {
    const today = new Date().toISOString().split("T")[0];
    const noStreak = momentumScore(80, 50, today, 0);
    const withStreak = momentumScore(80, 50, today, 7);
    expect(withStreak).toBeGreaterThan(noStreak);
  });

  it("applies multiplier = 1 + 0.1 * min(streakDays, 30) correctly", () => {
    const today = new Date().toISOString().split("T")[0];
    const base = momentumScore(80, 50, today, 0);
    const withStreak10 = momentumScore(80, 50, today, 10);
    // streakMultiplier(10) = 1 + 0.1*10 = 2.0
    expect(withStreak10).toBeCloseTo(base * 2.0, 1);
  });

  it("caps multiplier effect at 30 streak days", () => {
    const today = new Date().toISOString().split("T")[0];
    const at30 = momentumScore(80, 50, today, 30);
    const at50 = momentumScore(80, 50, today, 50);
    expect(at30).toBeCloseTo(at50, 5);
  });

  it("returns 0 when promptCount < 1 regardless of streak", () => {
    expect(momentumScore(80, 0, null, 30)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// recordStreakActivity() — mocked Supabase
// ---------------------------------------------------------------------------

function makeSupabaseMock(existingRow: Record<string, unknown> | null) {
  const upsertChain = {
    select: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({
      data: { ...existingRow, user_id: "user-1" },
      error: null,
    }),
  };
  const fromMock = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: existingRow, error: null }),
    upsert: vi.fn().mockReturnValue(upsertChain),
    update: vi.fn().mockReturnThis(),
    lt: vi.fn().mockReturnThis(),
    gt: vi.fn().mockReturnThis(),
    in: vi.fn().mockResolvedValue({ data: null, error: null }),
  };
  return {
    from: vi.fn().mockReturnValue(fromMock),
    _fromMock: fromMock,
    _upsertChain: upsertChain,
  };
}

describe("recordStreakActivity()", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates a new streak row (streak=1) when no prior row exists", async () => {
    const sb = makeSupabaseMock(null);
    // upsert returns a fresh row
    sb._upsertChain.single.mockResolvedValueOnce({
      data: {
        user_id: "user-1",
        current_streak_days: 1,
        last_activity_date: todayUTC(),
        max_streak_days: 1,
      },
      error: null,
    });

    const result = await recordStreakActivity(sb as never, "user-1");
    expect(result.current_streak_days).toBe(1);
    expect(result.max_streak_days).toBe(1);
  });

  it("increments streak when last activity was yesterday", async () => {
    const yesterday = (() => {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - 1);
      return d.toISOString().split("T")[0];
    })();

    const sb = makeSupabaseMock({
      user_id: "user-1",
      current_streak_days: 5,
      last_activity_date: yesterday,
      max_streak_days: 5,
    });
    sb._upsertChain.single.mockResolvedValueOnce({
      data: {
        user_id: "user-1",
        current_streak_days: 6,
        last_activity_date: todayUTC(),
        max_streak_days: 6,
      },
      error: null,
    });

    const result = await recordStreakActivity(sb as never, "user-1");
    expect(result.current_streak_days).toBe(6);
  });

  it("resets streak to 1 when last activity was 3 days ago", async () => {
    const threeDaysAgo = (() => {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - 3);
      return d.toISOString().split("T")[0];
    })();

    const sb = makeSupabaseMock({
      user_id: "user-1",
      current_streak_days: 10,
      last_activity_date: threeDaysAgo,
      max_streak_days: 10,
    });
    sb._upsertChain.single.mockResolvedValueOnce({
      data: {
        user_id: "user-1",
        current_streak_days: 1,
        last_activity_date: todayUTC(),
        max_streak_days: 10,
      },
      error: null,
    });

    const result = await recordStreakActivity(sb as never, "user-1");
    expect(result.current_streak_days).toBe(1);
    expect(result.max_streak_days).toBe(10); // max preserved
  });

  it("is idempotent when last_activity_date is already today", async () => {
    const existingRow = {
      user_id: "user-1",
      current_streak_days: 3,
      last_activity_date: todayUTC(),
      max_streak_days: 3,
    };
    const sb = makeSupabaseMock(existingRow);

    const result = await recordStreakActivity(sb as never, "user-1");
    // Should return the existing row without upserting
    expect(result.current_streak_days).toBe(3);
    expect(sb._fromMock.upsert).not.toHaveBeenCalled();
  });

  it("updates max_streak_days when new streak exceeds prior max", async () => {
    const yesterday = (() => {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - 1);
      return d.toISOString().split("T")[0];
    })();

    const sb = makeSupabaseMock({
      user_id: "user-1",
      current_streak_days: 14,
      last_activity_date: yesterday,
      max_streak_days: 14,
    });
    sb._upsertChain.single.mockResolvedValueOnce({
      data: {
        user_id: "user-1",
        current_streak_days: 15,
        last_activity_date: todayUTC(),
        max_streak_days: 15,
      },
      error: null,
    });

    const result = await recordStreakActivity(sb as never, "user-1");
    expect(result.max_streak_days).toBe(15);
  });
});

// ---------------------------------------------------------------------------
// checkStreakBroken() — mocked Supabase
// ---------------------------------------------------------------------------

describe("checkStreakBroken()", () => {
  it("returns broken=0 when no stale rows exist", async () => {
    const fromMock = {
      select: vi.fn().mockReturnThis(),
      lt: vi.fn().mockReturnThis(),
      gt: vi.fn().mockResolvedValue({ data: [], error: null }),
      update: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({ data: null, error: null }),
    };
    const sb = { from: vi.fn().mockReturnValue(fromMock) };

    const result = await checkStreakBroken(sb as never);
    expect(result.broken).toBe(0);
  });

  it("resets streaks for all stale rows and returns correct count", async () => {
    const staleUsers = [{ user_id: "u1" }, { user_id: "u2" }, { user_id: "u3" }];
    const updateMock = vi.fn().mockReturnThis();
    const inMock = vi.fn().mockResolvedValue({ data: null, error: null });

    const fromMock = {
      select: vi.fn().mockReturnThis(),
      lt: vi.fn().mockReturnThis(),
      gt: vi.fn().mockResolvedValue({ data: staleUsers, error: null }),
      update: updateMock,
      in: inMock,
    };
    const sb = { from: vi.fn().mockReturnValue(fromMock) };

    const result = await checkStreakBroken(sb as never);
    expect(result.broken).toBe(3);
    // update was called, then in() to scope to user IDs
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({ current_streak_days: 0 })
    );
  });
});

// ---------------------------------------------------------------------------
// getStreakStats() — mocked Supabase
// ---------------------------------------------------------------------------

describe("getStreakStats()", () => {
  it("returns zero stats when no row exists", async () => {
    const fromMock = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    };
    const sb = { from: vi.fn().mockReturnValue(fromMock) };

    const stats = await getStreakStats(sb as never, "user-1");
    expect(stats.currentStreakDays).toBe(0);
    expect(stats.maxStreakDays).toBe(0);
    expect(stats.streakMultiplier).toBe(1.0);
    expect(stats.isBroken).toBe(false);
  });

  it("returns correct stats for an active streak (last activity today)", async () => {
    const fromMock = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          user_id: "user-1",
          current_streak_days: 10,
          last_activity_date: todayUTC(),
          max_streak_days: 20,
        },
        error: null,
      }),
    };
    const sb = { from: vi.fn().mockReturnValue(fromMock) };

    const stats = await getStreakStats(sb as never, "user-1");
    expect(stats.currentStreakDays).toBe(10);
    expect(stats.maxStreakDays).toBe(20);
    expect(stats.streakMultiplier).toBeCloseTo(2.0); // 1 + 0.1*10
    expect(stats.isBroken).toBe(false);
  });

  it("returns isBroken=true and currentStreakDays=0 when streak is stale", async () => {
    const staleDate = "2020-01-01"; // very old
    const fromMock = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          user_id: "user-1",
          current_streak_days: 5,
          last_activity_date: staleDate,
          max_streak_days: 5,
        },
        error: null,
      }),
    };
    const sb = { from: vi.fn().mockReturnValue(fromMock) };

    const stats = await getStreakStats(sb as never, "user-1");
    expect(stats.isBroken).toBe(true);
    expect(stats.currentStreakDays).toBe(0);
    expect(stats.streakMultiplier).toBe(1.0);
  });

  it("returns multiplier = 4.0 for 30-day streak", async () => {
    const fromMock = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          user_id: "user-1",
          current_streak_days: 30,
          last_activity_date: todayUTC(),
          max_streak_days: 30,
        },
        error: null,
      }),
    };
    const sb = { from: vi.fn().mockReturnValue(fromMock) };

    const stats = await getStreakStats(sb as never, "user-1");
    expect(stats.streakMultiplier).toBeCloseTo(4.0);
  });
});
