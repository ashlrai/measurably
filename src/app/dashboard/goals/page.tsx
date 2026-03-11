"use client";

import { useMemo } from "react";
import { Target, CalendarDays, Trophy, Sparkles } from "lucide-react";
import { FadeIn } from "@/components/ui/fade-in";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoBanner } from "@/components/ui/demo-banner";
import {
  useDashboardOverview,
  useAnalytics,
} from "@/hooks/use-dashboard-data";
import { useAuth } from "@/components/auth-provider";
import GoalCard from "@/components/goal-card";
import { getAllGoals } from "@/lib/gamification/goals";
import type { UserStats } from "@/lib/gamification";
import {
  dailyMetrics as mockDailyMetrics,
  dimensionScores as mockDimensionScores,
} from "@/lib/mock-data";

function buildMockUserStats(): UserStats {
  const totalPrompts = mockDailyMetrics.reduce(
    (sum, d) => sum + d.promptCount,
    0
  );
  const pesValues = mockDailyMetrics.map((d) => d.avgPes);
  const highestPes = Math.max(...pesValues);
  const first7Avg = pesValues.slice(0, 7).reduce((a, b) => a + b, 0) / 7;
  const last7Avg = pesValues.slice(-7).reduce((a, b) => a + b, 0) / 7;

  return {
    currentStreak: 5,
    longestStreak: 12,
    totalPrompts,
    currentPes: pesValues[pesValues.length - 1],
    highestPes,
    dimensionScores: mockDimensionScores,
    pesImprovement30d: Math.round(last7Avg - first7Avg),
    pesImprovementTotal: Math.round(last7Avg - first7Avg),
    toolsUsed: ["chatgpt", "claude"],
    hasPerfect100: false,
    personalRecords: [],
    suggestionAcceptanceRate: 0,
    totalSuggestionsAccepted: 0,
    leaderboardRank: null,
    leaderboardPercentile: null,
  };
}

/**
 * Compute the current streak (consecutive days with data ending at the most
 * recent day) and the longest streak from daily metrics sorted by date.
 */
function computeStreaks(metrics: { date: string; promptCount: number }[]): {
  currentStreak: number;
  longestStreak: number;
} {
  if (metrics.length === 0) return { currentStreak: 0, longestStreak: 0 };

  // Build a Set of date strings that have at least 1 prompt
  const activeDates = new Set(
    metrics.filter((m) => m.promptCount > 0).map((m) => m.date)
  );

  if (activeDates.size === 0) return { currentStreak: 0, longestStreak: 0 };

  // Sort dates ascending
  const sortedDates = Array.from(activeDates).sort();

  // Calculate longest streak
  let longest = 1;
  let current = 1;
  for (let i = 1; i < sortedDates.length; i++) {
    const prev = new Date(sortedDates[i - 1]);
    const curr = new Date(sortedDates[i]);
    const diffDays = Math.round(
      (curr.getTime() - prev.getTime()) / (1000 * 60 * 60 * 24)
    );
    if (diffDays === 1) {
      current++;
      longest = Math.max(longest, current);
    } else {
      current = 1;
    }
  }
  longest = Math.max(longest, current);

  // Calculate current streak — count backwards from the most recent active date
  // (allow today or yesterday as the anchor so the streak isn't broken mid-day)
  const todayStr = new Date().toISOString().split("T")[0];
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterdayStr = yesterdayDate.toISOString().split("T")[0];

  const lastActive = sortedDates[sortedDates.length - 1];
  if (lastActive !== todayStr && lastActive !== yesterdayStr) {
    // Streak is broken
    return { currentStreak: 0, longestStreak: longest };
  }

  let streakCount = 1;
  let checkDate = new Date(lastActive);
  for (;;) {
    checkDate.setDate(checkDate.getDate() - 1);
    const checkStr = checkDate.toISOString().split("T")[0];
    if (activeDates.has(checkStr)) {
      streakCount++;
    } else {
      break;
    }
  }

  return { currentStreak: streakCount, longestStreak: longest };
}

/**
 * Build a real UserStats object from dashboard hook data.
 */
