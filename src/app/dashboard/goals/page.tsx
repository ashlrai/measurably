"use client";

import { useMemo, useEffect, useState } from "react";
import { Target, CalendarDays, Trophy, CheckCircle2, Gift, AlertTriangle } from "lucide-react";
import { FadeIn } from "@/components/ui/fade-in";
import { useDashboardOverview } from "@/hooks/use-dashboard-data";
import {
  calculateStreak,
} from "@/lib/gamification";
import { getAllGoals, checkGoalCompletion } from "@/lib/gamification/goals";
import type { Goal } from "@/lib/gamification/goals";
import type { UserStats } from "@/lib/gamification";
import { useAuth } from "@/components/auth-provider";
import { createBrowserClient } from "@/lib/supabase/client";
import {
  dailyMetrics as mockDailyMetrics,
  dimensionScores as mockDimensionScores,
} from "@/lib/mock-data";


/** Compute first-7 vs last-7 average delta from an array of scores */
function computeImprovement(values: number[]): number {
  if (values.length === 0) return 0;
  const len = values.length;
  const first7 = len >= 7
    ? values.slice(0, 7).reduce((a, b) => a + b, 0) / 7
    : values.reduce((a, b) => a + b, 0) / len;
  const last7 = len >= 7
    ? values.slice(-7).reduce((a, b) => a + b, 0) / 7
    : values.reduce((a, b) => a + b, 0) / len;
  return Math.round(last7 - first7);
}

/* ------------------------------------------------------------------ */
/*  Goal type visual config                                            */
/* ------------------------------------------------------------------ */

const TYPE_CONFIG: Record<
  Goal["type"],
  { icon: typeof Target; label: string; accent: string; bg: string; border: string; barFrom: string; barTo: string }
> = {
  daily: {
    icon: Target,
    label: "Daily",
    accent: "text-sky-400",
    bg: "bg-sky-500/15",
    border: "border-sky-500/30",
    barFrom: "from-sky-500",
    barTo: "to-cyan-400",
  },
  weekly: {
    icon: CalendarDays,
    label: "Weekly",
    accent: "text-teal-400",
    bg: "bg-teal-500/15",
    border: "border-teal-500/30",
    barFrom: "from-teal-500",
    barTo: "to-cyan-500",
  },
  milestone: {
    icon: Trophy,
    label: "Milestone",
    accent: "text-amber-400",
    bg: "bg-amber-500/15",
    border: "border-amber-500/30",
    barFrom: "from-amber-500",
    barTo: "to-orange-400",
  },
};

/* ------------------------------------------------------------------ */
/*  Goal Card (inline)                                                 */
/* ------------------------------------------------------------------ */

