"use client";

import { useMemo } from "react";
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
  Target,
} from "lucide-react";
import Link from "next/link";
import ScoreBadge from "@/components/ui/score-badge";
import DimensionRadar from "@/components/ui/dimension-radar";
import TrendChart from "@/components/ui/trend-chart";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoBanner } from "@/components/ui/demo-banner";
import { useDashboardOverview } from "@/hooks/use-dashboard-data";
import {
  calculateStreak,
  calculateLevel,
  estimateTotalXp,
} from "@/lib/gamification";
import { getAllGoals, checkGoalCompletion } from "@/lib/gamification/goals";
import type { UserStats } from "@/lib/gamification";
import {
  dailyMetrics as mockDailyMetrics,
  dimensionScores as mockDimensionScores,
} from "@/lib/mock-data";

const iconColors: Record<string, { bg: string; text: string; glow: string }> = {
  zap: {
    bg: "bg-teal-500/15",
    text: "text-teal-400",
    glow: "shadow-[0_0_20px_rgba(13,148,136,0.15)]",
  },
  message: {
    bg: "bg-sky-500/15",
    text: "text-sky-400",
    glow: "shadow-[0_0_20px_rgba(56,189,248,0.15)]",
  },
  gauge: {
    bg: "bg-emerald-500/15",
    text: "text-emerald-400",
    glow: "shadow-[0_0_20px_rgba(16,185,129,0.15)]",
  },
  arrow: {
    bg: "bg-cyan-500/15",
    text: "text-cyan-400",
    glow: "shadow-[0_0_20px_rgba(6,182,212,0.15)]",
  },
};

function MetricCard({
  label,
  value,
  subtitle,
  icon: Icon,
  trend,
  colorKey,
  delay,
}: {
  label: string;
  value: React.ReactNode;
  subtitle?: string;
  icon: React.ElementType;
  trend?: { value: number; positive: boolean };
  colorKey: string;
  delay: string;
}) {
  const colors = iconColors[colorKey] || iconColors.zap;
  return (
    <div
      className={`gradient-border-card glass-card rounded-xl p-6 animate-fade-in ${delay} glow-effect`}
      style={{
        transition: "transform 0.3s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.3s ease",
      }}
      onMouseEnter={(e) => {
        (e.currentTarget as HTMLElement).style.transform = "translateY(-4px)";
      }}
      onMouseLeave={(e) => {
        (e.currentTarget as HTMLElement).style.transform = "translateY(0)";
      }}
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
      <p className="text-2xl font-bold text-[var(--foreground)]">{value}</p>
      <p className="text-xs text-[var(--muted-foreground)] mt-1">{label}</p>
      {subtitle && (
        <p className="text-[10px] text-[var(--muted-foreground)] mt-0.5 opacity-70">
          {subtitle}
        </p>
      )}
    </div>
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

const TOOL_CONFIG: Record<string, { label: string; className: string; dot: string }> = {
  chatgpt: { label: "ChatGPT", className: "tool-badge-chatgpt", dot: "#10b981" },
  claude: { label: "Claude", className: "tool-badge-claude", dot: "#f59e0b" },
  gemini: { label: "Gemini", className: "tool-badge-gemini", dot: "#4285f4" },
  grok: { label: "Grok", className: "tool-badge-grok", dot: "#1d9bf0" },
  deepseek: { label: "DeepSeek", className: "tool-badge-deepseek", dot: "#0066ff" },
  perplexity: { label: "Perplexity", className: "tool-badge-perplexity", dot: "#20b2aa" },
  copilot: { label: "Copilot", className: "tool-badge-cursor", dot: "#14b8a6" },
  cursor: { label: "Cursor", className: "tool-badge-cursor", dot: "#14b8a6" },
};

function ToolBadge({ tool }: { tool: string }) {
  const config = TOOL_CONFIG[tool] || { label: tool, className: "tool-badge-cursor", dot: "#14b8a6" };
  return (
    <span
      className={`${config.className} inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider`}
    >
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: config.dot }}
      />
      {config.label}
    </span>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="readout text-[10px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mb-2 opacity-60">
      {children}
    </p>
  );
}

