/**
 * A/B Test Engine
 *
 * Provides statistical comparison of two (or more) prompt variants.
 * All functions are pure — no I/O, fully unit-testable.
 *
 * Statistical methods:
 *  - Two-sample Welch's t-test (unequal variances) on overall scores
 *  - Per-dimension Welch's t-test
 *  - 95% confidence interval on the mean difference
 *  - Cohen's d effect size
 *  - Sample-size power check (warns when n < MIN_SAMPLE_SIZE)
 */

// ---------------------------------------------------------------------------
// Re-export shared dimension constants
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

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Minimum samples per variant to produce reliable statistics */
export const MIN_SAMPLE_SIZE = 5;

/** Alpha threshold for significance */
export const ALPHA = 0.05;

/** t critical value at α=0.05, two-tailed — we use a conservative df=∞ value */
export const T_CRITICAL_95 = 1.96;

// ---------------------------------------------------------------------------
// Core input/output types
// ---------------------------------------------------------------------------

/** A single scored observation for one prompt variant */
export interface VariantObservation {
  /** Raw overall AES score (0–100) */
  overallScore: number;
  /** Per-dimension scores (0–100 each) */
  dimensions: Partial<Record<DimensionKey, number>>;
}

/** Input descriptor for one variant in an A/B test */
export interface VariantInput {
  /** Variant label, e.g. "A" or "B" */
  label: string;
  /** The prompt text for this variant */
  prompt: string;
  /** Scored observations collected for this variant */
  observations: VariantObservation[];
}

/** Aggregated statistics for a single variant */
export interface VariantStats {
  label: string;
  n: number;
  meanScore: number;
  stdDev: number;
  minScore: number;
  maxScore: number;
  dimensionMeans: Record<DimensionKey, number>;
}

/** Per-dimension delta + optional t-test result */
export interface DimensionDelta {
  dimension: DimensionKey;
  label: string;
  /** Mean score for variant A */
  meanA: number;
  /** Mean score for variant B */
  meanB: number;
  /** meanB - meanA (positive = B leads) */
  delta: number;
  /** Whether the delta is statistically significant at ALPHA */
  isSignificant: boolean;
  /** p-value for this dimension's t-test (null if insufficient data) */
  pValue: number | null;
}

/** Full result of a two-variant A/B comparison */
export interface ABTestResult {
  variantA: VariantStats;
  variantB: VariantStats;

  /** Mean score difference: meanB - meanA */
  scoreDelta: number;

  /** 95% confidence interval on (meanB - meanA) */
  confidenceInterval: { lower: number; upper: number };

  /** Two-tailed p-value from Welch's t-test */
  pValue: number | null;

  /** Whether p < ALPHA */
  isSignificant: boolean;

  /** Cohen's d effect size */
  cohensD: number | null;

  /** Magnitude label: "negligible" | "small" | "medium" | "large" */
  effectSizeLabel: "negligible" | "small" | "medium" | "large";

  /** Per-dimension breakdown */
  dimensionDeltas: DimensionDelta[];

  /**
   * Human-readable recommendation.
   * e.g. "A is statistically superior by 8.3 pts (p=0.023, d=0.81)"
   */
  recommendation: string;

  /**
   * "a" | "b" | "tie" — winning variant (only meaningful when isSignificant)
   */
  winner: "a" | "b" | "tie";

  /** Whether the sample size is sufficient for reliable conclusions */
  isPowered: boolean;

  /** Optional warning when the test is underpowered */
  powerWarning: string | null;
}

/** Input for the batch endpoint (multi-variant) */
export interface BatchABTestInput {
  experimentId: string;
  hypothesis?: string;
  variants: VariantInput[];
}

/** One pairwise comparison in a batch result */
export interface PairwiseResult {
  labelA: string;
  labelB: string;
  result: ABTestResult;
}

