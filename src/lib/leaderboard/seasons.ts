/**
 * Leaderboard Era Seasons — core library
 *
 * Responsibilities:
 *  - Season lifecycle: getCurrentSeason(), getArchivedSeasons()
 *  - Tier computation from percentile: computeTier()
 *  - Rank snapshot helpers: snapshotSeasonRanks()
 *  - Reward distribution: distributeSeasonRewards()
 *  - Season completion: completeSeason()
 *  - Season creation: createNextSeason()
 */

import type { SupabaseClient } from "@supabase/supabase-js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SeasonTier = "bronze" | "silver" | "gold" | "platinum";
export type SeasonStatus = "active" | "locked";

/** Cadence used when auto-creating the next season */
export type SeasonCadence = "weekly" | "monthly";

export interface LeaderboardSeason {
  id: string;
  name: string;
  start_date: string; // YYYY-MM-DD
  end_date: string;   // YYYY-MM-DD
  status: SeasonStatus;
  participant_count: number | null;
  meta: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface SeasonRank {
  id: string;
  season_id: string;
  user_id: string;
  rank: number;
  percentile: number;
  tier: SeasonTier;
  avg_aes: number;
  prompt_count: number;
  weighted_score: number;
  dimension_snapshot: Record<string, number>;
  rewards_distributed: boolean;
  snapshotted_at: string;
}

export interface TierReward {
  id: string;
  season_id: string;
  tier: SeasonTier;
  xp_bonus: number;
  badge_id: string;
  badge_name: string;
  badge_icon: string;
  description: string;
}

export interface UserSeasonReward {
  id: string;
  season_id: string;
  user_id: string;
  tier_reward_id: string;
  xp_awarded: number;
  badge_id: string;
  awarded_at: string;
}

/** Shape returned by GET /api/leaderboard/seasons */
export interface SeasonSummary {
  season_id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: SeasonStatus;
  user_rank: number | null;
  tier: SeasonTier | null;
  rewards_earned: UserSeasonReward[];
  next_season: NextSeasonInfo | null;
}

export interface NextSeasonInfo {
  start_date: string;
  end_date: string;
  days_until_start: number;
}

// ---------------------------------------------------------------------------
// Tier computation
// ---------------------------------------------------------------------------

/**
 * Derive a SeasonTier from a percentile (0-100).
 *
 * Thresholds (percentile ≥ value):
 *   platinum  ≥ 99  (top 1%)
 *   gold      ≥ 95  (top 5%)
 *   silver    ≥ 90  (top 10%)
 *   bronze    ≥ 75  (top 25%)
 *
 * Users outside the top 25% do not earn a tier reward this season.
 * Returns null for users outside the reward threshold.
 */
export function computeTier(percentile: number): SeasonTier | null {
  if (percentile >= 99) return "platinum";
  if (percentile >= 95) return "gold";
  if (percentile >= 90) return "silver";
  if (percentile >= 75) return "bronze";
  return null;
}

/**
 * Percentile threshold for each tier.
 * Used for reward distribution filtering and UI display.
 */
export const TIER_THRESHOLDS: Record<SeasonTier, number> = {
  platinum: 99,
  gold: 95,
  silver: 90,
  bronze: 75,
};

/**
 * XP bonus for each tier.
 * These are the default values used when seeding tier_rewards rows.
 */
export const DEFAULT_TIER_XP: Record<SeasonTier, number> = {
  platinum: 500,
  gold: 200,
  silver: 100,
  bronze: 50,
};

/**
 * Default badge IDs for each tier (used when seeding tier_rewards rows).
 */
export const DEFAULT_TIER_BADGES: Record<SeasonTier, { badge_id: string; badge_name: string; badge_icon: string; description: string }> = {
  platinum: {
    badge_id: "season_platinum",
    badge_name: "Platinum Champion",
    badge_icon: "Crown",
    description: "Finished in the top 1% of a season",
  },
  gold: {
    badge_id: "season_gold",
    badge_name: "Gold Achiever",
    badge_icon: "Award",
    description: "Finished in the top 5% of a season",
  },
  silver: {
    badge_id: "season_silver",
    badge_name: "Silver Contender",
    badge_icon: "Star",
    description: "Finished in the top 10% of a season",
  },
  bronze: {
    badge_id: "season_bronze",
    badge_name: "Bronze Competitor",
    badge_icon: "Medal",
    description: "Finished in the top 25% of a season",
  },
};

// ---------------------------------------------------------------------------
// Date helpers
// ---------------------------------------------------------------------------

/** Return a YYYY-MM-DD string for a Date */
export function toDateString(d: Date): string {
  return d.toISOString().split("T")[0];
}

/**
 * Compute the end date for a new season given a start date and cadence.
 * - weekly:  start + 6 days (Mon → Sun)
 * - monthly: last day of the month containing start_date
 */
export function computeEndDate(startDate: string, cadence: SeasonCadence): string {
  const start = new Date(startDate + "T00:00:00Z");
  if (cadence === "weekly") {
    const end = new Date(start);
    end.setUTCDate(start.getUTCDate() + 6);
    return toDateString(end);
  }
  // monthly: last day of the start month
  const lastDay = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  return toDateString(lastDay);
}

/**
 * Compute the start date of the next season immediately after end_date.
 */
export function nextSeasonStartDate(endDate: string): string {
  const end = new Date(endDate + "T00:00:00Z");
  const next = new Date(end);
  next.setUTCDate(end.getUTCDate() + 1);
  return toDateString(next);
}

/**
 * Generate a human-friendly season name.
 * e.g. "Season 1 — July 2026"
 */
export function generateSeasonName(number: number, startDate: string): string {
  const d = new Date(startDate + "T00:00:00Z");
  const month = d.toLocaleString("en-US", { month: "long", timeZone: "UTC" });
  const year = d.getUTCFullYear();
  return `Season ${number} — ${month} ${year}`;
}

/**
 * Count calendar days between two ISO date strings (inclusive on both ends).
 */
export function daysBetweenDates(from: string, to: string): number {
  const a = new Date(from + "T00:00:00Z").getTime();
  const b = new Date(to + "T00:00:00Z").getTime();
  return Math.round(Math.abs(b - a) / (1000 * 60 * 60 * 24));
}

// ---------------------------------------------------------------------------
// Season lifecycle queries
// ---------------------------------------------------------------------------

/**
 * Fetch the currently active season (status = 'active').
 * Returns null when no active season exists.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getCurrentSeason(supabase: SupabaseClient<any>): Promise<LeaderboardSeason | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from("leaderboard_seasons") as any)
    .select("*")
    .eq("status", "active")
    .maybeSingle();

  if (error) throw error;
  return (data as LeaderboardSeason) ?? null;
}

/**
 * Fetch all archived (locked) seasons, newest first.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getArchivedSeasons(supabase: SupabaseClient<any>, limit = 20): Promise<LeaderboardSeason[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from("leaderboard_seasons") as any)
    .select("*")
    .eq("status", "locked")
    .order("end_date", { ascending: false })
    .limit(limit);

  if (error) throw error;
  return (data ?? []) as LeaderboardSeason[];
}

/**
 * Fetch a user's season rank for a given season.
 */
export async function getUserSeasonRank(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  seasonId: string,
  userId: string
): Promise<SeasonRank | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from("season_ranks") as any)
    .select("*")
    .eq("season_id", seasonId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw error;
  return (data as SeasonRank) ?? null;
}