function GoalCard({ goal }: { goal: Goal }) {
  const completed = checkGoalCompletion(goal);
  const progress = goal.target > 0 ? Math.round((goal.current / goal.target) * 100) : 0;
  const config = TYPE_CONFIG[goal.type];
  const Icon = config.icon;
  const isOverdue = !completed && goal.deadline && new Date(goal.deadline) < new Date();

  return (
    <div
      className={`glass-card rounded-xl p-5 border shadow-xl shadow-teal-500/5 transition-all duration-300 relative overflow-hidden ${
        completed
          ? "border-emerald-500/40 ring-1 ring-emerald-500/20"
          : isOverdue
          ? "border-red-500/30 ring-1 ring-red-500/30"
          : "border-[var(--border)] hover:border-[var(--border)]/80"
      }`}
    >
      {/* Overdue background tint */}
      {isOverdue && (
        <div className="absolute inset-0 bg-red-500/5 pointer-events-none" />
      )}

      {/* Completion shimmer */}
      {completed && (
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute inset-0 bg-gradient-to-r from-emerald-500/0 via-emerald-500/10 to-emerald-500/0 animate-pulse" />
        </div>
      )}

      {/* Header: type badge + completion */}
      <div className="flex items-center justify-between mb-3 relative z-10">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${config.bg} ${config.accent} ${config.border} border`}
        >
          <Icon className="w-3.5 h-3.5" />
          {config.label}
        </span>

        {completed && (
          <span className="inline-flex items-center gap-1 text-emerald-400 text-xs font-semibold">
            <CheckCircle2 className="w-4 h-4" />
            Done
          </span>
        )}
      </div>

      {/* Title + description */}
      <h3
        className={`text-sm font-semibold mb-1 relative z-10 ${
          completed ? "text-emerald-400" : "text-[var(--foreground)]"
        }`}
      >
        {goal.title}
      </h3>
      <p className="text-xs text-[var(--muted-foreground)] mb-4 relative z-10 leading-relaxed">
        {goal.description}
      </p>

      {/* Progress bar */}
      <div className="relative z-10 mb-3">
        <div className="flex items-center justify-between text-xs mb-1.5">
          <span className="text-[var(--muted-foreground)]">
            {goal.current} / {goal.target} {goal.unit}
          </span>
          <span className={`font-semibold ${completed ? "text-emerald-400" : "text-[var(--foreground)]"}`}>
            {progress}%
          </span>
        </div>
        <div className="h-2 rounded-full bg-[var(--secondary)] overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-700 ${
              completed
                ? "bg-gradient-to-r from-emerald-500 to-emerald-400"
                : isOverdue
                ? "bg-gradient-to-r from-red-500 to-amber-500 opacity-70"
                : `bg-gradient-to-r ${config.barFrom} ${config.barTo}`
            }`}
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>

      {/* Footer: reward + deadline */}
      <div className="flex items-center justify-between relative z-10">
        {goal.reward && (
          <span className={`inline-flex items-center gap-1 text-xs font-medium ${
            completed ? "text-emerald-400" : "text-amber-400/80"
          }`}>
            <Gift className="w-3.5 h-3.5" />
            {completed ? `${goal.reward} earned!` : goal.reward}
          </span>
        )}
        {goal.deadline && !completed && (
          <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium inline-flex items-center gap-1 ${
            isOverdue
              ? "text-red-400 bg-red-500/10"
              : "text-[var(--muted-foreground)] bg-[var(--secondary)]"
          }`}>
            {isOverdue && <AlertTriangle className="w-3 h-3" />}
            {formatDeadline(goal.deadline)}
          </span>
        )}
      </div>
    </div>
  );
}

function formatDeadline(iso: string): string {
  const deadline = new Date(iso);
  const now = new Date();
  const diffMs = deadline.getTime() - now.getTime();
  if (diffMs < 0) return "Overdue";
  if (diffMs < 60 * 60 * 1000) return "Due today";
  if (diffMs < 24 * 60 * 60 * 1000) {
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    return `${diffHours}h left`;
  }
  const diffDays = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
  return `${diffDays}d left`;
}

/* ------------------------------------------------------------------ */
/*  Section header                                                     */
/* ------------------------------------------------------------------ */

function GoalSection({
  icon: Icon,
  label,
  accent,
  goals,
  completedCount,
}: {
  icon: typeof Target;
  label: string;
  accent: string;
  goals: Goal[];
  completedCount: number;
}) {
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-sm font-semibold text-[var(--foreground)] flex items-center gap-2">
          <Icon className={`h-4 w-4 ${accent}`} />
          {label} Goals
        </h2>
        <span className="text-xs text-[var(--muted-foreground)]">
          {completedCount}/{goals.length} completed
        </span>
      </div>
      {goals.length === 0 ? (
        <div className="glass-card gradient-border-card rounded-xl p-8 text-center">
          <p className="text-sm text-[var(--muted-foreground)]">
            All {label.toLowerCase()} goals completed! Check back later for new goals.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {goals.map((goal) => (
            <GoalCard key={goal.id} goal={goal} />
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Summary stats bar                                                  */
/* ------------------------------------------------------------------ */

function GoalsSummary({ goals }: { goals: Goal[] }) {
  const total = goals.length;
  const completed = goals.filter((g) => checkGoalCompletion(g)).length;
  const inProgress = total - completed;
  const overallProgress = total > 0 ? Math.round((completed / total) * 100) : 0;

  return (
    <div className="glass-card gradient-border-card rounded-xl overflow-hidden">
      <div className="h-1 bg-gradient-to-r from-[var(--primary)] via-[var(--primary)]/50 to-transparent" />
      <div className="p-6">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div>
            <p className="text-[10px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mb-1">
              Total Goals
            </p>
            <p className="text-2xl font-bold text-[var(--foreground)]">{total}</p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-[0.15em] text-emerald-400 mb-1">
              Completed
            </p>
            <p className="text-2xl font-bold text-emerald-400">{completed}</p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-[0.15em] text-[var(--primary)] mb-1">
              In Progress
            </p>
            <p className="text-2xl font-bold text-[var(--primary)]">{inProgress}</p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mb-1">
              Completion
            </p>
            <div className="flex items-center gap-2">
              <p className="text-2xl font-bold text-[var(--foreground)]">{overallProgress}%</p>
            </div>
          </div>
        </div>

        {/* Overall progress bar */}
        <div className="mt-4">
          <div className="h-2 rounded-full bg-[var(--secondary)] overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#0d9488] to-[#06b6d4] transition-all duration-700"
              style={{ width: `${overallProgress}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Loading skeleton                                                   */
/* ------------------------------------------------------------------ */

function GoalsSkeleton() {
  return (
    <div className="space-y-8">
      {/* Summary skeleton */}
      <div className="glass-card rounded-xl p-6 animate-pulse">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i}>
              <div className="h-3 w-16 bg-[var(--secondary)] rounded mb-2" />
              <div className="h-8 w-12 bg-[var(--secondary)] rounded" />
            </div>
          ))}
        </div>
        <div className="mt-4 h-2 bg-[var(--secondary)] rounded-full" />
      </div>

      {/* Goal cards skeleton */}
      {[1, 2, 3].map((section) => (
        <div key={section}>
          <div className="flex items-center justify-between mb-4">
            <div className="h-4 w-28 bg-[var(--secondary)] rounded animate-pulse" />
            <div className="h-3 w-20 bg-[var(--secondary)] rounded animate-pulse" />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3].map((card) => (
              <div key={card} className="glass-card rounded-xl p-5 animate-pulse">
                <div className="h-6 w-16 bg-[var(--secondary)] rounded-full mb-3" />
                <div className="h-4 w-3/4 bg-[var(--secondary)] rounded mb-2" />
                <div className="h-3 w-full bg-[var(--secondary)] rounded mb-4" />
                <div className="h-2 bg-[var(--secondary)] rounded-full mb-3" />
                <div className="h-3 w-24 bg-[var(--secondary)] rounded" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Main Page                                                          */
/* ------------------------------------------------------------------ */

// Shape of a raw daily_metrics row from Supabase
interface DailyMetricsRow {
  date: string;
  total_prompts: number;
  avg_pes: number;
  tool_breakdown: Record<string, { count: number; avg_pes: number }> | null;
}

// Shape of a raw personal_records row from Supabase
interface PersonalRecordRow {
  dimension: string;
  record_score: number;
  set_at: string;
}

export default function GoalsPage() {
  const { user } = useAuth();
  const { data, loading, isDemo } = useDashboardOverview();

  // Fetch daily_metrics for today + past 7 days
  const [dailyRows, setDailyRows] = useState<DailyMetricsRow[]>([]);
  // Fetch personal records from DB
  const [personalRecords, setPersonalRecords] = useState<UserStats["personalRecords"]>([]);

  useEffect(() => {
    if (!user || isDemo) return;

    const today = new Date();
    const todayStr = today.toISOString().split("T")[0];
    const weekAgoDate = new Date(today);
    weekAgoDate.setDate(today.getDate() - 7);
    const weekAgoStr = weekAgoDate.toISOString().split("T")[0];

    const supabase = createBrowserClient();

    // Fetch daily metrics for today + past 7 days
    // The generated database type does not yet include the migration-backed
    // analytics view used by this dashboard query.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase.from("daily_metrics") as any)
      .select("date, total_prompts, avg_pes, tool_breakdown")
      .eq("user_id", user.id)
      .gte("date", weekAgoStr)
      .lte("date", todayStr)
      .order("date", { ascending: false })
      .then(({ data: rows }: { data: DailyMetricsRow[] | null }) => {
        if (rows && rows.length > 0) setDailyRows(rows);
      });

    // Fetch personal records
    // The generated database type does not yet include personal_records.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase.from("personal_records") as any)
      .select("dimension, record_score, set_at")
      .eq("user_id", user.id)
      .then(({ data: prRows }: { data: PersonalRecordRow[] | null }) => {
        if (prRows && prRows.length > 0) {
          setPersonalRecords(
            prRows.map((r) => ({ dimension: r.dimension, score: r.record_score, setAt: r.set_at }))
          );
        }
      });
  }, [user, isDemo]);

  // Build UserStats from dashboard data (same pattern as overview page)
  const stats: UserStats = useMemo(() => {
    const trendData = isDemo
      ? mockDailyMetrics.map((m) => ({ date: m.date, value: m.avgPes }))
      : data.trendData;

    const pesValues = trendData.map((t) => t.value);

    const streakInput = isDemo
      ? mockDailyMetrics.map((m) => ({
          date: m.date, avgPes: m.avgPes, promptCount: m.promptCount, tokenUsage: 0, costEstimate: 0,
        }))
      : trendData.map((t) => ({
          date: t.date, avgPes: t.value, promptCount: 1, tokenUsage: 0, costEstimate: 0,
        }));

    const streak = calculateStreak(streakInput);

    const improvement = computeImprovement(pesValues);

    const totalPrompts = isDemo
      ? mockDailyMetrics.reduce((sum, d) => sum + d.promptCount, 0)
      : data.todayMetrics.totalPrompts;
    const currentPes = isDemo
      ? Math.round(mockDailyMetrics.reduce((sum, d) => sum + d.avgPes, 0) / Math.max(mockDailyMetrics.length, 1))
      : data.todayMetrics.pesScore;
    const dims = isDemo
      ? mockDimensionScores as UserStats["dimensionScores"]
      : data.dimensionScores as UserStats["dimensionScores"];

    // Compute time-scoped stats from daily_metrics rows
    const todayStr = new Date().toISOString().split("T")[0];
    const todayRow = isDemo ? null : dailyRows.find((r) => r.date === todayStr);
    const dailyPromptCount = isDemo
      ? mockDailyMetrics.find((m) => m.date === todayStr)?.promptCount ?? 0
      : (todayRow?.total_prompts ?? 0);
    const weeklyPromptCount = isDemo
      ? mockDailyMetrics.reduce((sum, d) => sum + d.promptCount, 0)
      : dailyRows.reduce((sum, r) => sum + (r.total_prompts ?? 0), 0);
    const weeklyAvgAes = isDemo
      ? (mockDailyMetrics.length > 0
          ? Math.round(mockDailyMetrics.reduce((sum, d) => sum + d.avgPes, 0) / mockDailyMetrics.length)
          : 0)
      : (dailyRows.length > 0
          ? Math.round(dailyRows.reduce((sum, r) => sum + (r.avg_pes ?? 0), 0) / dailyRows.length)
          : 0);
    // todayHighScore: use avg_pes for today's row as best available proxy
    const todayHighScore = isDemo
      ? (mockDailyMetrics.find((m) => m.date === todayStr)?.avgPes ?? 0)
      : (todayRow?.avg_pes ?? 0);

    return {
      currentStreak: streak.currentStreak,
      longestStreak: streak.longestStreak,
      totalPrompts,
      currentPes,
      highestPes: pesValues.length > 0 ? Math.max(...pesValues) : 0,
      dimensionScores: dims,
      pesImprovement30d: improvement,
      pesImprovementTotal: improvement,
      toolsUsed: isDemo
        ? ["chatgpt", "claude"]
        : Array.from(new Set(dailyRows.flatMap((r) => Object.keys(r.tool_breakdown ?? {})))),
      hasPerfect100: pesValues.some((v) => v >= 100),
      personalRecords,
      suggestionAcceptanceRate: 0,
      totalSuggestionsAccepted: 0,
      leaderboardRank: null,
      leaderboardPercentile: null,
      dailyPromptCount,
      weeklyPromptCount,
      todayHighScore,
      weeklyAvgAes,
    };
  }, [data, isDemo, dailyRows, personalRecords]);

  const allGoals = useMemo(() => getAllGoals(stats), [stats]);
  const dailyGoals = allGoals.filter((g) => g.type === "daily");
  const weeklyGoals = allGoals.filter((g) => g.type === "weekly");
  const milestoneGoals = allGoals.filter((g) => g.type === "milestone");

  const dailyCompleted = dailyGoals.filter(checkGoalCompletion).length;
  const weeklyCompleted = weeklyGoals.filter(checkGoalCompletion).length;
  const milestoneCompleted = milestoneGoals.filter(checkGoalCompletion).length;

  if (loading) {
    return (
      <div className="space-y-8 pb-20 lg:pb-0">
        <div>
          <p className="readout text-[10px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mb-2 opacity-60">
            Goals
          </p>
          <h1 className="text-2xl font-bold text-[var(--foreground)]">Your Goals</h1>
          <p className="text-sm text-[var(--muted-foreground)] mt-1">
            Track your daily, weekly, and milestone goals
          </p>
        </div>
        <GoalsSkeleton />
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-20 lg:pb-0">
      {/* Page header */}
      <FadeIn>
        <p className="readout text-[10px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mb-2 opacity-60">
          Goals
        </p>
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-[var(--primary)]/10 flex items-center justify-center">
            <Target className="h-5 w-5 text-[var(--primary)]" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-[var(--foreground)]">
              Your Goals
            </h1>
            <p className="text-sm text-[var(--muted-foreground)] mt-0.5">
              Track your daily, weekly, and milestone progress
            </p>
          </div>
        </div>
      </FadeIn>

      {/* Demo banner */}
      {isDemo && (
        <FadeIn delay={0.5}>
          <div className="rounded-xl bg-amber-500/10 ring-1 ring-amber-500/20 px-4 py-3 text-sm text-amber-400">
            Showing demo data. Browser sync is paused while secure pairing and
            a verified package are prepared; the local web scorer is available now.
          </div>
        </FadeIn>
      )}

      {/* Summary stats */}
      <FadeIn delay={1}>
        <GoalsSummary goals={allGoals} />
      </FadeIn>

      {/* Daily Goals */}
      <FadeIn delay={4}>
        <GoalSection
          icon={Target}
          label="Daily"
          accent="text-sky-400"
          goals={dailyGoals}
          completedCount={dailyCompleted}
        />
      </FadeIn>

      {/* Weekly Goals */}
      <FadeIn delay={7}>
        <GoalSection
          icon={CalendarDays}
          label="Weekly"
          accent="text-teal-400"
          goals={weeklyGoals}
          completedCount={weeklyCompleted}
        />
      </FadeIn>

      {/* Milestone Goals */}
      <FadeIn delay={10}>
        <GoalSection
          icon={Trophy}
          label="Milestone"
          accent="text-amber-400"
          goals={milestoneGoals}
          completedCount={milestoneCompleted}
        />
      </FadeIn>
    </div>
  );
}
