export { calculateStreak, getStreakMessage } from "./streaks";
export type { StreakData } from "./streaks";

export {
  checkAchievements,
  getNewlyUnlocked,
  getTotalAchievementCount,
  TIER_ORDER,
  TIER_COLORS,
  TIER_BG,
  TIER_BORDER,
} from "./achievements";
export type { Achievement, AchievementTier, UserStats } from "./achievements";

export { getWeeklyChallenges } from "./challenges";
export type { Challenge } from "./challenges";

export { xpForScore, calculateLevel, estimateTotalXp } from "./levels";
export type { LevelData } from "./levels";

export { getActiveGoals, getAllGoals, checkGoalCompletion } from "./goals";
export type { Goal, GoalType } from "./goals";
