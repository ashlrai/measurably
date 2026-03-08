import type { UserStats } from "./achievements";

export interface Challenge {
  id: string;
  name: string;
  description: string;
  type: "score" | "volume" | "dimension" | "streak" | "improvement";
  target: number;
  current: number;
  deadline: string;
  reward: string;
}

interface ChallengeDef {
  id: string;
  name: string;
  description: string;
  type: Challenge["type"];
  /** Compute target and current from user stats */
  compute: (stats: UserStats) => { target: number; current: number };
  reward: string;
}

/**
 * Pool of possible weekly challenges. A subset is selected each week
 * based on the user's current level and stats to keep things achievable
 * but not trivial.
 */
const CHALLENGE_POOL: ChallengeDef[] = [
  {
    id: "weekly_score_above_60",
    name: "Quality Week",
    description: "Score 20 prompts above PES 60 this week",
    type: "score",
    compute: (s) => ({
      target: 20,
      // Approximate: current prompts scaled by the ratio above 60
      current: s.currentPes >= 60 ? Math.min(20, Math.round(s.totalPrompts * 0.3)) : 0,
    }),
    reward: "Quality Badge",
  },
  {
    id: "weekly_streak_5",
    name: "Consistent Contributor",
    description: "Maintain a 5-day streak this week",
    type: "streak",
    compute: (s) => ({
      target: 5,
      current: Math.min(5, s.currentStreak),
    }),
    reward: "Streak Freeze",
  },
  {
    id: "weekly_prompts_50",
    name: "Volume Challenge",
    description: "Score 50 prompts this week",
    type: "volume",
    compute: (s) => ({
      target: 50,
      // Approximate current week prompts as a fraction of total
      current: Math.min(50, Math.round(s.totalPrompts * 0.08)),
    }),
    reward: "+25 Bonus XP",
  },
  {
    id: "weekly_improve_specificity",
    name: "Precision Focus",
    description: "Improve your Specificity score by 5 points",
    type: "dimension",
    compute: (s) => ({
      target: 5,
      current: Math.min(5, Math.max(0, Math.round(s.pesImprovement30d * 0.4))),
    }),
    reward: "Sharp Shooter Progress",
  },
  {
    id: "weekly_improve_output",
    name: "Output Mastery",
    description: "Improve your Output Specification score by 5 points",
    type: "dimension",
    compute: (s) => ({
      target: 5,
      current: Math.min(5, Math.max(0, Math.round(s.pesImprovement30d * 0.3))),
    }),
    reward: "Format Expert Progress",
  },
  {
    id: "weekly_daily_prompt",
    name: "Daily Commitment",
    description: "Score at least one prompt every day this week",
    type: "streak",
    compute: (s) => ({
      target: 7,
      current: Math.min(7, s.currentStreak),
    }),
    reward: "Streak Freeze",
  },
  {
    id: "weekly_pes_above_70",
    name: "High Standards",
    description: "Score 10 prompts with PES above 70",
    type: "score",
    compute: (s) => ({
      target: 10,
      current: s.currentPes >= 70 ? Math.min(10, Math.round(s.totalPrompts * 0.15)) : 0,
    }),
    reward: "+50 Bonus XP",
  },
  {
    id: "weekly_all_dims_above_50",
    name: "Balance Check",
    description: "Get all 6 dimensions above 50 this week",
    type: "dimension",
    compute: (s) => {
      const dims = Object.values(s.dimensionScores);
      return {
        target: 6,
        current: dims.filter((d) => d >= 50).length,
      };
    },
    reward: "Well Rounded Progress",
  },
];

/**
 * Get the end-of-week deadline (Sunday 23:59:59) for the current week.
 */
function getWeekDeadline(): string {
  const now = new Date();
  const dayOfWeek = now.getDay(); // 0=Sun
  const daysUntilSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;
  const sunday = new Date(now);
  sunday.setDate(sunday.getDate() + daysUntilSunday);
  sunday.setHours(23, 59, 59, 999);
  return sunday.toISOString();
}

/**
 * Deterministically select 3 challenges for the current week.
 * Uses the ISO week number as a seed so every user gets the same
 * rotation, but the set changes each Monday.
 */
function getWeekSeed(): number {
  const now = new Date();
  const start = new Date(now.getFullYear(), 0, 1);
  const diff = now.getTime() - start.getTime();
  const oneWeek = 7 * 24 * 60 * 60 * 1000;
  return Math.floor(diff / oneWeek);
}

/**
 * Generate this week's challenges tailored to user stats.
 * Returns 3 challenges from the pool, rotated weekly.
 */
export function getWeeklyChallenges(userStats: UserStats): Challenge[] {
  const seed = getWeekSeed();
  const deadline = getWeekDeadline();
  const count = 3;

  // Select challenges by rotating through the pool
  const selected: Challenge[] = [];
  for (let i = 0; i < count; i++) {
    const idx = (seed + i) % CHALLENGE_POOL.length;
    const def = CHALLENGE_POOL[idx];
    const { target, current } = def.compute(userStats);
    selected.push({
      id: def.id,
      name: def.name,
      description: def.description,
      type: def.type,
      target,
      current: Math.min(current, target),
      deadline,
      reward: def.reward,
    });
  }

  return selected;
}
