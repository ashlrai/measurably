export { generateHandle } from "./handle-generator";
export {
  PRESET_COMPOSITES,
  PRESET_COMPOSITE_MAP,
  CUSTOM_COMPOSITE_LIMITS,
  DIMENSION_KEYS,
  normaliseWeights,
  computeCompositeScore,
  computePercentile,
  rankByComposite,
  getUserCompositeRank,
  canCreateCustomComposite,
} from "./composite-ranking";
export type {
  DimensionKey,
  CompositeRankingConfig,
  UserDimensionScores,
  CompositeRankEntry,
} from "./composite-ranking";
export { streakMultiplier } from "./streak-engine";
export {
  assignDivision,
  assignDivisions,
  computeDivisionBoundaries,
  computeRelativeScore,
  computeProgressToNext,
  detectTransitions,
  DIVISIONS,
  DIVISION_PERCENTILE_BOUNDS,
  DIVISION_METADATA,
} from "./divisions";
export type {
  Division,
  DivisionBoundaries,
  UserDivisionEntry,
  UserDivisionHistory,
  DivisionTransition,
} from "./divisions";

/**
 * Compute a weighted leaderboard score.
 * Rewards both quality (avg AES) and volume (prompt count).
 * log2 scaling prevents pure volume from dominating.
 */
export function computeWeightedScore(avgAes: number, promptCount: number): number {
  return avgAes * Math.log2(promptCount + 1);
}

/**
 * Supported leaderboard dimensions for filtering.
 */
export const LEADERBOARD_DIMENSIONS = [
  "overall",
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
] as const;

export type LeaderboardDimension = typeof LEADERBOARD_DIMENSIONS[number];

/**
 * Supported time periods for leaderboard queries.
 * "1d"      — last 24 hours
 * "7d"      — last 7 days (≈ current week)
 * "30d"     — last 30 days
 * "alltime" — all recorded history
 * "current" — backward-compat alias for current ISO week
 * "prev"    — backward-compat alias for previous ISO week
 */
export const LEADERBOARD_PERIODS = ["1d", "7d", "30d", "alltime", "current", "prev"] as const;
export type LeaderboardPeriod = typeof LEADERBOARD_PERIODS[number];

/**
 * Compute a momentum score that rewards recent, consistent engagement
 * and penalises extended inactivity.
 *
 * Formula:
 *   base             = computeWeightedScore(avgAes, promptCount)
 *   daysSince        = days since lastActivityDate (clamped to 0)
 *   halfLife         = 14 days
 *   decay            = 2^(-daysSince / halfLife)    — 1.0 same day, 0.5 at 14 d, 0.25 at 28 d
 *   streakMultiplier = 1 + (0.1 × min(streakDays, 30))
 *   momentum         = base × decay × streakMultiplier
 *
 * Edge-cases:
 *   - Future dates are treated as "today" (daysSince = 0, no decay).
 *   - Invalid dates produce maximum decay (decay = 0), returning 0.
 *   - promptCount < 1 returns 0.
 *   - streakDays omitted / 0 → multiplier = 1.0 (no change from prior behaviour).
 */
export function momentumScore(
  avgAes: number,
  promptCount: number,
  lastActivityDate: Date | string | null | undefined,
  streakDays: number = 0
): number {
  if (promptCount < 1) return 0;

  const base = computeWeightedScore(avgAes, promptCount);

  const HALF_LIFE_DAYS = 14;

  let daysSince = 0;
  if (lastActivityDate != null) {
    const d = lastActivityDate instanceof Date ? lastActivityDate : new Date(lastActivityDate);
    if (!isNaN(d.getTime())) {
      const msPerDay = 24 * 60 * 60 * 1000;
      daysSince = Math.max(0, (Date.now() - d.getTime()) / msPerDay);
    } else {
      // Unparseable date → maximum decay → return 0
      return 0;
    }
  }
  // daysSince === 0 when no date provided (no penalty)

  const decay = Math.pow(2, -daysSince / HALF_LIFE_DAYS);
  const sm = 1 + 0.1 * Math.min(Math.max(0, streakDays), 30);
  return base * decay * sm;
}
