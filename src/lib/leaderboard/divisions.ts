/**
 * Leaderboard Ranked Division System
 *
 * Segments the leaderboard into 5 skill-based brackets so users compete
 * within their own tier rather than globally. This reduces intimidation for
 * new users and creates clear progression incentives.
 *
 * Division names and percentile boundaries:
 *   Diamond   — top 10%  (90th–100th percentile of raw score distribution)
 *   Platinum  — 70th–90th percentile
 *   Gold      — 50th–70th percentile
 *   Silver    — 20th–50th percentile
 *   Bronze    — 0th–20th percentile
 *
 * "percentile" here is the user's position among ALL ranked users in the
 * leaderboard_weeks table for the given season/period, computed from the
 * raw weighted_score distribution.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type Division = "bronze" | "silver" | "gold" | "platinum" | "diamond";

export const DIVISIONS: Division[] = ["bronze", "silver", "gold", "platinum", "diamond"];

/**
 * The inclusive lower percentile bound (0-100) for each division.
 * A user whose raw score percentile (among all ranked users) falls within
 * [lower, upper) lands in that division.
 *
 * bronze:   [0,  20)
 * silver:   [20, 50)
 * gold:     [50, 70)
 * platinum: [70, 90)
 * diamond:  [90, 100]
 */
export const DIVISION_PERCENTILE_BOUNDS: Record<Division, { lower: number; upper: number }> = {
  bronze:   { lower: 0,  upper: 20 },
  silver:   { lower: 20, upper: 50 },
  gold:     { lower: 50, upper: 70 },
  platinum: { lower: 70, upper: 90 },
  diamond:  { lower: 90, upper: 101 }, // 101 so 100th percentile is inclusive
};

/** Human-friendly label + emoji badge for each division. */
export const DIVISION_METADATA: Record<Division, { label: string; badge: string; color: string }> = {
  bronze:   { label: "Bronze",   badge: "🥉", color: "#cd7f32" },
  silver:   { label: "Silver",   badge: "🥈", color: "#c0c0c0" },
  gold:     { label: "Gold",     badge: "🥇", color: "#ffd700" },
  platinum: { label: "Platinum", badge: "💎", color: "#e5e4e2" },
  diamond:  { label: "Diamond",  badge: "💠", color: "#b9f2ff" },
};

/** Stored row shape in the leaderboard_divisions table. */
export interface DivisionBoundaries {
  id?: string;
  season_id: string | null;
  computed_at: string;         // ISO timestamp
  total_users: number;
  boundaries: Record<Division, { min_score: number; max_score: number; user_count: number }>;
}

/** Per-user division assignment. */
export interface UserDivisionEntry {
  user_id: string;
  handle: string;
  division: Division;
  rank_within_division: number;   // 1 = top of that division
  raw_score: number;              // weighted_score from leaderboard_weeks
  relative_score: number;         // 0-100 normalised within the division
  progress_to_next: number | null; // 0-100, null for Diamond
  avg_aes: number;
  prompt_count: number;
  momentum_score?: number;
  division_transitions?: number;  // times user changed division in current period
}

/** Shape stored in user_division_history table. */
export interface UserDivisionHistory {
  id?: string;
  user_id: string;
  division: Division;
  promoted_at: string | null;
  demoted_at: string | null;
  reason: string | null;
  season_id: string | null;
  recorded_at: string;
}

// ---------------------------------------------------------------------------
// Core computation — pure functions (no DB calls, easy to unit-test)
// ---------------------------------------------------------------------------

/**
 * Given a sorted array of raw scores (ascending), compute the percentile
 * cutoffs that define division boundaries.
 *
 * Returns the actual min/max score within each division's percentile band.
 */
export function computeDivisionBoundaries(
  scores: number[]
): Record<Division, { min_score: number; max_score: number; user_count: number }> {
  const n = scores.length;
  const sorted = [...scores].sort((a, b) => a - b);

  const result = {} as Record<Division, { min_score: number; max_score: number; user_count: number }>;

  for (const division of DIVISIONS) {
    const { lower, upper } = DIVISION_PERCENTILE_BOUNDS[division];
    // Percentile index: p-th percentile of n values sits at floor(p/100 * n)
    const lowerIdx = Math.floor((lower / 100) * n);
    const upperIdx = Math.min(Math.ceil((Math.min(upper, 100) / 100) * n), n) - 1;

    const usersInDiv = sorted.slice(lowerIdx, upperIdx + 1);
    result[division] = {
      min_score: usersInDiv[0] ?? 0,
      max_score: usersInDiv[usersInDiv.length - 1] ?? 0,
      user_count: usersInDiv.length,
    };
  }

  return result;
}

/**
 * Assign a division to a single user based on their percentile (0-100)
 * among all ranked users.
 */
export function assignDivision(percentile: number): Division {
  // Iterate from highest to lowest so the first match wins
  if (percentile >= DIVISION_PERCENTILE_BOUNDS.diamond.lower) return "diamond";
  if (percentile >= DIVISION_PERCENTILE_BOUNDS.platinum.lower) return "platinum";
  if (percentile >= DIVISION_PERCENTILE_BOUNDS.gold.lower) return "gold";
  if (percentile >= DIVISION_PERCENTILE_BOUNDS.silver.lower) return "silver";
  return "bronze";
}

