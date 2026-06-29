/**
 * Regression Detection Engine
 *
 * Detects when a user's dimension scores have dropped significantly below
 * their personal baseline, and generates recovery metadata for the coaching
 * cascade to act on.
 *
 * Design notes:
 *  - Pure functions only — no I/O, no side-effects, fully unit-testable.
 *  - The API route wires in the DB calls; this module only crunches numbers.
 *  - Threshold: a dimension has "regressed" when the mean of the user's last
 *    N recent scores is more than REGRESSION_THRESHOLD points below their
 *    best-ever (baseline) score for that dimension.
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Minimum score drop (exclusive) to flag a regression. */
export const REGRESSION_THRESHOLD = 10;

/** Minimum number of scores required before regression detection fires. */
export const MIN_SCORES_FOR_DETECTION = 5;

/** How many of the most-recent scores to average as the "recent" baseline. */
export const RECENT_WINDOW = 5;

/** Score at which a regression is classified as "critical" (≥ 25 pt drop). */
export const CRITICAL_DROP = 25;

/** Score at which a regression is classified as "severe" (≥ 15 pt drop). */
export const SEVERE_DROP = 15;

export const DIMENSION_KEYS = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
] as const;

export type DimensionKey = (typeof DIMENSION_KEYS)[number];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type RegressionSeverity = "critical" | "severe" | "moderate";

/** A single detected regression for one dimension. */
export interface DimensionRegression {
  dimension: DimensionKey;
  /** User's best-ever score for this dimension. */
  baselineScore: number;
  /** Mean of the user's most recent RECENT_WINDOW scores for this dimension. */
  recentScore: number;
  /** baselineScore - recentScore (always positive when a regression is flagged). */
  drop: number;
  severity: RegressionSeverity;
  /** ISO timestamp when the baseline was achieved. */
  baselineAchievedAt: string | null;
}

/** Per-dimension baseline input (from dimension_baselines table). */
export interface DimensionBaseline {
  dimension: DimensionKey;
  bestScore: number;
  achievedAt: string | null;
}

/** A single scored interaction row (subset of what comes from the DB). */
export interface ScoredInteraction {
  timestamp: string;
  /** Dimension scores keyed by DimensionKey. May be missing some keys. */
  dimensionsJson: Partial<Record<DimensionKey, number>>;
}

/** Full result from runRegressionDetection. */
export interface RegressionDetectionResult {
  /** All detected regressions, sorted by drop descending. */
  regressions: DimensionRegression[];
  /** True if at least one regression was found. */
  hasRegressions: boolean;
  /**
   * Why detection was skipped (if applicable).
   * Possible values: "insufficient_data" | "no_baselines" | null
   */
  skippedReason: "insufficient_data" | "no_baselines" | null;
  meta: {
    totalScoresAnalyzed: number;
    recentWindowSize: number;
    threshold: number;
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Average of an array of numbers. Returns 0 for empty arrays. */
export function average(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

/** Round to 2 decimal places. */
export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Classify severity based on how many points the dimension has dropped.
 */
export function classifySeverity(drop: number): RegressionSeverity {
  if (drop >= CRITICAL_DROP) return "critical";
  if (drop >= SEVERE_DROP) return "severe";
  return "moderate";
}

/**
 * Extract the N most-recent scores for a given dimension from a list of
 * interactions (assumed sorted oldest→newest by the caller).
 */
export function extractRecentScores(
  interactions: ScoredInteraction[],
  dimension: DimensionKey,
  window: number = RECENT_WINDOW
): number[] {
  const all: number[] = [];
  for (const row of interactions) {
    const v = row.dimensionsJson[dimension];
    if (typeof v === "number") all.push(v);
  }
  // Take the last `window` entries (most recent)
  return all.slice(-window);
}

// ---------------------------------------------------------------------------
// Core detection
// ---------------------------------------------------------------------------

/**
 * Run regression detection for a single user.
 *
 * @param interactions  Last 20 interactions, sorted oldest→newest.
 * @param baselines     The user's best-ever score per dimension.
 * @param threshold     Drop threshold in points (default: REGRESSION_THRESHOLD).
 * @returns             Full detection result with any regressions found.
 */
export function runRegressionDetection(
  interactions: ScoredInteraction[],
  baselines: DimensionBaseline[],
  threshold: number = REGRESSION_THRESHOLD
): RegressionDetectionResult {
  const meta = {
    totalScoresAnalyzed: interactions.length,
    recentWindowSize: RECENT_WINDOW,
    threshold,
  };

  // Guard: need baselines
  if (baselines.length === 0) {
    return {
      regressions: [],
      hasRegressions: false,
      skippedReason: "no_baselines",
      meta,
    };
  }

  // Guard: need enough data
  if (interactions.length < MIN_SCORES_FOR_DETECTION) {
    return {
      regressions: [],
      hasRegressions: false,
      skippedReason: "insufficient_data",
      meta,
    };
  }

  const baselineMap = new Map<DimensionKey, DimensionBaseline>(
    baselines.map((b) => [b.dimension, b])
  );

  const regressions: DimensionRegression[] = [];

  for (const dim of DIMENSION_KEYS) {
    const baseline = baselineMap.get(dim);
    if (!baseline || baseline.bestScore <= 0) continue;

    const recentScores = extractRecentScores(interactions, dim, RECENT_WINDOW);
    if (recentScores.length === 0) continue;

    const recentMean = round2(average(recentScores));
    const drop = round2(baseline.bestScore - recentMean);

    // Strictly greater-than threshold (not >=)
    if (drop > threshold) {
      regressions.push({
        dimension: dim,
        baselineScore: round2(baseline.bestScore),
        recentScore: recentMean,
        drop,
        severity: classifySeverity(drop),
        baselineAchievedAt: baseline.achievedAt,
      });
    }
  }

  // Sort by drop descending (worst regression first)
  regressions.sort((a, b) => b.drop - a.drop);

  return {
    regressions,
    hasRegressions: regressions.length > 0,
    skippedReason: null,
    meta,
  };
}

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

export interface ValidateRegressionInputResult {
  valid: boolean;
  errors: string[];
}

/**
 * Validate the raw body from POST /api/analytics/regression-detect.
 * Returns { valid, errors }.
 */
export function validateRegressionInput(
  body: unknown
): ValidateRegressionInputResult {
  const errors: string[] = [];

  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, errors: ["body must be a JSON object"] };
  }

  const b = body as Record<string, unknown>;

  // token (required)
  if (!b.token || typeof b.token !== "string" || b.token.trim() === "") {
    errors.push("token is required and must be a non-empty string");
  }

  // scores (optional override for testing) — if provided, must be an array
  if (b.scores !== undefined) {
    if (!Array.isArray(b.scores)) {
      errors.push("scores must be an array when provided");
    } else if (b.scores.length > 100) {
      errors.push("scores array must not exceed 100 entries");
    }
  }

  // threshold (optional override)
  if (b.threshold !== undefined) {
    const t = Number(b.threshold);
    if (isNaN(t) || t < 1 || t > 100) {
      errors.push("threshold must be a number between 1 and 100");
    }
  }

  return { valid: errors.length === 0, errors };
}
