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
// DimensionRegressionDetector — per-dimension rolling-average detector
// ---------------------------------------------------------------------------

/**
 * A daily score snapshot for one dimension (fed into the detector from DB rows
 * aggregated by date).
 */
export interface DailyDimensionScore {
  date: string; // ISO date string "YYYY-MM-DD"
  score: number;
}

/** Per-dimension threshold rule (stored in user config). */
export interface DimensionThresholdRule {
  dimension: DimensionKey;
  /** Alert when today's score falls below this absolute value. */
  absoluteThreshold?: number;
  /** Alert when today's score drops > this % below the rolling average. */
  percentDropThreshold?: number;
  /** Rolling window in days to compute the average against. */
  windowDays: 7 | 30;
  severity: RegressionSeverity;
  enabled: boolean;
}

/** A detected rolling-average regression for a single dimension. */
export interface RollingRegressionResult {
  dimension: DimensionKey;
  todayScore: number;
  rollingAvg: number;
  windowDays: 7 | 30;
  /** Absolute point drop from rolling avg (positive = regression). */
  pointDrop: number;
  /** Percentage drop from rolling avg (positive = regression). */
  percentDrop: number;
  /** True when the alert fired (threshold exceeded OR below absolute). */
  alertFired: boolean;
  /** Which rule(s) triggered the alert. */
  triggers: Array<"percent_drop" | "absolute_threshold">;
  severity: RegressionSeverity;
  /** Trend relative to rolling average: up / down / stable. */
  trend: "up" | "down" | "stable";
}

/** Full output from DimensionRegressionDetector.evaluate(). */
export interface DimensionRegressionReport {
  results: RollingRegressionResult[];
  /** Dimensions where alertFired === true, sorted by percentDrop desc. */
  firedAlerts: RollingRegressionResult[];
  evaluatedAt: string;
  meta: {
    dimensionsEvaluated: number;
    alertsFired: number;
    /** Global on/off toggle — when false all alerts are suppressed. */
    globalEnabled: boolean;
  };
}

/** Default % drop threshold when no rule is configured. */
export const DEFAULT_PERCENT_DROP_THRESHOLD = 15;

/** Trend is "stable" when abs(percentDrop) is within this band. */
const STABLE_BAND_PCT = 3;

/**
 * Compute a rolling average for `windowDays` preceding (but NOT including)
 * `todayDate` from the supplied sorted (oldest→newest) daily scores.
 *
 * Returns null when there are fewer than 2 data points in the window.
 */
export function computeRollingAverage(
  dailyScores: DailyDimensionScore[],
  todayDate: string,
  windowDays: 7 | 30
): number | null {
  const today = new Date(todayDate);
  const windowStart = new Date(today);
  windowStart.setUTCDate(windowStart.getUTCDate() - windowDays);

  const windowScores = dailyScores.filter((d) => {
    const date = new Date(d.date);
    return date >= windowStart && date < today;
  });

  if (windowScores.length < 2) return null;
  return round2(average(windowScores.map((d) => d.score)));
}

/**
 * Classify a percent-drop into a RegressionSeverity.
 * Uses separate scale from point-drop classifier since percentages differ.
 */
export function classifyPercentSeverity(percentDrop: number): RegressionSeverity {
  if (percentDrop >= 30) return "critical";
  if (percentDrop >= 20) return "severe";
  return "moderate";
}

/**
 * DimensionRegressionDetector
 *
 * Tracks per-dimension rolling averages (7d and 30d) and emits alerts when:
 *   (a) today's score has dropped > X% below the rolling average, OR
 *   (b) today's score has fallen below a user-defined absolute threshold.
 *
 * Pure — all I/O is done by the caller; this class only crunches numbers.
 */
export class DimensionRegressionDetector {
  private readonly rules: Map<DimensionKey, DimensionThresholdRule>;
  private readonly globalEnabled: boolean;
  private readonly defaultPercentDrop: number;

