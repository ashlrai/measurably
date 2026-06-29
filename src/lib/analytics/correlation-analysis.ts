/**
 * Correlation Analysis — Heatmap-oriented extension of the core correlation engine.
 *
 * Exposes detailed per-pair heatmap data, period-over-period change-point detection
 * for correlation shifts, and a materialized-view-friendly snapshot type.
 *
 * Design: Pure functions only — no I/O, no side-effects, fully unit-testable.
 */

// Re-export everything from the base engine so callers only need one import.
export {
  DIMENSION_KEYS,
  DIMENSION_LABELS,
  pearson,
  pearsonPValue,
  filterByWindow,
  computeCorrelationMatrix,
  detectChangePoints,
  laggedCorrelation,
  detectCausalLags,
  clusterDimensions,
  detectOutliers,
  generateInsights,
  analyzeCorrelations,
  mean,
  stddev,
  roundN,
  type DimensionKey,
  type UserPromptEntry,
  type CorrelationPair,
  type CorrelationMatrix,
  type CausalLag,
  type DimensionCluster,
  type OutlierPrompt,
  type CorrelationAnalysisResult,
} from "./correlation-engine";

import {
  DIMENSION_KEYS,
  DIMENSION_LABELS,
  pearson,
  pearsonPValue,
  filterByWindow,
  computeCorrelationMatrix,
  roundN,
  mean,
  type DimensionKey,
  type UserPromptEntry,
  type CorrelationPair,
  type CorrelationMatrix,
} from "./correlation-engine";

// ---------------------------------------------------------------------------
// Heatmap cell
// ---------------------------------------------------------------------------

/** One cell in the 6x6 heatmap (i ≤ j, diagonal excluded). */
export interface HeatmapCell {
  dimA: DimensionKey;
  dimB: DimensionKey;
  labelA: string;
  labelB: string;
  /** Pearson r in [-1, 1]. null when variance is 0. */
  r: number | null;
  /** Two-tailed p-value. null when r is null. */
  pValue: number | null;
  /** |r| >= 0.3 && p < 0.05 */
  isSignificant: boolean;
  /** Number of data points used */
  n: number;
  /** Direction for colour coding */
  direction: "positive" | "negative" | "none";
}

/** Full heatmap payload returned by computeHeatmap(). */
export interface DimensionCorrelationHeatmap {
  cells: HeatmapCell[];
  /** Full 6x6 matrix (diagonal = 1, upper/lower symmetric). */
  matrix: (number | null)[][];
  dimensions: DimensionKey[];
  dimensionLabels: string[];
  promptsAnalyzed: number;
  window: "7d" | "30d" | "alltime";
  /** ISO timestamp of the oldest prompt included */
  windowStart: string | null;
  /** ISO timestamp of the newest prompt included */
  windowEnd: string | null;
}

// ---------------------------------------------------------------------------
// Change-point detection across periods
// ---------------------------------------------------------------------------

/** Correlation shift for a specific pair across two time periods. */
export interface CorrelationShift {
  dimA: DimensionKey;
  dimB: DimensionKey;
  /** r in the current period */
  rCurrent: number | null;
  /** r in the previous period */
  rPrevious: number | null;
  /** rCurrent - rPrevious. null when either is null. */
  delta: number | null;
  /** Whether the shift is noteworthy: |delta| >= 0.15 and both periods have >= 3 prompts */
  isChangePoint: boolean;
  /** Direction of the shift */
  direction: "strengthened" | "weakened" | "reversed" | "unchanged" | "insufficient_data";
}

/** Period-over-period correlation change report. */
export interface CorrelationChangeReport {
  currentWindow: "7d" | "30d" | "alltime";
  previousWindow: "7d" | "30d" | "alltime";
  shifts: CorrelationShift[];
  /** Top 3 pairs that changed most (by |delta|) */
  topChanges: CorrelationShift[];
  currentPromptsAnalyzed: number;
  previousPromptsAnalyzed: number;
}

// ---------------------------------------------------------------------------
// Materialized-view snapshot type
// ---------------------------------------------------------------------------

