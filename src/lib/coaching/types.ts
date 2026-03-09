import { DimensionKey } from '../scoring/types';

export interface CoachingTip {
  /** Which scoring dimension this tip addresses */
  dimension: string;
  /** Priority based on how much room for improvement exists */
  priority: 'high' | 'medium' | 'low';
  /** The user's current score in this dimension (0-100) */
  currentScore: number;
  /** Actionable coaching tip text */
  tip: string;
  /** Optional before/after example illustrating the tip */
  example?: string;
  /** Estimated AES point gain if this dimension reaches the next tier */
  potentialGain: number;
}

export type ScoreTier = 'beginner' | 'developing' | 'intermediate' | 'advanced' | 'expert';

export interface TierDefinition {
  tier: ScoreTier;
  min: number;
  max: number;
  /** The score target for the next tier up (used to calculate potentialGain) */
  nextTierMin: number | null;
}

export interface DimensionTips {
  dimension: DimensionKey;
  displayName: string;
  tiers: Record<ScoreTier, string[]>;
}
