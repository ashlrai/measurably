/**
 * Correlation Engine
 *
 * Computes Pearson correlation between all pairs of the 6 scoring dimensions,
 * runs lag analysis to detect causal change-point patterns, clusters correlated
 * dimensions, and detects outlier prompts.
 *
 * Design: Pure functions only — no I/O, no side-effects, fully unit-testable.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export const DIMENSION_KEYS = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
] as const;

export type DimensionKey = (typeof DIMENSION_KEYS)[number];

export const DIMENSION_LABELS: Record<DimensionKey, string> = {
  specificity: "Specificity",
  contextEngineering: "Context Engineering",
  taskDecomposition: "Task Decomposition",
  iterationQuality: "Iteration Quality",
  tokenEfficiency: "Token Efficiency",
  outputSpecification: "Output Specification",
};

/** A single user prompt entry with per-dimension scores */
export interface UserPromptEntry {
  timestamp: string;
  dimensions: Record<DimensionKey, number>;
}

/** Pearson r between two dimensions */
export interface CorrelationPair {
  dimA: DimensionKey;
  dimB: DimensionKey;
  /** Pearson r in [-1, 1]. null when variance is 0 (undefined). */
  r: number | null;
  /** Two-tailed p-value approximation. null when r is null. */
  pValue: number | null;
  /** Whether |r| >= 0.3 and p < 0.05 */
  isSignificant: boolean;
  /** Number of data points used */
  n: number;
}

/** Full 6x6 correlation matrix */
export interface CorrelationMatrix {
  dimensions: DimensionKey[];
  pairs: CorrelationPair[];
  /** [i][j] = Pearson r for dimensions[i] vs dimensions[j]. Diagonal = 1. null for undefined. */
  matrix: (number | null)[][];
}

/** Detected causal lag: when dimension A changes, B follows after lagPrompts */
export interface CausalLag {
  causedim: DimensionKey;
  effectDim: DimensionKey;
  /** Number of prompts after which the effect is observed (1, 2, or 3) */
  lagPrompts: number;
  /** Pearson r at this lag */
  lagCorrelation: number;
  /** Human-readable natural-language insight */
  insight: string;
  /** Change-point evidence: indices where cause changed significantly */
  changepointIndices: number[];
  /** Strength classification */
  strength: "strong" | "moderate" | "weak";
}

/** A cluster of correlated dimensions */
export interface DimensionCluster {
  /** Human-readable cluster name derived from shared dimension labels */
  label: string;
  /** Dimension keys in this cluster */
  dimensions: DimensionKey[];
  /** Average pairwise correlation within cluster */
  avgInternalCorrelation: number;
}

/** An outlier prompt where one or more dimensions score far from the user's mean */
export interface OutlierPrompt {
  /** Index into the input userPrompts array */
  promptIndex: number;
  timestamp: string;
  /** Dimensions that were anomalous at this prompt */
  anomalousDimensions: Array<{
    dim: DimensionKey;
    score: number;
    userMean: number;
    /** z-score relative to user's history */
    zScore: number;
  }>;
}

/** Full output of analyzeCorrelations */
export interface CorrelationAnalysisResult {
  correlationMatrix: CorrelationMatrix;
  causalLags: CausalLag[];
  dimensionClusters: DimensionCluster[];
  outlierPrompts: OutlierPrompt[];
  naturalLanguageInsights: string[];
  /** ISO window applied */
  window: "7d" | "30d" | "alltime";
  /** Number of prompts analyzed after window filter */
  promptsAnalyzed: number;
}

// ---------------------------------------------------------------------------
// Math helpers
// ---------------------------------------------------------------------------

/** Population mean */
export function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