/**
 * Compute a division-relative score (0-100) by linear interpolation within
 * the division's raw score band.
 *
 * - If min === max (single user or all tied) returns 100.
 * - Clamps to [0, 100].
 */
export function computeRelativeScore(rawScore: number, minScore: number, maxScore: number): number {
  if (maxScore <= minScore) return 100;
  const relative = ((rawScore - minScore) / (maxScore - minScore)) * 100;
  return Math.round(Math.min(100, Math.max(0, relative)));
}

/**
 * Compute progress towards promotion to the next division (0-100 or null for Diamond).
 *
 * Uses the user's raw score vs the min score of the next division to convey
 * "how far am I from crossing the boundary?".
 */
export function computeProgressToNext(
  rawScore: number,
  division: Division,
  boundaries: Record<Division, { min_score: number; max_score: number; user_count: number }>
): number | null {
  if (division === "diamond") return null;

  const divOrder: Division[] = ["bronze", "silver", "gold", "platinum", "diamond"];
  const nextDiv = divOrder[divOrder.indexOf(division) + 1];
  if (!nextDiv) return null;

  const currentMax = boundaries[division].max_score;
  const nextMin = boundaries[nextDiv].min_score;
  const currentMin = boundaries[division].min_score;

  // Span from bottom of current division to top of current division + entry of next
  const span = Math.max(nextMin - currentMin, currentMax - currentMin, 1);
  const progress = ((rawScore - currentMin) / span) * 100;
  return Math.round(Math.min(99, Math.max(0, progress))); // cap at 99 — 100 = promoted
}

/**
 * Assign all users their division + division-relative rank and scores.
 *
 * @param entries  — array of { user_id, handle, raw_score, avg_aes, prompt_count }
 * @param seasonId — optional season context (for division_transitions lookup)
 *
 * Returns UserDivisionEntry[], sorted within each division by raw_score desc.
 */
export function assignDivisions(
  entries: Array<{
    user_id: string;
    handle: string;
    raw_score: number;
    avg_aes: number;
    prompt_count: number;
    momentum_score?: number;
    division_transitions?: number;
  }>,
): UserDivisionEntry[] {
  if (entries.length === 0) return [];

  const scores = entries.map((e) => e.raw_score);
  const boundaries = computeDivisionBoundaries(scores);

  const n = entries.length;
  // Sort ascending for percentile calculation
  const sortedScores = [...scores].sort((a, b) => a - b);

  // Per-division containers for ranking
  const byDivision: Record<Division, typeof entries> = {
    bronze: [], silver: [], gold: [], platinum: [], diamond: [],
  };

  // Assign each entry a division
  for (const entry of entries) {
    // Percentile of this user = fraction of scores strictly below them
    const below = sortedScores.filter((s) => s < entry.raw_score).length;
    const percentile = n > 1 ? (below / (n - 1)) * 100 : 100;
    const division = assignDivision(percentile);
    byDivision[division].push(entry);
  }

  const result: UserDivisionEntry[] = [];

  for (const division of DIVISIONS) {
    const group = byDivision[division];
    // Sort descending by raw_score for rank_within_division
    group.sort((a, b) => b.raw_score - a.raw_score);
    const divBounds = boundaries[division];

    group.forEach((entry, idx) => {
      result.push({
        user_id: entry.user_id,
        handle: entry.handle,
        division,
        rank_within_division: idx + 1,
        raw_score: entry.raw_score,
        relative_score: computeRelativeScore(entry.raw_score, divBounds.min_score, divBounds.max_score),
        progress_to_next: computeProgressToNext(entry.raw_score, division, boundaries),
        avg_aes: entry.avg_aes,
        prompt_count: entry.prompt_count,
        momentum_score: entry.momentum_score,
        division_transitions: entry.division_transitions ?? 0,
      });
    });
  }

  return result;
}

/**
 * Detect division transitions (promotions / demotions) by comparing
 * a user's previous division to their current one.
 *
 * Returns an array of transition events.
 */
export interface DivisionTransition {
  user_id: string;
  previous_division: Division | null;
  new_division: Division;
  type: "promotion" | "demotion" | "entry";
  reason: string;
}

export function detectTransitions(
  previous: Map<string, Division>,  // userId → last known division
  current: UserDivisionEntry[]
): DivisionTransition[] {
  const divOrder: Division[] = ["bronze", "silver", "gold", "platinum", "diamond"];
  const transitions: DivisionTransition[] = [];

  for (const entry of current) {
    const prev = previous.get(entry.user_id) ?? null;
    if (prev === null) {
      transitions.push({
        user_id: entry.user_id,
        previous_division: null,
        new_division: entry.division,
        type: "entry",
        reason: "First division assignment",
      });
      continue;
    }
    if (prev === entry.division) continue;

    const prevIdx = divOrder.indexOf(prev);
    const newIdx = divOrder.indexOf(entry.division);
    const type = newIdx > prevIdx ? "promotion" : "demotion";
    transitions.push({
      user_id: entry.user_id,
      previous_division: prev,
      new_division: entry.division,
      type,
      reason: type === "promotion"
        ? `Score crossed into ${entry.division} bracket`
        : `Score fell below ${prev} bracket`,
    });
  }

  return transitions;
}
