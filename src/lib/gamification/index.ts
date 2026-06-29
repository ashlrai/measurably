export { calculateStreak, getStreakMessage, getStreakReward, getStreakMilestones, getNextMilestone } from "./streaks";
export type { StreakData, StreakMilestone, StreakReward } from "./streaks";

export {
  checkAchievements,
  getNewlyUnlocked,
  getTotalAchievementCount,
  mergeWithDbRecords,
  findNewUnlocks,
  TIER_ORDER,
  TIER_COLORS,
  TIER_BG,
  TIER_BORDER,
} from "./achievements";
export type { Achievement, AchievementTier, AchievementRow, UserStats } from "./achievements";

export { getWeeklyChallenges, getTodayChallenge, getWeekChallenges, getChallengeById } from "./challenges";
export type { Challenge, DailyChallenge, ChallengeDifficulty, ChallengeDimension } from "./challenges";

export { xpForScore, calculateLevel, estimateTotalXp } from "./levels";
export type { LevelData } from "./levels";

export { getActiveGoals, getAllGoals, checkGoalCompletion, parseXpReward, calculateCompletedGoalXp } from "./goals";
export type { Goal, GoalType } from "./goals";

export { checkPersonalRecord, formatPRMessage, PR_DIMENSIONS } from "./personal-records";
export type { PRDimension, PRCheckResult } from "./personal-records";

export {
  computeSkillState,
  computeAllSkillStates,
  detectLevelUps,
  computeSkillLevelWeight,
  getDimensionLevels,
  getSkillLevelForScore,
  SKILL_DIMENSIONS,
  DIMENSION_LEVEL_DEFS,
} from "./skill-progression";
export type {
  SkillLevel,
  SkillRarity,
  SkillDimension,
  BadgeMetadata,
  SkillLevelDef,
  DimensionProgression,
  UserSkillState,
  LevelUpEvent,
} from "./skill-progression";