/**
 * Fetch rewards earned by a user for a specific season.
 */
export async function getUserSeasonRewards(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  seasonId: string,
  userId: string
): Promise<UserSeasonReward[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from("user_season_rewards") as any)
    .select("*")
    .eq("season_id", seasonId)
    .eq("user_id", userId)
    .order("awarded_at", { ascending: false });

  if (error) throw error;
  return (data ?? []) as UserSeasonReward[];
}

// ---------------------------------------------------------------------------
// Season rank snapshot
// ---------------------------------------------------------------------------

/**
 * Compute final season ranks from leaderboard_weeks rows within the season window.
 * Ranks users by weighted_score descending and assigns tiers from percentiles.
 *
 * Returns an array of upsert-ready SeasonRank records (without id/snapshotted_at
 * so the DB defaults fill those in).
 */
export interface RankInput {
  userId: string;
  avgAes: number;
  promptCount: number;
  weightedScore: number;
  dimensionSnapshot: Record<string, number>;
}

export function computeSeasonRanks(inputs: RankInput[]): Array<Omit<SeasonRank, "id" | "snapshotted_at" | "rewards_distributed"> & { season_id: string }> {
  // Sort descending by weighted score
  const sorted = [...inputs].sort((a, b) => b.weightedScore - a.weightedScore);
  const total = sorted.length;

  return sorted.map((entry, idx) => {
    const rank = idx + 1;
    // PERCENT_RANK semantics: fraction below / (total - 1), top = 100
    const posFromBottom = total - rank;
    const percentile = total > 1 ? Math.round((posFromBottom / (total - 1)) * 100) : 100;
    const tier = computeTier(percentile) ?? "bronze"; // fallback: bronze for boundary cases

    return {
      season_id: "", // caller fills this in
      user_id: entry.userId,
      rank,
      percentile,
      tier,
      avg_aes: Math.round(entry.avgAes * 100) / 100,
      prompt_count: entry.promptCount,
      weighted_score: Math.round(entry.weightedScore * 10000) / 10000,
      dimension_snapshot: entry.dimensionSnapshot,
    };
  });
}