/** One row in mv_dimension_correlation_daily */
export interface DailyCorrelationSnapshot {
  /** YYYY-MM-DD */
  date: string;
  userId: string;
  dimA: DimensionKey;
  dimB: DimensionKey;
  r: number | null;
  pValue: number | null;
  isSignificant: boolean;
  promptsAnalyzed: number;
}

// ---------------------------------------------------------------------------
// Heatmap computation
// ---------------------------------------------------------------------------

/**
 * Compute the full 6x6 correlation heatmap for a set of prompts over a window.
 */
export function computeHeatmap(
  prompts: UserPromptEntry[],
  window: "7d" | "30d" | "alltime"
): DimensionCorrelationHeatmap {
  const filtered = filterByWindow(prompts, window);
  const matrix = computeCorrelationMatrix(filtered);

  const cells: HeatmapCell[] = matrix.pairs.map((pair: CorrelationPair) => ({
    dimA: pair.dimA,
    dimB: pair.dimB,
    labelA: DIMENSION_LABELS[pair.dimA],
    labelB: DIMENSION_LABELS[pair.dimB],
    r: pair.r,
    pValue: pair.pValue,
    isSignificant: pair.isSignificant,
    n: pair.n,
    direction:
      pair.r === null
        ? "none"
        : pair.r > 0
        ? "positive"
        : "negative",
  }));

  const timestamps = filtered.map((p) => new Date(p.timestamp).getTime());
  const windowStart =
    timestamps.length > 0
      ? new Date(Math.min(...timestamps)).toISOString()
      : null;
  const windowEnd =
    timestamps.length > 0
      ? new Date(Math.max(...timestamps)).toISOString()
      : null;

  return {
    cells,
    matrix: matrix.matrix,
    dimensions: [...DIMENSION_KEYS],
    dimensionLabels: DIMENSION_KEYS.map((d) => DIMENSION_LABELS[d]),
    promptsAnalyzed: filtered.length,
    window,
    windowStart,
    windowEnd,
  };
}

// ---------------------------------------------------------------------------
// Period-over-period change detection
// ---------------------------------------------------------------------------

/**
 * Given a sorted (oldest→newest) list of prompts, split into two halves and
 * compare correlation matrices to detect shifts.
 *
 * "current" = the `currentWindow` slice.
 * "previous" = the period immediately before `currentWindow` of equal length.
 */
export function detectCorrelationChanges(
  prompts: UserPromptEntry[],
  currentWindow: "7d" | "30d" | "alltime"
): CorrelationChangeReport {
  const sorted = [...prompts].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );

  const currentFiltered = filterByWindow(sorted, currentWindow);

  // Determine the "previous" window
  let previousWindow: "7d" | "30d" | "alltime";
  let previousPrompts: UserPromptEntry[];

  if (currentWindow === "alltime") {
    // Split all prompts in half chronologically
    const mid = Math.floor(sorted.length / 2);
    previousPrompts = sorted.slice(0, mid);
    previousWindow = "alltime";
  } else {
    const msMap = { "7d": 7 * 86400_000, "30d": 30 * 86400_000 };
    const windowMs = msMap[currentWindow];
    const now = Date.now();
    const currentCutoff = now - windowMs;
    const previousCutoff = currentCutoff - windowMs;

    previousPrompts = sorted.filter((p) => {
      const ts = new Date(p.timestamp).getTime();
      return ts >= previousCutoff && ts < currentCutoff;
    });
    previousWindow = currentWindow;
  }

  const currentMatrix = computeCorrelationMatrix(currentFiltered);
  const previousMatrix = computeCorrelationMatrix(previousPrompts);

  // Build lookup for previous pairs
  const prevLookup = new Map<string, number | null>();
  for (const pair of previousMatrix.pairs) {
    prevLookup.set(`${pair.dimA}:${pair.dimB}`, pair.r);
  }

  const shifts: CorrelationShift[] = currentMatrix.pairs.map((pair: CorrelationPair) => {
    const rPrev = prevLookup.get(`${pair.dimA}:${pair.dimB}`) ?? null;
    const rCurr = pair.r;

    const delta =
      rCurr !== null && rPrev !== null
        ? roundN(rCurr - rPrev, 4)
        : null;

    const hasSufficientData =
      pair.n >= 3 && previousPrompts.length >= 3;

    const isChangePoint =
      hasSufficientData && delta !== null && Math.abs(delta) >= 0.15;

    let direction: CorrelationShift["direction"] = "insufficient_data";
    if (hasSufficientData && delta !== null) {
      if (Math.abs(delta) < 0.05) {
        direction = "unchanged";
      } else if (rPrev !== null && rCurr !== null && Math.sign(rCurr) !== Math.sign(rPrev) && rPrev !== 0) {
        direction = "reversed";
      } else if (delta > 0) {
        direction = "strengthened";
      } else {
        direction = "weakened";
      }
    }

    return {
      dimA: pair.dimA,
      dimB: pair.dimB,
      rCurrent: rCurr,
      rPrevious: rPrev,
      delta,
      isChangePoint,
      direction,
    };
  });

  const topChanges = [...shifts]
    .filter((s) => s.delta !== null)
    .sort((a, b) => Math.abs(b.delta!) - Math.abs(a.delta!))
    .slice(0, 3);

  return {
    currentWindow,
    previousWindow,
    shifts,
    topChanges,
    currentPromptsAnalyzed: currentFiltered.length,
    previousPromptsAnalyzed: previousPrompts.length,
  };
}

