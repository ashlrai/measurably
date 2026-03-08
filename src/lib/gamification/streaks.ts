import type { DailyMetric } from "@/lib/mock-data";

export interface StreakData {
  currentStreak: number;
  longestStreak: number;
  lastActiveDate: string;
  isAtRisk: boolean;
  streakFreezes: number;
}

/** Minimum scored prompts in a day to count toward a streak */
const MIN_PROMPTS_FOR_STREAK = 5;

/**
 * Calculate streak data from an array of daily metrics sorted by date ascending.
 * A "qualifying" day is one with at least MIN_PROMPTS_FOR_STREAK prompts.
 */
export function calculateStreak(dailyMetrics: DailyMetric[]): StreakData {
  if (dailyMetrics.length === 0) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      lastActiveDate: "",
      isAtRisk: true,
      streakFreezes: 0,
    };
  }

  // Build a set of qualifying dates (YYYY-MM-DD)
  const qualifyingDates = new Set<string>();
  for (const m of dailyMetrics) {
    if (m.promptCount >= MIN_PROMPTS_FOR_STREAK) {
      qualifyingDates.add(m.date);
    }
  }

  // Calculate longest streak across all dates
  let longestStreak = 0;
  let tempStreak = 0;
  const sortedDates = [...qualifyingDates].sort();

  for (let i = 0; i < sortedDates.length; i++) {
    if (i === 0) {
      tempStreak = 1;
    } else {
      const prev = new Date(sortedDates[i - 1]);
      const curr = new Date(sortedDates[i]);
      const diffDays = Math.round(
        (curr.getTime() - prev.getTime()) / (1000 * 60 * 60 * 24)
      );
      tempStreak = diffDays === 1 ? tempStreak + 1 : 1;
    }
    longestStreak = Math.max(longestStreak, tempStreak);
  }

  // Calculate current streak (counting backward from today)
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayStr = today.toISOString().split("T")[0];

  let currentStreak = 0;
  const checkDate = new Date(today);

  // If today is not yet qualifying, check from yesterday
  // but mark as "at risk"
  let isAtRisk = !qualifyingDates.has(todayStr);

  if (isAtRisk) {
    checkDate.setDate(checkDate.getDate() - 1);
  }

  while (true) {
    const dateStr = checkDate.toISOString().split("T")[0];
    if (qualifyingDates.has(dateStr)) {
      currentStreak++;
      checkDate.setDate(checkDate.getDate() - 1);
    } else {
      break;
    }
  }

  // Find last active date
  const lastActiveDate =
    sortedDates.length > 0 ? sortedDates[sortedDates.length - 1] : "";

  // Earn streak freezes: 1 per 7-day streak achieved
  const streakFreezes = Math.floor(longestStreak / 7);

  return {
    currentStreak,
    longestStreak,
    lastActiveDate,
    isAtRisk,
    streakFreezes,
  };
}

/**
 * Return a motivational message based on the current streak state.
 */
export function getStreakMessage(streak: StreakData): string {
  if (streak.currentStreak === 0) {
    return "Start your streak today! Score 5+ prompts to begin.";
  }
  if (streak.isAtRisk) {
    return `Your ${streak.currentStreak}-day streak is at risk! Score 5 prompts today to keep it alive.`;
  }
  if (streak.currentStreak >= 30) {
    return `Incredible! ${streak.currentStreak}-day streak. You're in the top tier of prompt engineers.`;
  }
  if (streak.currentStreak >= 7) {
    return `${streak.currentStreak}-day streak! You're building serious momentum.`;
  }
  if (streak.currentStreak >= 3) {
    return `${streak.currentStreak}-day streak! Keep the momentum going.`;
  }
  return `${streak.currentStreak}-day streak! Great start, keep it up.`;
}
