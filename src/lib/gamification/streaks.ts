import type { DailyMetric } from "@/lib/mock-data";

export interface StreakData {
  currentStreak: number;
  longestStreak: number;
  lastActiveDate: string;
  isAtRisk: boolean;
  streakFreezes: number;
  streakFreezesUsed: number;
  streakFreezesAvailable: number;
  streakHistory: { date: string; promptCount: number; avgScore: number }[];
}

export interface StreakMilestone {
  days: number;
  name: string;
  description: string;
  badge: string;
}

export interface StreakReward {
  multiplier: number;
  badge: string;
  description: string;
}

/** Minimum scored prompts in a day to count toward a streak */
const MIN_PROMPTS_FOR_STREAK = 1;

/** Get a YYYY-MM-DD date string, offset by daysBack, in the given timezone */
function getDateStr(daysBack: number, timezone?: string): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysBack);
  if (timezone) {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        year: 'numeric', month: '2-digit', day: '2-digit',
        timeZone: timezone
      }).format(d);
    } catch { /* fall through */ }
  }
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString().split("T")[0];
}

// ---------------------------------------------------------------------------
// Streak Milestones
// ---------------------------------------------------------------------------

const STREAK_MILESTONES: StreakMilestone[] = [
  { days: 3, name: "Warming Up", description: "3-day streak achieved", badge: "Ember" },
  { days: 7, name: "On Fire", description: "7-day streak — you're blazing", badge: "Flame" },
  { days: 14, name: "Unstoppable", description: "14 consecutive days of prompting", badge: "Inferno" },
  { days: 30, name: "Legendary", description: "A full month of daily practice", badge: "Blaze" },
  { days: 60, name: "Transcendent", description: "60 days — mastery in motion", badge: "Supernova" },
  { days: 100, name: "AI Sage", description: "100-day streak — you are the benchmark", badge: "Phoenix" },
];

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Calculate streak data from an array of daily metrics sorted by date ascending.
 * A "qualifying" day is one with at least MIN_PROMPTS_FOR_STREAK prompts.
 */
export function calculateStreak(
  dailyMetrics: DailyMetric[],
  streakFreezesUsed: number = 0,
  userTimezone?: string
): StreakData {
  if (dailyMetrics.length === 0) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      lastActiveDate: "",
      isAtRisk: true,
      streakFreezes: 0,
      streakFreezesUsed,
      streakFreezesAvailable: 0,
      streakHistory: [],
    };
  }

  // Build qualifying dates set and history
  const qualifyingDates = new Set<string>();
  const historyMap = new Map<string, { promptCount: number; avgScore: number }>();

  for (const m of dailyMetrics) {
    if (m.promptCount >= MIN_PROMPTS_FOR_STREAK) {
      qualifyingDates.add(m.date);
      historyMap.set(m.date, { promptCount: m.promptCount, avgScore: m.avgPes });
    }
  }

  // Calculate longest streak across all dates
  let longestStreak = 0;
  let tempStreak = 0;
  const sortedDates = [...qualifyingDates].sort();

  if (sortedDates.length === 0) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      lastActiveDate: "",
      isAtRisk: true,
      streakFreezes: 0,
      streakFreezesUsed,
      streakFreezesAvailable: 0,
      streakHistory: [],
    };
  }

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

  // Calculate current streak (counting backward from today, timezone-aware)
  const todayStr = getDateStr(0, userTimezone);

  let currentStreak = 0;

  // If today is not yet qualifying, check from yesterday but mark as "at risk"
  const isAtRisk = !qualifyingDates.has(todayStr);

  let daysBack = isAtRisk ? 1 : 0;

  while (true) {
    const dateStr = getDateStr(daysBack, userTimezone);
    if (qualifyingDates.has(dateStr)) {
      currentStreak++;
      daysBack++;
    } else {
      break;
    }
  }

  // Find last active date
  const lastActiveDate =
    sortedDates.length > 0 ? sortedDates[sortedDates.length - 1] : "";

  // Earn streak freezes: 1 per 7-day streak achieved
  const streakFreezes = Math.floor(longestStreak / 7);
  const streakFreezesAvailable = Math.max(0, streakFreezes - streakFreezesUsed);

  // Build streak history from the last 30 days (timezone-aware)
  const streakHistory: StreakData["streakHistory"] = [];
  for (let i = 29; i >= 0; i--) {
    const dateStr = getDateStr(i, userTimezone);
    const entry = historyMap.get(dateStr);
    streakHistory.push({
      date: dateStr,
      promptCount: entry?.promptCount ?? 0,
      avgScore: entry?.avgScore ?? 0,
    });
  }

  return {
    currentStreak,
    longestStreak,
    lastActiveDate,
    isAtRisk,
    streakFreezes,
    streakFreezesUsed,
    streakFreezesAvailable,
    streakHistory,
  };
}