function buildRealUserStats(
  overview: {
    todayMetrics: { pesScore: number; totalPrompts: number };
    dimensionScores: {
      specificity: number;
      contextEngineering: number;
      taskDecomposition: number;
      iterationQuality: number;
      tokenEfficiency: number;
      outputSpecification: number;
    };
    trendData: { date: string; value: number }[];
  },
  analytics: {
    dailyMetrics: { date: string; avgPes: number; promptCount: number }[];
    toolComparison: Record<
      string,
      { avgPes: number; totalPrompts: number; avgTokens: number }
    >;
  }
): UserStats {
  const dailyMetrics = analytics.dailyMetrics;

  // Total prompts across all available daily metrics
  const totalPrompts = dailyMetrics.reduce(
    (sum, d) => sum + d.promptCount,
    0
  );

  // Current AES from today's overview
  const currentPes = overview.todayMetrics.pesScore || 0;

  // Highest AES from trend data
  const allAesValues = overview.trendData.map((d) => d.value);
  const highestPes =
    allAesValues.length > 0 ? Math.max(...allAesValues) : currentPes;

  // AES improvement: compare first 7 days vs last 7 days
  const pesValues = dailyMetrics.map((d) => d.avgPes);
  const first7 = pesValues.slice(0, 7);
  const last7 = pesValues.slice(-7);
  const first7Avg =
    first7.length > 0 ? first7.reduce((a, b) => a + b, 0) / first7.length : 0;
  const last7Avg =
    last7.length > 0 ? last7.reduce((a, b) => a + b, 0) / last7.length : 0;
  const pesImprovement = Math.round(last7Avg - first7Avg);

  // Tools used — extract from toolComparison keys (tools with > 0 prompts)
  const toolsUsed = Object.entries(analytics.toolComparison)
    .filter(([, stats]) => stats.totalPrompts > 0)
    .map(([tool]) => tool);

  // Streaks from daily metrics
  const { currentStreak, longestStreak } = computeStreaks(dailyMetrics);

  // Check for perfect 100
  const hasPerfect100 = highestPes >= 100;

  return {
    currentStreak,
    longestStreak,
    totalPrompts,
    currentPes,
    highestPes,
    dimensionScores: overview.dimensionScores,
    pesImprovement30d: pesImprovement,
    pesImprovementTotal: pesImprovement,
    toolsUsed,
    hasPerfect100,
    personalRecords: [],
    suggestionAcceptanceRate: 0,
    totalSuggestionsAccepted: 0,
    leaderboardRank: null,
    leaderboardPercentile: null,
  };
}

const TYPE_ICONS = {
  daily: Target,
  weekly: CalendarDays,
  milestone: Trophy,
};

const TYPE_LABELS = {
  daily: "Daily Goals",
  weekly: "Weekly Goals",
  milestone: "Milestone Goals",
};

const TYPE_DESCRIPTIONS = {
  daily: "Reset every day at midnight — stay consistent!",
  weekly: "Complete before Sunday — build lasting habits.",
  milestone: "One-time achievements — prove your mastery.",
};

export default function GoalsPage() {
  useAuth();
  const {
    data: overviewData,
    loading: overviewLoading,
    isDemo: overviewIsDemo,
  } = useDashboardOverview();
  const {
    data: analyticsData,
    loading: analyticsLoading,
    isDemo: analyticsIsDemo,
  } = useAnalytics();

  const loading = overviewLoading || analyticsLoading;
  const isDemo = overviewIsDemo && analyticsIsDemo;

  const stats: UserStats = useMemo(() => {
    // Use mock stats when in demo mode (no real data exists)
    if (isDemo) {
      return buildMockUserStats();
    }

    // Build real UserStats from hook data
    return buildRealUserStats(
      {
        todayMetrics: overviewData.todayMetrics,
        dimensionScores: overviewData.dimensionScores,
        trendData: overviewData.trendData,
      },
      {
        dailyMetrics: analyticsData.dailyMetrics,
        toolComparison: analyticsData.toolComparison,
      }
    );
  }, [isDemo, overviewData, analyticsData]);

  const goals = useMemo(() => getAllGoals(stats), [stats]);

  const dailyGoals = goals.filter((g) => g.type === "daily");
  const weeklyGoals = goals.filter((g) => g.type === "weekly");
  const milestoneGoals = goals.filter((g) => g.type === "milestone");

  const completedCount = goals.filter((g) => g.current >= g.target).length;
  const totalCount = goals.length;
  const overallProgress = Math.round((completedCount / totalCount) * 100);

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-48" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-48 rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <FadeIn className="space-y-8 pb-20 lg:pb-0">
      {isDemo && <DemoBanner />}

      {/* Page header */}
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[var(--foreground)] flex items-center gap-2">
            <Sparkles className="h-6 w-6 text-[var(--primary)]" />
            Goals
          </h1>
          <p className="text-sm text-[var(--muted-foreground)] mt-1">
            Track your progress and unlock rewards
          </p>
        </div>

        {/* Overall progress pill */}
        <div className="glass-card rounded-xl px-5 py-3 border border-[var(--border)]">
          <div className="text-xs text-[var(--muted-foreground)] mb-1">
            Overall Progress
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xl font-bold text-[var(--foreground)]">
              {completedCount}/{totalCount}
            </span>
            <div className="w-24 h-2 rounded-full bg-[var(--secondary)] overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-teal-500 to-cyan-500 transition-all duration-700"
                style={{ width: `${overallProgress}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Goal sections */}
      {([
        { key: "daily" as const, goals: dailyGoals },
        { key: "weekly" as const, goals: weeklyGoals },
        { key: "milestone" as const, goals: milestoneGoals },
      ]).map(({ key, goals: sectionGoals }) => {
        const Icon = TYPE_ICONS[key];
        const sectionCompleted = sectionGoals.filter(
          (g) => g.current >= g.target
        ).length;

        return (
          <section key={key} className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Icon className="h-5 w-5 text-[var(--primary)]" />
                <h2 className="text-lg font-semibold text-[var(--foreground)]">
                  {TYPE_LABELS[key]}
                </h2>
                <span className="text-xs text-[var(--muted-foreground)] ml-1">
                  {TYPE_DESCRIPTIONS[key]}
                </span>
              </div>
              <span className="text-xs text-[var(--muted-foreground)]">
                {sectionCompleted}/{sectionGoals.length} complete
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {sectionGoals.map((goal) => (
                <GoalCard key={goal.id} goal={goal} />
              ))}
            </div>
          </section>
        );
      })}
    </FadeIn>
  );
}
