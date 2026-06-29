/**
 * Personalized Skill Roadmap Engine
 *
 * Generates a 30-60-90 day progression plan optimized for a user's weak
 * dimensions, using a Markov-chain state model and multi-objective optimization.
 *
 * Core model
 * ----------
 * Each dimension has 6 proficiency tiers (T0–T5) mapped to score bands:
 *   T0: 0–14   T1: 15–29   T2: 30–49   T3: 50–69   T4: 70–84   T5: 85–100
 *
 * Transition probabilities are estimated from cohort data:
 *   P(tier→tier+1 in 30 days) = f(currentTier, promptFrequency)
 *
 * Optimization objectives:
 *   1. Minimize days to reach "balanced 70+" across all dimensions
 *   2. Maximize lowest-dimension growth rate (weakest-link focus)
 *
 * Output: ranked roadmaps with effort estimates, milestone checkpoints at
 * day 15 and day 30, and coaching cues per checkpoint.
 */

import { SKILL_DIMENSIONS, type SkillDimension } from "./skill-progression";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Six proficiency tiers (0-indexed) mapping to score bands */
export type ProficiencyTier = 0 | 1 | 2 | 3 | 4 | 5;

/** Prompt frequency categories used to modulate transition probabilities */
export type PromptFrequency = "low" | "medium" | "high";

export interface DimensionScore {
  dimension: SkillDimension;
  score: number;
}

export interface TierBand {
  tier: ProficiencyTier;
  label: string;
  minScore: number;
  maxScore: number;
}

/** Prompt type recommendation for a dimension in a roadmap step */
export interface PromptTypeRecommendation {
  promptType: string;
  description: string;
  estimatedGainPerWeek: number;
}

/** A single day-N checkpoint in the roadmap */
export interface RoadmapCheckpoint {
  day: 15 | 30 | 60 | 90;
  /** Projected score for each dimension at this checkpoint */
  projectedScores: Record<SkillDimension, number>;
  /** Dimensions that are expected to cross a tier boundary by this checkpoint */
  tierUps: SkillDimension[];
  coachingCues: string[];
}

/** One proposed focus path for a dimension */
export interface DimensionFocusPath {
  dimension: SkillDimension;
  currentScore: number;
  currentTier: ProficiencyTier;
  targetScore: number;
  targetTier: ProficiencyTier;
  estimatedDaysToTarget: number;
  pointGain: number;
  recommendedPromptTypes: PromptTypeRecommendation[];
}

/** A complete ranked roadmap proposal */
export interface SkillRoadmap {
  id: string;
  rank: number;
  name: string;
  description: string;
  /** Primary dimension being focused first */
  primaryFocus: SkillDimension;
  focusPaths: DimensionFocusPath[];
  checkpoints: RoadmapCheckpoint[];
  /** Estimated days to reach balanced 70+ across all dimensions */
  estimatedDaysToBalance: number;
  /** Projected lowest-dimension score at day 30 (growth rate proxy) */
  projectedWeakestAt30: number;
  effortLevel: "light" | "moderate" | "intensive";
  /** Overall score after 90 days under this plan */
  projectedOverallAt90: number;
}

export interface SkillRoadmapRequest {
  userId: string;
  /** Current dimension scores (0–100 each) */
  dimensionScores: Record<SkillDimension, number>;
  /** How many prompts the user writes per day on average */
  promptFrequency: PromptFrequency;
  /** Optional: constrain to just these dimensions */
  focusDimensions?: SkillDimension[];
}

export interface SkillRoadmapResponse {
  userId: string;
  generatedAt: string;
  /** Ranked from most recommended to least */
  roadmaps: SkillRoadmap[];
  /** The dimensions currently below 70 (need improvement) */
  weakDimensions: SkillDimension[];
  /** The overall "balance score" (min across all dimensions) today */
  currentBalanceScore: number;
  /** True if user already has all dimensions at 70+ */
  alreadyBalanced: boolean;
}

/** Adherence tracking for progress endpoint */
export interface RoadmapProgressRecord {
  userId: string;
  roadmapId: string;
  checkpointDay: number;
  /** Scores actually observed at this checkpoint */
  observedScores: Record<SkillDimension, number>;
  /** Scores projected by the plan */
  projectedScores: Record<SkillDimension, number>;
  adherenceRate: number;
  /** Whether the plan was auto-adjusted due to deviation */
  autoAdjusted: boolean;
  adjustmentReason?: string;
  recordedAt: string;
}