/**
 * Get the streak reward tier for a given number of streak days.
 * Rewards scale with streak length — longer streaks earn higher multipliers.
 */
export function getStreakReward(streakDays: number): StreakReward {
  if (streakDays >= 100) {
    return { multiplier: 3.0, badge: "Phoenix Crown", description: "3x XP multiplier on all prompts" };
  }
  if (streakDays >= 60) {
    return { multiplier: 2.5, badge: "Supernova Ring", description: "2.5x XP multiplier on all prompts" };
  }
  if (streakDays >= 30) {
    return { multiplier: 2.0, badge: "Blaze Shield", description: "2x XP multiplier on all prompts" };
  }
  if (streakDays >= 14) {
    return { multiplier: 1.75, badge: "Inferno Mark", description: "1.75x XP multiplier on all prompts" };
  }
  if (streakDays >= 7) {
    return { multiplier: 1.5, badge: "Flame Aura", description: "1.5x XP multiplier on all prompts" };
  }
  if (streakDays >= 3) {
    return { multiplier: 1.25, badge: "Ember Glow", description: "1.25x XP multiplier on all prompts" };
  }
  return { multiplier: 1.0, badge: "None", description: "Start a 3-day streak to earn XP multipliers" };
}

/**
 * Return all streak milestones with unlocked status based on current streak.
 */
export function getStreakMilestones(): StreakMilestone[] {
  return STREAK_MILESTONES;
}

/**
 * Get the next milestone the user hasn't reached yet.
 */
export function getNextMilestone(currentStreak: number): StreakMilestone | null {
  return STREAK_MILESTONES.find((m) => m.days > currentStreak) ?? null;
}

/**
 * Return a motivational message based on the current streak state.
 * Accounts for available streak freezes when at risk.
 */
export function getStreakMessage(streak: StreakData): string {
  if (streak.currentStreak === 0) {
    return "Start your streak today! Score a prompt to begin.";
  }
  if (streak.isAtRisk && streak.streakFreezesAvailable > 0) {
    return `Your ${streak.currentStreak}-day streak is at risk! Use a freeze or score a prompt to keep it alive.`;
  }
  if (streak.isAtRisk) {
    return `Your ${streak.currentStreak}-day streak is at risk! Score a prompt today to keep it alive.`;
  }
  if (streak.currentStreak >= 100) {
    return `AI Sage! ${streak.currentStreak}-day streak. You are the benchmark.`;
  }
  if (streak.currentStreak >= 60) {
    return `Transcendent! ${streak.currentStreak}-day streak. Mastery in motion.`;
  }
  if (streak.currentStreak >= 30) {
    return `Legendary! ${streak.currentStreak}-day streak. A full month of daily practice.`;
  }
  if (streak.currentStreak >= 14) {
    return `Unstoppable! ${streak.currentStreak}-day streak. Nothing can slow you down.`;
  }
  if (streak.currentStreak >= 7) {
    return `On Fire! ${streak.currentStreak}-day streak. You're building serious momentum.`;
  }
  if (streak.currentStreak >= 3) {
    return `Warming Up! ${streak.currentStreak}-day streak. Keep the momentum going.`;
  }
  return `${streak.currentStreak}-day streak! Great start, keep it up.`;
}
