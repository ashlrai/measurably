/**
 * Dimension Interaction Graph Engine — Causal Scoring Insights
 *
 * Implements Granger causality testing over a user's 30-day prompt dimension
 * score history to build a strength-weighted directed causal graph, identify
 * leverage points, and produce per-prompt ROI fingerprints.
 *
 * Design: Pure functions only — no I/O, no side-effects, fully unit-testable.
 *
 * Granger causality rationale:
 *   A dimension X "Granger-causes" dimension Y if including lagged values of X
 *   significantly improves a model predicting Y vs. a model using only Y's own
 *   lags. We test at lag=1 (previous prompt) using F-statistic comparison of
 *   restricted (AR) vs unrestricted (ARX) OLS models, and report p-value via
 *   F-distribution CDF approximation.
 */

// ---------------------------------------------------------------------------
// Re-exports / shared types
// ---------------------------------------------------------------------------

import {
  DIMENSION_KEYS,
  DIMENSION_LABELS,
  type DimensionKey,
  type UserPromptEntry,
} from "@/lib/analytics/correlation-engine";

export { DIMENSION_KEYS, DIMENSION_LABELS, type DimensionKey, type UserPromptEntry };

// ---------------------------------------------------------------------------
// Domain types
// ---------------------------------------------------------------------------

/** A directed causal edge in the interaction graph */
export interface CausalEdge {
  /** The dimension that causes */
  cause: DimensionKey;
  /** The dimension that is affected */
  effect: DimensionKey;
  /** Causal influence strength 0–100 (derived from F-statistic + p-value) */
  weight: number;
  /** Granger F-statistic */
  fStat: number;
  /** Approximate p-value (two-tail F-test) */
  pValue: number;
  /** Whether p < 0.05 and weight >= 10 */
  isSignificant: boolean;
  /** Number of prompt pairs used in the test */
  n: number;
}

/** A node in the causal graph with aggregate in/out influence metrics */
export interface GraphNode {
  dimension: DimensionKey;
  label: string;
  /** Sum of outgoing significant edge weights (how much this dim drives others) */
  outStrength: number;
  /** Sum of incoming significant edge weights (how much this dim is driven by others) */
  inStrength: number;
  /** Number of other dimensions this dim significantly Granger-causes */
  outDegree: number;
  /** Number of dimensions that significantly Granger-cause this dim */
  inDegree: number;
}

/** Directed causal graph over the 6 dimensions */
export interface DimensionCausalGraph {
  nodes: GraphNode[];
  edges: CausalEdge[];
  /** Total prompt entries used */
  promptsAnalyzed: number;
  /** Window used to filter prompts */
  window: "30d" | "alltime";
}

/** A leverage point — a dimension that, when improved, unlocks gains in 2+ others */
export interface LeveragePoint {
  dimension: DimensionKey;
  label: string;
  /** Dimensions this one significantly drives (out-edges) */
  unlocks: DimensionKey[];
  unlocksLabels: string[];
  /** Mean weight across outgoing significant edges */
  avgInfluence: number;
  /** Human-readable explanation */
  insight: string;
}

/** Per-prompt ROI fingerprint */
export interface PromptCausalityFingerprint {
  /** Dimensions ranked by expected ROI (highest first) */
  rankedDimensions: Array<{
    dimension: DimensionKey;
    label: string;
    /** Current score for this dimension in the prompt */
    currentScore: number;
    /** Score gap vs. user mean (positive = below average = opportunity) */
    gap: number;
    /** Estimated downstream cascade: score gain * sum of outgoing significant weights */
    roiScore: number;
    /** Human-readable coaching message */
    coachingMessage: string;
  }>;
  /** The single highest-ROI dimension to focus on */
  topRecommendation: DimensionKey;
  topRecommendationLabel: string;
}