/** Population standard deviation */
export function stddev(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  const variance = values.reduce((s, v) => s + (v - m) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

/** Round to N decimal places */
export function roundN(n: number, places: number): number {
  const factor = 10 ** places;
  return Math.round(n * factor) / factor;
}

/**
 * Pearson correlation coefficient between two equal-length arrays.
 * Returns null when either series has zero variance (correlation is undefined).
 */
export function pearson(xs: number[], ys: number[]): number | null {
  const n = xs.length;
  if (n < 2 || xs.length !== ys.length) return null;

  const mx = mean(xs);
  const my = mean(ys);

  let num = 0;
  let sumX2 = 0;
  let sumY2 = 0;

  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    num += dx * dy;
    sumX2 += dx * dx;
    sumY2 += dy * dy;
  }

  const denom = Math.sqrt(sumX2 * sumY2);
  if (denom === 0) return null;

  return roundN(num / denom, 4);
}

/**
 * Approximate two-tailed p-value for Pearson r using the t-distribution.
 * t = r * sqrt(n-2) / sqrt(1 - r^2), df = n-2.
 * Uses a rational approximation of the regularized incomplete beta function.
 */
export function pearsonPValue(r: number, n: number): number {
  if (n <= 2) return 1;
  const t = Math.abs(r) * Math.sqrt(n - 2) / Math.sqrt(Math.max(1e-15, 1 - r * r));
  const df = n - 2;

  // Approximation using the beta function: p ≈ 2 * I_{df/(df+t²)}(df/2, 1/2)
  const x = df / (df + t * t);
  // Regularized incomplete beta via continued fraction (Lentz method, simplified)
  const p = 2 * betaIncomplete(df / 2, 0.5, x);
  return roundN(Math.min(1, Math.max(0, p)), 4);
}

/**
 * Regularized incomplete beta function I_x(a, b) using continued-fraction expansion.
 * Sufficient accuracy for p-value approximation in the range we care about.
 */
function betaIncomplete(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;

  // Use symmetry relation when x > (a+1)/(a+b+2)
  if (x > (a + 1) / (a + b + 2)) {
    return 1 - betaIncomplete(b, a, 1 - x);
  }

  const lbeta = lgamma(a) + lgamma(b) - lgamma(a + b);
  const front = Math.exp(Math.log(x) * a + Math.log(1 - x) * b - lbeta) / a;

  // Lentz continued fraction
  const MAXIT = 200;
  const EPS = 3e-7;
  let c = 1;
  let d = 1 - (a + b) * x / (a + 1);
  if (Math.abs(d) < 1e-30) d = 1e-30;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= MAXIT; m++) {
    // Even step
    let aa = m * (b - m) * x / ((a + 2 * m - 1) * (a + 2 * m));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    h *= d * c;

    // Odd step
    aa = -(a + m) * (a + b + m) * x / ((a + 2 * m) * (a + 2 * m + 1));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const delta = d * c;
    h *= delta;

    if (Math.abs(delta - 1) < EPS) break;
  }

  return front * h;
}

/** Log-gamma approximation (Lanczos) */
function lgamma(z: number): number {
  const g = 7;
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  z -= 1;
  let x = c[0];
  for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

// ---------------------------------------------------------------------------
// Window filtering
// ---------------------------------------------------------------------------

/** Filter prompts to the given time window */
export function filterByWindow(
  prompts: UserPromptEntry[],
  window: "7d" | "30d" | "alltime"
): UserPromptEntry[] {
  if (window === "alltime") return prompts;
  const now = Date.now();
  const msMap = { "7d": 7 * 86400_000, "30d": 30 * 86400_000 };
  const cutoff = now - msMap[window];
  return prompts.filter((p) => new Date(p.timestamp).getTime() >= cutoff);
}

// ---------------------------------------------------------------------------
// Correlation matrix computation
// ---------------------------------------------------------------------------

export function computeCorrelationMatrix(prompts: UserPromptEntry[]): CorrelationMatrix {
  const dims = DIMENSION_KEYS as readonly DimensionKey[];
  const n = dims.length;

  // Extract score arrays per dimension
  const scores: Record<DimensionKey, number[]> = {} as Record<DimensionKey, number[]>;
  for (const dim of dims) {
    scores[dim] = prompts.map((p) => p.dimensions[dim] ?? 0);
  }

  const pairs: CorrelationPair[] = [];
  const matrix: (number | null)[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => (i === j ? 1 : null))
  );

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dimA = dims[i];
      const dimB = dims[j];
      const r = pearson(scores[dimA], scores[dimB]);
      const pValue = r !== null ? pearsonPValue(r, prompts.length) : null;
      const isSignificant =
        r !== null && pValue !== null && Math.abs(r) >= 0.3 && pValue < 0.05;

      const pair: CorrelationPair = {
        dimA,
        dimB,
        r,
        pValue,
        isSignificant,
        n: prompts.length,
      };
      pairs.push(pair);

      matrix[i][j] = r;
      matrix[j][i] = r;
    }
  }

  return {
    dimensions: [...dims],
    pairs,
    matrix,
  };
}

