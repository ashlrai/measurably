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
} from "lucide-react";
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
import { dailyMetrics as mockDailyMetrics } from "@/lib/mock-data";

function MetricCard({
  label,
  value,
  subtitle,
  icon: Icon,
  trend,
}: {
  label: string;
  value: React.ReactNode;
  subtitle?: string;
  icon: React.ElementType;
  trend?: { value: number; positive: boolean };
}) {
  return (
    <div className="glass-card rounded-xl p-6 animate-fade-in">
      <div className="flex items-start justify-between mb-3">
        <div className="h-10 w-10 rounded-lg bg-[var(--primary)]/10 flex items-center justify-center">
          <Icon className="h-5 w-5 text-[var(--primary)]" />
        </div>
        {trend && (
          <div
            className={`flex items-center gap-1 text-xs font-medium ${
              trend.positive ? "text-emerald-400" : "text-red-400"
            }`}
          >
            {trend.positive ? <TrendingUp className="h-3.5 w-3.5" /> : <TrendingDown className="h-3.5 w-3.5" />}
            {trend.positive ? "+" : ""}
            {trend.value}%
          </div>
        )}
      </div>
      <p className="text-2xl font-bold text-[var(--foreground)]">{value}</p>
      <p className="text-xs text-[var(--muted-foreground)] mt-1">{label}</p>
      {subtitle && <p className="text-[10px] text-[var(--muted-foreground)] mt-0.5">{subtitle}</p>}
    </div>
  );
}

function MetricCardSkeleton() {
  return (
    <div className="glass-card rounded-xl p-6">
      <div className="flex items-start justify-between mb-3">
        <Skeleton className="h-10 w-10" />
        <Skeleton className="h-4 w-12" />
      </div>
      <Skeleton className="h-8 w-20 mt-2" />
      <Skeleton className="h-3 w-28 mt-2" />
    </div>
  );
}

function ToolIcon({ tool }: { tool: "chatgpt" | "claude" }) {
  return (
    <span
      className={`inline-flex items-center justify-center h-6 w-6 rounded-md text-[10px] font-bold ${
        tool === "chatgpt"
          ? "bg-emerald-500/15 text-emerald-400"
          : "bg-orange-500/15 text-orange-400"
      }`}
    >
      {tool === "chatgpt" ? "G" : "C"}
    </span>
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
    <div className="space-y-6 pb-20 lg:pb-0">
      {/* Page header */}
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[var(--foreground)]">Overview</h1>
          <p className="text-sm text-[var(--muted-foreground)] mt-1">
            Your AI effectiveness at a glance
          </p>
        </div>
        {!loading && (
          <div className="flex items-center gap-3">
            {/* Streak badge */}
            <div
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium ${
                streak.isAtRisk
                  ? "bg-amber-500/10 text-amber-400"
                  : streak.currentStreak >= 7
                  ? "bg-orange-500/10 text-orange-400"
                  : "bg-emerald-500/10 text-emerald-400"
              }`}
            >
              <Flame className="h-4 w-4" />
              {streak.currentStreak}d streak
            </div>
            {/* Level badge */}
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--primary)]/10 text-sm font-medium text-[var(--primary)]">
              Lv.{level.level} {level.title}
            </div>
          </div>
        )}
      </div>

      {isDemo && !loading && <DemoBanner />}

      {/* Row 1: Key Metric Cards */}
      {loading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <MetricCardSkeleton key={i} />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <MetricCard
            label="Today's PES Score"
            value={<ScoreBadge score={todayMetrics.pesScore} size="lg" />}
            subtitle="Prompt Effectiveness Score"
            icon={Zap}
            trend={{ value: 5, positive: true }}
          />
          <MetricCard
            label="Total Prompts Today"
            value={todayMetrics.totalPrompts}
            icon={MessageSquare}
          />
          <MetricCard
            label="Token Efficiency"
            value={`${todayMetrics.tokenEfficiency}%`}
            subtitle="Output quality per token"
            icon={Gauge}
          />
          <MetricCard
            label="Improvement"
            value={`+${todayMetrics.weekOverWeekChange}%`}
            subtitle="vs last week"
            icon={ArrowUpRight}
            trend={{ value: todayMetrics.weekOverWeekChange, positive: todayMetrics.weekOverWeekChange > 0 }}
          />
        </div>
      )}

      {/* Row 2: Charts */}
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
          {/* PES Trend - 2/3 width */}
          <div className="lg:col-span-2 glass-card rounded-xl p-6 animate-fade-in">
            <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4">
              PES Trend — Last 30 Days
            </h3>
            <TrendChart data={trendData} height={220} label="Daily Average PES" />
          </div>

          {/* Dimension Radar - 1/3 width */}
          <div className="glass-card rounded-xl p-6 animate-fade-in">
            <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4">
              Dimension Breakdown
            </h3>
            <DimensionRadar scores={dimensionScores} size={240} />
          </div>
        </div>
      )}

      {/* Row 3: Recent Interactions + Weekly Insight */}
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
          <div className="lg:col-span-2 glass-card rounded-xl p-6 animate-fade-in">
            <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4">
              Recent Interactions
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-[var(--muted-foreground)] border-b border-[var(--border)]">
                    <th className="pb-3 font-medium">Time</th>
                    <th className="pb-3 font-medium">Tool</th>
                    <th className="pb-3 font-medium">PES</th>
                    <th className="pb-3 font-medium hidden sm:table-cell">Top Dimension</th>
                    <th className="pb-3 font-medium hidden md:table-cell">Tip</th>
                  </tr>
                </thead>
                <tbody>
                  {recentInteractions.map((interaction) => (
                    <tr
                      key={interaction.id}
                      className="border-b border-[var(--border)]/50 last:border-0 hover:bg-[var(--secondary)]/30 transition-colors"
                    >
                      <td className="py-3 text-[var(--muted-foreground)]">{interaction.time}</td>
                      <td className="py-3">
                        <ToolIcon tool={interaction.tool} />
                      </td>
                      <td className="py-3">
                        <ScoreBadge score={interaction.pesScore} size="sm" />
                      </td>
                      <td className="py-3 text-[var(--foreground)] hidden sm:table-cell">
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
          <div className="glass-card rounded-xl p-6 animate-fade-in">
            <div className="flex items-center gap-2 mb-4">
              <div className="h-8 w-8 rounded-lg bg-amber-500/10 flex items-center justify-center">
                <Zap className="h-4 w-4 text-amber-400" />
              </div>
              <h3 className="text-sm font-semibold text-[var(--foreground)]">Weekly Insight</h3>
            </div>
            <p className="text-sm text-[var(--foreground)] leading-relaxed">
              {weeklyInsight.summary}
            </p>
            <div className="mt-4 pt-4 border-t border-[var(--border)]">
              <p className="text-xs font-medium text-[var(--muted-foreground)] mb-2">
                Quick Wins
              </p>
              <ul className="space-y-2">
                {weeklyInsight.growthOpportunities.slice(0, 2).map((opp) => (
                  <li key={opp.area} className="text-xs text-[var(--foreground)]">
                    <span className="font-medium text-[var(--primary)]">{opp.area}:</span>{" "}
                    {opp.tip.split(".")[0]}.
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