export default function DashboardOverview() {
  const { data, loading, isDemo } = useDashboardOverview();
  const { todayMetrics, trendData, dimensionScores, recentInteractions, weeklyInsight } = data;

  const { streak, level } = useMemo(() => {
    const metrics = isDemo
      ? mockDailyMetrics
      : trendData.map((t) => ({
          date: t.date,
          avgPes: t.value,
          promptCount: 10,
          tokenUsage: 0,
          costEstimate: 0,
        }));

    const streak = calculateStreak(
      metrics.map((m) => ({
        date: m.date,
        avgPes: m.avgPes,
        promptCount: m.promptCount,
        tokenUsage: 0,
        costEstimate: 0,
      }))
    );

    const totalXp = estimateTotalXp(
      metrics.map((m) => ({ avgPes: m.avgPes, promptCount: m.promptCount })),
      streak.currentStreak
    );
    const level = calculateLevel(totalXp);

    return { streak, level };
  }, [trendData, isDemo]);

  return (
    <div className="space-y-8 pb-20 lg:pb-0">
      {/* Page header */}
      <div className="flex items-start justify-between flex-wrap gap-3 animate-fade-in">
        <div>
          <SectionLabel>Dashboard</SectionLabel>
          <h1 className="text-2xl font-bold text-[var(--foreground)]">Overview</h1>
          <p className="text-sm text-[var(--muted-foreground)] mt-1">
            Your AI effectiveness at a glance
          </p>
        </div>
        {!loading && (
          <div className="flex items-center gap-3 animate-fade-in delay-200">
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

      {isDemo && !loading && <DemoBanner />}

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
              label="Today's AES"
              value={<ScoreBadge score={todayMetrics.pesScore} size="lg" />}
              subtitle="AI Effectiveness Score"
              icon={Zap}
              trend={{ value: 5, positive: true }}
              colorKey="zap"
              delay="delay-100"
            />
            <MetricCard
              label="Total Prompts Today"
              value={todayMetrics.totalPrompts}
              icon={MessageSquare}
              colorKey="message"
              delay="delay-200"
            />
            <MetricCard
              label="Token Efficiency"
              value={`${todayMetrics.tokenEfficiency}%`}
              subtitle="Output quality per token"
              icon={Gauge}
              colorKey="gauge"
              delay="delay-300"
            />
            <MetricCard
              label="Improvement"
              value={`+${todayMetrics.weekOverWeekChange}%`}
              subtitle="vs last week"
              icon={ArrowUpRight}
              trend={{
                value: todayMetrics.weekOverWeekChange,
                positive: todayMetrics.weekOverWeekChange > 0,
              }}
              colorKey="arrow"
              delay="delay-400"
            />
          </div>
        )}
      </div>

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
            <div className="lg:col-span-2 glass-card gradient-border-card rounded-xl p-6 animate-fade-in delay-200">
              <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--primary)]" />
                AES Trend — Last 30 Days
              </h3>
              <TrendChart data={trendData} height={220} label="Daily Average AES" />
            </div>

            {/* Dimension Radar - 1/3 width */}
            <div className="glass-card gradient-border-card rounded-xl p-6 animate-fade-in delay-300">
              <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Dimension Breakdown
              </h3>
              <DimensionRadar scores={dimensionScores} size={240} />
            </div>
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
            <div className="lg:col-span-2 glass-card gradient-border-card rounded-xl p-6 animate-fade-in delay-200">
              <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
                Recent Interactions
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-[10px] uppercase tracking-[0.1em] text-[var(--muted-foreground)] border-b border-[var(--border)]">
                      <th className="pb-3 font-semibold">Time</th>
                      <th className="pb-3 font-semibold">Tool</th>
                      <th className="pb-3 font-semibold">AES</th>
                      <th className="pb-3 font-semibold hidden sm:table-cell">
                        Top Dimension
                      </th>
                      <th className="pb-3 font-semibold hidden md:table-cell">Tip</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentInteractions.map((interaction, idx) => (
                      <tr
                        key={interaction.id}
                        className={`border-b border-[var(--border)]/30 last:border-0 transition-all duration-200 group hover:bg-[var(--primary)]/[0.03] ${
                          idx % 2 === 1 ? "bg-[var(--secondary)]/20" : ""
                        }`}
                        style={{
                          borderLeft: "2px solid transparent",
                        }}
                        onMouseEnter={(e) => {
                          (e.currentTarget as HTMLElement).style.borderLeftColor =
                            "var(--primary)";
                        }}
                        onMouseLeave={(e) => {
                          (e.currentTarget as HTMLElement).style.borderLeftColor =
                            "transparent";
                        }}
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
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Weekly Insight - 1/3 */}
            <div className="glass-card gradient-border-card rounded-xl overflow-hidden animate-fade-in delay-300">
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
                            {opp.tip.split(".")[0]}.
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Row 4: Active Goals Widget */}
      {!loading && (
        <div className="animate-fade-in delay-400">
          <SectionLabel>Goals</SectionLabel>
          <ActiveGoalsWidget />
        </div>
      )}
    </div>
  );
}

function ActiveGoalsWidget() {
  const mockStats: UserStats = useMemo(() => {
    const totalPrompts = mockDailyMetrics.reduce((sum, d) => sum + d.promptCount, 0);
    const pesValues = mockDailyMetrics.map((d) => d.avgPes);
    const first7Avg = pesValues.slice(0, 7).reduce((a, b) => a + b, 0) / 7;
    const last7Avg = pesValues.slice(-7).reduce((a, b) => a + b, 0) / 7;
    return {
      currentStreak: 5,
      longestStreak: 12,
      totalPrompts,
      currentPes: pesValues[pesValues.length - 1],
      highestPes: Math.max(...pesValues),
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
  }, []);

  const goals = useMemo(() => getAllGoals(mockStats), [mockStats]);
  const dailyGoals = goals.filter((g) => g.type === "daily");
  const completedCount = dailyGoals.filter((g) => checkGoalCompletion(g)).length;

  return (
    <div className="glass-card gradient-border-card rounded-xl p-6">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-semibold text-[var(--foreground)] flex items-center gap-2">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
          Today&apos;s Goals
        </h3>
        <Link
          href="/dashboard/goals"
          className="text-xs text-[var(--primary)] hover:text-[var(--primary-light)] transition-colors flex items-center gap-1"
        >
          View all
          <ChevronRight className="h-3 w-3" />
        </Link>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {dailyGoals.map((goal) => {
          const completed = checkGoalCompletion(goal);
          const progress = Math.round((goal.current / goal.target) * 100);
          return (
            <div
              key={goal.id}
              className={`rounded-lg p-4 border transition-all duration-200 ${
                completed
                  ? "border-emerald-500/30 bg-emerald-500/5"
                  : "border-white/10 bg-white/[0.02]"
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
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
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

      <div className="mt-3 text-center text-xs text-[var(--muted-foreground)]">
        {completedCount}/{dailyGoals.length} daily goals completed
      </div>
    </div>
  );
}
