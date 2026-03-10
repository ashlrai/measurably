/**
 * Personal records helpers for the Measurably gamification system.
 */

/** The 6 scoring dimensions plus an overall composite */
export const PR_DIMENSIONS = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
  "overall",
] as const;

export type PRDimension = (typeof PR_DIMENSIONS)[number];

export interface PRCheckResult {
  isNewRecord: boolean;
  margin: number;
  previousRecord: number | null;
}

/**
 * Check if a new score beats the current personal record for a dimension.
 */
export function checkPersonalRecord(
  dimension: string,
  newScore: number,
  currentRecord: number | null
): PRCheckResult {
  if (currentRecord === null || newScore > currentRecord) {
    return {
      isNewRecord: true,
      margin: currentRecord !== null ? Math.round((newScore - currentRecord) * 10) / 10 : newScore,
      previousRecord: currentRecord,
    };
  }
  return {
    isNewRecord: false,
    margin: 0,
    previousRecord: currentRecord,
  };
}

/**
 * Format a celebratory message for a new personal record.
 */
export function formatPRMessage(dimension: string, score: number, margin: number): string {
  const dimLabel = formatDimensionLabel(dimension);
  if (margin > 0 && margin < score) {
    return `New personal record in ${dimLabel}! ${score} (+${margin})`;
  }
  return `New personal record in ${dimLabel}! ${score}`;
}

/** Convert camelCase dimension key to a readable label */
function formatDimensionLabel(dimension: string): string {
  const labels: Record<string, string> = {
    specificity: "Specificity",
    contextEngineering: "Context Engineering",
    taskDecomposition: "Task Decomposition",
    iterationQuality: "Iteration Quality",
    tokenEfficiency: "Token Efficiency",
    outputSpecification: "Output Specification",
    overall: "Overall AES",
  };
  return labels[dimension] ?? dimension;
}
