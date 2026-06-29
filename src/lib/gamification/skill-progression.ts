/**
 * Dimension Skill Progression System
 *
 * Tracks per-dimension skill levels (Novice → Expert) for each user,
 * unlocking challenges and badges as thresholds are crossed.
 *
 * Five levels per dimension, defined by score thresholds:
 *   L1 Novice      — 0–29
 *   L2 Apprentice  — 30–50
 *   L3 Practitioner — 51–65
 *   L4 Proficient  — 66–75
 *   L5 Expert      — 76+
 *
 * Each level unlocks specific challenge template IDs and earns a badge.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SkillLevel = 1 | 2 | 3 | 4 | 5;
export type SkillRarity = "common" | "uncommon" | "rare" | "epic" | "legendary";

export type SkillDimension =
  | "specificity"
  | "contextEngineering"
  | "taskDecomposition"
  | "iterationQuality"
  | "tokenEfficiency"
  | "outputSpecification";

export const SKILL_DIMENSIONS: SkillDimension[] = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
];

export interface BadgeMetadata {
  name: string;
  icon: string;
  rarity: SkillRarity;
  description: string;
}

export interface SkillLevelDef {
  level: SkillLevel;
  title: string;
  /** Minimum score (inclusive) to reach this level */
  minScore: number;
  /** Maximum score (inclusive) at this level; null = no upper bound (L5) */
  maxScore: number | null;
  badge: BadgeMetadata;
  /** Challenge template IDs unlocked at this level */
  unlockedChallengeIds: string[];
}

export interface DimensionProgression {
  dimension: SkillDimension;
  levels: SkillLevelDef[];
}

export interface UserSkillState {
  dimension: SkillDimension;
  currentScore: number;
  currentLevel: SkillLevel;
  levelTitle: string;
  badge: BadgeMetadata;
  nextThreshold: number | null;
  /** Points needed to reach next level; null at max level */
  pointsToNext: number | null;
  /** Progress within current level band, 0-100 */
  progressInLevel: number;
  unlockedChallengeIds: string[];
  allLevels: SkillLevelDef[];
}

export interface LevelUpEvent {
  userId: string;
  dimension: SkillDimension;
  previousLevel: SkillLevel;
  newLevel: SkillLevel;
  badge: BadgeMetadata;
  newlyUnlockedChallengeIds: string[];
  occurredAt: string;
}

// ---------------------------------------------------------------------------
// Dimension level definitions
// ---------------------------------------------------------------------------

