/**
 * Leaderboard Forecast Engine
 *
 * Regression-based predictions for user tier progression.
 *
 * Responsibilities:
 *  - linearRegressionForecast()  — OLS slope/intercept/r2 over time-indexed data
 *  - computeMomentumScore()      — composite of engagement freq, score volatility, consistency
 *  - forecastNextDivision()      — predicts next tier + days-to-reach with confidence %
 *  - computeDimensionTrends()    — per-dimension velocity + 30-day delta
 */

import {
  assignDivision,
  DIVISIONS,
  type Division,
} from "./divisions";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface RegressionResult {
  slope: number;       // score-units per time-step
  intercept: number;   // fitted value at t=0
  r2: number;          // coefficient of determination (0–1)
}

export interface MomentumComponents {
  /** Average prompts per active day in the lookback window */
  engagementFrequency: number;
  /** Inverse of score std-dev — higher consistency → lower volatility → higher score */
  consistencyScore: number;
  /** Volatility of scores (std-dev); kept separately for diagnostics */
  scoreVolatility: number;
  /** Combined 0-100 momentum score */
  momentum: number;
}

export interface DivisionForecast {
  predictedDivision: Division;
  confidencePct: number;   // 0-100
  daysToReach: number;     // ±30 error band; -1 if already in or above target
}

export interface DimensionTrendEntry {
  dimension: string;
  recent30dDelta: number;    // avg score last 15d - avg score prior 15d (within 30d window)
  velocity: number;          // OLS slope (score-units per day)
  direction: "improving" | "regressing" | "stable";
}

export interface SeasonTrendPoint {
  season: string;            // season name or id
  division: Division;
  percentile: number;
  avgAes: number;
}

export interface TrendHistorySnapshot {
  userId: string;
  /** Ordered oldest→newest season data points */
  history: SeasonTrendPoint[];
}

// ---------------------------------------------------------------------------
// Math helpers
// ---------------------------------------------------------------------------