/** Full analysis result */
export interface DimensionInteractionResult {
  graph: DimensionCausalGraph;
  leveragePoints: LeveragePoint[];
  /** Up to 3 leverage points */
  topLeveragePoints: LeveragePoint[];
  meta: {
    promptsAnalyzed: number;
    window: "30d" | "alltime";
    generatedAt: string;
    isStationary: boolean;
    sufficientData: boolean;
  };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export interface InteractionRequestValidation {
  valid: boolean;
  errors: string[];
}

export function validateInteractionInput(
  body: unknown
): InteractionRequestValidation {
  const errors: string[] = [];

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, errors: ["Request body must be a JSON object"] };
  }

  const b = body as Record<string, unknown>;

  if (!b.token || typeof b.token !== "string" || b.token.trim() === "") {
    errors.push("token is required and must be a non-empty string");
  }

  if (b.window !== undefined) {
    if (!["30d", "alltime"].includes(b.window as string)) {
      errors.push("window must be one of: 30d, alltime");
    }
  }

  if (b.promptScores !== undefined) {
    if (!isValidDimensionScores(b.promptScores)) {
      errors.push(
        "promptScores must be an object with all 6 dimension keys, each a number in [0, 100]"
      );
    }
  }

  return { valid: errors.length === 0, errors };
}

function isValidDimensionScores(v: unknown): boolean {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const obj = v as Record<string, unknown>;
  for (const dim of DIMENSION_KEYS) {
    const score = obj[dim];
    if (typeof score !== "number" || score < 0 || score > 100) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Math utilities
// ---------------------------------------------------------------------------

/** Population mean */
function mean(xs: number[]): number {
  if (xs.length === 0) return 0;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

/** Variance (population) */
function variance(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return xs.reduce((acc, x) => acc + (x - m) ** 2, 0) / xs.length;
}

/**
 * OLS: fit y ~ 1 + X (columns), return residual sum of squares.
 * X is an (n × p) matrix (array of row-vectors), y is length-n vector.
 * Uses closed-form normal equations: β = (XᵀX)⁻¹Xᵀy
 */
function olsRSS(X: number[][], y: number[]): number {
  const n = y.length;
  const p = X[0].length;

  // Xᵀ · X  (p × p)
  const XtX: number[][] = Array.from({ length: p }, () => new Array(p).fill(0));
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < p; a++) {
      for (let bb = 0; bb < p; bb++) {
        XtX[a][bb] += X[i][a] * X[i][bb];
      }
    }
  }

  // Xᵀ · y  (p × 1)
  const Xty: number[] = new Array(p).fill(0);
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < p; a++) {
      Xty[a] += X[i][a] * y[i];
    }
  }

  // Invert XtX via Gauss-Jordan (small p ≤ 3)
  const inv = invertMatrix(XtX);
  if (!inv) return Infinity; // singular — degenerate case

  // β = inv · Xty
  const beta: number[] = new Array(p).fill(0);
  for (let a = 0; a < p; a++) {
    for (let bb = 0; bb < p; bb++) {
      beta[a] += inv[a][bb] * Xty[bb];
    }
  }

  // RSS = Σ (y_i - Ŷ_i)²
  let rss = 0;
  for (let i = 0; i < n; i++) {
    let yhat = 0;
    for (let a = 0; a < p; a++) yhat += X[i][a] * beta[a];
    rss += (y[i] - yhat) ** 2;
  }
  return rss;
}