/** Full batch result */
export interface BatchABTestResult {
  experimentId: string;
  pairwiseResults: PairwiseResult[];
  /** Overall winner across all pairwise comparisons (most wins) */
  overallWinner: string | null;
  variantCount: number;
  comparisonCount: number;
}

// ---------------------------------------------------------------------------
// Math helpers
// ---------------------------------------------------------------------------

/** Arithmetic mean */
export function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

/** Sample standard deviation (ddof=1) */
export function sampleStdDev(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  const m = mean(values);
  const variance = values.reduce((s, v) => s + (v - m) ** 2, 0) / (n - 1);
  return Math.sqrt(variance);
}

/** Round to N decimal places */
export function roundN(value: number, places: number): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

/**
 * Welch's t-test statistic for two independent samples.
 * Returns null when either sample has n < 2.
 */
export function welchTStat(
  mean1: number,
  std1: number,
  n1: number,
  mean2: number,
  std2: number,
  n2: number
): number | null {
  if (n1 < 2 || n2 < 2) return null;
  const se = Math.sqrt(std1 ** 2 / n1 + std2 ** 2 / n2);
  if (se === 0) return 0;
  return (mean2 - mean1) / se;
}

/**
 * Welch–Satterthwaite degrees of freedom.
 */
export function welchDf(
  std1: number,
  n1: number,
  std2: number,
  n2: number
): number {
  const v1 = std1 ** 2 / n1;
  const v2 = std2 ** 2 / n2;
  const num = (v1 + v2) ** 2;
  const denom = v1 ** 2 / (n1 - 1) + v2 ** 2 / (n2 - 1);
  if (denom === 0) return Infinity;
  return num / denom;
}

/**
 * Approximate two-tailed p-value for a t-statistic with df degrees of freedom.
 * Uses the regularised incomplete beta function (same Lentz CF as correlation engine).
 */
export function tTestPValue(t: number, df: number): number {
  if (!isFinite(df) || df <= 0) return 1;
  if (t === 0) return 1;

  const absT = Math.abs(t);
  const x = df / (df + absT * absT);
  const p = 2 * betaIncomplete(df / 2, 0.5, x);
  return roundN(Math.min(1, Math.max(0, p)), 4);
}

