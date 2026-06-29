/**
 * src/lib/analytics/anomaly-detector.ts
 *
 * Temporal Anomaly Detection for per-user dimension score degradation.
 *
 * Design principles:
 *   - Pure functions only — no I/O, no side-effects, fully unit-testable.
 *   - Statistical methods: z-score for significance + CUSUM for changepoint date.
 *   - Caller (API route / cron) supplies pre-fetched data; this module only
 *     crunches numbers.
 *
 * Algorithm:
 *   1. For each dimension, partition 30d of daily scores into:
 *        baseline  = days 1–27 (30-day window used for μ and σ)
 *        recent    = last 3 days (the "current period" avg)
 *   2. Compute z-score = (recent3dAvg − baseline_mean) / baseline_stdDev
 *      Flag when |z| > Z_THRESHOLD (default 1.5).
 *   3. For flagged dimensions, apply CUSUM over the full 30-day series to
 *      pinpoint the day the shift started (shiftDate).
 *   4. Build a human-readable hypothesis string.
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Default z-score threshold for flagging a dimension anomaly. */
export const Z_THRESHOLD = 1.5;

/** Number of recent days used for the "current period" average. */
export const RECENT_DAYS = 3;

/** Minimum number of data points required in the baseline for detection. */
export const MIN_BASELINE_POINTS = 7;

/**
 * CUSUM sensitivity: the allowable slack (k) expressed as a fraction of the
 * baseline standard deviation.  A higher value suppresses noise; lower = more
 * sensitive.  We use 0.5 (half-sigma), which is standard in quality control.
 */
export const CUSUM_K_FACTOR = 0.5;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** One day's score for a single dimension. */
export interface DailyScore {
  /** ISO date string "YYYY-MM-DD" */
  date: string;
  /** Dimension score 0-100 */
  score: number;
}

export type AnomalySeverity = "high" | "medium";

/** A detected anomaly for one dimension. */
export interface DimensionAnomaly {
  dimension: string;
  severity: AnomalySeverity;
  /** z-score of the recent 3-day avg vs 30-day baseline */
  zScore: number;
  /** ISO date when CUSUM detects the shift began ("YYYY-MM-DD" or null) */
  shiftDate: string | null;
  /**
   * The last "good" score — the average of the two days immediately before
   * shiftDate (or the overall baseline mean when shiftDate is unavailable).
   */
  lastGoodValue: number;
  /**
   * Human-readable hypothesis explaining the anomaly, e.g.
   * "your prompts became less specific starting 2026-06-10"
   */
  hypothesis: string;
}

/** Full output from detectDimensionAnomalies(). */
export interface AnomalyDetectionResult {
  alerts: DimensionAnomaly[];
  meta: {
    dimensionsAnalyzed: number;
    dimensionsFlagged: number;
    zThreshold: number;
    recentDays: number;
    evaluatedAt: string;
  };
}

// ---------------------------------------------------------------------------
// Math helpers
// ---------------------------------------------------------------------------

/** Arithmetic mean of an array. Returns 0 for empty input. */
export function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

/**
 * Population standard deviation.  Returns 0 when fewer than 2 values.
 * We use population std-dev (N) because we are characterising the full
 * 30-day window, not estimating an unknown population.
 */
