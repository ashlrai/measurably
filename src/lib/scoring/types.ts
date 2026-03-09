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