  constructor(opts: {
    rules?: DimensionThresholdRule[];
    globalEnabled?: boolean;
    defaultPercentDrop?: number;
  } = {}) {
    this.rules = new Map((opts.rules ?? []).map((r) => [r.dimension, r]));
    this.globalEnabled = opts.globalEnabled ?? true;
    this.defaultPercentDrop = opts.defaultPercentDrop ?? DEFAULT_PERCENT_DROP_THRESHOLD;
  }

  /**
   * Evaluate all dimensions for a given day.
   *
   * @param scoresByDimension  Map of dimension → sorted (oldest→newest) daily scores
   *                           including (and through) todayDate.
   * @param todayDate          ISO date "YYYY-MM-DD" being evaluated.
   */
  evaluate(
    scoresByDimension: Partial<Record<DimensionKey, DailyDimensionScore[]>>,
    todayDate: string
  ): DimensionRegressionReport {
    const evaluatedAt = new Date().toISOString();
    const results: RollingRegressionResult[] = [];

    for (const dim of DIMENSION_KEYS) {
      const dailyScores = scoresByDimension[dim] ?? [];

      // Find today's score entry
      const todayEntry = dailyScores.find((d) => d.date === todayDate);
      if (!todayEntry) continue; // no data for today — skip

      const rule = this.rules.get(dim);
      const windowDays: 7 | 30 = rule?.windowDays ?? 7;
      const enabled = rule?.enabled ?? true;

      const rollingAvg = computeRollingAverage(dailyScores, todayDate, windowDays);
      // When insufficient history, emit a result with no alert fired
      if (rollingAvg === null) {
        results.push({
          dimension: dim,
          todayScore: todayEntry.score,
          rollingAvg: 0,
          windowDays,
          pointDrop: 0,
          percentDrop: 0,
          alertFired: false,
          triggers: [],
          severity: "moderate",
          trend: "stable",
        });
        continue;
      }

      const pointDrop = round2(rollingAvg - todayEntry.score);
      const percentDrop =
        rollingAvg > 0 ? round2((pointDrop / rollingAvg) * 100) : 0;

      const trend: "up" | "down" | "stable" =
        percentDrop > STABLE_BAND_PCT
          ? "down"
          : percentDrop < -STABLE_BAND_PCT
          ? "up"
          : "stable";

      const triggers: Array<"percent_drop" | "absolute_threshold"> = [];

      if (this.globalEnabled && enabled) {
        // Check % drop threshold
        const pctThreshold =
          rule?.percentDropThreshold ?? this.defaultPercentDrop;
        if (percentDrop > pctThreshold) {
          triggers.push("percent_drop");
        }

        // Check absolute threshold
        if (
          rule?.absoluteThreshold !== undefined &&
          todayEntry.score < rule.absoluteThreshold
        ) {
          triggers.push("absolute_threshold");
        }
      }

      const severity =
        rule?.severity ??
        (triggers.length > 0 ? classifyPercentSeverity(percentDrop) : "moderate");

      results.push({
        dimension: dim,
        todayScore: todayEntry.score,
        rollingAvg,
        windowDays,
        pointDrop,
        percentDrop,
        alertFired: triggers.length > 0,
        triggers,
        severity,
        trend,
      });
    }

    const firedAlerts = results
      .filter((r) => r.alertFired)
      .sort((a, b) => b.percentDrop - a.percentDrop);

    return {
      results,
      firedAlerts,
      evaluatedAt,
      meta: {
        dimensionsEvaluated: results.length,
        alertsFired: firedAlerts.length,
        globalEnabled: this.globalEnabled,
      },
    };
  }
}

/**
 * Convenience function: run the detector once for a given day without
 * constructing a class instance — useful in cron routes.
 */
export function detectDimensionRegressions(
  scoresByDimension: Partial<Record<DimensionKey, DailyDimensionScore[]>>,
  todayDate: string,
  opts: {
    rules?: DimensionThresholdRule[];
    globalEnabled?: boolean;
    defaultPercentDrop?: number;
  } = {}
): DimensionRegressionReport {
  const detector = new DimensionRegressionDetector(opts);
  return detector.evaluate(scoresByDimension, todayDate);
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