// ---------------------------------------------------------------------------
// Season completion
// ---------------------------------------------------------------------------

export interface CompleteSeasonResult {
  seasonId: string;
  ranked: number;
  tierBreakdown: Record<SeasonTier, number>;
  rewardsDistributed: number;
  nextSeasonId: string | null;
}

/**
 * Complete a season:
 *  1. Lock the season (set status = 'locked')
 *  2. Snapshot final ranks from leaderboard_weeks for the season period
 *  3. Award badges/XP to tier-eligible users via tier_rewards / user_season_rewards
 *  4. Optionally create the next season
 *
 * This is designed to be called by the cron route. It is idempotent — if a
 * season is already locked the function returns immediately without re-processing.
 */
export async function completeSeason(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  seasonId: string,
  options: { createNext?: boolean; cadence?: SeasonCadence } = {}
): Promise<CompleteSeasonResult> {
  const { createNext = true, cadence = "monthly" } = options;

  // 1. Fetch the season
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: season, error: seasonErr } = await (supabase.from("leaderboard_seasons") as any)
    .select("*")
    .eq("id", seasonId)
    .single();

  if (seasonErr || !season) throw seasonErr ?? new Error(`Season ${seasonId} not found`);

  // Idempotent: already locked
  if ((season as LeaderboardSeason).status === "locked") {
    return {
      seasonId,
      ranked: season.participant_count ?? 0,
      tierBreakdown: { bronze: 0, silver: 0, gold: 0, platinum: 0 },
      rewardsDistributed: 0,
      nextSeasonId: null,
    };
  }

  const s = season as LeaderboardSeason;

  // 2. Pull leaderboard_weeks rows within [start_date, end_date]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: weekRows, error: weekErr } = await (supabase.from("leaderboard_weeks") as any)
    .select("user_id, avg_aes, prompt_count, weighted_score, dimension_snapshot")
    .gte("period_start", s.start_date)
    .lte("period_end", s.end_date);

  if (weekErr) throw weekErr;

  const rows = (weekRows ?? []) as {
    user_id: string;
    avg_aes: number;
    prompt_count: number;
    weighted_score: number;
    dimension_snapshot: Record<string, number> | null;
  }[];

  // Aggregate per user (sum prompts, weighted avg AES, max weighted_score per user)
  const userMap = new Map<string, RankInput>();
  for (const row of rows) {
    const existing = userMap.get(row.user_id);
    if (!existing) {
      userMap.set(row.user_id, {
        userId: row.user_id,
        avgAes: row.avg_aes ?? 0,
        promptCount: row.prompt_count ?? 0,
        weightedScore: row.weighted_score ?? 0,
        dimensionSnapshot: row.dimension_snapshot ?? {},
      });
    } else {
      // Accumulate: take max weighted_score, sum prompts, latest avg_aes
      existing.promptCount += row.prompt_count ?? 0;
      existing.weightedScore = Math.max(existing.weightedScore, row.weighted_score ?? 0);
      if ((row.avg_aes ?? 0) > existing.avgAes) {
        existing.avgAes = row.avg_aes;
      }
    }
  }

  const inputs = Array.from(userMap.values());
  const rankRows = computeSeasonRanks(inputs).map((r) => ({ ...r, season_id: seasonId }));

  // 3. Lock the season
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: lockErr } = await (supabase.from("leaderboard_seasons") as any)
    .update({
      status: "locked",
      participant_count: rankRows.length,
      updated_at: new Date().toISOString(),
    })
    .eq("id", seasonId);
  if (lockErr) throw lockErr;

  // 4. Upsert season_ranks
  if (rankRows.length > 0) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: upsertErr } = await (supabase.from("season_ranks") as any)
      .upsert(rankRows, { onConflict: "season_id,user_id" });
    if (upsertErr) throw upsertErr;
  }

  // 5. Count tier breakdown
  const tierBreakdown: Record<SeasonTier, number> = { bronze: 0, silver: 0, gold: 0, platinum: 0 };
  for (const r of rankRows) {
    if (r.tier in tierBreakdown) tierBreakdown[r.tier as SeasonTier]++;
  }

  // 6. Ensure tier_rewards rows exist for this season
  await seedTierRewards(supabase, seasonId);

  // 7. Distribute rewards to tier-eligible users
  const rewardsDistributed = await distributeSeasonRewards(supabase, seasonId);

  // 8. Optionally create next season
  let nextSeasonId: string | null = null;
  if (createNext) {
    const nextStart = nextSeasonStartDate(s.end_date);
    const nextEnd = computeEndDate(nextStart, cadence);

    // Count existing seasons to generate a sequential name
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { count: seasonCount } = await (supabase.from("leaderboard_seasons") as any)
      .select("id", { count: "exact", head: true });
    const nextNumber = (seasonCount ?? 0) + 1;
    const nextName = generateSeasonName(nextNumber, nextStart);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: nextSeason, error: nextErr } = await (supabase.from("leaderboard_seasons") as any)
      .insert({
        name: nextName,
        start_date: nextStart,
        end_date: nextEnd,
        status: "active",
      })
      .select("id")
      .single();

    if (nextErr) {
      console.error("[completeSeason] Failed to create next season:", nextErr);
    } else {
      nextSeasonId = (nextSeason as { id: string }).id;
    }
  }

  return {
    seasonId,
    ranked: rankRows.length,
    tierBreakdown,
    rewardsDistributed,
    nextSeasonId,
  };
}

