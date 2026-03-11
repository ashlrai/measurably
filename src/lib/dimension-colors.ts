import type { DimensionScores } from "@/lib/mock-data";

export type DimensionKey = keyof DimensionScores;

export const DIMENSION_COLORS: Record<DimensionKey, string> = {
  specificity: "#0d9488",
  contextEngineering: "#14b8a6",
  taskDecomposition: "#06b6d4",
  iterationQuality: "#22d3ee",
  tokenEfficiency: "#10b981",
  outputSpecification: "#f59e0b",
};

export const DIMENSION_LABELS: Record<DimensionKey, string> = {
  specificity: "Specificity",
  contextEngineering: "Context Engineering",
  taskDecomposition: "Task Decomposition",
  iterationQuality: "Iteration Quality",
  tokenEfficiency: "Token Efficiency",
  outputSpecification: "Output Specification",
};

export const DIMENSION_DESCRIPTIONS: Record<DimensionKey, string> = {
  specificity: "How precise and unambiguous your prompts are",
  contextEngineering: "How well you provide relevant background info",
  taskDecomposition: "How effectively you break complex tasks into steps",
  iterationQuality: "How well you refine and follow up on responses",
  tokenEfficiency: "How concisely you communicate your intent",
  outputSpecification: "How clearly you define the expected output format",
};

export const DIMENSION_KEYS: DimensionKey[] = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
];