/** Invert a square matrix using Gauss-Jordan elimination. Returns null if singular. */
function invertMatrix(m: number[][]): number[][] | null {
  const n = m.length;
  // Augment [m | I]
  const aug: number[][] = m.map((row, i) => [
    ...row,
    ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  ]);

  for (let col = 0; col < n; col++) {
    // Find pivot
    let pivotRow = -1;
    let pivotVal = 0;
    for (let row = col; row < n; row++) {
      if (Math.abs(aug[row][col]) > Math.abs(pivotVal)) {
        pivotVal = aug[row][col];
        pivotRow = row;
      }
    }
    if (pivotRow === -1 || Math.abs(pivotVal) < 1e-12) return null; // singular

    // Swap rows
    [aug[col], aug[pivotRow]] = [aug[pivotRow], aug[col]];

    // Scale pivot row
    const scale = aug[col][col];
    for (let j = 0; j < 2 * n; j++) aug[col][j] /= scale;

    // Eliminate column
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = aug[row][col];
      for (let j = 0; j < 2 * n; j++) aug[row][j] -= factor * aug[col][j];
    }
  }

  return aug.map((row) => row.slice(n));
}

/**
 * Approximate p-value for an F-statistic with (df1, df2) degrees of freedom.
 * Uses a rational approximation of the regularized incomplete beta function.
 * Accuracy is sufficient for p < 0.05 / p < 0.01 thresholds.
 */
function fPValue(fStat: number, df1: number, df2: number): number {
  if (!isFinite(fStat) || fStat <= 0) return 1;
  if (df1 <= 0 || df2 <= 0) return 1;

  // Convert F to Beta distribution: x = df2 / (df2 + df1 * F)
  const x = df2 / (df2 + df1 * fStat);

  // Regularized incomplete beta function I_x(df2/2, df1/2) via continued fraction
  // p-value = I_x(b=df2/2, a=df1/2) for upper tail
  const a = df2 / 2;
  const b = df1 / 2;
  const ibeta = regularizedIncompleteBeta(x, a, b);
  return Math.min(1, Math.max(0, ibeta));
}

/** Regularized incomplete beta function I_x(a, b) via Lentz continued fraction */
function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;

  // Symmetry relation for better convergence when x > (a+1)/(a+b+2)
  if (x > (a + 1) / (a + b + 2)) {
    return 1 - regularizedIncompleteBeta(1 - x, b, a);
  }

  // Log of the beta function coefficient
  const logBeta =
    logGamma(a) + logGamma(b) - logGamma(a + b);
  const front = Math.exp(Math.log(x) * a + Math.log(1 - x) * b - logBeta) / a;

  // Continued fraction via modified Lentz method
  const cf = betaCF(x, a, b);
  return front * cf;
}

/** Log gamma via Lanczos approximation */
function logGamma(z: number): number {
  const g = 7;
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  z -= 1;
  let x = c[0];
  for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

/** Continued fraction expansion for regularized incomplete beta */
function betaCF(x: number, a: number, b: number): number {
  const MAXIT = 200;
  const EPS = 3e-7;
  const FPMIN = 1e-30;

  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < EPS) break;
  }
  return h;
}

/** Round to N decimal places */
function roundN(x: number, n: number): number {
  const factor = 10 ** n;
  return Math.round(x * factor) / factor;
}

// ---------------------------------------------------------------------------
// Stationarity check (Augmented Dickey-Fuller approximation)
// ---------------------------------------------------------------------------

/**
 * Simple ADF-like stationarity check: returns true if series appears stationary.
 * Uses variance of first differences vs. variance of level to detect strong trends.
 */
export function isStationary(series: number[]): boolean {
  if (series.length < 4) return true; // assume stationary with insufficient data
  const diffs = series.slice(1).map((v, i) => v - series[i]);
  const varLevel = variance(series);
  const varDiff = variance(diffs);
  if (varLevel === 0) return true; // constant series — technically stationary
  // If variance of differences is much less than level variance, it's likely non-stationary
  // Threshold: if varDiff/varLevel < 0.1, difference the series
  return varDiff / varLevel >= 0.05;
}

/** First-difference a series to induce stationarity */
function differenced(series: number[]): number[] {
  return series.slice(1).map((v, i) => v - series[i]);
}

// ---------------------------------------------------------------------------
// Granger causality test
// ---------------------------------------------------------------------------

