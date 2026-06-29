/**
 * Dimension-Specific Scoring Calibration Engine
 *
 * Learns per-dimension score distributions from user-labeled data and
 * auto-tunes the heuristic analyzer thresholds.
 *
 * Key concepts:
 *   - Quality labels: poor | fair | good | excellent
 *   - Bins: groups of samples sharing the same quality label
 *   - Score offset: additive correction applied at score time
 *   - Confidence: whether we have enough data to trust the offset
 */

import { DimensionKey } from './types';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const CURRENT_ANALYZER_VERSION = '1.0.0';

export const QUALITY_LABELS = ['poor', 'fair', 'good', 'excellent'] as const;
export type QualityLabel = typeof QUALITY_LABELS[number];

/** Numeric midpoints for each quality label (used in regression) */
const LABEL_MIDPOINTS: Record<QualityLabel, number> = {
  poor: 12.5,
  fair: 37.5,
  good: 62.5,
  excellent: 87.5,
};

/** Threshold above which a heuristic score is considered "good or excellent" */
export const GOOD_THRESHOLD = 70;

/** Minimum samples needed to produce a confident calibration */
export const MIN_CONFIDENT_SAMPLES = 10;

/** Maximum std_error allowed for a calibration to be applied automatically */
export const MAX_CONFIDENT_STD_ERROR = 15;

export const DIMENSION_KEYS: DimensionKey[] = [
  'specificity',
  'contextEngineering',
  'taskDecomposition',
  'iterationQuality',
  'tokenEfficiency',
  'outputSpecification',
];

// ---------------------------------------------------------------------------
// Core types
// ---------------------------------------------------------------------------

export interface CalibrationSample {
  rawPrompt: string;
  /** Heuristic scores keyed by dimension */
  heuristicScores: Partial<Record<DimensionKey, number>>;
  /** User-perceived quality per dimension */
  userLabels: Partial<Record<DimensionKey, QualityLabel>>;
  analyzerVersion?: string;
}

export interface BinStats {
  mean: number;
  median: number;
  stdDev: number;
  count: number;
  /** Min score seen in this bin */
  min: number;
  /** Max score seen in this bin */
  max: number;
}

export interface DimensionHistogram {
  poor: number[];
  fair: number[];
  good: number[];
  excellent: number[];
}

export interface DimensionCalibrationVector {
  dimension: DimensionKey;
  analyzerVersion: string;
  sampleCount: number;
  histogram: DimensionHistogram;
  binStats: Record<QualityLabel, BinStats | null>;
  scoreOffset: number;
  offsetStdError: number;
  confidenceInterval: { lower: number; upper: number };
  zScoreMean: number;
  zScoreStdDev: number;
  precisionAtGood: number | null;
  recallAtGood: number | null;
  suggestedTweak: string | null;
  isConfident: boolean;
}

export interface CalibrationReport {
  analyzerVersion: string;
  totalSamples: number;
  dimensions: Record<DimensionKey, DimensionCalibrationVector>;
  overallAccuracy: number | null;
  compressionWarnings: string[];
  generatedAt: number;
}

export interface CalibratedScoreResult {
  rawScore: number;
  calibratedScore: number;
  offset: number;
  wasCalibrated: boolean;
  dimension: DimensionKey;
}

// ---------------------------------------------------------------------------
// Statistical helpers
// ---------------------------------------------------------------------------

/** Compute mean of a number array. Returns 0 for empty arrays. */
export function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

/** Compute median of a number array. Returns 0 for empty arrays. */
export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