/** Round to 2 decimal places */
function r2d(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Population standard deviation */
function popStdDev(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  const mean = values.reduce((s, v) => s + v, 0) / n;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / n;
  return Math.sqrt(variance);
}

/** Simple mean */
function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

// ---------------------------------------------------------------------------
// Linear regression
// ---------------------------------------------------------------------------

/**
 * Ordinary-least-squares linear regression over a numeric series.
 *
 * x values are 0-based integer indices (one per data point).
 * Suitable for both score-over-time and percentile-over-seasons.
 *
 * @param values  series to regress (oldest first)
 * @returns RegressionResult with slope, intercept, r2
 */
export function linearRegressionForecast(values: number[]): RegressionResult {
  const n = values.length;
  if (n === 0) return { slope: 0, intercept: 0, r2: 0 };
  if (n === 1) return { slope: 0, intercept: r2d(values[0]), r2: 1 };

  const meanX = (n - 1) / 2;
  const meanY = mean(values);

  let ssXY = 0;
  let ssXX = 0;
  for (let i = 0; i < n; i++) {
    ssXY += (i - meanX) * (values[i] - meanY);
    ssXX += (i - meanX) ** 2;
  }

  const slope = ssXX === 0 ? 0 : ssXY / ssXX;
  const intercept = meanY - slope * meanX;

  // R²
  const predicted = values.map((_, i) => slope * i + intercept);
  const ssTot = values.reduce((s, v) => s + (v - meanY) ** 2, 0);
  const ssRes = values.reduce((s, v, i) => s + (v - predicted[i]) ** 2, 0);
  const r2 = ssTot === 0 ? 1 : 1 - ssRes / ssTot;

  return {
    slope: r2d(slope),
    intercept: r2d(intercept),
    r2: r2d(Math.max(0, Math.min(1, r2))),
  };
}

// ---------------------------------------------------------------------------
// Momentum score
// ---------------------------------------------------------------------------

/**
 * Compute a composite momentum score (0-100) from:
 *   - engagementFrequency: prompts/active-day (normalised to 0-40 pts, capped at 5 prompts/day)
 *   - consistencyScore:    1 - (stdDev / maxScore), mapped to 0-35 pts
 *   - scoreTrend:          OLS slope sign + magnitude mapped to 0-25 pts
 *
 * @param recentScores     chronologically ordered scores in the lookback window
 * @param activeDays       number of days with at least one prompt
 * @param totalDays        total lookback window in days
 */
export function computeMomentumScore(
  recentScores: number[],
  activeDays: number,
  totalDays: number,
): MomentumComponents {
  const n = recentScores.length;

  // --- Engagement frequency (0-40 pts) ---
  const promptsPerDay = totalDays > 0 ? n / totalDays : 0;
  // Cap at 5 prompts/day = 40 pts
  const engagementFrequency = r2d(Math.min(promptsPerDay, 5));
  const engagementPts = (engagementFrequency / 5) * 40;

  // --- Consistency / volatility (0-35 pts) ---
  const scoreVolatility = r2d(popStdDev(recentScores));
  const maxPossibleScore = 100;
  const consistencyScore = r2d(
    n > 0 ? Math.max(0, 1 - scoreVolatility / maxPossibleScore) : 0,
  );
  const consistencyPts = consistencyScore * 35;

  // --- Score trend (0-25 pts) ---
  const reg = linearRegressionForecast(recentScores);
  // slope normalised: cap positive slope at +1 score/day → 25 pts
  const slopePts = Math.max(0, Math.min(reg.slope, 1)) * 25;

  // Active-day consistency bonus (uses activeDays)
  // A user active every day in the window gets no penalty;
  // a completely dormant user loses up to 5 pts.
  const activeDayRatio = totalDays > 0 ? Math.min(activeDays / totalDays, 1) : 0;
  const activePenalty = (1 - activeDayRatio) * 5;

  const raw = engagementPts + consistencyPts + slopePts - activePenalty;
  const momentum = r2d(Math.max(0, Math.min(100, raw)));

  return {
    engagementFrequency,
    consistencyScore,
    scoreVolatility,
    momentum,
  };
}

// ---------------------------------------------------------------------------
// Division index helpers
// ---------------------------------------------------------------------------

const DIVISION_ORDER: Division[] = ["bronze", "silver", "gold", "platinum", "diamond"];

function divisionIndex(d: Division): number {
  return DIVISION_ORDER.indexOf(d);
}

/**
 * Convert a continuous percentile (0-100) to a Division.
 * Mirrors assignDivision() in divisions.ts but accepts fractional values.
 */
function divisionFromPercentile(pct: number): Division {
  return assignDivision(Math.max(0, Math.min(100, pct)));
}

// ---------------------------------------------------------------------------
// Division forecast
// ---------------------------------------------------------------------------

/**
 * Forecast the user's next division and how many days it will take to reach it.
 *
 * Algorithm:
 *  1. Fit a linear regression over the user's historical percentiles.
 *  2. Project forward day-by-day until the next division boundary is crossed.
 *  3. Confidence is derived from R² × (1 if positive slope else 0.5).
 *
 * @param currentPercentile  user's current global percentile (0-100)
 * @param currentDivision    user's current division
 * @param percentileVelocity OLS slope (percentile pts per day)
 * @param r2                 coefficient of determination of the regression
 * @param maxDays            cap for projection horizon (default: 365)
 */
export function forecastNextDivision(
  currentPercentile: number,
  currentDivision: Division,
  percentileVelocity: number,
  r2: number,
  maxDays = 365,
): DivisionForecast {
  const currentIdx = divisionIndex(currentDivision);

  // Already diamond — no higher tier
  if (currentDivision === "diamond") {
    return {
      predictedDivision: "diamond",
      confidencePct: 95,
      daysToReach: -1,
    };
  }

  // Division percentile boundaries (lower bounds from divisions.ts):
  //   bronze:   0
  //   silver:   20
  //   gold:     50
  //   platinum: 70
  //   diamond:  90
  const LOWER_BOUNDS: Record<Division, number> = {
    bronze:   0,
    silver:   20,
    gold:     50,
    platinum: 70,
    diamond:  90,
  };

  const nextDivision = DIVISION_ORDER[currentIdx + 1];
  const targetPercentile = LOWER_BOUNDS[nextDivision];

  // If velocity is non-positive, predict demotion or stagnation
  if (percentileVelocity <= 0) {
    // Predict which division the user will fall to if trend continues
    let projectedPercentile = currentPercentile;
    let daysToFall = -1;
    for (let d = 1; d <= maxDays; d++) {
      projectedPercentile += percentileVelocity;
      const projectedDiv = divisionFromPercentile(projectedPercentile);
      if (divisionIndex(projectedDiv) < currentIdx) {
        daysToFall = d;
        break;
      }
    }

    // Confidence inversely proportional to how negative the slope is
    const magnitude = Math.abs(percentileVelocity);
    const rawConf = r2 * Math.max(0.1, 1 - magnitude * 0.3);
    const confidencePct = Math.round(Math.min(95, Math.max(5, rawConf * 100)));

    return {
      predictedDivision: daysToFall > 0
        ? divisionFromPercentile(currentPercentile + percentileVelocity * daysToFall)
        : currentDivision,
      confidencePct,
      daysToReach: daysToFall,
    };
  }

  // Positive velocity — project to next boundary
  const gap = targetPercentile - currentPercentile;
  const rawDays = gap <= 0 ? 0 : Math.ceil(gap / percentileVelocity);
  const daysToReach = rawDays > maxDays ? maxDays : rawDays;

  // Confidence = R² scaled, reduced for very long projections
  const proximityFactor = Math.max(0.5, 1 - daysToReach / (maxDays * 2));
  const confidencePct = Math.round(
    Math.min(95, Math.max(5, r2 * 100 * proximityFactor)),
  );

  return {
    predictedDivision: nextDivision,
    confidencePct,
    daysToReach,
  };
}

// ---------------------------------------------------------------------------
// Dimension trends
// ---------------------------------------------------------------------------

/**
 * Compute per-dimension trend entries from a map of dimension → recent scores.
 *
 * For each dimension:
 *  - recent30dDelta: mean(last 15 data points) - mean(prior 15 data points)
 *  - velocity: OLS slope over all data points (score-units per data-point)
 *  - direction: improving | regressing | stable (±1 threshold)
 *
 * @param dimensionScores  map of dimension key → chronologically ordered scores
 */
export function computeDimensionTrends(
  dimensionScores: Record<string, number[]>,
): DimensionTrendEntry[] {
  const results: DimensionTrendEntry[] = [];

  for (const [dimension, scores] of Object.entries(dimensionScores)) {
    const n = scores.length;

    let recent30dDelta = 0;
    if (n >= 2) {
      const half = Math.floor(n / 2);
      const prior = scores.slice(0, half);
      const recent = scores.slice(n - half);
      recent30dDelta = r2d(mean(recent) - mean(prior));
    }

    const reg = linearRegressionForecast(scores);
    const velocity = reg.slope;

    const STABLE_THRESHOLD = 1.0;
    const direction: DimensionTrendEntry["direction"] =
      recent30dDelta > STABLE_THRESHOLD
        ? "improving"
        : recent30dDelta < -STABLE_THRESHOLD
        ? "regressing"
        : "stable";

    results.push({ dimension, recent30dDelta, velocity, direction });
  }

  // Sort by |recent30dDelta| descending (most impactful first)
  results.sort((a, b) => Math.abs(b.recent30dDelta) - Math.abs(a.recent30dDelta));

  return results;
}

// ---------------------------------------------------------------------------
// Percentile velocity
// ---------------------------------------------------------------------------

/**
 * Derive a per-day percentile velocity from a list of dated percentile snapshots.
 *
 * Each snapshot: { date: YYYY-MM-DD, percentile: number }
 *
 * Fits OLS over (dayOffset, percentile) pairs and returns slope (pct/day).
 */
export function computePercentileVelocity(
  snapshots: Array<{ date: string; percentile: number }>,
): { velocity: number; r2: number } {
  if (snapshots.length === 0) return { velocity: 0, r2: 0 };
  if (snapshots.length === 1) return { velocity: 0, r2: 1 };

  // Sort by date ascending
  const sorted = [...snapshots].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
  );

  const t0 = new Date(sorted[0].date).getTime();
  const MS_PER_DAY = 86_400_000;
  const xs = sorted.map((s) => (new Date(s.date).getTime() - t0) / MS_PER_DAY);
  const ys = sorted.map((s) => s.percentile);

  const meanX = mean(xs);
  const meanY = mean(ys);

  let ssXY = 0;
  let ssXX = 0;
  for (let i = 0; i < xs.length; i++) {
    ssXY += (xs[i] - meanX) * (ys[i] - meanY);
    ssXX += (xs[i] - meanX) ** 2;
  }

  const slope = ssXX === 0 ? 0 : ssXY / ssXX;
  const intercept = meanY - slope * meanX;

  const predicted = xs.map((x) => slope * x + intercept);
  const ssTot = ys.reduce((s, v) => s + (v - meanY) ** 2, 0);
  const ssRes = ys.reduce((s, v, i) => s + (v - predicted[i]) ** 2, 0);
  const r2 = ssTot === 0 ? 1 : Math.max(0, Math.min(1, 1 - ssRes / ssTot));

  return { velocity: r2d(slope), r2: r2d(r2) };
}