// ---------------------------------------------------------------------------
// Change-point detection
// ---------------------------------------------------------------------------

/**
 * Detect change-points in a score series: indices where the score changed by
 * >= threshold points compared to the previous prompt.
 */
export function detectChangePoints(
  scores: number[],
  threshold: number = 10
): number[] {
  const indices: number[] = [];
  for (let i = 1; i < scores.length; i++) {
    if (Math.abs(scores[i] - scores[i - 1]) >= threshold) {
      indices.push(i);
    }
  }
  return indices;
}

/**
 * Compute lagged Pearson correlation between series A (cause) and series B (effect)
 * at a given lag (number of prompts).
 *
 * Lag 1 means: does A[i] predict B[i+1]?
 */
export function laggedCorrelation(
  seriesA: number[],
  seriesB: number[],
  lag: number
): number | null {
  if (lag < 1) return null;
  const n = seriesA.length;
  if (n <= lag) return null;

  const a = seriesA.slice(0, n - lag);
  const b = seriesB.slice(lag);
  return pearson(a, b);
}

// ---------------------------------------------------------------------------
// Causal lag analysis
// ---------------------------------------------------------------------------

const LAG_STRENGTHS: Record<string, CausalLag["strength"]> = {
  strong: "strong",
  moderate: "moderate",
  weak: "weak",
};

function classifyLagStrength(r: number): CausalLag["strength"] {
  const abs = Math.abs(r);
  if (abs >= 0.6) return LAG_STRENGTHS.strong;
  if (abs >= 0.4) return LAG_STRENGTHS.moderate;
  return LAG_STRENGTHS.weak;
}

/**
 * Generate natural-language insight for a detected causal lag.
 */
function buildInsight(
  causeLabel: string,
  effectLabel: string,
  lagPrompts: number,
  r: number,
  strength: CausalLag["strength"]
): string {
  const direction = r > 0 ? "improve" : "decline";
  const whenPhrase = lagPrompts === 1 ? "within 1 prompt" : `within ${lagPrompts} prompts`;
  const strengthAdverb =
    strength === "strong" ? "strongly" : strength === "moderate" ? "noticeably" : "slightly";

  return (
    `When you improve ${causeLabel}, ${effectLabel} tends to ${direction} ${strengthAdverb} ${whenPhrase}.`
  );
}

/**
 * Run lag analysis for all ordered dimension pairs (A→B).
 * Tests lags 1, 2, 3. Returns significant causal relationships sorted by
 * absolute lag correlation descending.
 */
export function detectCausalLags(
  prompts: UserPromptEntry[],
  minCorrelation: number = 0.35,
  changepointThreshold: number = 10
): CausalLag[] {
  if (prompts.length < 5) return [];

  const dims = DIMENSION_KEYS as readonly DimensionKey[];
  const scores: Record<DimensionKey, number[]> = {} as Record<DimensionKey, number[]>;
  for (const dim of dims) {
    scores[dim] = prompts.map((p) => p.dimensions[dim] ?? 0);
  }

  const results: CausalLag[] = [];

  for (const causeKey of dims) {
    for (const effectKey of dims) {
      if (causeKey === effectKey) continue;

      let bestLag = 0;
      let bestR: number | null = null;

      // Test lags 1, 2, 3
      for (const lag of [1, 2, 3]) {
        const r = laggedCorrelation(scores[causeKey], scores[effectKey], lag);
        if (r === null) continue;
        if (bestR === null || Math.abs(r) > Math.abs(bestR)) {
          bestR = r;
          bestLag = lag;
        }
      }

      if (bestR === null || Math.abs(bestR) < minCorrelation) continue;

      const strength = classifyLagStrength(bestR);
      const changepointIndices = detectChangePoints(scores[causeKey], changepointThreshold);

      results.push({
        causedum: causeKey,
        causeKey, // will be overwritten below
        effectDim: effectKey,
        lagPrompts: bestLag,
        lagCorrelation: roundN(bestR, 4),
        insight: buildInsight(
          DIMENSION_LABELS[causeKey],
          DIMENSION_LABELS[effectKey],
          bestLag,
          bestR,
          strength
        ),
        changepointIndices,
        strength,
      } as unknown as CausalLag & { causedum: DimensionKey; causeKey: DimensionKey });
    }
  }

  // Fix up the `causedum` → `causedum` mapping and sort
  return (results as unknown as Array<CausalLag & { causedum: DimensionKey; causeKey: DimensionKey }>)
    .map(({ causedum, causeKey: _ck, ...rest }) => ({
      ...rest,
      causedum: causedum as DimensionKey,
    }))
    .sort((a, b) => Math.abs(b.lagCorrelation) - Math.abs(a.lagCorrelation)) as CausalLag[];
}

