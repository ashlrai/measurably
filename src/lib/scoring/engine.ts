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
  const weights = { ...DEFAULT_WEIGHTS, ...config?.weights };

  // Normalize weights so they sum to 1.0
  const weightSum = Object.values(weights).reduce((a, b) => a + b, 0);
  const normalizedWeights: Record<DimensionKey, number> = {} as Record<DimensionKey, number>;
  for (const key of Object.keys(weights) as DimensionKey[]) {
    normalizedWeights[key] = weights[key] / weightSum;
  }

  // Run all dimension analyzers (raw heuristic scores)
  const dimensions = {
    specificity: analyzeSpecificity(prompt),
    contextEngineering: analyzeContextEngineering(prompt),
    taskDecomposition: analyzeTaskDecomposition(prompt),
    iterationQuality: analyzeIterationQuality(prompt),
    tokenEfficiency: analyzeTokenEfficiency(prompt),
    outputSpecification: analyzeOutputSpecification(prompt),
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
    promptLength: prompt.length,
    estimatedTokens: estimateTokens(prompt),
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
