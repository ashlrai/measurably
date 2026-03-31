"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { motion, useReducedMotion } from "motion/react";
import { FadeIn } from "@/components/ui/fade-in";
import {
  TrendingUp,
  TrendingDown,
  Zap,
  MessageSquare,
  Gauge,
  ArrowUpRight,
  Flame,
  Sparkles,
  ChevronRight,
  ChevronDown,
  Target,
  Crown,
  CheckCircle,
  Calendar,
} from "lucide-react";
import Link from "next/link";
import ScoreBadge from "@/components/ui/score-badge";
import DimensionRadar from "@/components/ui/dimension-radar";
import TrendChart from "@/components/ui/trend-chart";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoBanner } from "@/components/ui/demo-banner";
import { AesRing } from "@/components/ui/aes-ring";
import { Sparkline } from "@/components/ui/sparkline";
import { DimensionBars } from "@/components/ui/dimension-bars";
import { useAnimatedCounter } from "@/hooks/use-animated-counter";
import { useDashboardOverview } from "@/hooks/use-dashboard-data";
import { useSubscriptionTier } from "@/hooks/use-subscription-tier";
import {
  calculateStreak,
  calculateLevel,
  estimateTotalXp,
} from "@/lib/gamification";
import { getAllGoals, checkGoalCompletion, calculateCompletedGoalXp } from "@/lib/gamification/goals";
import { getTodayChallenge, getWeeklyChallenges } from "@/lib/gamification/challenges";
import DailyChallengeCard from "@/components/daily-challenge-card";
import type { UserStats } from "@/lib/gamification";

import { ToolBadge } from "@/components/tool-badge";
import {
  dailyMetrics as mockDailyMetrics,
  dimensionScores as mockDimensionScores,
} from "@/lib/mock-data";

/** Compute first-7 and last-7 averages from an array of scores */
function computeImprovementDelta(values: number[]): number {
  if (values.length === 0) return 0;
  const first7 = values.length >= 7
    ? values.slice(0, 7).reduce((a, b) => a + b, 0) / 7
    : values.reduce((a, b) => a + b, 0) / values.length;
  const last7 = values.length >= 7
    ? values.slice(-7).reduce((a, b) => a + b, 0) / 7
    : values.reduce((a, b) => a + b, 0) / values.length;
  return Math.round(last7 - first7);
}

const iconColors: Record<string, { bg: string; text: string; glow: string; hex: string }> = {
  zap: {
    bg: "bg-teal-500/15",
    text: "text-teal-400",
    glow: "shadow-[0_0_20px_rgba(13,148,136,0.15)]",
    hex: "#14b8a6",
  },
  message: {
    bg: "bg-sky-500/15",
    text: "text-sky-400",
    glow: "shadow-[0_0_20px_rgba(56,189,248,0.15)]",
    hex: "#38bdf8",
  },
  gauge: {
    bg: "bg-emerald-500/15",
    text: "text-emerald-400",
    glow: "shadow-[0_0_20px_rgba(16,185,129,0.15)]",
    hex: "#10b981",
  },
  arrow: {
    bg: "bg-cyan-500/15",
    text: "text-cyan-400",
    glow: "shadow-[0_0_20px_rgba(6,182,212,0.15)]",
    hex: "#06b6d4",
  },
};

function AnimatedValue({ value, suffix = "" }: { value: number; suffix?: string }) {
  const animated = useAnimatedCounter(value, 800, 200);
  return <>{animated}{suffix}</>;
}