// ---------------------------------------------------------------------------
// Dimension clustering (hierarchical, correlation-based)
// ---------------------------------------------------------------------------

/**
 * Cluster dimensions by absolute pairwise Pearson correlation.
 * Uses single-linkage hierarchical clustering with a threshold of 0.4.
 */
export function clusterDimensions(
  correlationMatrix: CorrelationMatrix,
  threshold: number = 0.4
): DimensionCluster[] {
  const dims = correlationMatrix.dimensions;
  const n = dims.length;

  // Build absolute correlation lookup
  const absCorr = (i: number, j: number): number => {
    const r = correlationMatrix.matrix[i][j];
    return r !== null ? Math.abs(r) : 0;
  };

  // clusterOf[i] = cluster id
  const clusterOf: number[] = Array.from({ length: n }, (_, i) => i);
  const members: Map<number, Set<number>> = new Map(
    Array.from({ length: n }, (_, i) => [i, new Set([i])])
  );

  // Collect pairs above threshold, sorted descending
  const pairs: Array<{ i: number; j: number; corr: number }> = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const corr = absCorr(i, j);
      if (corr >= threshold) pairs.push({ i, j, corr });
    }
  }
  pairs.sort((a, b) => b.corr - a.corr);

  for (const { i, j } of pairs) {
    const ci = clusterOf[i];
    const cj = clusterOf[j];
    if (ci === cj) continue;

    const mi = members.get(ci)!;
    const mj = members.get(cj)!;
    const [keep, dissolve] = mi.size >= mj.size ? [ci, cj] : [cj, ci];
    const keepSet = members.get(keep)!;
    for (const m of members.get(dissolve)!) {
      keepSet.add(m);
      clusterOf[m] = keep;
    }
    members.delete(dissolve);
  }

  const clusters: DimensionCluster[] = [];

  for (const [, memberSet] of members) {
    const indices = Array.from(memberSet).sort((a, b) => a - b);
    const clusterDims = indices.map((i) => dims[i]);

    // Average pairwise internal correlation
    let totalCorr = 0;
    let pairCount = 0;
    for (let a = 0; a < indices.length; a++) {
      for (let b = a + 1; b < indices.length; b++) {
        const r = correlationMatrix.matrix[indices[a]][indices[b]];
        totalCorr += r !== null ? Math.abs(r) : 0;
        pairCount++;
      }
    }
    const avgInternalCorrelation =
      pairCount === 0 ? 0 : roundN(totalCorr / pairCount, 3);

    // Label: first two dimension label words joined
    const label =
      clusterDims.length === 1
        ? DIMENSION_LABELS[clusterDims[0]]
        : clusterDims
            .slice(0, 2)
            .map((d) => DIMENSION_LABELS[d].split(" ")[0])
            .join(" + ");

    clusters.push({
      label,
      dimensions: clusterDims,
      avgInternalCorrelation,
    });
  }

  return clusters.sort(
    (a, b) => b.dimensions.length - a.dimensions.length || b.avgInternalCorrelation - a.avgInternalCorrelation
  );
}

// ---------------------------------------------------------------------------
// Outlier detection
// ---------------------------------------------------------------------------

/**
 * Detect prompt entries where a dimension score deviates by >= zThreshold
 * standard deviations from the user's mean for that dimension.
 */
export function detectOutliers(
  prompts: UserPromptEntry[],
  zThreshold: number = 2.0
): OutlierPrompt[] {
  if (prompts.length < 3) return [];

  const dims = DIMENSION_KEYS as readonly DimensionKey[];

  // Per-dimension stats
  const dimMeans: Record<DimensionKey, number> = {} as Record<DimensionKey, number>;
  const dimStddevs: Record<DimensionKey, number> = {} as Record<DimensionKey, number>;

  for (const dim of dims) {
    const vals = prompts.map((p) => p.dimensions[dim] ?? 0);
    dimMeans[dim] = mean(vals);
    dimStddevs[dim] = stddev(vals);
  }

  const outliers: OutlierPrompt[] = [];

  for (let idx = 0; idx < prompts.length; idx++) {
    const p = prompts[idx];
    const anomalousDimensions: OutlierPrompt["anomalousDimensions"] = [];

    for (const dim of dims) {
      const sd = dimStddevs[dim];
      if (sd === 0) continue; // zero variance → no outliers possible

      const score = p.dimensions[dim] ?? 0;
      const z = (score - dimMeans[dim]) / sd;

      if (Math.abs(z) >= zThreshold) {
        anomalousDimensions.push({
          dim,
          score,
          userMean: roundN(dimMeans[dim], 1),
          zScore: roundN(z, 2),
        });
      }
    }

    if (anomalousDimensions.length > 0) {
      outliers.push({
        promptIndex: idx,
        timestamp: p.timestamp,
        anomalousDimensions,
      });
    }
  }

  return outliers;
}

