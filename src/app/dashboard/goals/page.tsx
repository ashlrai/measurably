"use client";

import { useMemo } from "react";
import { Target, CalendarDays, Trophy, Sparkles } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoBanner } from "@/components/ui/demo-banner";
import { useDashboardOverview } from "@/hooks/use-dashboard-data";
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
  const { loading, isDemo } = useDashboardOverview();

  const stats: UserStats = useMemo(() => {
    // Always use mock stats for goals — the hook doesn't expose UserStats fields.
    // In a real scenario, goals would compute progress from daily_metrics data.
    return buildMockUserStats();
  }, []);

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
    <div className="space-y-8 pb-20 lg:pb-0 animate-fade-in">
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
    </div>
  );
}