/** Regularised incomplete beta I_x(a, b) via Lentz continued fraction */
function betaIncomplete(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;

  if (x > (a + 1) / (a + b + 2)) {
    return 1 - betaIncomplete(b, a, 1 - x);
  }

  const lbeta = lgamma(a) + lgamma(b) - lgamma(a + b);
  const front = Math.exp(Math.log(x) * a + Math.log(1 - x) * b - lbeta) / a;

  const MAXIT = 200;
  const EPS = 3e-7;
  let c = 1;
  let d = 1 - (a + b) * x / (a + 1);
  if (Math.abs(d) < 1e-30) d = 1e-30;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= MAXIT; m++) {
    let aa = m * (b - m) * x / ((a + 2 * m - 1) * (a + 2 * m));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    h *= d * c;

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

/** Lanczos log-gamma approximation */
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

/**
 * Cohen's d for two independent samples (pooled standard deviation).
 * Returns null when either sample has < 2 observations.
 */
export function cohensD(
  mean1: number,
  std1: number,
  n1: number,
  mean2: number,
  std2: number,
  n2: number
): number | null {
  if (n1 < 2 || n2 < 2) return null;
  const pooledVariance =
    ((n1 - 1) * std1 ** 2 + (n2 - 1) * std2 ** 2) / (n1 + n2 - 2);
  const pooledSd = Math.sqrt(pooledVariance);
  if (pooledSd === 0) return 0;
  return roundN((mean2 - mean1) / pooledSd, 3);
}

/**
 * Classify Cohen's d into a magnitude label.
 * Thresholds: <0.2 negligible, <0.5 small, <0.8 medium, ≥0.8 large.
 */
export function classifyEffectSize(
  d: number | null
): "negligible" | "small" | "medium" | "large" {
  if (d === null) return "negligible";
  const abs = Math.abs(d);
  if (abs < 0.2) return "negligible";
  if (abs < 0.5) return "small";
  if (abs < 0.8) return "medium";
  return "large";
}

/**
 * 95% confidence interval on (mean2 - mean1) using Welch's SE.
 */
export function confidenceInterval(
  mean1: number,
  std1: number,
  n1: number,
  mean2: number,
  std2: number,
  n2: number
): { lower: number; upper: number } {
  const diff = mean2 - mean1;
  if (n1 < 2 || n2 < 2) {
    return { lower: diff, upper: diff };
  }
  const se = Math.sqrt(std1 ** 2 / n1 + std2 ** 2 / n2);
  const margin = T_CRITICAL_95 * se;
  return {
    lower: roundN(diff - margin, 2),
    upper: roundN(diff + margin, 2),
  };
}

// ---------------------------------------------------------------------------
// Variant statistics aggregation
// ---------------------------------------------------------------------------

/** Compute summary stats for one variant's observations */
export function computeVariantStats(variant: VariantInput): VariantStats {
  const scores = variant.observations.map((o) => o.overallScore);
  const n = scores.length;

  const dimensionMeans: Record<DimensionKey, number> = {} as Record<
    DimensionKey,
    number
  >;
  for (const dim of DIMENSION_KEYS) {
    const dimScores = variant.observations
      .map((o) => o.dimensions[dim])
      .filter((v): v is number => typeof v === "number");
    dimensionMeans[dim] = dimScores.length > 0 ? roundN(mean(dimScores), 2) : 0;
  }

  return {
    label: variant.label,
    n,
    meanScore: n > 0 ? roundN(mean(scores), 2) : 0,
    stdDev: n > 1 ? roundN(sampleStdDev(scores), 2) : 0,
    minScore: n > 0 ? Math.min(...scores) : 0,
    maxScore: n > 0 ? Math.max(...scores) : 0,
    dimensionMeans,
  };
}

// ---------------------------------------------------------------------------
// Per-dimension deltas
// ---------------------------------------------------------------------------

export function computeDimensionDeltas(
  statsA: VariantStats,
  statsB: VariantStats,
  observationsA: VariantObservation[],
  observationsB: VariantObservation[]
): DimensionDelta[] {
  return DIMENSION_KEYS.map((dim) => {
    const scoresA = observationsA
      .map((o) => o.dimensions[dim])
      .filter((v): v is number => typeof v === "number");
    const scoresB = observationsB
      .map((o) => o.dimensions[dim])
      .filter((v): v is number => typeof v === "number");

    const meanA = scoresA.length > 0 ? mean(scoresA) : statsA.dimensionMeans[dim];
    const meanB = scoresB.length > 0 ? mean(scoresB) : statsB.dimensionMeans[dim];
    const delta = roundN(meanB - meanA, 2);

    let pValue: number | null = null;
    let isSignificant = false;

    if (scoresA.length >= 2 && scoresB.length >= 2) {
      const sdA = sampleStdDev(scoresA);
      const sdB = sampleStdDev(scoresB);
      const t = welchTStat(meanA, sdA, scoresA.length, meanB, sdB, scoresB.length);
      if (t !== null) {
        const df = welchDf(sdA, scoresA.length, sdB, scoresB.length);
        pValue = tTestPValue(t, df);
        isSignificant = pValue < ALPHA;
      }
    }

    return {
      dimension: dim,
      label: DIMENSION_LABELS[dim],
      meanA: roundN(meanA, 2),
      meanB: roundN(meanB, 2),
      delta,
      isSignificant,
      pValue,
    };
  });
}

// ---------------------------------------------------------------------------
// Human-readable recommendation
// ---------------------------------------------------------------------------

function buildRecommendation(
  statsA: VariantStats,
  statsB: VariantStats,
  pValue: number | null,
  d: number | null,
  isSignificant: boolean,
  isPowered: boolean
): string {
  const delta = Math.abs(statsB.meanScore - statsA.meanScore);
  const winner = statsB.meanScore > statsA.meanScore ? "B" : "A";
  const loser = winner === "A" ? "B" : "A";
  const pStr = pValue !== null ? ` (p=${pValue.toFixed(3)})` : "";
  const dStr = d !== null ? `, d=${Math.abs(d).toFixed(2)}` : "";

  if (!isPowered) {
    return `Underpowered test — collect at least ${MIN_SAMPLE_SIZE} observations per variant before drawing conclusions. ${winner} leads by ${delta.toFixed(1)} pts but this is not reliable.`;
  }

  if (!isSignificant) {
    return `No statistically significant difference detected${pStr}. Both variants are equivalent within noise. Collect more data or accept either prompt.`;
  }

  return `${winner} is statistically superior to ${loser} by ${delta.toFixed(1)} pts${pStr}${dStr}.`;
}

// ---------------------------------------------------------------------------
// Main comparison function
// ---------------------------------------------------------------------------

/**
 * Run a full A/B statistical comparison between two variants.
 */
export function compareVariants(
  variantA: VariantInput,
  variantB: VariantInput
): ABTestResult {
  const statsA = computeVariantStats(variantA);
  const statsB = computeVariantStats(variantB);

  const scoresA = variantA.observations.map((o) => o.overallScore);
  const scoresB = variantB.observations.map((o) => o.overallScore);

  const isPowered =
    statsA.n >= MIN_SAMPLE_SIZE && statsB.n >= MIN_SAMPLE_SIZE;

  const powerWarning = isPowered
    ? null
    : `Sample size is too small (A: ${statsA.n}, B: ${statsB.n}). Minimum ${MIN_SAMPLE_SIZE} observations per variant recommended for reliable conclusions.`;

  // Welch's t-test on overall scores
  const t = welchTStat(
    statsA.meanScore, statsA.stdDev, statsA.n,
    statsB.meanScore, statsB.stdDev, statsB.n
  );

  let pValue: number | null = null;
  if (t !== null) {
    const df = welchDf(statsA.stdDev, statsA.n, statsB.stdDev, statsB.n);
    pValue = tTestPValue(t, df);
  }

  const isSignificant = pValue !== null && pValue < ALPHA;

  const d = cohensD(
    statsA.meanScore, statsA.stdDev, statsA.n,
    statsB.meanScore, statsB.stdDev, statsB.n
  );

  const ci = confidenceInterval(
    statsA.meanScore, statsA.stdDev, statsA.n,
    statsB.meanScore, statsB.stdDev, statsB.n
  );

  const scoreDelta = roundN(statsB.meanScore - statsA.meanScore, 2);

  let winner: ABTestResult["winner"] = "tie";
  if (isSignificant) {
    winner = scoreDelta > 0 ? "b" : scoreDelta < 0 ? "a" : "tie";
  } else if (scoresA.length > 0 && scoresB.length > 0) {
    // non-significant — report numeric leader as "tie" unless tied exactly
    winner =
      statsB.meanScore > statsA.meanScore
        ? "b"
        : statsA.meanScore > statsB.meanScore
        ? "a"
        : "tie";
    // But override to tie label since not significant
    winner = "tie";
  }

  const recommendation = buildRecommendation(
    statsA, statsB, pValue, d, isSignificant, isPowered
  );

  const dimensionDeltas = computeDimensionDeltas(
    statsA, statsB,
    variantA.observations, variantB.observations
  );

  return {
    variantA: statsA,
    variantB: statsB,
    scoreDelta,
    confidenceInterval: ci,
    pValue,
    isSignificant,
    cohensD: d,
    effectSizeLabel: classifyEffectSize(d),
    dimensionDeltas,
    recommendation,
    winner,
    isPowered,
    powerWarning,
  };
}

// ---------------------------------------------------------------------------
// Batch multi-variant comparison
// ---------------------------------------------------------------------------

/**
 * Compare all pairs of variants from a set.
 * Returns each pairwise result and an overall winner by win-count.
 */
export function batchCompareVariants(input: BatchABTestInput): BatchABTestResult {
  const { variants, experimentId } = input;
  const pairwiseResults: PairwiseResult[] = [];
  const winCount: Record<string, number> = {};

  for (const v of variants) {
    winCount[v.label] = 0;
  }

  for (let i = 0; i < variants.length; i++) {
    for (let j = i + 1; j < variants.length; j++) {
      const result = compareVariants(variants[i], variants[j]);
      pairwiseResults.push({
        labelA: variants[i].label,
        labelB: variants[j].label,
        result,
      });

      if (result.winner === "a") winCount[variants[i].label]++;
      else if (result.winner === "b") winCount[variants[j].label]++;
    }
  }

  // Overall winner = most pairwise wins
  let overallWinner: string | null = null;
  let maxWins = 0;
  let tieCount = 0;

  for (const [label, wins] of Object.entries(winCount)) {
    if (wins > maxWins) {
      maxWins = wins;
      overallWinner = label;
      tieCount = 0;
    } else if (wins === maxWins && maxWins > 0) {
      tieCount++;
    }
  }

  if (tieCount > 0 || maxWins === 0) overallWinner = null;

  return {
    experimentId,
    pairwiseResults,
    overallWinner,
    variantCount: variants.length,
    comparisonCount: pairwiseResults.length,
  };
}

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateABTestInput(
  body: Record<string, unknown>
): ValidationResult {
  const errors: string[] = [];

  if (!body.token || typeof body.token !== "string") {
    errors.push("token is required and must be a string");
  }

  const variants = body.variants;
  if (!Array.isArray(variants) || variants.length < 2) {
    errors.push("variants must be an array with at least 2 elements");
    return { valid: false, errors };
  }

  for (let i = 0; i < variants.length; i++) {
    const v = variants[i] as Record<string, unknown>;
    if (!v.label || typeof v.label !== "string") {
      errors.push(`variants[${i}].label is required and must be a string`);
    }
    if (!v.prompt || typeof v.prompt !== "string") {
      errors.push(`variants[${i}].prompt is required and must be a string`);
    }
    if (!Array.isArray(v.observations)) {
      errors.push(`variants[${i}].observations must be an array`);
    } else {
      for (let k = 0; k < (v.observations as unknown[]).length; k++) {
        const obs = (v.observations as Record<string, unknown>[])[k];
        if (typeof obs.overallScore !== "number") {
          errors.push(
            `variants[${i}].observations[${k}].overallScore must be a number`
          );
        }
        if (
          obs.overallScore !== undefined &&
          typeof obs.overallScore === "number" &&
          (obs.overallScore < 0 || obs.overallScore > 100)
        ) {
          errors.push(
            `variants[${i}].observations[${k}].overallScore must be between 0 and 100`
          );
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

export function validateBatchABTestInput(
  body: Record<string, unknown>
): ValidationResult {
  const errors: string[] = [];

  if (!body.token || typeof body.token !== "string") {
    errors.push("token is required and must be a string");
  }

  if (!body.experimentId || typeof body.experimentId !== "string") {
    errors.push("experimentId is required and must be a string");
  }

  const variants = body.variants;
  if (!Array.isArray(variants) || variants.length < 2) {
    errors.push("variants must be an array with at least 2 elements");
    return { valid: false, errors };
  }

  // Re-use per-variant validation logic
  const inner = validateABTestInput({ token: "ok", variants });
  if (!inner.valid) {
    errors.push(...inner.errors.filter((e) => !e.startsWith("token")));
  }

  return { valid: errors.length === 0, errors };
}