// ---------------------------------------------------------------------------
// Natural-language insight generation
// ---------------------------------------------------------------------------

/**
 * Generate a set of plain-English insights from the correlation and lag analysis.
 */
export function generateInsights(
  matrix: CorrelationMatrix,
  causalLags: CausalLag[],
  clusters: DimensionCluster[],
  promptsAnalyzed: number
): string[] {
  const insights: string[] = [];

  if (promptsAnalyzed < 5) {
    insights.push(
      "Track at least 5 prompts to unlock correlation insights."
    );
    return insights;
  }

  // Top positive correlation insight
  const significantPositive = matrix.pairs
    .filter((p) => p.isSignificant && p.r !== null && p.r > 0)
    .sort((a, b) => (b.r ?? 0) - (a.r ?? 0));

  if (significantPositive.length > 0) {
    const top = significantPositive[0];
    insights.push(
      `${DIMENSION_LABELS[top.dimA]} and ${DIMENSION_LABELS[top.dimB]} move together strongly (r=${top.r?.toFixed(2)}). Improving one tends to lift the other.`
    );
  }

  // Top negative correlation insight
  const significantNegative = matrix.pairs
    .filter((p) => p.isSignificant && p.r !== null && p.r < 0)
    .sort((a, b) => (a.r ?? 0) - (b.r ?? 0));

  if (significantNegative.length > 0) {
    const top = significantNegative[0];
    insights.push(
      `${DIMENSION_LABELS[top.dimA]} and ${DIMENSION_LABELS[top.dimB]} trade off against each other (r=${top.r?.toFixed(2)}). Watch for tension between these dimensions.`
    );
  }

  // Causal lag insights (top 3)
  const topLags = causalLags.filter((l) => l.strength === "strong" || l.strength === "moderate").slice(0, 3);
  for (const lag of topLags) {
    insights.push(lag.insight);
  }

  // Cluster insight
  const bigClusters = clusters.filter((c) => c.dimensions.length >= 2);
  if (bigClusters.length > 0) {
    const top = bigClusters[0];
    const dimLabels = top.dimensions.map((d) => DIMENSION_LABELS[d]).join(", ");
    insights.push(
      `${dimLabels} form a correlated group. Focused practice in this area will lift multiple scores at once.`
    );
  }

  // Uncorrelated dimension insight (opportunity)
  const uncorrelated = matrix.pairs.filter(
    (p) => p.r !== null && Math.abs(p.r) < 0.15 && p.n >= 10
  );
  if (uncorrelated.length > 0) {
    const u = uncorrelated[0];
    insights.push(
      `${DIMENSION_LABELS[u.dimA]} and ${DIMENSION_LABELS[u.dimB]} are largely independent — you can improve them separately without interference.`
    );
  }

  return insights;
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

/**
 * Run the full correlation analysis pipeline on a set of user prompts.
 */
export function analyzeCorrelations(
  userPrompts: UserPromptEntry[],
  window: "7d" | "30d" | "alltime"
): CorrelationAnalysisResult {
  const filtered = filterByWindow(userPrompts, window);

  const correlationMatrix = computeCorrelationMatrix(filtered);
  const causalLags = detectCausalLags(filtered);
  const dimensionClusters = clusterDimensions(correlationMatrix);
  const outlierPrompts = detectOutliers(filtered);
  const naturalLanguageInsights = generateInsights(
    correlationMatrix,
    causalLags,
    dimensionClusters,
    filtered.length
  );

  return {
    correlationMatrix,
    causalLags,
    dimensionClusters,
    outlierPrompts,
    naturalLanguageInsights,
    window,
    promptsAnalyzed: filtered.length,
  };
}