/**
 * Test whether `cause` Granger-causes `effect` at lag=1.
 *
 * Restricted model (AR(1)):   effect_t ~ 1 + effect_{t-1}
 * Unrestricted model (ARX(1)): effect_t ~ 1 + effect_{t-1} + cause_{t-1}
 *
 * F = ((RSS_r - RSS_u) / 1) / (RSS_u / (n - 3))
 *
 * Returns the edge descriptor (weight 0 if not significant).
 */
export function grangerTest(
  causeKey: DimensionKey,
  effectKey: DimensionKey,
  prompts: UserPromptEntry[]
): CausalEdge {
  const MIN_N = 5; // need at least 5 observations after lagging

  // Extract dimension time series (chronologically ordered)
  const causeSeries = prompts.map((p) => p.dimensions[causeKey]);
  const effectSeries = prompts.map((p) => p.dimensions[effectKey]);

  // Difference if non-stationary
  const causeArr = isStationary(causeSeries) ? causeSeries : differenced(causeSeries);
  const effectArr = isStationary(effectSeries) ? effectSeries : differenced(effectSeries);

  // Align after differencing (may have different lengths if one was differenced)
  const n = Math.min(causeArr.length, effectArr.length);

  if (n < MIN_N + 1) {
    // Insufficient data
    return {
      cause: causeKey,
      effect: effectKey,
      weight: 0,
      fStat: 0,
      pValue: 1,
      isSignificant: false,
      n: n,
    };
  }

  // Align at lag=1: y[t] ~ y[t-1], x[t-1]
  // Use the last n samples, lagging by 1
  const y: number[] = [];
  const yLag: number[] = [];
  const xLag: number[] = [];

  for (let t = 1; t < n; t++) {
    y.push(effectArr[t]);
    yLag.push(effectArr[t - 1]);
    xLag.push(causeArr[t - 1]);
  }

  const T = y.length; // n - 1 pairs
  if (T < MIN_N) {
    return {
      cause: causeKey,
      effect: effectKey,
      weight: 0,
      fStat: 0,
      pValue: 1,
      isSignificant: false,
      n: T,
    };
  }

  // Restricted model: y ~ [1, yLag]
  const Xr: number[][] = y.map((_, i) => [1, yLag[i]]);
  const rssR = olsRSS(Xr, y);

  // Unrestricted model: y ~ [1, yLag, xLag]
  const Xu: number[][] = y.map((_, i) => [1, yLag[i], xLag[i]]);
  const rssU = olsRSS(Xu, y);

  // Guard against degenerate cases
  if (!isFinite(rssR) || !isFinite(rssU) || rssU <= 0) {
    return {
      cause: causeKey,
      effect: effectKey,
      weight: 0,
      fStat: 0,
      pValue: 1,
      isSignificant: false,
      n: T,
    };
  }

  // F-statistic: df1 = 1 (one extra regressor), df2 = T - 3
  const df2 = T - 3;
  if (df2 <= 0) {
    return {
      cause: causeKey,
      effect: effectKey,
      weight: 0,
      fStat: 0,
      pValue: 1,
      isSignificant: false,
      n: T,
    };
  }

  const fStat = rssR > rssU ? ((rssR - rssU) / 1) / (rssU / df2) : 0;
  const pValue = fPValue(fStat, 1, df2);

  // Map F-statistic to weight [0, 100]:
  // weight = clamp(fStat / 20 * 100, 0, 100) — F > 20 = max influence
  const weight = roundN(Math.min(100, Math.max(0, (fStat / 20) * 100)), 1);
  const isSignificant = pValue < 0.05 && weight >= 10;

  return {
    cause: causeKey,
    effect: effectKey,
    weight,
    fStat: roundN(fStat, 4),
    pValue: roundN(pValue, 6),
    isSignificant,
    n: T,
  };
}

// ---------------------------------------------------------------------------
// Graph builder
// ---------------------------------------------------------------------------