/** Compute population standard deviation. Returns 0 for empty or single-element arrays. */
export function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  const variance = values.reduce((sum, v) => sum + (v - m) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

/** Compute standard error of the mean: std_dev / sqrt(n). Returns 0 for n < 2. */
export function stdError(values: number[]): number {
  if (values.length < 2) return 0;
  return stdDev(values) / Math.sqrt(values.length);
}

/** Compute 95% confidence interval: mean ± 1.96 * std_error */
export function confidenceInterval95(
  values: number[],
): { lower: number; upper: number } {
  if (values.length === 0) return { lower: 0, upper: 0 };
  const m = mean(values);
  const se = stdError(values);
  const margin = 1.96 * se;
  return {
    lower: Math.round((m - margin) * 100) / 100,
    upper: Math.round((m + margin) * 100) / 100,
  };
}

/** Clamp a value to [0, 100] and round to nearest integer. */
export function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

// ---------------------------------------------------------------------------
// Bin statistics
// ---------------------------------------------------------------------------

/**
 * Compute BinStats for a set of heuristic scores within one quality label bin.
 * Returns null if the bin is empty (zero-variance edge case handled gracefully).
 */
export function computeBinStats(scores: number[]): BinStats | null {
  if (scores.length === 0) return null;
  const m = mean(scores);
  const med = median(scores);
  const sd = stdDev(scores);
  return {
    mean: Math.round(m * 100) / 100,
    median: Math.round(med * 100) / 100,
    stdDev: Math.round(sd * 100) / 100,
    count: scores.length,
    min: Math.min(...scores),
    max: Math.max(...scores),
  };
}

// ---------------------------------------------------------------------------
// Score offset estimation via label-weighted regression
// ---------------------------------------------------------------------------

/**
 * Estimate the calibration offset for a single dimension.
 *
 * Method: for each labeled sample, compute the "expected" score midpoint
 * for its quality label, then compute (expected - heuristic) for each sample.
 * The offset is the mean of these deltas, clamped to [-50, +50].
 *
 * This is an unbiased estimate of the systematic error in the heuristic scorer.
 */
export function estimateScoreOffset(
  heuristicScores: number[],
  labels: QualityLabel[],
): { offset: number; stdError: number } {
  if (heuristicScores.length === 0 || heuristicScores.length !== labels.length) {
    return { offset: 0, stdError: 0 };
  }

  const deltas = heuristicScores.map((score, i) => {
    const expected = LABEL_MIDPOINTS[labels[i]];
    return expected - score;
  });

  const offsetVal = mean(deltas);
  const se = stdError(deltas);

  // Clamp to a reasonable range — extreme offsets suggest poor data
  const clamped = Math.max(-50, Math.min(50, offsetVal));

  return {
    offset: Math.round(clamped * 100) / 100,
    stdError: Math.round(se * 100) / 100,
  };
}

// ---------------------------------------------------------------------------
// Precision / Recall computation
// ---------------------------------------------------------------------------

/**
 * Compute precision and recall at the "good or excellent" threshold.
 *
 * Positive class: user labeled as "good" or "excellent"
 * Predicted positive: heuristic score >= GOOD_THRESHOLD (70)
 *
 * Returns null when there are no positive or negative examples.
 */
export function computePrecisionRecall(
  heuristicScores: number[],
  labels: QualityLabel[],
): { precision: number | null; recall: number | null } {
  if (heuristicScores.length === 0) return { precision: null, recall: null };

  let tp = 0; // labeled good/excellent AND heuristic >= threshold
  let fp = 0; // labeled poor/fair BUT heuristic >= threshold
  let fn = 0; // labeled good/excellent BUT heuristic < threshold

  for (let i = 0; i < heuristicScores.length; i++) {
    const isPositiveLabel = labels[i] === 'good' || labels[i] === 'excellent';
    const isPredictedPositive = heuristicScores[i] >= GOOD_THRESHOLD;

    if (isPositiveLabel && isPredictedPositive) tp++;
    else if (!isPositiveLabel && isPredictedPositive) fp++;
    else if (isPositiveLabel && !isPredictedPositive) fn++;
  }

  const precision = tp + fp > 0 ? tp / (tp + fp) : null;
  const recall = tp + fn > 0 ? tp / (tp + fn) : null;

  return {
    precision: precision !== null ? Math.round(precision * 10000) / 10000 : null,
    recall: recall !== null ? Math.round(recall * 10000) / 10000 : null,
  };
}

// ---------------------------------------------------------------------------
// Analyzer tweak suggestions
// ---------------------------------------------------------------------------

/**
 * Generate a human-readable suggestion for tuning the analyzer when we detect
 * systematic bias in a dimension.
 */
export function generateTweakSuggestion(
  dimension: DimensionKey,
  offset: number,
  binStats: Record<QualityLabel, BinStats | null>,
): string | null {
  if (Math.abs(offset) < 5) return null; // not significant

  const direction = offset > 0 ? 'under-scores' : 'over-scores';
  const magnitude = Math.abs(Math.round(offset));

  // Dimension-specific suggestions
  const tweakHints: Partial<Record<DimensionKey, { under: string; over: string }>> = {
    specificity: {
      under: `Consider raising vaguePenalty from 30 to ${30 + Math.min(20, magnitude)} to penalize vague language more aggressively.`,
      over: `Consider lowering vaguePenalty from 30 to ${Math.max(10, 30 - Math.min(15, magnitude))} to reduce over-penalization.`,
    },
    contextEngineering: {
      under: `Consider raising the maxSignals threshold or reducing the length-proportional expectation curve floor.`,
      over: `Consider increasing the minimum score floor for short prompts (currently 20 for < 5 words).`,
    },
    taskDecomposition: {
      under: `Consider increasing the structureScore weights for numberedItems (currently *8) to reward structured prompts more.`,
      over: `Consider reducing the ramblingPenalty multiplier or the base score of 30.`,
    },
    tokenEfficiency: {
      under: `Consider raising fillerPenalty from max 25 to ${25 + Math.min(15, magnitude)} or reducing the 75-point base score.`,
      over: `Consider reducing the politenessPenalty (currently *5 per match) to avoid over-penalizing polite prompts.`,
    },
    outputSpecification: {
      under: `Consider raising format signal weights (FORMAT_PATTERNS currently +1.5) to reward output format specification.`,
      over: `Consider increasing the long-prompt penalty floor (currently 10 for > 30 words with no signals).`,
    },
    iterationQuality: {
      under: `Consider raising the base refinement signal scores (hasTargetedEdit: +25, hasPriorRef: +15).`,
      over: `Consider reducing the base readiness score for initial prompts (currently 35).`,
    },
  };

  const hints = tweakHints[dimension];
  if (!hints) return `Dimension ${dimension} ${direction} by ~${magnitude} points — review analyzer weights.`;

  // Check for score compression (good/excellent bins overlap with poor/fair)
  const goodStats = binStats.good;
  const poorStats = binStats.poor;
  let compressionNote = '';
  if (goodStats && poorStats && goodStats.mean - poorStats.mean < 15) {
    compressionNote = ` Score compression detected: "good" mean (${goodStats.mean}) is only ${Math.round(goodStats.mean - poorStats.mean)} points above "poor" mean (${poorStats.mean}).`;
  }

  return (offset > 0 ? hints.under : hints.over) + compressionNote;
}

// ---------------------------------------------------------------------------
// Core calibration computation
// ---------------------------------------------------------------------------

/**
 * Compute a full DimensionCalibrationVector from a set of samples for one dimension.
 */
export function computeDimensionCalibration(
  dimension: DimensionKey,
  samples: Array<{ heuristicScore: number; label: QualityLabel }>,
  analyzerVersion: string = CURRENT_ANALYZER_VERSION,
): DimensionCalibrationVector {
  const histogram: DimensionHistogram = { poor: [], fair: [], good: [], excellent: [] };
  const heuristicScores: number[] = [];
  const labels: QualityLabel[] = [];

  for (const sample of samples) {
    histogram[sample.label].push(sample.heuristicScore);
    heuristicScores.push(sample.heuristicScore);
    labels.push(sample.label);
  }

  const binStats: Record<QualityLabel, BinStats | null> = {
    poor: computeBinStats(histogram.poor),
    fair: computeBinStats(histogram.fair),
    good: computeBinStats(histogram.good),
    excellent: computeBinStats(histogram.excellent),
  };

  const { offset, stdError: se } = estimateScoreOffset(heuristicScores, labels);
  const ci = confidenceInterval95(
    heuristicScores.map((s, i) => LABEL_MIDPOINTS[labels[i]] - s),
  );

  // Z-score parameters from the full set of heuristic scores
  const zMean = mean(heuristicScores);
  const zStd = stdDev(heuristicScores);

  const { precision, recall } = computePrecisionRecall(heuristicScores, labels);
  const tweak = generateTweakSuggestion(dimension, offset, binStats);

  const isConfident =
    samples.length >= MIN_CONFIDENT_SAMPLES && se < MAX_CONFIDENT_STD_ERROR;

  return {
    dimension,
    analyzerVersion,
    sampleCount: samples.length,
    histogram,
    binStats,
    scoreOffset: offset,
    offsetStdError: se,
    confidenceInterval: ci,
    zScoreMean: Math.round(zMean * 100) / 100,
    zScoreStdDev: Math.round(zStd * 100) / 100,
    precisionAtGood: precision,
    recallAtGood: recall,
    suggestedTweak: tweak,
    isConfident,
  };
}

/**
 * Compute a full CalibrationReport from a set of labeled samples.
 *
 * Samples may cover any subset of dimensions — dimensions with no samples
 * get a zero-offset, not-confident vector.
 */
export function computeCalibrationReport(
  samples: CalibrationSample[],
  analyzerVersion: string = CURRENT_ANALYZER_VERSION,
): CalibrationReport {
  // Group samples by dimension
  const byDimension: Partial<Record<DimensionKey, Array<{ heuristicScore: number; label: QualityLabel }>>> = {};

  for (const dim of DIMENSION_KEYS) {
    byDimension[dim] = [];
  }

  for (const sample of samples) {
    for (const dim of DIMENSION_KEYS) {
      const label = sample.userLabels[dim];
      const score = sample.heuristicScores[dim];
      if (label !== undefined && score !== undefined) {
        byDimension[dim]!.push({ heuristicScore: score, label });
      }
    }
  }

  const dimensions = {} as Record<DimensionKey, DimensionCalibrationVector>;
  const compressionWarnings: string[] = [];

  for (const dim of DIMENSION_KEYS) {
    const dimSamples = byDimension[dim] ?? [];
    const vec = computeDimensionCalibration(dim, dimSamples, analyzerVersion);
    dimensions[dim] = vec;

    // Check for score compression — a sign the heuristic can't discriminate quality levels
    const goodStats = vec.binStats.good;
    const poorStats = vec.binStats.poor;
    if (goodStats && poorStats) {
      const separation = goodStats.mean - poorStats.mean;
      if (separation < 10) {
        compressionWarnings.push(
          `${dim}: score compression detected — "good" mean (${goodStats.mean}) vs "poor" mean (${poorStats.mean}), separation = ${Math.round(separation)}.`,
        );
      }
    }
  }

  // Overall accuracy: average F1 across dimensions with enough data
  const f1Scores: number[] = [];
  for (const dim of DIMENSION_KEYS) {
    const { precisionAtGood: p, recallAtGood: r } = dimensions[dim];
    if (p !== null && r !== null && p + r > 0) {
      f1Scores.push((2 * p * r) / (p + r));
    }
  }
  const overallAccuracy = f1Scores.length > 0 ? mean(f1Scores) : null;

  return {
    analyzerVersion,
    totalSamples: samples.length,
    dimensions,
    overallAccuracy: overallAccuracy !== null ? Math.round(overallAccuracy * 10000) / 10000 : null,
    compressionWarnings,
    generatedAt: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// Score-time calibration application
// ---------------------------------------------------------------------------

/**
 * Apply a stored calibration vector to a raw heuristic score.
 *
 * Only applies the offset when the calibration is marked confident.
 * Clamps the result to [0, 100].
 */
export function applyCalibrationOffset(
  rawScore: number,
  vector: DimensionCalibrationVector | null,
): CalibratedScoreResult {
  if (!vector || !vector.isConfident || vector.scoreOffset === 0) {
    return {
      rawScore,
      calibratedScore: rawScore,
      offset: 0,
      wasCalibrated: false,
      dimension: vector?.dimension ?? 'specificity',
    };
  }

  const calibratedScore = clampScore(rawScore + vector.scoreOffset);
  return {
    rawScore,
    calibratedScore,
    offset: vector.scoreOffset,
    wasCalibrated: true,
    dimension: vector.dimension,
  };
}

/**
 * Apply calibration offsets to all dimensions of a prompt score.
 *
 * @param dimensionScores - Raw heuristic scores per dimension
 * @param calibrations    - Calibration vectors keyed by dimension (null = no calibration)
 * @returns               Calibrated scores per dimension
 */
export function applyCalibrationsToAllDimensions(
  dimensionScores: Record<DimensionKey, number>,
  calibrations: Partial<Record<DimensionKey, DimensionCalibrationVector | null>>,
): Record<DimensionKey, CalibratedScoreResult> {
  const result = {} as Record<DimensionKey, CalibratedScoreResult>;
  for (const dim of DIMENSION_KEYS) {
    const vector = calibrations[dim] ?? null;
    result[dim] = applyCalibrationOffset(dimensionScores[dim], vector);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

export function isValidQualityLabel(value: unknown): value is QualityLabel {
  return typeof value === 'string' && (QUALITY_LABELS as readonly string[]).includes(value);
}

export function isValidDimensionKey(value: unknown): value is DimensionKey {
  return typeof value === 'string' && (DIMENSION_KEYS as string[]).includes(value);
}

/**
 * Validate and parse a CalibrationSample from raw API input.
 * Returns an error string or null on success.
 */
export function validateCalibrationSample(raw: unknown): {
  sample: CalibrationSample | null;
  error: string | null;
} {
  if (typeof raw !== 'object' || raw === null) {
    return { sample: null, error: 'Sample must be an object.' };
  }

  const obj = raw as Record<string, unknown>;

  if (typeof obj.raw_prompt !== 'string' || obj.raw_prompt.trim().length === 0) {
    return { sample: null, error: 'raw_prompt must be a non-empty string.' };
  }

  if (obj.raw_prompt.length > 10000) {
    return { sample: null, error: 'raw_prompt exceeds 10,000 character limit.' };
  }

  if (typeof obj.user_labels !== 'object' || obj.user_labels === null) {
    return { sample: null, error: 'user_labels must be an object.' };
  }

  const labels = obj.user_labels as Record<string, unknown>;
  const parsedLabels: Partial<Record<DimensionKey, QualityLabel>> = {};
  let hasAtLeastOneLabel = false;

  for (const [key, val] of Object.entries(labels)) {
    if (!isValidDimensionKey(key)) {
      return { sample: null, error: `Unknown dimension key: "${key}".` };
    }
    if (!isValidQualityLabel(val)) {
      return {
        sample: null,
        error: `Invalid quality label for "${key}": "${val}". Must be one of: poor, fair, good, excellent.`,
      };
    }
    parsedLabels[key] = val;
    hasAtLeastOneLabel = true;
  }

  if (!hasAtLeastOneLabel) {
    return { sample: null, error: 'user_labels must contain at least one dimension label.' };
  }

  return {
    sample: {
      rawPrompt: obj.raw_prompt.trim(),
      heuristicScores: {},
      userLabels: parsedLabels,
      analyzerVersion: typeof obj.analyzer_version === 'string' ? obj.analyzer_version : CURRENT_ANALYZER_VERSION,
    },
    error: null,
  };
}