// ---------------------------------------------------------------------------
// Peer cohort rank helper
// ---------------------------------------------------------------------------

/**
 * Given a user's dimension scores and a peer cohort, compute their rank
 * (1 = best) for each specified dimension.
 *
 * @param userScores   user's dimension scores { dimension: score }
 * @param cohort       array of peer dimension scores (same shape)
 * @param dimensions   which dimensions to rank (default: all present in userScores)
 */
export function computePeerCohortRank(
  userScores: Record<string, number>,
  cohort: Array<Record<string, number>>,
  dimensions?: string[],
): Record<string, { rank: number; cohortSize: number; percentile: number }> {
  const dims = dimensions ?? Object.keys(userScores);
  const result: Record<string, { rank: number; cohortSize: number; percentile: number }> = {};

  for (const dim of dims) {
    const userScore = userScores[dim] ?? 0;
    const allScores = cohort.map((p) => p[dim] ?? 0);
    const allIncludingUser = [...allScores, userScore];
    const cohortSize = allIncludingUser.length;

    // Rank: count how many are strictly above the user
    const above = allScores.filter((s) => s > userScore).length;
    const rank = above + 1;

    // Percentile: fraction of cohort strictly below (consistent with divisions.ts)
    const below = allScores.filter((s) => s < userScore).length;
    const percentile = cohortSize > 1
      ? Math.round((below / (cohortSize - 1)) * 100)
      : 100;

    result[dim] = { rank, cohortSize, percentile };
  }

  return result;
}
