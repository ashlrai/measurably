/**
 * Composite Ranking — Custom Dimension Weights + Tier Multiplier
 *
 * Allows users (and the platform) to define weighted blends of leaderboard
 * dimensions to produce a single composite score for ranked comparison.
 *
 * Key concepts:
 *   - DimensionKey        — the 6 scoreable dimensions (excludes "overall")
 *   - CompositeRankingConfig — a named formula: weights + optional tier multiplier
 *   - PRESET_COMPOSITES   — 5 built-in presets available to all users
 *   - computeCompositeScore — pure function: weights × dimension scores → composite
 *   - rankByComposite      — rank an array of user entries by composite score
 *   - computePercentile    — where does a score fall in the distribution (0-100)
 */

import type { SubscriptionTier } from "@/lib/stripe/config";
import { DIVISION_METADATA, assignDivision } from "./divisions";
import type { Division } from "./divisions";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * The 6 scoreable prompt dimensions (mirrors LEADERBOARD_DIMENSIONS minus "overall").
 */
export type DimensionKey =
  | "specificity"
  | "contextEngineering"
  | "taskDecomposition"
  | "iterationQuality"
  | "tokenEfficiency"
  | "outputSpecification";

export const DIMENSION_KEYS: DimensionKey[] = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
];

/**
 * A named composite ranking formula.
 *
 * weights:           partial map of dimension → weight (0–100). Missing keys default to 0.
 *                    Weights are automatically normalised to sum to 1.0 before scoring.
 * multiplicandTier:  if true, apply a tier multiplier based on the user's division.
 *                    Diamond=1.10, Platinum=1.05, Gold=1.02, Silver=1.01, Bronze=1.00
 * name:              human-readable label shown in the UI.
 * id:                stable identifier (slug). Preset IDs are prefixed "preset_".
 * description:       optional longer description.
 * isPreset:          true for built-in presets (cannot be deleted by users).
 */
export interface CompositeRankingConfig {
  id: string;
  name: string;
  description?: string;
  weights: Partial<Record<DimensionKey, number>>;
  multiplicandTier?: boolean;
  isPreset?: boolean;
}

/**
 * Per-user input needed to compute a composite score.
 */
export interface UserDimensionScores {
  user_id: string;
  handle: string;
  /** Dimension scores — 0-100 for each dimension. Missing dimensions default to 0. */
  scores: Partial<Record<DimensionKey, number>>;
  /** Current streak days (used by tier multiplier if enabled). */
  streak_days?: number;
  /** Division percentile (0-100) — used to assign a division for the tier multiplier. */
  percentile?: number;
  /** Raw leaderboard score (for streak_multiplier passthrough). */
  raw_score?: number;
}

/**
 * Single entry in a composite-ranked leaderboard.
 */
export interface CompositeRankEntry {
  rank: number;
  user_handle: string;
  composite_score: number;
  component_scores: Partial<Record<DimensionKey, number>>;
  badge: string;
  streak_multiplier: number;
  division: Division;
}

// ---------------------------------------------------------------------------
// Tier multiplier constants
// ---------------------------------------------------------------------------

const TIER_MULTIPLIERS: Record<Division, number> = {
  diamond:  1.10,
  platinum: 1.05,
  gold:     1.02,
  silver:   1.01,
  bronze:   1.00,
};

// ---------------------------------------------------------------------------
// Preset composites (5)
// ---------------------------------------------------------------------------

export const PRESET_COMPOSITES: CompositeRankingConfig[] = [
  {
    id: "preset_efficient_communicator",
    name: "Efficient Communicator",
    description: "Rewards users who get the most output from the fewest tokens.",
    weights: {
      tokenEfficiency:     40,
      outputSpecification: 30,
      specificity:         30,
    },
    multiplicandTier: false,
    isPreset: true,
  },
  {
    id: "preset_context_master",
    name: "Context Master",
    description: "Highlights expert context engineering and task decomposition.",
    weights: {
      contextEngineering: 50,
      taskDecomposition:  30,
      specificity:        20,
    },
    multiplicandTier: true,
    isPreset: true,
  },
  {
    id: "preset_quality_first",
    name: "Quality First",
    description: "Emphasises iteration quality and precise output specification.",
    weights: {
      iterationQuality:    45,
      outputSpecification: 35,
      specificity:         20,
    },
    multiplicandTier: false,
    isPreset: true,
  },
  {
    id: "preset_balanced_prompter",
    name: "Balanced Prompter",
    description: "Equal weight across all six dimensions — the all-rounder ranking.",
    weights: {
      specificity:         17,
      contextEngineering:  17,
      taskDecomposition:   17,
      iterationQuality:    17,
      tokenEfficiency:     16,
      outputSpecification: 16,
    },
    multiplicandTier: false,
    isPreset: true,
  },
  {
    id: "preset_best_token_efficient",
    name: "Best Token-Efficient Prompter",
    description: "Cross-leaderboard contest: highest tokenEfficiency-weighted composite.",
    weights: {
      tokenEfficiency:    70,
      outputSpecification: 20,
      specificity:        10,
    },
    multiplicandTier: true,
    isPreset: true,
  },
];

/** Quick lookup map: id → CompositeRankingConfig */
export const PRESET_COMPOSITE_MAP: Map<string, CompositeRankingConfig> = new Map(
  PRESET_COMPOSITES.map((c) => [c.id, c])
);

// ---------------------------------------------------------------------------
// Tier / Pro limits
// ---------------------------------------------------------------------------

/** Max custom composites per user by subscription tier. */
export const CUSTOM_COMPOSITE_LIMITS: Record<SubscriptionTier, number> = {
  free:       2,
  pro:        Infinity,
  team:       Infinity,
  enterprise: Infinity,
};

