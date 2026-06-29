/**
 * Forecast Engine — Least-Squares Linear Regression for Dimension Score Forecasting
 *
 * Pure functions only — no I/O, no side-effects, fully unit-testable.
 *
 * For each of the 6 prompt-quality dimensions, fits a least-squares linear
 * regression over the user's last 20–30 scores and extrapolates forward N
 * days/weeks. Returns slope, confidence intervals, and volatility.
 */

import type { DimensionKey } from "@/lib/scoring/types";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const DIMENSION_KEYS: DimensionKey[] = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
];

/** Minimum scores required to compute a meaningful forecast. */
export const MIN_SCORES_FOR_FORECAST = 5;

/** How many historical scores to use (at most). */
export const MAX_HISTORY_WINDOW = 30;

/** Confidence decays linearly with forecast horizon; decay per day. */
export const CONFIDENCE_DECAY_PER_DAY = 0.02;

/** Minimum confidence floor (20%). */
export const MIN_CONFIDENCE = 0.2;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ScoreDataPoint {
  /** ISO date string or unix ms timestamp — used for ordering only. */
  timestamp: string | number;
  score: number;
}

export interface ForecastPoint {
  /** Number of days ahead from today (1-based). */
  day: number;
  /** Predicted score (clamped 0-100). */
  prediction: number;
  /** 0-1 confidence (1 = highest confidence). */
  confidence: number;
}

export interface DimensionForecast {
  dimension: DimensionKey;
  /** Most recent observed score. */
  currentScore: number;
  predictedScores: ForecastPoint[];
  /** Regression slope (points per observation). Negative = declining. */
  trendVector: number;
  /** Date at which the regression line would reach 0, or null if slope >= 0. */
  interceptDate: string | null;
  /**
   * Volatility = standard deviation of residuals from the regression line.
   * Higher = less predictable dimension.
   */
  volatility: number;
  /** Whether there are sufficient scores to produce a reliable forecast. */
  hasSufficientData: boolean;
  /** 30-day rolling average (null when fewer than 5 scores available). */
  thirtyDayAverage: number | null;
  /** True when negative slope OR forecasted 14-day score < 30-day average. */
  needsRecoveryCoaching: boolean;
}

export interface RegressionResult {
  slope: number;
  intercept: number;
  rSquared: number;
  residuals: number[];
  stdDevResiduals: number;
}

// ---------------------------------------------------------------------------
// Math utilities
// ---------------------------------------------------------------------------

/** Population mean of an array. Returns 0 for empty arrays. */
export function mean(xs: number[]): number {
  if (xs.length === 0) return 0;
  return xs.reduce((s, x) => s + x, 0) / xs.length;
}

/** Population standard deviation. Returns 0 for arrays with < 2 elements. */
export function stdDev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  const variance = xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length;
  return Math.sqrt(variance);
}

/** Clamp a number to [lo, hi]. */
export function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

/** Round to 2 decimal places. */
export function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

// ---------------------------------------------------------------------------
// Core regression
// ---------------------------------------------------------------------------

/**
 * Ordinary least-squares linear regression: y = slope * x + intercept.
 *
 * @param xs  Independent variable (e.g. [0, 1, 2, ...n-1]).
 * @param ys  Dependent variable (scores).
 */
export function linearRegression(xs: number[], ys: number[]): RegressionResult {
  if (xs.length !== ys.length || xs.length < 2) {
    return { slope: 0, intercept: mean(ys), rSquared: 0, residuals: ys.map(() => 0), stdDevResiduals: 0 };
  }

  const n = xs.length;
  const xMean = mean(xs);
  const yMean = mean(ys);

  let ssXY = 0;
  let ssXX = 0;
  for (let i = 0; i < n; i++) {
    ssXY += (xs[i] - xMean) * (ys[i] - yMean);
    ssXX += (xs[i] - xMean) ** 2;
  }

  const slope = ssXX === 0 ? 0 : ssXY / ssXX;
  const intercept = yMean - slope * xMean;

  // Residuals and R²
  const residuals = ys.map((y, i) => y - (slope * xs[i] + intercept));
  const ssTot = ys.reduce((s, y) => s + (y - yMean) ** 2, 0);
  const ssRes = residuals.reduce((s, r) => s + r ** 2, 0);
  const rSquared = ssTot === 0 ? 1 : clamp(1 - ssRes / ssTot, 0, 1);
  const stdDevResiduals = stdDev(residuals);

  return { slope: round2(slope), intercept: round2(intercept), rSquared: round2(rSquared), residuals, stdDevResiduals: round2(stdDevResiduals) };
}

// ---------------------------------------------------------------------------
// Date helpers
// ---------------------------------------------------------------------------