function MetricCard({
  label,
  value,
  subtitle,
  icon: Icon,
  trend,
  colorKey,
  index,
  sparklineData,
}: {
  label: string;
  value: React.ReactNode;
  subtitle?: string;
  icon: React.ElementType;
  trend?: { value: number; positive: boolean };
  colorKey: string;
  index: number;
  sparklineData?: number[];
}) {
  const colors = iconColors[colorKey] || iconColors.zap;
  const reducedMotion = useReducedMotion();

  return (
    <motion.div
      className="gradient-border-card glass-card rounded-xl p-6 glow-effect"
      initial={reducedMotion ? false : { opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.08, duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
      whileHover={reducedMotion ? undefined : { y: -4 }}
    >
      <div className="flex items-start justify-between mb-3">
        <div
          className={`h-10 w-10 rounded-full ${colors.bg} ${colors.glow} flex items-center justify-center`}
        >
          <Icon className={`h-5 w-5 ${colors.text}`} />
        </div>
        {trend && (
          <div
            className={`flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full ${
              trend.positive
                ? "text-emerald-400 bg-emerald-500/10"
                : "text-red-400 bg-red-500/10"
            }`}
          >
            {trend.positive ? (
              <TrendingUp className="h-3.5 w-3.5" />
            ) : (
              <TrendingDown className="h-3.5 w-3.5" />
            )}
            {trend.positive ? "+" : ""}
            {trend.value}%
          </div>
        )}
      </div>
      <div className="flex items-end justify-between">
        <div>
          <p className="text-2xl font-bold text-[var(--foreground)]">{value}</p>
          <p className="text-xs text-[var(--muted-foreground)] mt-1">{label}</p>
          {subtitle && (
            <p className="text-[10px] text-[var(--muted-foreground)] mt-0.5 opacity-70">
              {subtitle}
            </p>
          )}
        </div>
        {sparklineData && sparklineData.length >= 2 && (
          <Sparkline data={sparklineData} color={colors.hex} />
        )}
      </div>
    </motion.div>
  );
}

function MetricCardSkeleton() {
  return (
    <div className="glass-card rounded-xl p-6">
      <div className="flex items-start justify-between mb-3">
        <Skeleton className="h-10 w-10 rounded-full" />
        <Skeleton className="h-4 w-12 rounded-full" />
      </div>
      <Skeleton className="h-8 w-20 mt-2" />
      <Skeleton className="h-3 w-28 mt-2" />
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="readout text-[10px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mb-2 opacity-60">
      {children}
    </p>
  );
}

function UpgradeNudgeCard() {
  const { tier, loading } = useSubscriptionTier();

  if (loading || tier !== "free") return null;

  return (
    <FadeIn delay={4} className="glass-card gradient-border-card rounded-xl p-5 border border-amber-500/20 relative overflow-hidden">
      <div
        className="absolute top-0 left-0 right-0 h-0.5"
        style={{
          background: "linear-gradient(90deg, #f59e0b, #0d9488, #06b6d4)",
        }}
      />
      <div className="flex items-center gap-4">
        <div className="h-10 w-10 rounded-full bg-amber-500/10 flex items-center justify-center flex-shrink-0">
          <Crown className="h-5 w-5 text-amber-400" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-[var(--foreground)]">
            Unlock Analytics, AI Coaching & Export
          </p>
          <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
            Get deeper insights into your AI effectiveness with Pro.
          </p>
        </div>
        <Link
          href="/dashboard/settings"
          className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-gradient-to-r from-[#0d9488] to-[#06b6d4] text-white text-xs font-semibold hover:brightness-110 transition-all whitespace-nowrap flex-shrink-0"
        >
          <Zap className="h-3.5 w-3.5" />
          Upgrade
        </Link>
      </div>
    </FadeIn>
  );
}

type SortKey = "time" | "tool" | "score" | "dimension";
type SortDir = "asc" | "desc";

function InteractionsTable({
  interactions,
  dimensionScores,
}: {
  interactions: { id: string; time: string; tool: string; pesScore: number; topDimension: string; tip: string; rawPrompt?: string | null; scoringMethod?: "heuristic" | "llm" }[];
  dimensionScores: Record<string, number>;
}) {
  const [sortKey, setSortKey] = useState<SortKey>("time");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [expandedRow, setExpandedRow] = useState<string | null>(null);
  const reducedMotion = useReducedMotion();

  const sorted = useMemo(() => {
    const arr = [...interactions];
    arr.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "time":
          cmp = a.time.localeCompare(b.time);
          break;
        case "tool":
          cmp = a.tool.localeCompare(b.tool);
          break;
        case "score":
          cmp = a.pesScore - b.pesScore;
          break;
        case "dimension":
          cmp = a.topDimension.localeCompare(b.topDimension);
          break;
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
    return arr;
  }, [interactions, sortKey, sortDir]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  }

  function renderSortTh(label: string, key: SortKey, className = "") {
    const active = sortKey === key;
    return (
      <th
        key={key}
        className={`pb-3 font-semibold cursor-pointer select-none hover:text-[var(--primary)] transition-colors ${className}`}
        onClick={() => toggleSort(key)}
      >
        <span className="inline-flex items-center gap-1">
          {label}
          {active && (
            <ChevronDown
              className={`h-3 w-3 transition-transform ${sortDir === "asc" ? "rotate-180" : ""}`}
            />
          )}
        </span>
      </th>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-[10px] uppercase tracking-[0.1em] text-[var(--muted-foreground)] border-b border-[var(--border)]">
            {renderSortTh("Time", "time")}
            {renderSortTh("Tool", "tool")}
            {renderSortTh("AES", "score")}
            {renderSortTh("Top Dimension", "dimension", "hidden sm:table-cell")}
            <th className="pb-3 font-semibold hidden md:table-cell">Tip</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((interaction, idx) => {
            const isExpanded = expandedRow === interaction.id;
            return (
              <motion.tr
                key={interaction.id}
                className={`border-b border-[var(--border)]/30 last:border-0 transition-all duration-200 cursor-pointer hover:bg-[var(--primary)]/[0.03] ${
                  idx % 2 === 1 ? "bg-[var(--secondary)]/20" : ""
                }`}
                style={{ borderLeft: `2px solid ${isExpanded ? "var(--primary)" : "transparent"}` }}
                onClick={() => setExpandedRow(isExpanded ? null : interaction.id)}
                initial={false}
                layout={!reducedMotion}
              >
                <td className="py-3 pl-2 text-[var(--muted-foreground)] readout text-xs">
                  {interaction.time}
                </td>
                <td className="py-3">
                  <ToolBadge tool={interaction.tool} />
                </td>
                <td className="py-3">
                  <ScoreBadge score={interaction.pesScore} size="sm" />
                </td>
                <td className="py-3 text-[var(--foreground)] hidden sm:table-cell text-xs font-medium">
                  {interaction.topDimension}
                </td>
                <td className="py-3 text-xs text-[var(--muted-foreground)] hidden md:table-cell max-w-[200px] truncate">
                  {interaction.tip}
                </td>
              </motion.tr>
            );
          })}
        </tbody>
      </table>

      {/* Expanded row detail */}
      {expandedRow && (() => {
        const interaction = interactions.find((i) => i.id === expandedRow);
        if (!interaction) return null;
        return (
          <motion.div
            initial={reducedMotion ? false : { height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="border-t border-[var(--border)]/30 px-4 py-4 bg-[var(--secondary)]/10"
          >
            <div className="space-y-4">
              {/* Raw prompt preview */}
              {interaction.rawPrompt && (
                <div>
                  <div className="flex items-center gap-2 mb-1.5">
                    <p className="text-[10px] uppercase tracking-wider text-[var(--muted-foreground)] font-semibold">
                      Prompt
                    </p>
                    {interaction.scoringMethod === "llm" && (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-teal-500/10 text-teal-400 ring-1 ring-teal-500/20">
                        AI scored
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--foreground)] leading-relaxed font-mono bg-[var(--secondary)]/30 rounded-lg p-3 border border-[var(--border)]/40 whitespace-pre-wrap break-words">
                    {interaction.rawPrompt}
                  </p>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-[var(--muted-foreground)] mb-2 font-semibold">
                    Dimension Scores
                  </p>
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  <DimensionBars scores={dimensionScores as any} compact />
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-[var(--muted-foreground)] mb-2 font-semibold">
                    Coaching Tip
                  </p>
                  <p className="text-xs text-[var(--foreground)] leading-relaxed">
                    {interaction.tip}
                  </p>
                </div>
              </div>
            </div>
          </motion.div>
        );
      })()}
    </div>
  );
}

const TIMEFRAME_OPTIONS = [
  { label: "7D", days: 7 },
  { label: "30D", days: 30 },
  { label: "90D", days: 90 },
];

export default function DashboardOverview() {
  const router = useRouter();
  const [timeframeDays, setTimeframeDays] = useState(30);
  const { data, loading, isDemo, justActivated } = useDashboardOverview(timeframeDays);
  const { todayMetrics, trendData, dimensionScores, recentInteractions, weeklyInsight } = data;
  const reducedMotion = useReducedMotion();

  const { streak, level } = useMemo(() => {
    const metrics = isDemo
      ? mockDailyMetrics
      : trendData.map((t, i, arr) => ({
          date: t.date,
          avgPes: t.value,
          // Use real prompt count for the most recent day; default to 1 for
          // historical entries so level/XP calc is purely AES-based rather
          // than inflated by a fake per-day count.
          promptCount: i === arr.length - 1 ? Math.max(1, todayMetrics.totalPrompts) : 1,
          tokenUsage: 0,
          costEstimate: 0,
        }));

    const streak = calculateStreak(metrics);

    // Build minimal stats for goal XP calculation
    const pesValues = metrics.map((m) => m.avgPes);
    const improvement = computeImprovementDelta(pesValues);
    const goalStats: UserStats = {
      currentStreak: streak.currentStreak,
      longestStreak: streak.longestStreak,
      totalPrompts: isDemo
        ? mockDailyMetrics.reduce((sum, d) => sum + d.promptCount, 0)
        : todayMetrics.totalPrompts,
      currentPes: pesValues[pesValues.length - 1] ?? 0,
      highestPes: pesValues.length > 0 ? Math.max(...pesValues) : 0,
      dimensionScores: (isDemo ? mockDimensionScores : dimensionScores) as UserStats["dimensionScores"],
      pesImprovement30d: improvement,
      pesImprovementTotal: improvement,
      toolsUsed: isDemo ? ["chatgpt", "claude"] : [],
      hasPerfect100: pesValues.some((v) => v >= 100),
      personalRecords: [],
      suggestionAcceptanceRate: 0,
      totalSuggestionsAccepted: 0,
      leaderboardRank: null,
      leaderboardPercentile: null,
      dailyPromptCount: 0,
      weeklyPromptCount: 0,
      todayHighScore: 0,
      weeklyAvgAes: 0,
    };
    const goalXp = calculateCompletedGoalXp(goalStats);

    const totalXp = estimateTotalXp(
      metrics.map((m) => ({ avgPes: m.avgPes, promptCount: m.promptCount })),
      streak.currentStreak,
      goalXp
    );
    const level = calculateLevel(totalXp);

    return { streak, level };
  }, [trendData, isDemo, todayMetrics.totalPrompts, dimensionScores]);

  // Compute weekly challenges from user stats
  const weeklyChallenges = useMemo(() => {
    const pesValues = isDemo
      ? mockDailyMetrics.map((d) => d.avgPes)
      : trendData.map((t) => t.value);
    const improvement = computeImprovementDelta(pesValues);

    const stats: UserStats = {
      currentStreak: streak.currentStreak,
      longestStreak: streak.longestStreak,
      totalPrompts: todayMetrics.totalPrompts,
      currentPes: todayMetrics.pesScore,
      highestPes: pesValues.length > 0 ? Math.max(...pesValues) : 0,
      dimensionScores: (isDemo ? mockDimensionScores : dimensionScores) as UserStats["dimensionScores"],
      pesImprovement30d: improvement,
      pesImprovementTotal: improvement,
      toolsUsed: ["chatgpt", "claude"],
      hasPerfect100: pesValues.some((v) => v >= 100),
      personalRecords: [],
      suggestionAcceptanceRate: 0,
      totalSuggestionsAccepted: 0,
      leaderboardRank: null,
      leaderboardPercentile: null,
      dailyPromptCount: 0,
      weeklyPromptCount: 0,
      todayHighScore: 0,
      weeklyAvgAes: 0,
    };

    return getWeeklyChallenges(stats);
  }, [isDemo, trendData, todayMetrics, dimensionScores, streak]);

  // Extract sparkline data from trend data (last 7 points)
  const sparklineValues = useMemo(() => {
    const last7 = trendData.slice(-7);
    return last7.map((d) => d.value);
  }, [trendData]);

  return (
    <div className="space-y-8 pb-20 lg:pb-0">
      {/* Page header */}
      <motion.div
        className="flex items-start justify-between flex-wrap gap-3"
        initial={reducedMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
      >
        <div>
          <SectionLabel>Dashboard</SectionLabel>
          <h1 className="text-2xl font-bold text-[var(--foreground)]">Overview</h1>
          <p className="text-sm text-[var(--muted-foreground)] mt-1">
            Your AI effectiveness at a glance
          </p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          {/* Timeframe toggle */}
          <div className="flex items-center rounded-lg border border-[var(--border)] bg-[var(--secondary)]/30 p-0.5">
            {TIMEFRAME_OPTIONS.map(({ label, days }) => (
              <button
                key={days}
                onClick={() => setTimeframeDays(days)}
                className={`px-3 py-1 rounded-md text-xs font-semibold transition-all duration-200 ${
                  timeframeDays === days
                    ? "bg-[var(--primary)] text-white shadow-sm"
                    : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {!loading && (
            <div className="flex items-center gap-3">
            {/* Streak badge */}
            <div
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium transition-all duration-300 hover:scale-105 ${
                streak.isAtRisk
                  ? "bg-amber-500/10 text-amber-400 ring-1 ring-amber-500/20"
                  : streak.currentStreak >= 7
                  ? "bg-orange-500/10 text-orange-400 ring-1 ring-orange-500/20"
                  : "bg-emerald-500/10 text-emerald-400 ring-1 ring-emerald-500/20"
              }`}
            >
              <Flame className="h-4 w-4" />
              {streak.currentStreak}d streak
            </div>
            {/* Level badge */}
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--primary)]/10 text-sm font-medium text-[var(--primary)] ring-1 ring-[var(--primary)]/20 transition-all duration-300 hover:scale-105">
              <Sparkles className="h-3.5 w-3.5" />
              Lv.{level.level} {level.title}
            </div>
          </div>
          )}
        </div>
      </motion.div>

      {isDemo && !loading && <DemoBanner />}

      {/* First-data celebration */}
      {justActivated && (
        <motion.div
          className="w-full rounded-xl overflow-hidden"
          initial={reducedMotion ? false : { opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.5 }}
          style={{
            background: "linear-gradient(135deg, rgba(16,185,129,0.25) 0%, rgba(13,148,136,0.25) 100%)",
          }}
        >
          <div className="glass-card rounded-xl border border-emerald-500/20 p-5 flex items-center gap-4">
            <div className="h-10 w-10 rounded-full bg-emerald-500/20 flex items-center justify-center flex-shrink-0">
              <Sparkles className="h-5 w-5 text-emerald-400" />
            </div>
            <div>
              <p className="text-sm font-semibold text-[var(--foreground)]">
                Real data is flowing!
              </p>
              <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
                Your AI interactions are now being tracked. Keep prompting to build your profile.
              </p>
            </div>
          </div>
        </motion.div>
      )}

      {/* Row 1: Key Metric Cards */}
      <div>
        <SectionLabel>Key Metrics</SectionLabel>
        {loading ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <MetricCardSkeleton key={i} />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCard
              label="Current AES"
              value={<AesRing score={todayMetrics.pesScore} />}
              subtitle="AI Effectiveness Score"
              icon={Zap}
              trend={todayMetrics.weekOverWeekChange !== 0 ? {
                value: Math.abs(todayMetrics.weekOverWeekChange),
                positive: todayMetrics.weekOverWeekChange > 0,
              } : undefined}
              colorKey="zap"
              index={0}
              sparklineData={sparklineValues}
            />
            <MetricCard
              label={`${timeframeDays}D Prompts`}
              value={<AnimatedValue value={todayMetrics.periodTotalPrompts} />}
              subtitle={`Total over last ${timeframeDays} days`}
              icon={MessageSquare}
              colorKey="message"
              index={1}
            />
            <MetricCard
              label="Token Efficiency"
              value={<AnimatedValue value={todayMetrics.tokenEfficiency} suffix="%" />}
              subtitle="Output quality per token"
              icon={Gauge}
              colorKey="gauge"
              index={2}
            />
            <MetricCard
              label="Improvement"
              value={
                <>
                  <span className={todayMetrics.halfPeriodChange >= 0 ? "text-emerald-400" : "text-red-400"}>
                    {todayMetrics.halfPeriodChange >= 0 ? "+" : ""}
                  </span>
                  <AnimatedValue value={Math.abs(todayMetrics.halfPeriodChange)} suffix="%" />
                </>
              }
              subtitle="vs prior period"
              icon={ArrowUpRight}
              trend={todayMetrics.halfPeriodChange !== 0 ? {
                value: Math.abs(todayMetrics.halfPeriodChange),
                positive: todayMetrics.halfPeriodChange > 0,
              } : undefined}
              colorKey="arrow"
              index={3}
            />
          </div>
        )}
      </div>

      {/* Upgrade nudge for free-tier users */}
      {!loading && !isDemo && <UpgradeNudgeCard />}

      {/* Daily Challenge */}
      {!loading && !isDemo && (() => {
        const todayChallenge = getTodayChallenge();
        const challengeProgress =
          todayChallenge.dimension === "overall"
            ? todayMetrics.pesScore
            : (dimensionScores as Record<string, number>)[todayChallenge.dimension] ?? 0;
        return (
          <motion.div
            initial={reducedMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.35 }}
          >
            <SectionLabel>Daily Challenge</SectionLabel>
            <div className="max-w-md">
              <DailyChallengeCard
                challenge={todayChallenge}
                currentProgress={challengeProgress}
              />
            </div>
          </motion.div>
        );
      })()}

      {/* Weekly Challenges */}
      {!loading && !isDemo && (
        <motion.div
          initial={reducedMotion ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.38 }}
        >
          <SectionLabel>Weekly Challenges</SectionLabel>
          <div className="glass-card gradient-border-card rounded-xl p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-semibold text-[var(--foreground)] flex items-center gap-2">
                <Calendar className="h-4 w-4 text-[var(--primary)]" />
                This Week&apos;s Challenges
              </h3>
              <Link
                href="/dashboard/community?tab=achievements"
                className="text-xs text-[var(--primary)] hover:underline flex items-center gap-1"
              >
                View all
                <ChevronRight className="h-3 w-3" />
              </Link>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {weeklyChallenges.map((challenge) => {
                const progressPercent = Math.round(
                  (challenge.current / challenge.target) * 100
                );
                const complete = challenge.current >= challenge.target;
                const deadline = new Date(challenge.deadline);
                const daysLeft = Math.max(
                  0,
                  Math.ceil(
                    (deadline.getTime() - Date.now()) / (1000 * 60 * 60 * 24)
                  )
                );
                return (
                  <div
                    key={challenge.id}
                    className={`rounded-lg p-4 border relative overflow-hidden transition-all duration-200 ${
                      complete
                        ? "border-emerald-500/30 bg-emerald-500/5"
                        : "border-[var(--border)] bg-[var(--secondary)]/30"
                    }`}
                  >
                    {complete && (
                      <div className="absolute top-3 right-3">
                        <CheckCircle
                          className="h-4 w-4 text-emerald-400"
                          style={{ filter: "drop-shadow(0 0 6px rgba(16,185,129,0.5))" }}
                        />
                      </div>
                    )}
                    <h4 className="text-sm font-semibold text-[var(--foreground)] mb-0.5">
                      {challenge.name}
                    </h4>
                    <p className="text-xs text-[var(--muted-foreground)] mb-3">
                      {challenge.description}
                    </p>
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs text-[var(--muted-foreground)]">
                        <span>
                          {challenge.current} / {challenge.target}
                        </span>
                        <span className={complete ? "text-emerald-400" : ""}>
                          {complete ? "Complete!" : `${daysLeft}d left`}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[var(--secondary)] overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{
                            width: `${Math.min(100, progressPercent)}%`,
                            background: complete
                              ? "linear-gradient(90deg, #10b981, #34d399)"
                              : "linear-gradient(90deg, #0d9488, #14b8a6, #06b6d4)",
                            boxShadow: complete
                              ? "0 0 8px rgba(16,185,129,0.4)"
                              : "0 0 8px rgba(13,148,136,0.3)",
                          }}
                        />
                      </div>
                      <p className="text-[10px] text-[var(--primary)] mt-1">
                        {challenge.reward}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </motion.div>
      )}

      {/* Row 2: Charts */}
      <div>
        <SectionLabel>Performance</SectionLabel>
        {loading ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 glass-card rounded-xl p-6">
              <Skeleton className="h-4 w-48 mb-4" />
              <Skeleton className="h-[220px] w-full" />
            </div>
            <div className="glass-card rounded-xl p-6">
              <Skeleton className="h-4 w-40 mb-4" />
              <Skeleton className="h-[240px] w-full rounded-full" />
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* AES Trend - 2/3 width */}
            <motion.div
              className="lg:col-span-2 glass-card gradient-border-card rounded-xl p-6"
              initial={reducedMotion ? false : { opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.2 }}
            >
              <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--primary)]" />
                AES Trend — Last {timeframeDays} Days
              </h3>
              <TrendChart data={trendData} height={220} label="Daily Average AES" />
            </motion.div>

            {/* Dimension Radar - 1/3 width */}
            <motion.div
              className="glass-card gradient-border-card rounded-xl p-6"
              initial={reducedMotion ? false : { opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.3 }}
            >
              <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Dimension Breakdown
              </h3>
              <DimensionRadar
                scores={dimensionScores}
                size={240}
                onDimensionClick={() => router.push("/dashboard/analytics")}
              />
            </motion.div>
          </div>
        )}
      </div>

      {/* Row 3: Recent Interactions + Weekly Insight */}
      <div>
        <SectionLabel>Activity</SectionLabel>
        {loading ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 glass-card rounded-xl p-6">
              <Skeleton className="h-4 w-40 mb-4" />
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full mb-2" />
              ))}
            </div>
            <div className="glass-card rounded-xl p-6">
              <Skeleton className="h-4 w-32 mb-4" />
              <Skeleton className="h-20 w-full mb-4" />
              <Skeleton className="h-16 w-full" />
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Recent Interactions - 2/3 */}
            <motion.div
              className="lg:col-span-2 glass-card gradient-border-card rounded-xl p-6"
              initial={reducedMotion ? false : { opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.25 }}
            >
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-sm font-semibold text-[var(--foreground)] flex items-center gap-2">
                  <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
                  Recent Interactions
                </h3>
                <Link
                  href="/dashboard/sessions"
                  className="text-xs font-medium text-[var(--primary)] hover:text-[var(--primary)]/80 flex items-center gap-1 transition-colors"
                >
                  View all
                  <ChevronRight className="h-3 w-3" />
                </Link>
              </div>
              {recentInteractions.length === 0 && !isDemo ? (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <div className="w-12 h-12 rounded-xl bg-[var(--secondary)] flex items-center justify-center mb-3">
                    <MessageSquare className="h-5 w-5 text-[var(--muted-foreground)]" />
                  </div>
                  <p className="text-sm font-medium text-[var(--foreground)] mb-1">No sessions yet</p>
                  <p className="text-xs text-[var(--muted-foreground)]">
                    Start using AI tools with the extension to see your prompt scores here
                  </p>
                </div>
              ) : (
                <InteractionsTable
                  interactions={recentInteractions}
                  dimensionScores={dimensionScores as Record<string, number>}
                />
              )}
            </motion.div>

            {/* Weekly Insight - 1/3 */}
            <motion.div
              className="glass-card gradient-border-card rounded-xl overflow-hidden"
              initial={reducedMotion ? false : { opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.35 }}
            >
              {/* Gradient accent line at top */}
              <div
                className="h-1"
                style={{
                  background:
                    "linear-gradient(90deg, #0d9488, #06b6d4, #10b981, #0d9488)",
                  backgroundSize: "200% 100%",
                  animation: "gradient-shift 4s ease-in-out infinite",
                }}
              />
              <div className="p-6">
                <div className="flex items-center gap-2.5 mb-4">
                  <div className="h-9 w-9 rounded-full bg-amber-500/15 shadow-[0_0_20px_rgba(245,158,11,0.15)] flex items-center justify-center">
                    <Zap className="h-4.5 w-4.5 text-amber-400" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--foreground)]">
                      Weekly Insight
                    </h3>
                    <p className="text-[10px] text-[var(--muted-foreground)]">
                      AI-generated analysis
                    </p>
                  </div>
                </div>
                <p className="text-sm text-[var(--foreground)] leading-relaxed">
                  {weeklyInsight.summary}
                </p>
                <div className="mt-5 pt-4 border-t border-[var(--border)]/50">
                  <p className="readout text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--muted-foreground)] mb-3 flex items-center gap-1.5">
                    <Sparkles className="h-3 w-3 text-[var(--primary)]" />
                    Quick Wins
                  </p>
                  <ul className="space-y-2.5">
                    {weeklyInsight.growthOpportunities.slice(0, 2).map((opp, idx) => (
                      <li
                        key={opp.area}
                        className="text-xs text-[var(--foreground)] flex items-start gap-2 group"
                      >
                        <ChevronRight
                          className={`h-3.5 w-3.5 mt-0.5 flex-shrink-0 ${
                            idx === 0 ? "text-teal-400" : "text-emerald-400"
                          }`}
                        />
                        <span>
                          <span
                            className={`font-semibold ${
                              idx === 0 ? "text-teal-400" : "text-emerald-400"
                            }`}
                          >
                            {opp.area}:
                          </span>{" "}
                          <span className="text-[var(--muted-foreground)]">
                            {opp?.tip ? opp.tip.split(".")[0] + "." : "Improve this dimension"}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </div>

      {/* Row 4: Active Goals Widget */}
      {!loading && (
        <motion.div
          initial={reducedMotion ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4 }}
        >
          <SectionLabel>Goals</SectionLabel>
          <ActiveGoalsWidget data={data} isDemo={isDemo} streak={streak} />
        </motion.div>
      )}
    </div>
  );
}

