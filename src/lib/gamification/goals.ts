import type { UserStats } from "./achievements";

export type GoalType = "daily" | "weekly" | "milestone";

export interface Goal {
  id: string;
  type: GoalType;
  title: string;
  description: string;
  target: number;
  current: number;
  unit: string;
  deadline?: string;
  reward: string;
}

interface GoalDef {
  id: string;
  type: GoalType;
  title: string;
  description: string;
  target: number;
  unit: string;
  reward: string;
  /** Compute current progress from user stats */
  computeCurrent: (stats: UserStats) => number;
  /** Whether this goal is relevant to the user right now */
  isActive: (stats: UserStats) => boolean;
}

// ---------------------------------------------------------------------------
// Goal definitions
// ---------------------------------------------------------------------------

const DAILY_GOALS: GoalDef[] = [
  {
    id: "daily_score_3",
    type: "daily",
    title: "Score 3 prompts today",
    description: "Submit and score at least 3 prompts in a single day.",
    target: 3,
    unit: "prompts",
    reward: "+5 XP",
    computeCurrent: (s) => Math.min(3, s.dailyPromptCount),
    isActive: () => true,
  },
  {
    id: "daily_aes_70",
    type: "daily",
    title: "Achieve AES 70+ on a prompt",
    description: "Score at least one prompt with an AES of 70 or higher today.",
    target: 70,
    unit: "AES",
    reward: "+5 XP",
    computeCurrent: (s) => Math.min(s.todayHighScore, 70),
    isActive: (s) => s.highestPes < 80, // still challenging
  },
  {
    id: "daily_tools_2",
    type: "daily",
    title: "Use 2 different AI tools",
    description: "Score prompts from at least 2 different AI tools today.",
    target: 2,
    unit: "tools",
    reward: "+5 XP",
    computeCurrent: (s) => Math.min(2, s.toolsUsed.length),
    isActive: () => true,
  },
];

const WEEKLY_GOALS: GoalDef[] = [
  {
    id: "weekly_avg_65",
    type: "weekly",
    title: "Average AES above 65",
    description: "Maintain a weekly average AES score above 65 across all prompts.",
    target: 65,
    unit: "AES",
    reward: "+15 XP",
    computeCurrent: (s) => Math.min(65, s.weeklyAvgAes),
    isActive: (s) => s.currentPes < 75,
  },
  {
    id: "weekly_prompts_20",
    type: "weekly",
    title: "Score 20 prompts",
    description: "Score 20 total prompts within the current week.",
    target: 20,
    unit: "prompts",
    reward: "+15 XP",
    computeCurrent: (s) => Math.min(20, s.weeklyPromptCount),
    isActive: () => true,
  },
  {
    id: "weekly_improve_weakest",
    type: "weekly",
    title: "Improve weakest dimension by 5 points",
    description: "Raise your lowest-scoring dimension by at least 5 points this week.",
    target: 5,
    unit: "points",
    reward: "+15 XP",
    computeCurrent: (s) => Math.min(5, Math.max(0, Math.round(s.pesImprovement30d * 0.3))),
    isActive: () => true,
  },
];

const MILESTONE_GOALS: GoalDef[] = [
  {
    id: "milestone_aes_80",
    type: "milestone",
    title: "Hit AES 80 for the first time",
    description: "Achieve an AES score of 80 or higher on any single prompt.",
    target: 80,
    unit: "AES",
    reward: "+10 XP",
    computeCurrent: (s) => Math.min(80, s.highestPes),
    isActive: (s) => s.highestPes < 80,
  },
  {
    id: "milestone_streak_7",
    type: "milestone",
    title: "7-day streak",
    description: "Maintain an active scoring streak for 7 consecutive days.",
    target: 7,
    unit: "days",
    reward: "+20 XP",
    computeCurrent: (s) => Math.min(7, s.longestStreak),
    isActive: (s) => s.longestStreak < 7,
  },
  {
    id: "milestone_prompts_100",
    type: "milestone",
    title: "Score 100 prompts total",
    description: "Reach a lifetime total of 100 scored prompts.",
    target: 100,
    unit: "prompts",
    reward: "+10 XP",
    computeCurrent: (s) => Math.min(100, s.totalPrompts),
    isActive: (s) => s.totalPrompts < 100,
  },
  {
    id: "milestone_all_tools",
    type: "milestone",
    title: "Try all supported tools",
    description: "Score at least one prompt from every supported AI tool.",
    target: 9,
    unit: "tools",
    reward: "+10 XP",
    computeCurrent: (s) => Math.min(9, s.toolsUsed.length),
    isActive: (s) => s.toolsUsed.length < 9,
  },
];

const ALL_GOALS: GoalDef[] = [...DAILY_GOALS, ...WEEKLY_GOALS, ...MILESTONE_GOALS];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** End-of-day deadline (today 23:59:59) */
function getDailyDeadline(): string {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d.toISOString();
}

/** End-of-week deadline (Sunday 23:59:59) */
function getWeeklyDeadline(): string {
  const now = new Date();
  const dayOfWeek = now.getDay(); // 0 = Sun
  const daysUntilSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;
  const sunday = new Date(now);
  sunday.setDate(sunday.getDate() + daysUntilSunday);
  sunday.setHours(23, 59, 59, 999);
  return sunday.toISOString();
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Build Goal objects from definitions, optionally filtering by isActive. */
function buildGoals(userData: UserStats, activeOnly: boolean): Goal[] {
  const defs = activeOnly
    ? ALL_GOALS.filter((def) => def.isActive(userData))
    : ALL_GOALS;

  return defs.map((def) => {
    const current = def.computeCurrent(userData);
    const deadline =
      def.type === "daily" ? getDailyDeadline() :
      def.type === "weekly" ? getWeeklyDeadline() :
      undefined;

    return {
      id: def.id,
      type: def.type,
      title: def.title,
      description: def.description,
      target: def.target,
      current: Math.min(current, def.target),
      unit: def.unit,
      deadline,
      reward: def.reward,
    };
  });
}

/**
 * Return currently active goals for a user. Filters out goals the user
 * has already surpassed and attaches deadline + current progress.
 */
export function getActiveGoals(userData: UserStats): Goal[] {
  return buildGoals(userData, true);
}

/**
 * Check whether a goal has been completed (current >= target).
 */
export function checkGoalCompletion(goal: Goal): boolean {
  return goal.current >= goal.target;
}

/**
 * Return every defined goal with progress filled in (for display/mock use).
 */
export function getAllGoals(userData: UserStats): Goal[] {
  return buildGoals(userData, false);
}

/**
 * Parse an XP reward string like "+5 XP" into a numeric value.
 */
export function parseXpReward(reward: string): number {
  const match = reward.match(/\+(\d+)\s*XP/i);
  return match ? parseInt(match[1], 10) : 0;
}

/**
 * Calculate total bonus XP earned from completed goals.
 */
export function calculateCompletedGoalXp(userData: UserStats): number {
  const goals = buildGoals(userData, false);
  let totalXp = 0;
  for (const goal of goals) {
    if (goal.current >= goal.target) {
      totalXp += parseXpReward(goal.reward);
    }
  }
  return totalXp;
}
