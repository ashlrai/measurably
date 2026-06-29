export interface DimensionScore {
  name: string;
  score: number; // 0-100
  feedback: string;
  tips: string[];
}

export interface PromptScore {
  overall: number; // 0-100 AES
  dimensions: {
    specificity: DimensionScore;
    contextEngineering: DimensionScore;
    taskDecomposition: DimensionScore;
    iterationQuality: DimensionScore;
    tokenEfficiency: DimensionScore;
    outputSpecification: DimensionScore;
  };
  promptLength: number;
  estimatedTokens: number;
  timestamp: number;
}

export type DimensionKey = keyof PromptScore['dimensions'];

export interface ScoringConfig {
  weights: Record<DimensionKey, number>;
}

// ---------------------------------------------------------------------------
// Dimension Comparison types
// ---------------------------------------------------------------------------

/** Per-dimension comparison entry across N prompts */
export interface DimensionComparisonRow {
  dimension: DimensionKey;
  scores: number[];              // score per prompt (index-aligned)
  deltas: number[];              // score[i] - score[0] (prompt 0 as baseline)
  percentileRanks: number[];     // 0-100, rank of each score within this dimension slice
  best: number;                  // index of the prompt with the highest score
  worst: number;                 // index of the prompt with the lowest score
  spread: number;                // max - min across all prompts
}

/** Keyword diff for a single prompt pair / slot */
export interface KeywordDiff {
  promptIndex: number;
  /** Specificity-signal keywords present in this prompt but absent in all others */
  uniqueSignals: string[];
}

/** Pattern heuristic flag */
export interface PatternHeuristic {
  promptIndex: number;
  pattern: string;       // e.g. "uses_numbered_steps", "has_role_assignment"
  description: string;
}

/** Full comparison matrix returned by POST /api/analytics/compare-dimensions */
export interface DimensionComparison {
  prompts: string[];                      // de-duplicated inputs (original order preserved)
  overallScores: number[];                // AES per prompt
  dimensionMatrix: DimensionComparisonRow[];
  keywordDiffs: KeywordDiff[];
  patternHeuristics: PatternHeuristic[];
  /** Index of the prompt that scores highest on average across all dimensions */
  bestOverallIndex: number;
  duplicatesRemoved: number;              // how many duplicate inputs were filtered
}