function ActiveGoalsWidget({
  data,
  isDemo,
  streak,
}: {
  data: { todayMetrics: { pesScore: number; totalPrompts: number }; trendData: { date: string; value: number }[]; dimensionScores: Record<string, number> };
  isDemo: boolean;
  streak: { currentStreak: number; longestStreak: number };
}) {
  const stats: UserStats = useMemo(() => {
    const pesValues = isDemo
      ? mockDailyMetrics.map((d) => d.avgPes)
      : data.trendData.map((t) => t.value);
    const improvement = computeImprovementDelta(pesValues);

    if (isDemo) {
      return {
        currentStreak: 5,
        longestStreak: 12,
        totalPrompts: mockDailyMetrics.reduce((sum, d) => sum + d.promptCount, 0),
        currentPes: pesValues[pesValues.length - 1],
        highestPes: Math.max(...pesValues),
        dimensionScores: mockDimensionScores,
        pesImprovement30d: improvement,
        pesImprovementTotal: improvement,
        toolsUsed: ["chatgpt", "claude"],
        hasPerfect100: false,
        personalRecords: [],
        suggestionAcceptanceRate: 0,
        totalSuggestionsAccepted: 0,
        leaderboardRank: null,
        leaderboardPercentile: null,
        dailyPromptCount: 0,
        weeklyPromptCount: 0,
        todayHighScore: 0,
        weeklyAvgAes: 0,
      };
    }

    return {
      currentStreak: streak.currentStreak,
      longestStreak: streak.longestStreak,
      totalPrompts: data.todayMetrics.totalPrompts,
      currentPes: data.todayMetrics.pesScore,
      highestPes: pesValues.length > 0 ? Math.max(...pesValues) : 0,
      dimensionScores: data.dimensionScores as import("@/lib/mock-data").DimensionScores,
      pesImprovement30d: improvement,
      pesImprovementTotal: improvement,
      toolsUsed: ["chatgpt", "claude"],
      hasPerfect100: pesValues.some((v) => v >= 100),
      personalRecords: [],
      suggestionAcceptanceRate: 0,
      totalSuggestionsAccepted: 0,
      leaderboardRank: null,
      leaderboardPercentile: null,
      dailyPromptCount: 0,
      weeklyPromptCount: 0,
      todayHighScore: 0,
      weeklyAvgAes: 0,
    };
  }, [isDemo, data, streak]);

  const goals = useMemo(() => getAllGoals(stats), [stats]);
  const dailyGoals = goals.filter((g) => g.type === "daily");
  const completedCount = dailyGoals.filter((g) => checkGoalCompletion(g)).length;

  return (
    <div className="glass-card gradient-border-card rounded-xl p-6">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-semibold text-[var(--foreground)] flex items-center gap-2">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
          Today&apos;s Goals
        </h3>
        <span className="text-xs text-[var(--muted-foreground)]">
          {completedCount}/{dailyGoals.length} done
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {dailyGoals.map((goal) => {
          const completed = checkGoalCompletion(goal);
          const progress = goal.target > 0 ? Math.round((goal.current / goal.target) * 100) : 0;
          return (
            <div
              key={goal.id}
              className={`rounded-lg p-4 border transition-all duration-200 ${
                completed
                  ? "border-emerald-500/30 bg-emerald-500/5"
                  : "border-[var(--border)] bg-[var(--secondary)]/30"
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <Target
                  className={`h-4 w-4 ${completed ? "text-emerald-400" : "text-sky-400"}`}
                />
                <span
                  className={`text-xs font-medium ${
                    completed ? "text-emerald-400" : "text-[var(--muted-foreground)]"
                  }`}
                >
                  {progress}%
                </span>
              </div>
              <p className="text-xs font-medium text-[var(--foreground)] mb-2">
                {goal.title}
              </p>
              <div className="h-1.5 rounded-full bg-[var(--secondary)] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    completed
                      ? "bg-gradient-to-r from-emerald-500 to-emerald-400"
                      : "bg-gradient-to-r from-teal-500 to-cyan-500"
                  }`}
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-3 flex items-center justify-between">
        <span className="text-xs text-[var(--muted-foreground)]">
          {completedCount}/{dailyGoals.length} daily goals completed
        </span>
        <Link
          href="/dashboard/goals"
          className="text-xs font-medium text-[var(--primary)] hover:text-[var(--primary)]/80 flex items-center gap-1 transition-colors"
        >
          View all goals
          <ChevronRight className="h-3 w-3" />
        </Link>
      </div>
    </div>
  );
}