// ---------------------------------------------------------------------------
// Reward seeding + distribution
// ---------------------------------------------------------------------------

/**
 * Ensure tier_rewards rows exist for a season.
 * Uses INSERT ... ON CONFLICT DO NOTHING (idempotent).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function seedTierRewards(supabase: SupabaseClient<any>, seasonId: string): Promise<void> {
  const tiers: SeasonTier[] = ["bronze", "silver", "gold", "platinum"];
  const rows = tiers.map((tier) => ({
    season_id: seasonId,
    tier,
    xp_bonus: DEFAULT_TIER_XP[tier],
    ...DEFAULT_TIER_BADGES[tier],
  }));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase.from("tier_rewards") as any)
    .upsert(rows, { onConflict: "season_id,tier", ignoreDuplicates: true });

  if (error) {
    console.error("[seedTierRewards] error:", error);
  }
}

/**
 * Distribute tier rewards to all eligible users who haven't received them yet.
 * Eligible = season is locked + user has a season_rank with tier != null
 *            + not already in user_season_rewards for this season.
 *
 * Returns the number of users who received rewards.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function distributeSeasonRewards(supabase: SupabaseClient<any>, seasonId: string): Promise<number> {
  // Fetch tier_rewards for this season
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: rewardsData, error: rwErr } = await (supabase.from("tier_rewards") as any)
    .select("*")
    .eq("season_id", seasonId);
  if (rwErr) throw rwErr;
  const rewards = (rewardsData ?? []) as TierReward[];
  const rewardByTier = new Map(rewards.map((r) => [r.tier, r]));

  // Fetch season_ranks for this season
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: ranksData, error: rkErr } = await (supabase.from("season_ranks") as any)
    .select("user_id, tier, rewards_distributed")
    .eq("season_id", seasonId);
  if (rkErr) throw rkErr;
  const ranks = (ranksData ?? []) as { user_id: string; tier: SeasonTier; rewards_distributed: boolean }[];

  // Only process those not yet distributed
  const pending = ranks.filter((r) => !r.rewards_distributed);
  if (pending.length === 0) return 0;

  // Fetch already-rewarded users to avoid double-awarding
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: existingData } = await (supabase.from("user_season_rewards") as any)
    .select("user_id")
    .eq("season_id", seasonId);
  const alreadyRewarded = new Set((existingData ?? []).map((r: { user_id: string }) => r.user_id));

  const toAward = pending.filter((r) => !alreadyRewarded.has(r.user_id));
  if (toAward.length === 0) return 0;

  // Build reward rows
  const rewardInserts = toAward
    .filter((r) => rewardByTier.has(r.tier))
    .map((r) => {
      const reward = rewardByTier.get(r.tier)!;
      return {
        season_id: seasonId,
        user_id: r.user_id,
        tier_reward_id: reward.id,
        xp_awarded: reward.xp_bonus,
        badge_id: reward.badge_id,
        awarded_at: new Date().toISOString(),
      };
    });

  if (rewardInserts.length === 0) return 0;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: insertErr } = await (supabase.from("user_season_rewards") as any)
    .upsert(rewardInserts, { onConflict: "user_id,season_id", ignoreDuplicates: true });
  if (insertErr) throw insertErr;

  // Mark season_ranks as distributed
  const rewardedUserIds = rewardInserts.map((r) => r.user_id);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: markErr } = await (supabase.from("season_ranks") as any)
    .update({ rewards_distributed: true })
    .eq("season_id", seasonId)
    .in("user_id", rewardedUserIds);
  if (markErr) {
    console.error("[distributeSeasonRewards] Failed to mark distributed:", markErr);
  }

  return rewardInserts.length;
}

// ---------------------------------------------------------------------------
// Season summary builder (for GET /api/leaderboard/seasons)
// ---------------------------------------------------------------------------

/**
 * Build a SeasonSummary for one season + user.
 * Gracefully handles missing user data (not all users have ranks for all seasons).
 */
export async function buildSeasonSummary(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  season: LeaderboardSeason,
  userId: string,
  nextSeason: LeaderboardSeason | null
): Promise<SeasonSummary> {
  const [rankResult, rewardsResult] = await Promise.all([
    getUserSeasonRank(supabase, season.id, userId),
    getUserSeasonRewards(supabase, season.id, userId),
  ]);

  let nextSeasonInfo: NextSeasonInfo | null = null;
  if (nextSeason) {
    const daysUntil = daysBetweenDates(
      toDateString(new Date()),
      nextSeason.start_date
    );
    nextSeasonInfo = {
      start_date: nextSeason.start_date,
      end_date: nextSeason.end_date,
      days_until_start: Math.max(0, daysUntil),
    };
  }

  return {
    season_id: season.id,
    name: season.name,
    start_date: season.start_date,
    end_date: season.end_date,
    status: season.status,
    user_rank: rankResult?.rank ?? null,
    tier: rankResult?.tier ?? null,
    rewards_earned: rewardsResult,
    next_season: nextSeasonInfo,
  };
}