const DIMENSION_LEVEL_DEFS: Record<SkillDimension, SkillLevelDef[]> = {
  specificity: [
    {
      level: 1,
      title: "Novice",
      minScore: 0,
      maxScore: 29,
      badge: { name: "Vague Prompter", icon: "CircleDot", rarity: "common", description: "Just starting out with specificity." },
      unlockedChallengeIds: [],
    },
    {
      level: 2,
      title: "Apprentice",
      minScore: 30,
      maxScore: 50,
      badge: { name: "Detail Seeker", icon: "Search", rarity: "common", description: "Beginning to add meaningful detail to prompts." },
      unlockedChallengeIds: ["ch_role_play"],
    },
    {
      level: 3,
      title: "Practitioner",
      minScore: 51,
      maxScore: 65,
      badge: { name: "Precise Writer", icon: "PenLine", rarity: "uncommon", description: "Consistently adding precision to prompts." },
      unlockedChallengeIds: ["ch_specificity_sprint"],
    },
    {
      level: 4,
      title: "Proficient",
      minScore: 66,
      maxScore: 75,
      badge: { name: "Sharp Crafter", icon: "Target", rarity: "rare", description: "High specificity with clear objectives." },
      unlockedChallengeIds: ["ch_constraint_crafter"],
    },
    {
      level: 5,
      title: "Expert",
      minScore: 76,
      maxScore: null,
      badge: { name: "Specificity Master", icon: "Crosshair", rarity: "legendary", description: "Elite-level prompt specificity." },
      unlockedChallengeIds: ["ch_perfect_prompt"],
    },
  ],

  contextEngineering: [
    {
      level: 1,
      title: "Novice",
      minScore: 0,
      maxScore: 29,
      badge: { name: "Context Beginner", icon: "CircleDot", rarity: "common", description: "Minimal context in prompts." },
      unlockedChallengeIds: [],
    },
    {
      level: 2,
      title: "Apprentice",
      minScore: 30,
      maxScore: 50,
      badge: { name: "Context Builder", icon: "Layers", rarity: "common", description: "Starting to add relevant context." },
      unlockedChallengeIds: ["ch_output_architect"],
    },
    {
      level: 3,
      title: "Practitioner",
      minScore: 51,
      maxScore: 65,
      badge: { name: "Context Weaver", icon: "Network", rarity: "uncommon", description: "Weaving context effectively into prompts." },
      unlockedChallengeIds: ["ch_context_master"],
    },
    {
      level: 4,
      title: "Proficient",
      minScore: 66,
      maxScore: 75,
      badge: { name: "Context Architect", icon: "Map", rarity: "rare", description: "Sophisticated context engineering." },
      unlockedChallengeIds: ["ch_context_chain"],
    },
    {
      level: 5,
      title: "Expert",
      minScore: 76,
      maxScore: null,
      badge: { name: "Context Grandmaster", icon: "Brain", rarity: "legendary", description: "Expert-level context engineering." },
      unlockedChallengeIds: ["ch_consistency_king"],
    },
  ],

  taskDecomposition: [
    {
      level: 1,
      title: "Novice",
      minScore: 0,
      maxScore: 29,
      badge: { name: "Single-Task Thinker", icon: "CircleDot", rarity: "common", description: "Tasks handled as single monolithic requests." },
      unlockedChallengeIds: [],
    },
    {
      level: 2,
      title: "Apprentice",
      minScore: 30,
      maxScore: 50,
      badge: { name: "Task Splitter", icon: "Scissors", rarity: "common", description: "Beginning to break tasks into parts." },
      unlockedChallengeIds: ["ch_five_alive"],
    },
    {
      level: 3,
      title: "Practitioner",
      minScore: 51,
      maxScore: 65,
      badge: { name: "Task Organizer", icon: "ListOrdered", rarity: "uncommon", description: "Structuring tasks with clear sub-steps." },
      unlockedChallengeIds: ["ch_decomposition_drill"],
    },
    {
      level: 4,
      title: "Proficient",
      minScore: 66,
      maxScore: 75,
      badge: { name: "Pipeline Builder", icon: "GitBranch", rarity: "rare", description: "Building effective multi-step pipelines." },
      unlockedChallengeIds: ["ch_multi_tool_day"],
    },
    {
      level: 5,
      title: "Expert",
      minScore: 76,
      maxScore: null,
      badge: { name: "Decomposition Master", icon: "Workflow", rarity: "legendary", description: "Expert-level task breakdown and sequencing." },
      unlockedChallengeIds: ["ch_perfect_prompt"],
    },
  ],

  iterationQuality: [
    {
      level: 1,
      title: "Novice",
      minScore: 0,
      maxScore: 29,
      badge: { name: "First Draft", icon: "CircleDot", rarity: "common", description: "Prompts used without iteration." },
      unlockedChallengeIds: [],
    },
    {
      level: 2,
      title: "Apprentice",
      minScore: 30,
      maxScore: 50,
      badge: { name: "Reviser", icon: "RefreshCw", rarity: "common", description: "Starting to refine prompts based on feedback." },
      unlockedChallengeIds: ["ch_five_alive"],
    },
    {
      level: 3,
      title: "Practitioner",
      minScore: 51,
      maxScore: 65,
      badge: { name: "Iterative Thinker", icon: "IterationCcw", rarity: "uncommon", description: "Systematic prompt improvement." },
      unlockedChallengeIds: ["ch_iteration_master"],
    },
    {
      level: 4,
      title: "Proficient",
      minScore: 66,
      maxScore: 75,
      badge: { name: "Refinement Pro", icon: "Wrench", rarity: "rare", description: "Highly effective iterative refinement." },
      unlockedChallengeIds: ["ch_speed_demon"],
    },
    {
      level: 5,
      title: "Expert",
      minScore: 76,
      maxScore: null,
      badge: { name: "Iteration Master", icon: "Infinity", rarity: "legendary", description: "Expert at rapid, effective prompt iteration." },
      unlockedChallengeIds: ["ch_grandmaster"],
    },
  ],

  tokenEfficiency: [
    {
      level: 1,
      title: "Novice",
      minScore: 0,
      maxScore: 29,
      badge: { name: "Verbose Prompter", icon: "CircleDot", rarity: "common", description: "Prompts are longer than needed." },
      unlockedChallengeIds: [],
    },
    {
      level: 2,
      title: "Apprentice",
      minScore: 30,
      maxScore: 50,
      badge: { name: "Concise Starter", icon: "Minimize2", rarity: "common", description: "Starting to trim unnecessary words." },
      unlockedChallengeIds: ["ch_five_alive"],
    },
    {
      level: 3,
      title: "Practitioner",
      minScore: 51,
      maxScore: 65,
      badge: { name: "Lean Writer", icon: "Zap", rarity: "uncommon", description: "Efficient use of tokens without losing clarity." },
      unlockedChallengeIds: ["ch_token_optimizer"],
    },
    {
      level: 4,
      title: "Proficient",
      minScore: 66,
      maxScore: 75,
      badge: { name: "Token Economist", icon: "TrendingDown", rarity: "rare", description: "Excellent token-to-value ratio." },
      unlockedChallengeIds: ["ch_speed_demon"],
    },
    {
      level: 5,
      title: "Expert",
      minScore: 76,
      maxScore: null,
      badge: { name: "Efficiency Expert", icon: "Gauge", rarity: "legendary", description: "Maximum signal, minimum noise." },
      unlockedChallengeIds: ["ch_grandmaster"],
    },
  ],

  outputSpecification: [
    {
      level: 1,
      title: "Novice",
      minScore: 0,
      maxScore: 29,
      badge: { name: "Open Ender", icon: "CircleDot", rarity: "common", description: "Output format left undefined." },
      unlockedChallengeIds: [],
    },
    {
      level: 2,
      title: "Apprentice",
      minScore: 30,
      maxScore: 50,
      badge: { name: "Format Starter", icon: "FileText", rarity: "common", description: "Starting to define expected outputs." },
      unlockedChallengeIds: ["ch_output_architect"],
    },
    {
      level: 3,
      title: "Practitioner",
      minScore: 51,
      maxScore: 65,
      badge: { name: "Format Practitioner", icon: "Layout", rarity: "uncommon", description: "Consistently specifying output structure." },
      unlockedChallengeIds: ["ch_constraint_crafter"],
    },
    {
      level: 4,
      title: "Proficient",
      minScore: 66,
      maxScore: 75,
      badge: { name: "Output Architect", icon: "Blueprint", rarity: "rare", description: "Precise, detailed output specifications." },
      unlockedChallengeIds: ["ch_consistency_king"],
    },
    {
      level: 5,
      title: "Expert",
      minScore: 76,
      maxScore: null,
      badge: { name: "Specification Master", icon: "CheckSquare", rarity: "legendary", description: "Expert-level output specification." },
      unlockedChallengeIds: ["ch_perfect_prompt", "ch_grandmaster"],
    },
  ],
};

