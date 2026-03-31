export interface LevelData {
  level: number;
  title: string;
  xp: number;
  xpToNext: number;
  totalXp: number;
}

const LEVEL_THRESHOLDS = [
  0,     // Level 1
  100,   // Level 2
  300,   // Level 3
  600,   // Level 4
  1000,  // Level 5
  1500,  // Level 6
  2500,  // Level 7
  4000,  // Level 8
  6000,  // Level 9
  10000, // Level 10
];

const LEVEL_TITLES = [
  "Novice Prompter",
  "Apprentice",
  "Journeyman",
  "Adept",
  "Expert",
  "Master",
  "Grandmaster",
  "Prompt Architect",
  "AI Whisperer",
  "Prompt Legend",
];

/**
 * Calculate XP earned for a single scored prompt.
 *
 * Base: 5 XP per prompt
 * Bonus: AES / 10 extra XP (an AES 80 prompt earns 5 + 8 = 13 XP)
 * Streak multiplier: 1.5x if streak > 7 days
 */
export function xpForScore(pes: number, streakDays: number = 0): number {
  const base = 5;
  const bonus = Math.floor(pes / 10);
  const raw = base + bonus;
  const multiplier = streakDays > 7 ? 1.5 : 1;
  return Math.round(raw * multiplier);
}

/**
 * Determine level, title, and progress from total XP accumulated.
 */
export function calculateLevel(totalXp: number): LevelData {
  let level = 1;
  for (let i = LEVEL_THRESHOLDS.length - 1; i >= 0; i--) {
    if (totalXp >= LEVEL_THRESHOLDS[i]) {
      level = i + 1;
      break;
    }
  }

  const currentThreshold = LEVEL_THRESHOLDS[level - 1];
  const nextThreshold =
    level < LEVEL_THRESHOLDS.length
      ? LEVEL_THRESHOLDS[level]
      : LEVEL_THRESHOLDS[LEVEL_THRESHOLDS.length - 1] * 2; // Beyond max: double

  const xpInLevel = totalXp - currentThreshold;
  const xpNeeded = nextThreshold - currentThreshold;

  return {
    level,
    title: LEVEL_TITLES[level - 1] ?? "Prompt Legend",
    xp: xpInLevel,
    xpToNext: xpNeeded,
    totalXp,
  };
}

/**
 * Estimate total XP from historical daily metrics.
 * Each prompt earns XP based on the day's average AES.
 * Optionally includes bonus XP from completed goals.
 */
export function estimateTotalXp(
  dailyMetrics: { avgPes: number; promptCount: number }[],
  currentStreak: number = 0,
  completedGoalXp: number = 0
): number {
  let total = 0;
  for (const day of dailyMetrics) {
    // Use the day's average AES for all prompts that day
    const perPrompt = xpForScore(day.avgPes, currentStreak);
    total += perPrompt * day.promptCount;
  }
  return total + completedGoalXp;
}