// ---------------------------------------------------------------------------
// Snapshot builder (for materialized view population)
// ---------------------------------------------------------------------------

/**
 * Build a list of DailyCorrelationSnapshot rows from the current correlation matrix.
 * Intended to be called by a cron job that populates mv_dimension_correlation_daily.
 */
export function buildDailySnapshots(
  userId: string,
  prompts: UserPromptEntry[],
  date: string,
  window: "7d" | "30d" | "alltime" = "7d"
): DailyCorrelationSnapshot[] {
  const filtered = filterByWindow(prompts, window);
  const matrix = computeCorrelationMatrix(filtered);

  return matrix.pairs.map((pair: CorrelationPair) => ({
    date,
    userId,
    dimA: pair.dimA,
    dimB: pair.dimB,
    r: pair.r,
    pValue: pair.pValue,
    isSignificant: pair.isSignificant,
    promptsAnalyzed: filtered.length,
  }));
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export interface HeatmapRequestValidation {
  valid: boolean;
  errors: string[];
}

export function validateHeatmapInput(
  body: unknown
): HeatmapRequestValidation {
  const errors: string[] = [];

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, errors: ["Request body must be a JSON object"] };
  }

  const b = body as Record<string, unknown>;

  if (!b.token || typeof b.token !== "string" || b.token.trim() === "") {
    errors.push("token is required and must be a non-empty string");
  }

  if (b.window !== undefined) {
    if (!["7d", "30d", "alltime"].includes(b.window as string)) {
      errors.push("window must be one of: 7d, 30d, alltime");
    }
  }

  return { valid: errors.length === 0, errors };
}

// ---------------------------------------------------------------------------
// Significance summary helpers
// ---------------------------------------------------------------------------

/** Count significant pairs in a heatmap */
export function countSignificantPairs(heatmap: DimensionCorrelationHeatmap): number {
  return heatmap.cells.filter((c) => c.isSignificant).length;
}

/** Find the strongest (largest |r|) significant pair */
export function strongestPair(
  heatmap: DimensionCorrelationHeatmap
): HeatmapCell | null {
  const sig = heatmap.cells.filter((c) => c.isSignificant && c.r !== null);
  if (sig.length === 0) return null;
  return sig.reduce((best, cell) =>
    Math.abs(cell.r!) > Math.abs(best.r!) ? cell : best
  );
}

/** Build a flat R-matrix keyed as "dimA:dimB" for quick lookups */
export function buildRLookup(
  matrix: CorrelationMatrix
): Map<string, number | null> {
  const lookup = new Map<string, number | null>();
  for (const pair of matrix.pairs) {
    lookup.set(`${pair.dimA}:${pair.dimB}`, pair.r);
    lookup.set(`${pair.dimB}:${pair.dimA}`, pair.r);
  }
  for (const dim of DIMENSION_KEYS) {
    lookup.set(`${dim}:${dim}`, 1);
  }
  return lookup;
}