// ---------------------------------------------------------------------------
// Core progression engine — pure functions
// ---------------------------------------------------------------------------

/**
 * Look up the level definition that matches a given score for a dimension.
 */
export function getSkillLevelForScore(
  dimension: SkillDimension,
  score: number
): SkillLevelDef {
  const levels = DIMENSION_LEVEL_DEFS[dimension];
  // Walk from highest to lowest so first match wins
  for (let i = levels.length - 1; i >= 0; i--) {
    if (score >= levels[i].minScore) {
      return levels[i];
    }
  }
  // Should never reach here but fall back to L1
  return levels[0];
}

/**
 * Compute the full UserSkillState for a dimension given a raw score.
 */
export function computeSkillState(
  dimension: SkillDimension,
  score: number
): UserSkillState {
  const clampedScore = Math.max(0, Math.min(100, score));
  const levels = DIMENSION_LEVEL_DEFS[dimension];
  const currentLevelDef = getSkillLevelForScore(dimension, clampedScore);
  const currentLevelIndex = currentLevelDef.level - 1; // 0-based
  const nextLevelDef: SkillLevelDef | null = levels[currentLevelIndex + 1] ?? null;

  const nextThreshold = nextLevelDef ? nextLevelDef.minScore : null;
  const pointsToNext = nextThreshold !== null ? nextThreshold - clampedScore : null;

  // Progress within the current level band (0-100)
  let progressInLevel: number;
  if (currentLevelDef.maxScore === null) {
    // Max level — show full progress
    progressInLevel = 100;
  } else {
    const bandSize = currentLevelDef.maxScore - currentLevelDef.minScore + 1;
    const positionInBand = clampedScore - currentLevelDef.minScore;
    progressInLevel = Math.round(Math.min(100, Math.max(0, (positionInBand / bandSize) * 100)));
  }

  // Accumulate all challenge IDs unlocked up to and including current level
  const unlockedChallengeIds = levels
    .filter((l) => l.level <= currentLevelDef.level)
    .flatMap((l) => l.unlockedChallengeIds);

  // Deduplicate
  const uniqueUnlocked = [...new Set(unlockedChallengeIds)];

  return {
    dimension,
    currentScore: clampedScore,
    currentLevel: currentLevelDef.level,
    levelTitle: currentLevelDef.title,
    badge: currentLevelDef.badge,
    nextThreshold,
    pointsToNext,
    progressInLevel,
    unlockedChallengeIds: uniqueUnlocked,
    allLevels: levels,
  };
}