/**
 * Build the full 6×6 directed causal graph by running Granger tests for all
 * ordered pairs (i → j, i ≠ j) = 30 pairs.
 */
export function buildCausalGraph(
  prompts: UserPromptEntry[],
  window: "30d" | "alltime" = "30d"
): DimensionCausalGraph {
  // Filter by window
  const filtered = filterByWindow30(prompts, window);

  // Run Granger test for every ordered pair
  const edges: CausalEdge[] = [];
  for (const cause of DIMENSION_KEYS) {
    for (const effect of DIMENSION_KEYS) {
      if (cause === effect) continue;
      edges.push(grangerTest(cause, effect, filtered));
    }
  }

  // Build nodes with aggregate strength metrics
  const nodes: GraphNode[] = DIMENSION_KEYS.map((dim) => {
    const outEdges = edges.filter((e) => e.cause === dim && e.isSignificant);
    const inEdges = edges.filter((e) => e.effect === dim && e.isSignificant);
    return {
      dimension: dim,
      label: DIMENSION_LABELS[dim],
      outStrength: roundN(
        outEdges.reduce((s, e) => s + e.weight, 0),
        1
      ),
      inStrength: roundN(
        inEdges.reduce((s, e) => s + e.weight, 0),
        1
      ),
      outDegree: outEdges.length,
      inDegree: inEdges.length,
    };
  });

  return {
    nodes,
    edges,
    promptsAnalyzed: filtered.length,
    window,
  };
}

/** Filter prompts to the specified window (30d back from most recent timestamp, or all) */
function filterByWindow30(
  prompts: UserPromptEntry[],
  window: "30d" | "alltime"
): UserPromptEntry[] {
  if (window === "alltime") return prompts;
  if (prompts.length === 0) return prompts;

  const cutoff = Date.now() - 30 * 86400_000;
  return prompts.filter((p) => new Date(p.timestamp).getTime() >= cutoff);
}

// ---------------------------------------------------------------------------
// Leverage point detection
// ---------------------------------------------------------------------------

/**
 * Identify leverage points: dimensions that, when improved, Granger-cause
 * improvements in 2 or more other dimensions. Returns all qualifying dims
 * sorted by outStrength descending.
 */
export function findLeveragePoints(graph: DimensionCausalGraph): LeveragePoint[] {
  const points: LeveragePoint[] = [];

  for (const node of graph.nodes) {
    if (node.outDegree < 2) continue; // must unlock 2+ dimensions

    const outEdges = graph.edges.filter(
      (e) => e.cause === node.dimension && e.isSignificant
    );
    const unlocks = outEdges.map((e) => e.effect);
    const avgInfluence =
      outEdges.length > 0
        ? roundN(outEdges.reduce((s, e) => s + e.weight, 0) / outEdges.length, 1)
        : 0;

    const unlocksLabels = unlocks.map((d) => DIMENSION_LABELS[d]);
    const insight = buildLeverageInsight(node.dimension, unlocks, avgInfluence);

    points.push({
      dimension: node.dimension,
      label: node.label,
      unlocks,
      unlocksLabels,
      avgInfluence,
      insight,
    });
  }

  // Sort by outStrength descending
  return points.sort((a, b) => {
    const nodeA = graph.nodes.find((n) => n.dimension === a.dimension)!;
    const nodeB = graph.nodes.find((n) => n.dimension === b.dimension)!;
    return nodeB.outStrength - nodeA.outStrength;
  });
}

function buildLeverageInsight(
  dim: DimensionKey,
  unlocks: DimensionKey[],
  avgInfluence: number
): string {
  const label = DIMENSION_LABELS[dim];
  const unlockLabels = unlocks.map((d) => DIMENSION_LABELS[d]).join(" and ");
  const strength =
    avgInfluence >= 60 ? "strongly" : avgInfluence >= 30 ? "moderately" : "weakly";
  return `Improving ${label} ${strength} boosts ${unlockLabels} in subsequent prompts (avg causal influence: ${avgInfluence}/100).`;
}

