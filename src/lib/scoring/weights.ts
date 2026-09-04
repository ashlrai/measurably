import type { DimensionKey } from "./types";

/**
 * Product-defined AES defaults.
 *
 * Keep public methodology and score-derived coaching tied to this source. The
 * values are heuristic product choices, not validated causal effect sizes.
 */
export const DEFAULT_AES_WEIGHTS: Readonly<Record<DimensionKey, number>> =
  Object.freeze({
    specificity: 0.25,
    contextEngineering: 0.2,
    taskDecomposition: 0.15,
    iterationQuality: 0.05,
    tokenEfficiency: 0.15,
    outputSpecification: 0.2,
  });

export function getDefaultAesWeightPercentage(
  dimension: DimensionKey,
): number {
  return DEFAULT_AES_WEIGHTS[dimension] * 100;
}
