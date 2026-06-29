/**
 * streak-engine.ts
 *
 * Leaderboard streak tracking and momentum multiplier logic.
 *
 * Streak table schema (streaks):
 *   user_id          text PRIMARY KEY references auth.users(id)
 *   current_streak_days  integer NOT NULL DEFAULT 0
 *   last_activity_date   date
 *   max_streak_days      integer NOT NULL DEFAULT 0
 *   created_at           timestamptz NOT NULL DEFAULT now()
 *   updated_at           timestamptz NOT NULL DEFAULT now()
 */

import { SupabaseClient } from "@supabase/supabase-js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface StreakRow {
  user_id: string;
  current_streak_days: number;
  last_activity_date: string | null; // YYYY-MM-DD
  max_streak_days: number;
  created_at?: string;
  updated_at?: string;
}

export interface StreakStats {
  userId: string;
  currentStreakDays: number;
  lastActivityDate: string | null;
  maxStreakDays: number;
  streakMultiplier: number;
  isBroken: boolean;
}

// ---------------------------------------------------------------------------
// Pure helpers (exported for testing)
// ---------------------------------------------------------------------------

/**
 * Compute today's date string in YYYY-MM-DD format (UTC).
 */
export function todayUTC(): string {
  return new Date().toISOString().split("T")[0];
}

/**
 * Compute the number of full calendar days between two YYYY-MM-DD strings.
 * Returns a positive number when `from` < `to`.
 */
export function daysBetween(from: string, to: string): number {
  const msPerDay = 24 * 60 * 60 * 1000;
  const fromMs = new Date(from + "T00:00:00Z").getTime();
  const toMs = new Date(to + "T00:00:00Z").getTime();
  return Math.round((toMs - fromMs) / msPerDay);
}

/**
 * Determine whether a streak is broken given the last activity date and today.
 * A streak is broken when the gap between last_activity_date and today is > 1 day.
 * (A gap of exactly 1 = yesterday = still alive; 0 = already active today.)
 */
export function isStreakBroken(lastActivityDate: string | null, today: string = todayUTC()): boolean {
  if (!lastActivityDate) return false; // never started — not broken, just absent
  const gap = daysBetween(lastActivityDate, today);
  return gap > 1;
}

/**
 * Compute the streak multiplier for momentumScore().
 * Formula: 1 + (0.1 × min(streak_days, 30))
 * Range: 1.0 (no streak) … 4.0 (30+ days)
 */
export function streakMultiplier(streakDays: number): number {
  const capped = Math.min(Math.max(0, streakDays), 30);
  return 1 + 0.1 * capped;
}

// ---------------------------------------------------------------------------
// DB-backed functions
// ---------------------------------------------------------------------------

/**
 * Record activity for a user today.
 * - If no streak row exists, creates one with current_streak_days = 1.
 * - If last_activity_date is today, does nothing (idempotent).
 * - If last_activity_date is yesterday, increments the streak.
 * - If last_activity_date is older (broken), resets to 1.
 * - Always updates max_streak_days if the new streak exceeds it.
 *
 * @returns The updated StreakRow
 */
export async function recordStreakActivity(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  userId: string
): Promise<StreakRow> {
  const today = todayUTC();

  // Fetch existing row
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: existing, error: fetchErr } = await (supabase.from("streaks") as any)
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  if (fetchErr) throw fetchErr;

  const row = existing as StreakRow | null;

  // Idempotent: already recorded today
  if (row?.last_activity_date === today) {
    return row;
  }

  let newStreak = 1;
  if (row) {
    const gap = row.last_activity_date ? daysBetween(row.last_activity_date, today) : null;
    if (gap === 1) {
      // Consecutive day — extend streak
      newStreak = row.current_streak_days + 1;
    } else if (gap === 0) {
      // Same day (shouldn't reach here after early return above, but safe)
      newStreak = row.current_streak_days;
    }
    // gap > 1 or null → reset to 1
  }

  const newMax = row ? Math.max(row.max_streak_days, newStreak) : newStreak;

  const payload: Omit<StreakRow, "created_at"> = {
    user_id: userId,
    current_streak_days: newStreak,
    last_activity_date: today,
    max_streak_days: newMax,
    updated_at: new Date().toISOString(),
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: upserted, error: upsertErr } = await (supabase.from("streaks") as any)
    .upsert(payload, { onConflict: "user_id" })
    .select()
    .single();

  if (upsertErr) throw upsertErr;
  return upserted as StreakRow;
}

/**
 * Check for broken streaks across all users and reset them.
 * Called nightly by POST /api/cron/break-streaks.
 *
 * A streak is "broken" when last_activity_date < yesterday (gap > 1).
 * Broken rows get current_streak_days reset to 0.
 *
 * @returns Count of streaks reset
 */
export async function checkStreakBroken(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>
): Promise<{ broken: number }> {
  const today = todayUTC();

  // yesterday = one day before today
  const yesterdayMs = new Date(today + "T00:00:00Z").getTime() - 24 * 60 * 60 * 1000;
  const yesterday = new Date(yesterdayMs).toISOString().split("T")[0];

  // Find all rows where last_activity_date < yesterday and current_streak > 0
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: broken, error: fetchErr } = await (supabase.from("streaks") as any)
    .select("user_id")
    .lt("last_activity_date", yesterday)
    .gt("current_streak_days", 0);

  if (fetchErr) throw fetchErr;

  const rows = (broken ?? []) as { user_id: string }[];
  if (rows.length === 0) return { broken: 0 };

  const userIds = rows.map((r) => r.user_id);

  // Reset current_streak_days to 0 for all broken users
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: updateErr } = await (supabase.from("streaks") as any)
    .update({ current_streak_days: 0, updated_at: new Date().toISOString() })
    .in("user_id", userIds);

  if (updateErr) throw updateErr;

  return { broken: rows.length };
}

/**
 * Get streak statistics for a specific user.
 *
 * @returns StreakStats with computed multiplier and broken flag
 */
export async function getStreakStats(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  userId: string
): Promise<StreakStats> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from("streaks") as any)
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw error;

  const row = data as StreakRow | null;

  if (!row) {
    return {
      userId,
      currentStreakDays: 0,
      lastActivityDate: null,
      maxStreakDays: 0,
      streakMultiplier: streakMultiplier(0),
      isBroken: false,
    };
  }

  const broken = isStreakBroken(row.last_activity_date);

  return {
    userId: row.user_id,
    currentStreakDays: broken ? 0 : row.current_streak_days,
    lastActivityDate: row.last_activity_date,
    maxStreakDays: row.max_streak_days,
    streakMultiplier: streakMultiplier(broken ? 0 : row.current_streak_days),
    isBroken: broken,
  };
}