export interface RoadmapProgressResponse {
  userId: string;
  roadmapId: string;
  progressRecords: RoadmapProgressRecord[];
  currentAdherenceRate: number;
  onTrack: boolean;
  adjustedRoadmap?: SkillRoadmap;
  lastCheckedAt: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Tier bands: 6 tiers T0–T5 */
export const TIER_BANDS: TierBand[] = [
  { tier: 0, label: "Beginner",     minScore: 0,  maxScore: 14  },
  { tier: 1, label: "Developing",   minScore: 15, maxScore: 29  },
  { tier: 2, label: "Apprentice",   minScore: 30, maxScore: 49  },
  { tier: 3, label: "Practitioner", minScore: 50, maxScore: 69  },
  { tier: 4, label: "Proficient",   minScore: 70, maxScore: 84  },
  { tier: 5, label: "Expert",       minScore: 85, maxScore: 100 },
];

/**
 * Markov-chain transition probabilities.
 * P[tier][frequency] = P(reaching tier+1 within 30 days)
 *
 * Derived from synthetic cohort data:
 * - Lower tiers are easier to advance through (more low-hanging fruit)
 * - Higher frequency accelerates progression
 * - Higher tiers require more effort even with high frequency
 */
const TRANSITION_PROBS: Record<ProficiencyTier, Record<PromptFrequency, number>> = {
  0: { low: 0.70, medium: 0.85, high: 0.95 }, // T0→T1: relatively easy
  1: { low: 0.55, medium: 0.72, high: 0.88 }, // T1→T2
  2: { low: 0.40, medium: 0.58, high: 0.75 }, // T2→T3
  3: { low: 0.28, medium: 0.44, high: 0.62 }, // T3→T4: crossing 70 is harder
  4: { low: 0.18, medium: 0.30, high: 0.48 }, // T4→T5: hardest transition
  5: { low: 0.00, medium: 0.00, high: 0.00 }, // T5: already max, no transition
};

/**
 * Expected score gain per 30-day period by tier and frequency.
 * Based on cohort median deltas.
 */
const EXPECTED_GAIN_30D: Record<ProficiencyTier, Record<PromptFrequency, number>> = {
  0: { low: 10, medium: 14, high: 18 },
  1: { low: 8,  medium: 12, high: 16 },
  2: { low: 6,  medium: 10, high: 14 },
  3: { low: 5,  medium: 8,  high: 12 },
  4: { low: 4,  medium: 6,  high: 9  },
  5: { low: 1,  medium: 2,  high: 3  },
};

/** Prompt types recommended per dimension */
const DIMENSION_PROMPT_TYPES: Record<SkillDimension, PromptTypeRecommendation[]> = {
  specificity: [
    { promptType: "Constraint-bounded requests",   description: "Add explicit scope constraints (e.g. 'in under 100 words', 'using only X')", estimatedGainPerWeek: 2.0 },
    { promptType: "Role-scoped instructions",       description: "Open with a role definition before the task", estimatedGainPerWeek: 1.5 },
    { promptType: "Numbered requirement lists",     description: "Use numbered lists of requirements instead of prose", estimatedGainPerWeek: 1.8 },
    { promptType: "Negative-space specifications",  description: "Explicitly state what NOT to include", estimatedGainPerWeek: 1.2 },
  ],
  contextEngineering: [
    { promptType: "Background-first framing",       description: "Lead with 2-3 sentences of background before the ask", estimatedGainPerWeek: 2.2 },
    { promptType: "Persona establishment",          description: "Set the model's persona and knowledge domain upfront", estimatedGainPerWeek: 1.8 },
    { promptType: "Example-driven context",         description: "Include 1-2 examples of the kind of output you want", estimatedGainPerWeek: 2.5 },
    { promptType: "Constraint-context pairing",     description: "Pair each constraint with its rationale", estimatedGainPerWeek: 1.4 },
  ],
  taskDecomposition: [
    { promptType: "Step-by-step breakdowns",        description: "Ask the model to work through steps explicitly", estimatedGainPerWeek: 2.3 },
    { promptType: "Sub-task enumeration",           description: "Pre-enumerate sub-tasks in your prompt", estimatedGainPerWeek: 2.0 },
    { promptType: "Pipeline chaining",              description: "Structure prompts as input→process→output chains", estimatedGainPerWeek: 1.7 },
    { promptType: "Dependency mapping",             description: "Note which sub-tasks depend on others", estimatedGainPerWeek: 1.3 },
  ],
  iterationQuality: [
    { promptType: "Self-critique loops",            description: "Ask the model to critique and improve its own output", estimatedGainPerWeek: 2.4 },
    { promptType: "Delta-based refinement",         description: "Reference prior output and specify exactly what to change", estimatedGainPerWeek: 2.1 },
    { promptType: "Version-tracked prompts",        description: "Keep a changelog of prompt versions in your session", estimatedGainPerWeek: 1.6 },
    { promptType: "A/B comparison requests",        description: "Request two variants and compare before iterating", estimatedGainPerWeek: 1.9 },
  ],
  tokenEfficiency: [
    { promptType: "Bullet-form compression",        description: "Replace prose sentences with terse bullet points", estimatedGainPerWeek: 2.0 },
    { promptType: "Implicit-context removal",       description: "Remove context the model already has from prior turns", estimatedGainPerWeek: 1.5 },
    { promptType: "Action-verb leads",              description: "Start every instruction with an action verb, cut preamble", estimatedGainPerWeek: 1.7 },
    { promptType: "Template-based prompts",         description: "Use reusable templates that are pre-compressed", estimatedGainPerWeek: 1.3 },
  ],
  outputSpecification: [
    { promptType: "Schema-first output requests",   description: "Specify the output schema (JSON/Markdown/table) before the ask", estimatedGainPerWeek: 2.5 },
    { promptType: "Format exemplars",               description: "Show a mini-example of the desired output format", estimatedGainPerWeek: 2.2 },
    { promptType: "Length-bounded outputs",         description: "Specify exact length constraints (e.g. '3 bullet points max')", estimatedGainPerWeek: 1.8 },
    { promptType: "Section-labelled responses",     description: "Ask for labelled sections (e.g. ## Summary, ## Details)", estimatedGainPerWeek: 1.5 },
  ],
};

// ---------------------------------------------------------------------------
// Pure utility functions
// ---------------------------------------------------------------------------

/** Map a score (0–100) to a proficiency tier */
export function scoreToProficiencyTier(score: number): ProficiencyTier {
  const clamped = Math.max(0, Math.min(100, score));
  for (let i = TIER_BANDS.length - 1; i >= 0; i--) {
    if (clamped >= TIER_BANDS[i].minScore) return TIER_BANDS[i].tier as ProficiencyTier;
  }
  return 0;
}

/** Get the tier band definition */
export function getTierBand(tier: ProficiencyTier): TierBand {
  return TIER_BANDS[tier];
}

/**
 * Markov transition probability: P(currentTier → currentTier+1 in 30 days)
 * given a prompt frequency.
 */
export function transitionProbability(
  tier: ProficiencyTier,
  frequency: PromptFrequency
): number {
  return TRANSITION_PROBS[tier][frequency];
}

/**
 * Expected score gain over a 30-day period given current tier and frequency.
 * Adjusted by whether the focus is on this dimension (focus multiplier 1.4x)
 * or a secondary dimension (1.0x).
 */
export function expectedScoreGain30d(
  tier: ProficiencyTier,
  frequency: PromptFrequency,
  isFocused: boolean = false
): number {
  const base = EXPECTED_GAIN_30D[tier][frequency];
  return isFocused ? Math.round(base * 1.4) : base;
}

/**
 * Project a score N days forward using the Markov model.
 * We simulate in 30-day steps, updating the tier as we go.
 */
export function projectScore(
  currentScore: number,
  frequency: PromptFrequency,
  days: number,
  isFocused: boolean = false
): number {
  const periods = days / 30; // fractional periods allowed
  let score = Math.max(0, Math.min(100, currentScore));

  // Simulate in integer 30-day periods
  const fullPeriods = Math.floor(periods);
  const remainder = periods - fullPeriods;

  for (let p = 0; p < fullPeriods; p++) {
    const tier = scoreToProficiencyTier(score);
    const gain = expectedScoreGain30d(tier, frequency, isFocused);
    score = Math.min(100, score + gain);
  }

  // Fractional period
  if (remainder > 0) {
    const tier = scoreToProficiencyTier(score);
    const gain = expectedScoreGain30d(tier, frequency, isFocused);
    score = Math.min(100, score + gain * remainder);
  }

  return Math.round(score * 10) / 10;
}

/**
 * Estimate days to reach targetScore from currentScore.
 * Uses iterative 30-day step simulation.
 * Returns Infinity if unreachable within 365 days.
 */
export function estimateDaysToScore(
  currentScore: number,
  targetScore: number,
  frequency: PromptFrequency,
  isFocused: boolean = false
): number {
  if (currentScore >= targetScore) return 0;

  let score = Math.max(0, Math.min(100, currentScore));
  let days = 0;
  const MAX_DAYS = 365;

  while (score < targetScore && days < MAX_DAYS) {
    const tier = scoreToProficiencyTier(score);
    const gain30 = expectedScoreGain30d(tier, frequency, isFocused);
    if (gain30 <= 0) return Infinity;

    // Figure out how many days to gain (targetScore - score) points
    const needed = targetScore - score;
    const daysNeeded = Math.ceil((needed / gain30) * 30);
    days += Math.min(daysNeeded, 30);
    score = Math.min(100, score + gain30);
  }

  return score >= targetScore ? days : Infinity;
}

/**
 * Identify dimensions below threshold (default 70).
 */
export function identifyWeakDimensions(
  dimensionScores: Record<SkillDimension, number>,
  threshold: number = 70
): SkillDimension[] {
  return SKILL_DIMENSIONS.filter((d) => (dimensionScores[d] ?? 0) < threshold).sort(
    (a, b) => (dimensionScores[a] ?? 0) - (dimensionScores[b] ?? 0)
  );
}

/** Generate a human-readable coaching cue for a dimension at a given tier */
function coachingCueForDimension(
  dimension: SkillDimension,
  currentTier: ProficiencyTier,
  projectedScore: number
): string {
  const tierLabel = getTierBand(currentTier).label;
  const cues: Record<SkillDimension, string[]> = {
    specificity: [
      `You're at ${tierLabel} level for specificity (${projectedScore.toFixed(0)} pts). Add numbered requirement lists to sharpen each prompt.`,
      `Specificity is growing — keep adding explicit scope constraints to maintain momentum.`,
      `Strong specificity scores. Now experiment with negative-space specifications to push toward Expert tier.`,
    ],
    contextEngineering: [
      `Context engineering needs attention (${projectedScore.toFixed(0)} pts). Start every prompt with 2-3 sentences of background.`,
      `Good progress on context. Try including one worked example per prompt to accelerate gains.`,
      `Context engineering is solid. Focus on constraint-context pairing to reach Expert level.`,
    ],
    taskDecomposition: [
      `Task decomposition at ${projectedScore.toFixed(0)} pts. Break your next 5 prompts into explicit numbered sub-tasks.`,
      `Decomposition improving. Add dependency mapping between sub-tasks to deepen the skill.`,
      `Strong decomposition. Pipeline chaining will take you to the final tier.`,
    ],
    iterationQuality: [
      `Iteration quality at ${projectedScore.toFixed(0)} pts. Try asking the model to critique its own output before accepting it.`,
      `Good iteration habits forming. Version-track your prompt revisions to see the delta clearly.`,
      `Excellent iteration. A/B comparison requests will sharpen your refinement instincts further.`,
    ],
    tokenEfficiency: [
      `Token efficiency at ${projectedScore.toFixed(0)} pts. Replace one prose paragraph with bullet points in each prompt.`,
      `Efficiency improving. Start removing implicit context that carries over from prior turns.`,
      `Token efficiency is high. Action-verb leads will compress prompts further toward Expert.`,
    ],
    outputSpecification: [
      `Output specification at ${projectedScore.toFixed(0)} pts. Specify the output schema (JSON/Markdown/table) before the ask.`,
      `Format discipline building. Add a mini-example of your desired output structure.`,
      `Strong output specification. Section-labelled responses will push you into Expert tier.`,
    ],
  };

  const bucket = Math.min(2, Math.floor(currentTier / 2));
  return cues[dimension][bucket];
}

/** Build coaching cues for a checkpoint given projected scores */
function buildCheckpointCoachingCues(
  projectedScores: Record<SkillDimension, number>,
  checkpointDay: number
): string[] {
  const cues: string[] = [];

  const weakest = [...SKILL_DIMENSIONS].sort(
    (a, b) => projectedScores[a] - projectedScores[b]
  );
  const topWeak = weakest.slice(0, 2);

  for (const dim of topWeak) {
    const score = projectedScores[dim];
    const tier = scoreToProficiencyTier(score);
    cues.push(coachingCueForDimension(dim, tier, score));
  }

  if (checkpointDay === 15) {
    cues.push("Day 15 check-in: review your prompt log and confirm you're applying the recommended prompt types daily.");
  } else if (checkpointDay === 30) {
    cues.push("Day 30 milestone: reassess your roadmap — if you're ahead of pace, consider shifting focus to the next weak dimension.");
  } else if (checkpointDay === 60) {
    cues.push("Day 60 review: measure your balance score. If any dimension is still below 60, double the frequency for it in the final 30 days.");
  } else if (checkpointDay === 90) {
    cues.push("Day 90 completion: celebrate your progress and set a new mastery target for your strongest dimension.");
  }

  return cues;
}

/** Build a focus path for a single dimension */
function buildFocusPath(
  dimension: SkillDimension,
  currentScore: number,
  frequency: PromptFrequency,
  isFocused: boolean
): DimensionFocusPath {
  const currentTier = scoreToProficiencyTier(currentScore);
  // Target: next tier boundary above current (or 85 if already tier 4)
  const targetBand = TIER_BANDS[Math.min(5, currentTier + 1)];
  const targetScore = Math.max(70, targetBand.minScore);
  const estimatedDays = estimateDaysToScore(currentScore, targetScore, frequency, isFocused);
  const pointGain = targetScore - currentScore;
  const promptTypes = DIMENSION_PROMPT_TYPES[dimension].slice(0, isFocused ? 4 : 2);

  return {
    dimension,
    currentScore,
    currentTier,
    targetScore,
    targetTier: targetBand.tier as ProficiencyTier,
    estimatedDaysToTarget: estimatedDays === Infinity ? 999 : estimatedDays,
    pointGain,
    recommendedPromptTypes: promptTypes,
  };
}

/** Build a checkpoint for a roadmap */
function buildCheckpoint(
  day: 15 | 30 | 60 | 90,
  initialScores: Record<SkillDimension, number>,
  focusDimensions: SkillDimension[],
  frequency: PromptFrequency
): RoadmapCheckpoint {
  const projectedScores = {} as Record<SkillDimension, number>;
  const tierUps: SkillDimension[] = [];

  for (const dim of SKILL_DIMENSIONS) {
    const isFocused = focusDimensions.includes(dim);
    const proj = projectScore(initialScores[dim] ?? 0, frequency, day, isFocused);
    projectedScores[dim] = proj;

    const initTier = scoreToProficiencyTier(initialScores[dim] ?? 0);
    const projTier = scoreToProficiencyTier(proj);
    if (projTier > initTier) {
      tierUps.push(dim);
    }
  }

  const coachingCues = buildCheckpointCoachingCues(projectedScores, day);

  return { day, projectedScores, tierUps, coachingCues };
}

// ---------------------------------------------------------------------------
// Roadmap generation strategies
// ---------------------------------------------------------------------------

/**
 * Strategy A: "Weakest-First" — focus entirely on lowest-scoring dimension
 * until it crosses 70, then move to the next weakest.
 */
function buildWeakestFirstRoadmap(
  userId: string,
  dimensionScores: Record<SkillDimension, number>,
  frequency: PromptFrequency,
  weakDimensions: SkillDimension[]
): SkillRoadmap {
  const primaryFocus = weakDimensions[0];
  const focusDimensions = weakDimensions.slice(0, 2);

  const focusPaths: DimensionFocusPath[] = SKILL_DIMENSIONS.map((dim) =>
    buildFocusPath(dim, dimensionScores[dim] ?? 0, frequency, focusDimensions.includes(dim))
  );

  const checkpoints: RoadmapCheckpoint[] = [15, 30, 60, 90].map((day) =>
    buildCheckpoint(day as 15 | 30 | 60 | 90, dimensionScores, focusDimensions, frequency)
  );

  const at90 = checkpoints[3].projectedScores;
  const estimatedDaysToBalance = estimateDaysToBalance(dimensionScores, frequency, focusDimensions);
  const projectedWeakestAt30 = Math.min(...SKILL_DIMENSIONS.map((d) => checkpoints[1].projectedScores[d]));
  const projectedOverallAt90 = Math.round(SKILL_DIMENSIONS.reduce((s, d) => s + at90[d], 0) / 6);

  const effortLevel: "light" | "moderate" | "intensive" =
    frequency === "high" ? "intensive" : frequency === "medium" ? "moderate" : "light";

  return {
    id: `roadmap-weakest-first-${userId}`,
    rank: 1,
    name: "Weakest-First Path",
    description: `Laser-focus on ${primaryFocus} first, then cascade to the next weakest dimension. Best for users who want the fastest route to a balanced 70+ across all dimensions.`,
    primaryFocus,
    focusPaths,
    checkpoints,
    estimatedDaysToBalance,
    projectedWeakestAt30,
    effortLevel,
    projectedOverallAt90,
  };
}

/**
 * Strategy B: "Balanced Lift" — distribute focus evenly across all
 * dimensions below 70, giving each roughly equal attention.
 */
function buildBalancedLiftRoadmap(
  userId: string,
  dimensionScores: Record<SkillDimension, number>,
  frequency: PromptFrequency,
  weakDimensions: SkillDimension[]
): SkillRoadmap {
  const primaryFocus = weakDimensions[0];
  // For balanced lift, all weak dimensions are "focused"
  const focusDimensions = weakDimensions;

  const focusPaths: DimensionFocusPath[] = SKILL_DIMENSIONS.map((dim) =>
    buildFocusPath(dim, dimensionScores[dim] ?? 0, frequency, focusDimensions.includes(dim))
  );

  const checkpoints: RoadmapCheckpoint[] = [15, 30, 60, 90].map((day) =>
    buildCheckpoint(day as 15 | 30 | 60 | 90, dimensionScores, focusDimensions, frequency)
  );

  const at90 = checkpoints[3].projectedScores;
  const estimatedDaysToBalance = estimateDaysToBalance(dimensionScores, frequency, focusDimensions);
  const projectedWeakestAt30 = Math.min(...SKILL_DIMENSIONS.map((d) => checkpoints[1].projectedScores[d]));
  const projectedOverallAt90 = Math.round(SKILL_DIMENSIONS.reduce((s, d) => s + at90[d], 0) / 6);

  const effortLevel: "light" | "moderate" | "intensive" =
    frequency === "high" ? "intensive" : frequency === "medium" ? "moderate" : "light";

  return {
    id: `roadmap-balanced-lift-${userId}`,
    rank: 2,
    name: "Balanced Lift Path",
    description: "Spread attention across all weak dimensions simultaneously. Good for users who prefer gradual, broad improvement over a sharp focus.",
    primaryFocus,
    focusPaths,
    checkpoints,
    estimatedDaysToBalance,
    projectedWeakestAt30,
    effortLevel,
    projectedOverallAt90,
  };
}

/**
 * Strategy C: "Strength-Leverage" — reinforce the strongest dimensions
 * first to build momentum, then apply that momentum to the weakest.
 */
function buildStrengthLeverageRoadmap(
  userId: string,
  dimensionScores: Record<SkillDimension, number>,
  frequency: PromptFrequency,
  weakDimensions: SkillDimension[]
): SkillRoadmap {
  // Focus is on the medium-strength dimensions (not the weakest, not the strongest)
  const sorted = [...SKILL_DIMENSIONS].sort(
    (a, b) => (dimensionScores[b] ?? 0) - (dimensionScores[a] ?? 0)
  );
  const midDimensions = sorted.slice(2, 5); // middle tier
  const primaryFocus = weakDimensions[weakDimensions.length - 1] ?? sorted[0]; // least-weak

  const focusDimensions = [...new Set([...midDimensions, ...weakDimensions.slice(-2)])];

  const focusPaths: DimensionFocusPath[] = SKILL_DIMENSIONS.map((dim) =>
    buildFocusPath(dim, dimensionScores[dim] ?? 0, frequency, focusDimensions.includes(dim))
  );

  const checkpoints: RoadmapCheckpoint[] = [15, 30, 60, 90].map((day) =>
    buildCheckpoint(day as 15 | 30 | 60 | 90, dimensionScores, focusDimensions, frequency)
  );

  const at90 = checkpoints[3].projectedScores;
  const estimatedDaysToBalance = estimateDaysToBalance(dimensionScores, frequency, focusDimensions);
  const projectedWeakestAt30 = Math.min(...SKILL_DIMENSIONS.map((d) => checkpoints[1].projectedScores[d]));
  const projectedOverallAt90 = Math.round(SKILL_DIMENSIONS.reduce((s, d) => s + at90[d], 0) / 6);

  const effortLevel: "light" | "moderate" | "intensive" =
    frequency === "high" ? "intensive" : frequency === "medium" ? "moderate" : "light";

  return {
    id: `roadmap-strength-leverage-${userId}`,
    rank: 3,
    name: "Strength-Leverage Path",
    description: "Build from your strongest dimensions inward. Slower to balance but produces a higher overall ceiling by day 90.",
    primaryFocus,
    focusPaths,
    checkpoints,
    estimatedDaysToBalance,
    projectedWeakestAt30,
    effortLevel,
    projectedOverallAt90,
  };
}

// ---------------------------------------------------------------------------
// Multi-objective optimization helpers
// ---------------------------------------------------------------------------

/**
 * Estimate days to reach balanced 70+ across all dimensions.
 * Simulates 30-day steps until all dimensions are at 70+.
 */
export function estimateDaysToBalance(
  dimensionScores: Record<SkillDimension, number>,
  frequency: PromptFrequency,
  focusDimensions: SkillDimension[]
): number {
  let scores = { ...dimensionScores };
  let days = 0;
  const MAX_DAYS = 365;

  while (days < MAX_DAYS) {
    const allBalanced = SKILL_DIMENSIONS.every((d) => (scores[d] ?? 0) >= 70);
    if (allBalanced) return days;

    const nextScores = {} as Record<SkillDimension, number>;
    for (const dim of SKILL_DIMENSIONS) {
      const isFocused = focusDimensions.includes(dim);
      const tier = scoreToProficiencyTier(scores[dim] ?? 0);
      const gain = expectedScoreGain30d(tier, frequency, isFocused);
      nextScores[dim] = Math.min(100, (scores[dim] ?? 0) + gain);
    }
    scores = nextScores;
    days += 30;
  }

  return MAX_DAYS; // if not achievable in 365 days, return max
}

/**
 * Rank roadmaps by multi-objective score:
 *   50% weight: inverse of estimatedDaysToBalance (faster = better)
 *   50% weight: projectedWeakestAt30 (higher weakest = better)
 */
function rankRoadmaps(roadmaps: SkillRoadmap[]): SkillRoadmap[] {
  const maxDays = Math.max(...roadmaps.map((r) => r.estimatedDaysToBalance));
  const maxWeakest = Math.max(...roadmaps.map((r) => r.projectedWeakestAt30));

  const scored = roadmaps.map((r) => {
    const balanceScore = maxDays > 0 ? 1 - r.estimatedDaysToBalance / maxDays : 1;
    const weakestScore = maxWeakest > 0 ? r.projectedWeakestAt30 / maxWeakest : 1;
    const total = balanceScore * 0.5 + weakestScore * 0.5;
    return { roadmap: r, score: total };
  });

  scored.sort((a, b) => b.score - a.score);

  return scored.map((item, index) => ({
    ...item.roadmap,
    rank: index + 1,
  }));
}

// ---------------------------------------------------------------------------
// Main public API
// ---------------------------------------------------------------------------

/**
 * Generate a personalized 30-60-90 day skill roadmap.
 *
 * Returns up to 3 ranked roadmap proposals, each with different focus
 * strategies, plus milestone checkpoints and coaching cues.
 */
export function generateSkillRoadmap(
  request: SkillRoadmapRequest
): SkillRoadmapResponse {
  const { userId, dimensionScores, promptFrequency, focusDimensions } = request;

  // Normalize scores
  const normalizedScores = {} as Record<SkillDimension, number>;
  for (const dim of SKILL_DIMENSIONS) {
    normalizedScores[dim] = Math.max(0, Math.min(100, dimensionScores[dim] ?? 0));
  }

  const weakDimensions = identifyWeakDimensions(normalizedScores);
  const effectiveWeak = focusDimensions
    ? weakDimensions.filter((d) => focusDimensions.includes(d))
    : weakDimensions;

  const currentBalanceScore = Math.min(...SKILL_DIMENSIONS.map((d) => normalizedScores[d]));
  const alreadyBalanced = SKILL_DIMENSIONS.every((d) => normalizedScores[d] >= 70);

  // If already balanced, return a maintenance roadmap
  if (alreadyBalanced || effectiveWeak.length === 0) {
    const maintenancePath = SKILL_DIMENSIONS.map((dim) =>
      buildFocusPath(dim, normalizedScores[dim], promptFrequency, true)
    );
    const checkpoints: RoadmapCheckpoint[] = [15, 30, 60, 90].map((day) =>
      buildCheckpoint(day as 15 | 30 | 60 | 90, normalizedScores, SKILL_DIMENSIONS, promptFrequency)
    );
    const at90 = checkpoints[3].projectedScores;
    const projectedOverallAt90 = Math.round(SKILL_DIMENSIONS.reduce((s, d) => s + at90[d], 0) / 6);
    const maintenanceRoadmap: SkillRoadmap = {
      id: `roadmap-maintenance-${userId}`,
      rank: 1,
      name: "Mastery Maintenance Path",
      description: "All dimensions are at 70+. Focus on pushing toward Expert (85+) across the board.",
      primaryFocus: SKILL_DIMENSIONS[0],
      focusPaths: maintenancePath,
      checkpoints,
      estimatedDaysToBalance: 0,
      projectedWeakestAt30: Math.min(...SKILL_DIMENSIONS.map((d) => checkpoints[1].projectedScores[d])),
      effortLevel: promptFrequency === "high" ? "intensive" : promptFrequency === "medium" ? "moderate" : "light",
      projectedOverallAt90,
    };
    return {
      userId,
      generatedAt: new Date().toISOString(),
      roadmaps: [maintenanceRoadmap],
      weakDimensions: [],
      currentBalanceScore,
      alreadyBalanced: true,
    };
  }

  // Build three strategy roadmaps
  const weakestFirst = buildWeakestFirstRoadmap(userId, normalizedScores, promptFrequency, effectiveWeak);
  const balancedLift = buildBalancedLiftRoadmap(userId, normalizedScores, promptFrequency, effectiveWeak);
  const strengthLeverage = buildStrengthLeverageRoadmap(userId, normalizedScores, promptFrequency, effectiveWeak);

  const ranked = rankRoadmaps([weakestFirst, balancedLift, strengthLeverage]);

  return {
    userId,
    generatedAt: new Date().toISOString(),
    roadmaps: ranked,
    weakDimensions: effectiveWeak,
    currentBalanceScore,
    alreadyBalanced: false,
  };
}

/**
 * Compute adherence rate from observed vs projected scores.
 * Returns 0–1 (1.0 = perfectly on track or ahead).
 */
export function computeAdherenceRate(
  observed: Record<SkillDimension, number>,
  projected: Record<SkillDimension, number>
): number {
  const ratios: number[] = [];
  for (const dim of SKILL_DIMENSIONS) {
    const obs = observed[dim] ?? 0;
    const proj = projected[dim] ?? 0;
    if (proj <= 0) {
      ratios.push(1.0);
      continue;
    }
    ratios.push(Math.min(1.0, obs / proj));
  }
  const avg = ratios.reduce((s, r) => s + r, 0) / ratios.length;
  return Math.round(avg * 100) / 100;
}

/**
 * Determine if a user is on-track given their adherence rate.
 * Threshold: >= 0.80 = on track.
 */
export function isOnTrack(adherenceRate: number): boolean {
  return adherenceRate >= 0.80;
}

/**
 * Auto-adjust a roadmap if adherence is below threshold.
 * Reduces target scores to be more achievable, shifts focus to most deviated
 * dimension.
 */
export function autoAdjustRoadmap(
  original: SkillRoadmap,
  observed: Record<SkillDimension, number>,
  projected: Record<SkillDimension, number>,
  frequency: PromptFrequency
): { roadmap: SkillRoadmap; reason: string } {
  // Find the most deviated dimension
  let maxDeviation = 0;
  let mostDeviated: SkillDimension = SKILL_DIMENSIONS[0];
  for (const dim of SKILL_DIMENSIONS) {
    const deviation = (projected[dim] ?? 0) - (observed[dim] ?? 0);
    if (deviation > maxDeviation) {
      maxDeviation = deviation;
      mostDeviated = dim;
    }
  }

  // Rebuild with adjusted frequency (drop one tier if possible)
  const adjustedFrequency: PromptFrequency =
    frequency === "high" ? "medium" : frequency === "medium" ? "low" : "low";

  const adjusted = generateSkillRoadmap({
    userId: `adjusted-${original.id}`,
    dimensionScores: observed,
    promptFrequency: adjustedFrequency,
    focusDimensions: [mostDeviated],
  });

  const adjustedRoadmap: SkillRoadmap = {
    ...(adjusted.roadmaps[0] ?? original),
    id: `${original.id}-adjusted`,
    name: `${original.name} (Adjusted)`,
    description: `Automatically adjusted to focus on ${mostDeviated} after deviation detected.`,
  };

  return {
    roadmap: adjustedRoadmap,
    reason: `Dimension '${mostDeviated}' is ${maxDeviation.toFixed(1)} points behind projection. Roadmap adjusted to focus on this dimension with a more achievable pace.`,
  };
}

/**
 * Compute progress for a user against their roadmap.
 * Compares actual scores at a checkpoint day vs projected scores.
 */
export function computeRoadmapProgress(
  userId: string,
  roadmapId: string,
  checkpointDay: number,
  observedScores: Record<SkillDimension, number>,
  roadmap: SkillRoadmap,
  frequency: PromptFrequency
): RoadmapProgressRecord {
  const checkpoint = roadmap.checkpoints.find((c) => c.day === checkpointDay);
  const projectedScores: Record<SkillDimension, number> = checkpoint
    ? checkpoint.projectedScores
    : ({} as Record<SkillDimension, number>);

  const adherenceRate = computeAdherenceRate(observedScores, projectedScores);
  const onTrack = isOnTrack(adherenceRate);

  let autoAdjusted = false;
  let adjustmentReason: string | undefined;

  if (!onTrack) {
    autoAdjusted = true;
    const { reason } = autoAdjustRoadmap(roadmap, observedScores, projectedScores, frequency);
    adjustmentReason = reason;
  }

  return {
    userId,
    roadmapId,
    checkpointDay,
    observedScores,
    projectedScores,
    adherenceRate,
    autoAdjusted,
    adjustmentReason,
    recordedAt: new Date().toISOString(),
  };
}
