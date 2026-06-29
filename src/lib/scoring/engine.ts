import { PromptScore, ScoringConfig, DimensionKey } from './types';
import {
  analyzeSpecificity,
  analyzeContextEngineering,
  analyzeTaskDecomposition,
  analyzeIterationQuality,
  analyzeTokenEfficiency,
  analyzeOutputSpecification,
} from './analyzers';
import {
  applyCalibrationsToAllDimensions,
  type DimensionCalibrationVector,
} from './calibration-engine';

const DEFAULT_WEIGHTS: Record<DimensionKey, number> = {
  specificity: 0.25,
  contextEngineering: 0.20,
  taskDecomposition: 0.15,
  iterationQuality: 0.05,
  tokenEfficiency: 0.15,
  outputSpecification: 0.20,
};

/**
 * Estimate token count from a string using the ~4 characters per token heuristic.
 */
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Score a prompt across all 6 dimensions and produce an AI Effectiveness Score (AES).
 *
 * @param prompt - The raw prompt text to analyze
 * @param config - Optional partial config to override default weights and supply
 *                 per-dimension calibration vectors. When calibration vectors are
 *                 provided and marked `isConfident`, the stored offset is applied
 *                 to the raw heuristic score before computing the weighted AES.
 * @returns A full PromptScore with overall AES and per-dimension breakdowns
 */
export function scorePrompt(prompt: string, config?: Partial<ScoringConfig>): PromptScore {
  // Defend against non-string / nullish input. scorePrompt is reached from public
  // API routes that forward user JSON, so the static `string` type is not a guarantee.
  const safePrompt = typeof prompt === 'string' ? prompt : '';

  // Merge weights, ignoring any non-finite or negative caller-supplied values
  // (user-defined scoring profiles can contain garbage). Fall back to defaults.
  const weights: Record<DimensionKey, number> = { ...DEFAULT_WEIGHTS };
  if (config?.weights) {
    for (const key of Object.keys(DEFAULT_WEIGHTS) as DimensionKey[]) {
      const w = (config.weights as Partial<Record<DimensionKey, number>>)[key];
      if (typeof w === 'number' && Number.isFinite(w) && w >= 0) {
        weights[key] = w;
      }
    }
  }

  // Normalize weights so they sum to 1.0. Guard against a zero/invalid sum
  // (e.g. a profile with all-zero weights) which would otherwise yield NaN scores.
  const weightSum = Object.values(weights).reduce((a, b) => a + b, 0);
  const normalizedWeights: Record<DimensionKey, number> = {} as Record<DimensionKey, number>;
  if (weightSum > 0) {
    for (const key of Object.keys(weights) as DimensionKey[]) {
      normalizedWeights[key] = weights[key] / weightSum;
    }
  } else {
    // Degenerate weights — fall back to equal weighting across all dimensions.
    const keys = Object.keys(DEFAULT_WEIGHTS) as DimensionKey[];
    for (const key of keys) {
      normalizedWeights[key] = 1 / keys.length;
    }
  }

  // Run all dimension analyzers (raw heuristic scores)
  const dimensions = {
    specificity: analyzeSpecificity(safePrompt),
    contextEngineering: analyzeContextEngineering(safePrompt),
    taskDecomposition: analyzeTaskDecomposition(safePrompt),
    iterationQuality: analyzeIterationQuality(safePrompt),
    tokenEfficiency: analyzeTokenEfficiency(safePrompt),
    outputSpecification: analyzeOutputSpecification(safePrompt),
  };

  // Apply calibration offsets when provided
  if (config?.calibrations) {
    const rawScores: Record<DimensionKey, number> = {
      specificity: dimensions.specificity.score,
      contextEngineering: dimensions.contextEngineering.score,
      taskDecomposition: dimensions.taskDecomposition.score,
      iterationQuality: dimensions.iterationQuality.score,
      tokenEfficiency: dimensions.tokenEfficiency.score,
      outputSpecification: dimensions.outputSpecification.score,
    };

    const calibrated = applyCalibrationsToAllDimensions(rawScores, config.calibrations);

    for (const key of Object.keys(dimensions) as DimensionKey[]) {
      const result = calibrated[key];
      if (result.wasCalibrated) {
        dimensions[key] = {
          ...dimensions[key],
          score: result.calibratedScore,
        };
      }
    }
  }

  // Compute weighted overall score
  let overall = 0;
  for (const key of Object.keys(normalizedWeights) as DimensionKey[]) {
    overall += dimensions[key].score * normalizedWeights[key];
  }
  overall = Math.round(overall);

  return {
    overall,
    dimensions,
    promptLength: safePrompt.length,
    estimatedTokens: estimateTokens(safePrompt),
    timestamp: Date.now(),
  };
}

/**
 * Return the single most impactful tip based on the lowest-scoring dimension.
 * Useful for showing a quick actionable suggestion in the UI.
 */
export function getQuickTip(score: PromptScore): string {
  const dimensionKeys = Object.keys(score.dimensions) as DimensionKey[];

  // Find the lowest-scoring dimension that has tips
  let lowestKey: DimensionKey = dimensionKeys[0];
  let lowestScore = Infinity;

  for (const key of dimensionKeys) {
    const dim = score.dimensions[key];
    if (dim.score < lowestScore && dim.tips.length > 0) {
      lowestScore = dim.score;
      lowestKey = key;
    }
  }

  const weakest = score.dimensions[lowestKey];

  if (weakest.tips.length === 0) {
    return 'Your prompt looks solid across all dimensions.';
  }

  return `[${weakest.name}] ${weakest.tips[0]}`;
}