export function canCreateCustomComposite(
  tier: SubscriptionTier,
  existingCount: number
): boolean {
  return existingCount < CUSTOM_COMPOSITE_LIMITS[tier];
}

// ---------------------------------------------------------------------------
// Core pure functions
// ---------------------------------------------------------------------------

/**
 * Normalise weights so they sum to 1.0.
 *
 * - Negative weights are clamped to 0.
 * - If all weights are 0 or empty, returns equal weight across all 6 dimensions.
 */
export function normaliseWeights(
  weights: Partial<Record<DimensionKey, number>>
): Record<DimensionKey, number> {
  const clamped: Record<DimensionKey, number> = {
    specificity:         0,
    contextEngineering:  0,
    taskDecomposition:   0,
    iterationQuality:    0,
    tokenEfficiency:     0,
    outputSpecification: 0,
  };

  let total = 0;
  for (const key of DIMENSION_KEYS) {
    const raw = weights[key] ?? 0;
    const v = Math.max(0, raw);
    clamped[key] = v;
    total += v;
  }

  if (total === 0) {
    // Fallback: equal weight
    const eq = 1 / DIMENSION_KEYS.length;
    for (const key of DIMENSION_KEYS) clamped[key] = eq;
    return clamped;
  }

  for (const key of DIMENSION_KEYS) {
    clamped[key] = clamped[key] / total;
  }
  return clamped;
}

/**
 * Compute a single composite score (0–100) for one user.
 *
 * @param config     composite formula
 * @param userScores per-dimension scores (0–100 each)
 * @param division   user's current division (for tier multiplier)
 * @returns composite score, optionally multiplied by tier factor
 */
export function computeCompositeScore(
  config: CompositeRankingConfig,
  userScores: Partial<Record<DimensionKey, number>>,
  division: Division = "bronze"
): number {
  const normWeights = normaliseWeights(config.weights);

  let composite = 0;
  for (const key of DIMENSION_KEYS) {
    const score = Math.min(100, Math.max(0, userScores[key] ?? 0));
    composite += normWeights[key] * score;
  }

  if (config.multiplicandTier) {
    composite *= TIER_MULTIPLIERS[division];
  }

  return Math.round(composite * 100) / 100;
}

/**
 * Compute the percentile rank (0–100) of a target score within a score array.
 * Uses the "percentage of scores strictly below" method (consistent with divisions.ts).
 *
 * @param targetScore  the score whose percentile we want
 * @param allScores    all composite scores in the cohort (including targetScore)
 * @returns percentile 0–100
 */
export function computePercentile(targetScore: number, allScores: number[]): number {
  const n = allScores.length;
  if (n <= 1) return 100;
  const below = allScores.filter((s) => s < targetScore).length;
  return Math.round((below / (n - 1)) * 100);
}

/**
 * Rank an array of UserDimensionScores by a composite formula.
 *
 * @param config  composite ranking formula
 * @param entries array of users with per-dimension scores
 * @returns sorted CompositeRankEntry[], rank 1 = best
 */
export function rankByComposite(
  config: CompositeRankingConfig,
  entries: UserDimensionScores[]
): CompositeRankEntry[] {
  if (entries.length === 0) return [];

  // Assign divisions based on percentile of raw_score if available
  const rawScores = entries.map((e) => e.raw_score ?? 0);
  const rawTotal = rawScores.length;

  // Compute composite for each entry
  const withComposite = entries.map((entry) => {
    // Determine division
    let division: Division = "bronze";
    if (entry.percentile !== undefined) {
      division = assignDivision(entry.percentile);
    } else if (entry.raw_score !== undefined && rawTotal > 1) {
      const below = rawScores.filter((s) => s < (entry.raw_score ?? 0)).length;
      const pct = (below / (rawTotal - 1)) * 100;
      division = assignDivision(pct);
    }

    const composite = computeCompositeScore(config, entry.scores, division);
    const streakDays = Math.min(Math.max(0, entry.streak_days ?? 0), 30);
    const streak_multiplier = 1 + 0.1 * streakDays;

    return { entry, composite, division, streak_multiplier };
  });

  // Sort descending
  withComposite.sort((a, b) => b.composite - a.composite);

  const allComposites = withComposite.map((e) => e.composite);

  return withComposite.map(({ entry, composite, division, streak_multiplier }, idx) => {
    const percentile = computePercentile(composite, allComposites);
    const badge = DIVISION_METADATA[division].badge;

    // Build component_scores: only dimensions with non-zero weight
    const component_scores: Partial<Record<DimensionKey, number>> = {};
    for (const key of DIMENSION_KEYS) {
      if ((config.weights[key] ?? 0) > 0) {
        component_scores[key] = entry.scores[key] ?? 0;
      }
    }

    return {
      rank: idx + 1,
      user_handle: entry.handle,
      composite_score: composite,
      component_scores,
      badge,
      streak_multiplier: Math.round(streak_multiplier * 100) / 100,
      division,
      percentile,
    } as CompositeRankEntry & { percentile: number };
  });
}

/**
 * Find a user's rank and percentile within a composite-ranked list.
 *
 * @param rankedList   output of rankByComposite
 * @param userHandle   handle to look up
 * @returns { rank, percentile } or null if user not in list
 */
export function getUserCompositeRank(
  rankedList: (CompositeRankEntry & { percentile?: number })[],
  userHandle: string
): { rank: number; percentile: number } | null {
  const entry = rankedList.find((e) => e.user_handle === userHandle);
  if (!entry) return null;
  return {
    rank: entry.rank,
    percentile: (entry as CompositeRankEntry & { percentile?: number }).percentile ?? 0,
  };
}