// ---------------------------------------------------------------------------
// Per-prompt causality fingerprint
// ---------------------------------------------------------------------------

/**
 * Given the current dimension scores for a single prompt and the causal graph,
 * compute an ROI-ranked list of which dimensions to improve for maximum
 * downstream cascade effect.
 *
 * ROI score = gap * (1 + outStrength/100)
 * where gap = max(0, userMean[dim] - promptScore[dim])
 */
export function computePromptFingerprint(
  promptScores: Record<DimensionKey, number>,
  graph: DimensionCausalGraph,
  historyPrompts: UserPromptEntry[]
): PromptCausalityFingerprint {
  // Compute per-dimension mean from history
  const dimMeans: Record<DimensionKey, number> = {} as Record<DimensionKey, number>;
  for (const dim of DIMENSION_KEYS) {
    const vals = historyPrompts.map((p) => p.dimensions[dim]).filter(isFinite);
    dimMeans[dim] = vals.length > 0 ? mean(vals) : 50;
  }

  const rankedDimensions = DIMENSION_KEYS.map((dim) => {
    const node = graph.nodes.find((n) => n.dimension === dim)!;
    const currentScore = promptScores[dim];
    const gap = Math.max(0, dimMeans[dim] - currentScore);
    const roiScore = roundN(gap * (1 + node.outStrength / 100), 2);

    const coachingMessage = buildCoachingMessage(
      dim,
      currentScore,
      gap,
      node,
      graph.edges
    );

    return {
      dimension: dim,
      label: DIMENSION_LABELS[dim],
      currentScore,
      gap: roundN(gap, 1),
      roiScore,
      coachingMessage,
    };
  }).sort((a, b) => b.roiScore - a.roiScore);

  const top = rankedDimensions[0];

  return {
    rankedDimensions,
    topRecommendation: top.dimension,
    topRecommendationLabel: top.label,
  };
}

function buildCoachingMessage(
  dim: DimensionKey,
  currentScore: number,
  gap: number,
  node: GraphNode,
  edges: CausalEdge[]
): string {
  const label = DIMENSION_LABELS[dim];
  const outEdges = edges.filter((e) => e.cause === dim && e.isSignificant);

  if (gap <= 0) {
    return `${label} is already strong at ${currentScore}/100 — maintain this level.`;
  }

  if (outEdges.length === 0) {
    return `Improving ${label} (currently ${currentScore}/100) targets your weakest area with direct score gains.`;
  }

  const downstream = outEdges.map((e) => DIMENSION_LABELS[e.effect]).join(", ");
  return `Improving ${label} (currently ${currentScore}/100) will cascade into higher ${downstream} scores in your next prompts.`;
}

// ---------------------------------------------------------------------------
// Top-level orchestration
// ---------------------------------------------------------------------------

/**
 * Run the full dimension interaction analysis on a user's 30-day prompt history.
 * Returns causal graph, leverage points, and metadata.
 */
export function analyzeDimensionInteractions(
  prompts: UserPromptEntry[],
  window: "30d" | "alltime" = "30d"
): DimensionInteractionResult {
  const graph = buildCausalGraph(prompts, window);

  const leveragePoints = findLeveragePoints(graph);
  const topLeveragePoints = leveragePoints.slice(0, 3);

  // Check stationarity of first dimension as a proxy
  const firstDim = DIMENSION_KEYS[0];
  const series = filterByWindow30(prompts, window).map(
    (p) => p.dimensions[firstDim]
  );
  const stationary = series.length < 4 || isStationary(series);

  return {
    graph,
    leveragePoints,
    topLeveragePoints,
    meta: {
      promptsAnalyzed: graph.promptsAnalyzed,
      window,
      generatedAt: new Date().toISOString(),
      isStationary: stationary,
      sufficientData: graph.promptsAnalyzed >= 5,
    },
  };
}