/** Add N calendar days to a Date and return ISO date string (YYYY-MM-DD). */
export function addDays(base: Date, days: number): string {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Forecast computation
// ---------------------------------------------------------------------------

/**
 * Compute a linear forecast for a single dimension.
 *
 * @param scores     Historical scores (already sorted oldest→newest).
 * @param horizonDays How many days ahead to predict (default 14).
 * @param today      Reference date for interceptDate/addDays (default: now).
 */
export function computeDimensionForecast(
  dimension: DimensionKey,
  scores: number[],
  horizonDays = 14,
  today: Date = new Date()
): DimensionForecast {
  // Use the last MAX_HISTORY_WINDOW scores
  const window = scores.slice(-MAX_HISTORY_WINDOW);

  const hasSufficientData = window.length >= MIN_SCORES_FOR_FORECAST;
  const currentScore = window.length > 0 ? window[window.length - 1] : 0;

  // 30-day average uses up to last 30 data points
  const thirtyDayWindow = scores.slice(-30);
  const thirtyDayAverage = thirtyDayWindow.length >= MIN_SCORES_FOR_FORECAST
    ? round2(mean(thirtyDayWindow))
    : null;

  if (!hasSufficientData) {
    return {
      dimension,
      currentScore,
      predictedScores: [],
      trendVector: 0,
      interceptDate: null,
      volatility: 0,
      hasSufficientData: false,
      thirtyDayAverage,
      needsRecoveryCoaching: false,
    };
  }

  // Fit regression over observation indices (0, 1, 2, ..., n-1)
  const xs = window.map((_, i) => i);
  const reg = linearRegression(xs, window);

  // Project forward. Each "observation" maps to one slot in the history;
  // we treat 1 slot ≈ 1 day for simplicity (caller can pass fewer scores
  // to represent weekly cadence).
  const lastX = window.length - 1;

  const predictedScores: ForecastPoint[] = [];
  for (let d = 1; d <= horizonDays; d++) {
    const projectedX = lastX + d;
    const rawPrediction = reg.slope * projectedX + reg.intercept;
    const prediction = round2(clamp(rawPrediction, 0, 100));

    // Confidence degrades with:
    //   1. Forecast horizon (further = less certain)
    //   2. High residual volatility (noisy data = less certain)
    //   3. Low R² (regression explains little variance)
    const horizonPenalty = CONFIDENCE_DECAY_PER_DAY * d;
    const volatilityPenalty = clamp(reg.stdDevResiduals / 100, 0, 0.4);
    const rSquaredBonus = reg.rSquared * 0.2;
    const confidence = round2(
      clamp(0.9 - horizonPenalty - volatilityPenalty + rSquaredBonus, MIN_CONFIDENCE, 1.0)
    );

    predictedScores.push({ day: d, prediction, confidence });
  }

  // interceptDate: when does the regression line hit 0?
  // slope * x + intercept = 0 → x = -intercept / slope
  let interceptDate: string | null = null;
  if (reg.slope < 0 && reg.intercept > 0) {
    const daysToZero = Math.ceil(-reg.intercept / reg.slope) - lastX;
    if (daysToZero > 0 && daysToZero <= 365) {
      interceptDate = addDays(today, daysToZero);
    }
  }

  // Recovery coaching trigger
  const day14Prediction = predictedScores.find((p) => p.day === 14)?.prediction
    ?? predictedScores[predictedScores.length - 1]?.prediction
    ?? currentScore;

  const needsRecoveryCoaching =
    reg.slope < 0 ||
    (thirtyDayAverage !== null && day14Prediction < thirtyDayAverage);

  return {
    dimension,
    currentScore,
    predictedScores,
    trendVector: reg.slope,
    interceptDate,
    volatility: reg.stdDevResiduals,
    hasSufficientData: true,
    thirtyDayAverage,
    needsRecoveryCoaching,
  };
}

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

export interface ValidateForecastInputResult {
  valid: boolean;
  errors: string[];
}

/**
 * Validate a raw POST body for /api/ai/forecast-dimension.
 */
export function validateForecastInput(body: unknown): ValidateForecastInputResult {
  const errors: string[] = [];

  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, errors: ["body must be a JSON object"] };
  }

  const b = body as Record<string, unknown>;

  // dimension (required)
  if (!b.dimension || !DIMENSION_KEYS.includes(b.dimension as DimensionKey)) {
    errors.push(
      `dimension must be one of: ${DIMENSION_KEYS.join(", ")}`
    );
  }

  // scores (optional override) — if provided, must be array of numbers
  if (b.scores !== undefined) {
    if (!Array.isArray(b.scores)) {
      errors.push("scores must be an array when provided");
    } else if (b.scores.length > 100) {
      errors.push("scores array must not exceed 100 entries");
    } else if (b.scores.some((s) => typeof s !== "number" || s < 0 || s > 100)) {
      errors.push("each score must be a number in [0, 100]");
    }
  }

  // horizonDays (optional)
  if (b.horizonDays !== undefined) {
    const h = Number(b.horizonDays);
    if (!Number.isInteger(h) || h < 1 || h > 90) {
      errors.push("horizonDays must be an integer between 1 and 90");
    }
  }

  return { valid: errors.length === 0, errors };
}