export function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const mu = mean(values);
  const variance = values.reduce((s, v) => s + (v - mu) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

/** Round to 4 decimal places (avoids float noise in test comparisons). */
export function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/** Round to 2 decimal places. */
export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ---------------------------------------------------------------------------
// Z-score
// ---------------------------------------------------------------------------

/**
 * Compute the z-score of a sample mean relative to a baseline distribution.
 *
 * z = (sampleMean − baselineMean) / baselineStdDev
 *
 * Returns null when stdDev is 0 (all baseline values identical — no signal).
 * A negative z-score means the recent period is *below* baseline (degradation).
 */
export function computeZScore(
  sampleMean: number,
  baselineMean: number,
  baselineStdDev: number
): number | null {
  if (baselineStdDev === 0) return null;
  return round4((sampleMean - baselineMean) / baselineStdDev);
}

// ---------------------------------------------------------------------------
// CUSUM changepoint detection
// ---------------------------------------------------------------------------

/**
 * CUSUM (Cumulative Sum) changepoint detection for a downward shift.
 *
 * Detects the first day a sustained decline starts relative to the series mean.
 * We use the lower one-sided CUSUM (Sₙ⁻) designed to detect a negative shift:
 *
 *   S₀ = 0
 *   Sₙ = max(0, Sₙ₋₁ + (μ − k) − xₙ)   where k = K_FACTOR × σ
 *
 * The first n where Sₙ > h (threshold = 4σ) is the changepoint.
 *
 * @param series   Daily scores sorted oldest → newest.
 * @param mu       Baseline mean.
 * @param sigma    Baseline std dev.
 * @param kFactor  CUSUM slack multiplier (default CUSUM_K_FACTOR = 0.5).
 * @returns        0-based index of the changepoint, or null if none detected.
 */
export function cusumChangepoint(
  series: number[],
  mu: number,
  sigma: number,
  kFactor: number = CUSUM_K_FACTOR
): number | null {
  if (series.length < 2 || sigma === 0) return null;

  const k = kFactor * sigma;
  // Threshold: 4σ is the standard CUSUM decision boundary for quality control
  const h = 4 * sigma;

  let s = 0;
  let changepoint: number | null = null;

  for (let i = 0; i < series.length; i++) {
    // Lower CUSUM: accumulates evidence of a downward shift
    s = Math.max(0, s + (mu - k) - series[i]);
    if (s > h && changepoint === null) {
      changepoint = i;
    }
  }

  return changepoint;
}

// ---------------------------------------------------------------------------
// Hypothesis generator
// ---------------------------------------------------------------------------

const DIMENSION_LABELS: Record<string, string> = {
  specificity: "specific",
  contextEngineering: "context-rich",
  taskDecomposition: "well-decomposed",
  iterationQuality: "iteratively refined",
  tokenEfficiency: "token-efficient",
  outputSpecification: "output-specified",
};

/**
 * Build a plain-English hypothesis sentence for a detected anomaly.
 *
 * Examples:
 *   "your prompts became less specific starting 2026-06-10"
 *   "your token efficiency has declined sharply since 2026-06-14"
 */
export function buildHypothesis(
  dimension: string,
  zScore: number,
  shiftDate: string | null
): string {
  const label = DIMENSION_LABELS[dimension] ?? dimension.replace(/([A-Z])/g, " $1").toLowerCase().trim();
  const direction = zScore < 0 ? "less" : "more";
  const trend = Math.abs(zScore) >= 2.5 ? "sharply " : "";

  if (shiftDate) {
    return `your prompts became ${trend}${direction} ${label} starting ${shiftDate}`;
  }
  return `your ${label.replace(/^less /, "").replace(/^more /, "")} scores have ${trend}declined recently`;
}

// ---------------------------------------------------------------------------
// Core detection
// ---------------------------------------------------------------------------

/**
 * Detect temporal anomalies across multiple dimensions for a single user.
 *
 * @param scoresByDimension  Map of dimension name → daily scores (oldest→newest),
 *                           covering up to 30 days. Must include at least
 *                           MIN_BASELINE_POINTS entries per dimension to fire.
 * @param zThreshold         Absolute z-score threshold (default Z_THRESHOLD = 1.5).
 * @returns                  AnomalyDetectionResult with all flagged dimensions.
 */
export function detectDimensionAnomalies(
  scoresByDimension: Record<string, DailyScore[]>,
  zThreshold: number = Z_THRESHOLD
): AnomalyDetectionResult {
  const evaluatedAt = new Date().toISOString();
  const alerts: DimensionAnomaly[] = [];
  const dimensions = Object.keys(scoresByDimension);

  for (const dimension of dimensions) {
    const raw = scoresByDimension[dimension];
    if (!raw || raw.length === 0) continue;

    // Sort oldest → newest (defensive; callers should already do this)
    const sorted = [...raw].sort((a, b) => a.date.localeCompare(b.date));

    // Require at least MIN_BASELINE_POINTS + RECENT_DAYS total
    if (sorted.length < MIN_BASELINE_POINTS + RECENT_DAYS) continue;

    const scores = sorted.map((d) => d.score);

    // Split: baseline = everything except the last RECENT_DAYS; recent = last 3
    const baselineScores = scores.slice(0, scores.length - RECENT_DAYS);
    const recentScores = scores.slice(-RECENT_DAYS);

    const baselineMean = mean(baselineScores);
    const baselineSigma = stdDev(baselineScores);
    const recentMean = mean(recentScores);

    const z = computeZScore(recentMean, baselineMean, baselineSigma);
    if (z === null) continue; // flat baseline — can't detect

    // Flag when |z| > threshold
    if (Math.abs(z) <= zThreshold) continue;

    // Run CUSUM on the full series to find the shift date
    const cpIndex = cusumChangepoint(scores, baselineMean, baselineSigma);

    let shiftDate: string | null = null;
    let lastGoodValue: number = round2(baselineMean);

    if (cpIndex !== null && cpIndex < sorted.length) {
      shiftDate = sorted[cpIndex].date;
      // "Last good value" = average of the two days immediately before the shift
      if (cpIndex >= 2) {
        lastGoodValue = round2(mean(scores.slice(cpIndex - 2, cpIndex)));
      } else if (cpIndex >= 1) {
        lastGoodValue = round2(scores[cpIndex - 1]);
      } else {
        lastGoodValue = round2(baselineMean);
      }
    }

    // Severity: |z| > 2.5 → "high", else "medium"
    const severity: AnomalySeverity = Math.abs(z) > 2.5 ? "high" : "medium";

    alerts.push({
      dimension,
      severity,
      zScore: round4(z),
      shiftDate,
      lastGoodValue,
      hypothesis: buildHypothesis(dimension, z, shiftDate),
    });
  }

  // Sort: high severity first, then by |z| descending
  alerts.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === "high" ? -1 : 1;
    return Math.abs(b.zScore) - Math.abs(a.zScore);
  });

  return {
    alerts,
    meta: {
      dimensionsAnalyzed: dimensions.length,
      dimensionsFlagged: alerts.length,
      zThreshold,
      recentDays: RECENT_DAYS,
      evaluatedAt,
    },
  };
}

// ---------------------------------------------------------------------------
// Data-preparation helper (used by both API route and cron)
// ---------------------------------------------------------------------------

/**
 * Group raw DB rows (one row per day × dimension) into the shape expected by
 * detectDimensionAnomalies().
 *
 * @param rows  Array of { date, dimension, avg_score } objects (30 days of data).
 */
export function groupScoresByDimension(
  rows: Array<{ date: string; dimension: string; avg_score: number }>
): Record<string, DailyScore[]> {
  const result: Record<string, DailyScore[]> = {};
  for (const row of rows) {
    if (!result[row.dimension]) result[row.dimension] = [];
    result[row.dimension].push({ date: row.date, score: Number(row.avg_score) });
  }
  // Sort each dimension oldest → newest
  for (const dim of Object.keys(result)) {
    result[dim].sort((a, b) => a.date.localeCompare(b.date));
  }
  return result;
}