/**
 * Compute skill states across all 6 dimensions.
 *
 * @param dimensionScores — map of dimension name → current average score
 */
export function computeAllSkillStates(
  dimensionScores: Record<string, number>
): Record<SkillDimension, UserSkillState> {
  const result = {} as Record<SkillDimension, UserSkillState>;
  for (const dim of SKILL_DIMENSIONS) {
    result[dim] = computeSkillState(dim, dimensionScores[dim] ?? 0);
  }
  return result;
}

/**
 * Detect level-up events by comparing old scores to new scores.
 * Returns one LevelUpEvent per dimension that crossed a level boundary.
 */
export function detectLevelUps(
  userId: string,
  previousScores: Record<SkillDimension, number>,
  newScores: Record<SkillDimension, number>,
  occurredAt: string = new Date().toISOString()
): LevelUpEvent[] {
  const events: LevelUpEvent[] = [];

  for (const dim of SKILL_DIMENSIONS) {
    const prevLevel = getSkillLevelForScore(dim, previousScores[dim] ?? 0).level;
    const newLevelDef = getSkillLevelForScore(dim, newScores[dim] ?? 0);
    const newLevel = newLevelDef.level;

    if (newLevel > prevLevel) {
      const levels = DIMENSION_LEVEL_DEFS[dim];

      // Collect newly unlocked challenge IDs (those added at levels prevLevel+1 through newLevel)
      const newlyUnlocked = levels
        .filter((l) => l.level > prevLevel && l.level <= newLevel)
        .flatMap((l) => l.unlockedChallengeIds);
      const uniqueNewlyUnlocked = [...new Set(newlyUnlocked)];

      events.push({
        userId,
        dimension: dim,
        previousLevel: prevLevel,
        newLevel,
        badge: newLevelDef.badge,
        newlyUnlockedChallengeIds: uniqueNewlyUnlocked,
        occurredAt,
      });
    }
  }

  return events;
}

/**
 * Compute a skill-level authority weight for a user, used when ranking in
 * the leaderboard divisions endpoint.
 *
 * The weight is an additive bonus (0–25) applied to the user's raw score:
 *   sum(level - 1) across all 6 dimensions × (25 / 24)
 *   = 0 at all L1, 25 at all L5
 *
 * This subtly lifts users who demonstrate deep skill in multiple dimensions,
 * providing extra separation within the same division band.
 */
export function computeSkillLevelWeight(
  dimensionScores: Record<string, number>
): number {
  const MAX_WEIGHT = 25;
  const MAX_LEVEL_SUM = (5 - 1) * SKILL_DIMENSIONS.length; // 24

  let levelSum = 0;
  for (const dim of SKILL_DIMENSIONS) {
    const level = getSkillLevelForScore(dim, dimensionScores[dim] ?? 0).level;
    levelSum += level - 1; // 0 at L1, 4 at L5
  }

  return Math.round((levelSum / MAX_LEVEL_SUM) * MAX_WEIGHT * 100) / 100;
}

/**
 * Get all level definitions for a dimension (for UI progression bars).
 */
export function getDimensionLevels(dimension: SkillDimension): SkillLevelDef[] {
  return DIMENSION_LEVEL_DEFS[dimension];
}

// ---------------------------------------------------------------------------
// Re-export raw definitions for testing / API use
// ---------------------------------------------------------------------------
export { DIMENSION_LEVEL_DEFS };
