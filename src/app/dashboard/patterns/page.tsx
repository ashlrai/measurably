"use client";

import { useMemo } from "react";
import {
  TrendingUp,
  TrendingDown,
  Minus,
  Dna,
  Target,
  Zap,
  BarChart3,
  GitBranch,
  Lightbulb,
  ArrowUp,
  Clock,
  FileText,
  Shuffle,
} from "lucide-react";
import ScoreBadge from "@/components/ui/score-badge";
import TrendChart from "@/components/ui/trend-chart";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoBanner } from "@/components/ui/demo-banner";
import { useDashboardOverview, useAnalytics } from "@/hooks/use-dashboard-data";
import { UpgradeGate } from "@/components/upgrade-gate";
import { TOOL_META } from "@/components/tool-badge";
import type { Interaction, DailyMetric } from "@/lib/mock-data";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DIMENSION_KEYS = [
  "Specificity",
  "Context Engineering",
  "Task Decomposition",
  "Iteration Quality",
  "Token Efficiency",
  "Output Specification",
] as const;

const DIMENSION_SHORT: Record<string, string> = {
  Specificity: "Spec",
  "Context Engineering": "Context",
  "Task Decomposition": "Decomp",
  "Iteration Quality": "Iteration",
  "Token Efficiency": "Tokens",
  "Output Specification": "Output",
};

// ---------------------------------------------------------------------------
// Pattern Analysis Helpers
// ---------------------------------------------------------------------------

type WeakestDimResult = {
  dimension: string;
  average: number;
  trendData: { date: string; value: number }[];
};

function computeWeakestDimension(
  interactions: Interaction[],
  dimensionTrends: Record<string, { date: string; value: number }[]>,
): WeakestDimResult | null {
  // Aggregate dimension mentions from interactions
  const dimScores: Record<string, number[]> = {};
  for (const dim of DIMENSION_KEYS) {
    const trend = dimensionTrends[dim];
    if (trend && trend.length > 0) {
      dimScores[dim] = trend.map((t) => t.value);
    }
  }

  let weakest: string | null = null;
  let lowestAvg = Infinity;

  for (const [dim, scores] of Object.entries(dimScores)) {
    if (scores.length === 0) continue;
    const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
    if (avg < lowestAvg) {
      lowestAvg = avg;
      weakest = dim;
    }
  }

  if (!weakest) return null;

  return {
    dimension: weakest,
    average: Math.round(lowestAvg),
    trendData: dimensionTrends[weakest] ?? [],
  };
}

type ToolDimMatrix = Record<string, Record<string, number>>;

function computeToolDimMatrix(
  toolComparison: Record<string, { avgPes: number; totalPrompts: number; topDimension: string; weakDimension: string }>,
  dimensionTrends: Record<string, { date: string; value: number }[]>,
): { matrix: ToolDimMatrix; tools: string[]; bestPair: { tool: string; dim: string; diff: number; otherTool: string } | null } {
  const tools = Object.keys(toolComparison);
  const matrix: ToolDimMatrix = {};

  // Build approximate per-tool dimension scores
  // Since we don't have per-tool per-dimension data directly,
  // we estimate from tool's avg AES and its top/weak dimensions
  for (const tool of tools) {
    const tc = toolComparison[tool];
    matrix[tool] = {};
    for (const dim of DIMENSION_KEYS) {
      const trendData = dimensionTrends[dim];
      const baseAvg = trendData && trendData.length > 0
        ? trendData.reduce((a, b) => a + b.value, 0) / trendData.length
        : 50;

      // Adjust based on whether this is the tool's strength or weakness
      let adjustment = 0;
      if (dim === tc.topDimension) adjustment = 8;
      else if (dim === tc.weakDimension) adjustment = -8;

      // Scale by how the tool's avg AES differs from baseline (60)
      const toolOffset = (tc.avgPes - 60) * 0.3;
      matrix[tool][dim] = Math.round(Math.max(0, Math.min(100, baseAvg + adjustment + toolOffset)));
    }
  }

  // Find the biggest cross-tool dimension difference
  let bestPair: { tool: string; dim: string; diff: number; otherTool: string } | null = null;
  if (tools.length >= 2) {
    for (const dim of DIMENSION_KEYS) {
      for (let i = 0; i < tools.length; i++) {
        for (let j = i + 1; j < tools.length; j++) {
          const diff = Math.abs(matrix[tools[i]][dim] - matrix[tools[j]][dim]);
          if (!bestPair || diff > bestPair.diff) {
            const isBetter = matrix[tools[i]][dim] > matrix[tools[j]][dim];
            bestPair = {
              tool: isBetter ? tools[i] : tools[j],
              dim,
              diff,
              otherTool: isBetter ? tools[j] : tools[i],
            };
          }
        }
      }
    }
  }

  return { matrix, tools, bestPair };
}

type ImprovementVelocity = {
  pointsPerWeek: number;
  trend: "up" | "down" | "stable";
  sparkline: { date: string; value: number }[];
};

function computeImprovementVelocity(dailyMetrics: DailyMetric[]): ImprovementVelocity {
  if (dailyMetrics.length < 7) {
    return { pointsPerWeek: 0, trend: "stable", sparkline: dailyMetrics.map((d) => ({ date: d.date, value: d.avgPes })) };
  }

  // Compute weekly averages
  const weeklyAvgs: { date: string; value: number }[] = [];
  for (let i = 0; i < dailyMetrics.length; i += 7) {
    const chunk = dailyMetrics.slice(i, i + 7);
    const avg = chunk.reduce((s, d) => s + d.avgPes, 0) / chunk.length;
    weeklyAvgs.push({ date: chunk[0].date, value: Math.round(avg * 10) / 10 });
  }

  // Rate of change across the last two weeks
  const lastWeek = dailyMetrics.slice(-7);
  const prevWeek = dailyMetrics.slice(-14, -7);

  const lastAvg = lastWeek.reduce((s, d) => s + d.avgPes, 0) / lastWeek.length;
  const prevAvg = prevWeek.length > 0
    ? prevWeek.reduce((s, d) => s + d.avgPes, 0) / prevWeek.length
    : lastAvg;

  const pointsPerWeek = Math.round((lastAvg - prevAvg) * 10) / 10;

  return {
    pointsPerWeek,
    trend: pointsPerWeek > 0.5 ? "up" : pointsPerWeek < -0.5 ? "down" : "stable",
    sparkline: dailyMetrics.map((d) => ({ date: d.date, value: d.avgPes })),
  };
}

type CommonPatterns = {
  lengthInsight: { longAvg: number; shortAvg: number; diff: number } | null;
  timeInsight: { morningAvg: number; eveningAvg: number; diff: number } | null;
  consistencyScore: number; // standard deviation
};

function computeCommonPatterns(interactions: Interaction[]): CommonPatterns {
  // Length analysis: use tokenCount as proxy for prompt length
  const longPrompts = interactions.filter((i) => i.tokenCount > 300);
  const shortPrompts = interactions.filter((i) => i.tokenCount <= 300);

  const longAvg = longPrompts.length > 0
    ? Math.round(longPrompts.reduce((s, i) => s + i.pesScore, 0) / longPrompts.length)
    : 0;
  const shortAvg = shortPrompts.length > 0
    ? Math.round(shortPrompts.reduce((s, i) => s + i.pesScore, 0) / shortPrompts.length)
    : 0;

  const lengthInsight =
    longPrompts.length >= 2 && shortPrompts.length >= 2
      ? { longAvg, shortAvg, diff: longAvg - shortAvg }
      : null;

  // Time-of-day analysis (morning = before 12, evening = after 5)
  const morning = interactions.filter((i) => {
    const hour = parseHour(i.time);
    return hour !== null && hour < 12;
  });
  const evening = interactions.filter((i) => {
    const hour = parseHour(i.time);
    return hour !== null && hour >= 17;
  });

  const morningAvg = morning.length > 0
    ? Math.round(morning.reduce((s, i) => s + i.pesScore, 0) / morning.length)
    : 0;
  const eveningAvg = evening.length > 0
    ? Math.round(evening.reduce((s, i) => s + i.pesScore, 0) / evening.length)
    : 0;

  const timeInsight =
    morning.length >= 2 && evening.length >= 2
      ? { morningAvg, eveningAvg, diff: morningAvg - eveningAvg }
      : null;

  // Consistency (standard deviation of scores)
  const scores = interactions.map((i) => i.pesScore);
  const mean = scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
  const variance = scores.length > 0
    ? scores.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / scores.length
    : 0;
  const consistencyScore = Math.round(Math.sqrt(variance));

  return { lengthInsight, timeInsight, consistencyScore };
}

function parseHour(timeStr: string): number | null {
  // Parses "9:30 AM" or "2:15 PM" or "14:30" formats
  const match = timeStr.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!match) return null;
  let hour = parseInt(match[1], 10);
  const ampm = match[3]?.toUpperCase();
  if (ampm === "PM" && hour !== 12) hour += 12;
  if (ampm === "AM" && hour === 12) hour = 0;
  return hour;
}

type DimCorrelation = {
  dim: string;
  highAesAvg: number;
  lowAesAvg: number;
  threshold: number;
};

function computeDimensionCorrelations(
  dimensionTrends: Record<string, { date: string; value: number }[]>,
): DimCorrelation[] {
  const results: DimCorrelation[] = [];

  for (const dim of DIMENSION_KEYS) {
    const trend = dimensionTrends[dim];
    if (!trend || trend.length < 5) continue;

    // Split into "high" (>70) and "low" (<= 70) days for this dimension
    const highDays = trend.filter((t) => t.value >= 70);
    const lowDays = trend.filter((t) => t.value < 70);

    if (highDays.length < 2 || lowDays.length < 2) continue;

    // Compute overall AES approximation for those days
    // We use the average across all dimensions for those dates
    const allDims = Object.values(dimensionTrends);

    function avgAesForDates(dates: Set<string>): number {
      let sum = 0;
      let count = 0;
      for (const dt of allDims) {
        for (const point of dt) {
          if (dates.has(point.date)) {
            sum += point.value;
            count++;
          }
        }
      }
      return count > 0 ? Math.round(sum / count) : 0;
    }

    const highDates = new Set(highDays.map((d) => d.date));
    const lowDates = new Set(lowDays.map((d) => d.date));

    const highAesAvg = avgAesForDates(highDates);
    const lowAesAvg = avgAesForDates(lowDates);

    if (highAesAvg - lowAesAvg >= 3) {
      results.push({ dim, highAesAvg, lowAesAvg, threshold: 70 });
    }
  }

  return results.sort((a, b) => (b.highAesAvg - b.lowAesAvg) - (a.highAesAvg - a.lowAesAvg));
}

type Recommendation = {
  title: string;
  description: string;
  impact: "high" | "medium" | "low";
};

function generateRecommendations(
  weakest: WeakestDimResult | null,
  bestPair: { tool: string; dim: string; diff: number; otherTool: string } | null,
  velocity: ImprovementVelocity,
  patterns: CommonPatterns,
  correlations: DimCorrelation[],
): Recommendation[] {
  const recs: Recommendation[] = [];

  if (weakest) {
    const potentialGain = Math.round((100 - weakest.average) * 0.15);
    recs.push({
      title: `Focus on ${weakest.dimension}`,
      description: `Improving your ${weakest.dimension.toLowerCase()} by 10 points would raise your AES by ~${potentialGain} points. This is your consistently lowest-scoring dimension at ${weakest.average} avg.`,
      impact: "high",
    });
  }

  if (bestPair && bestPair.diff >= 5) {
    const toolLabel = TOOL_META[bestPair.otherTool]?.label ?? bestPair.otherTool;
    const betterLabel = TOOL_META[bestPair.tool]?.label ?? bestPair.tool;
    recs.push({
      title: `Improve ${DIMENSION_SHORT[bestPair.dim] ?? bestPair.dim} on ${toolLabel}`,
      description: `Your ${bestPair.dim.toLowerCase()} drops ${bestPair.diff} points on ${toolLabel} vs ${betterLabel}. Try applying the same prompting techniques across tools.`,
      impact: "medium",
    });
  }

  if (patterns.lengthInsight && patterns.lengthInsight.diff > 5) {
    recs.push({
      title: "Write more detailed prompts",
      description: `Your longer prompts score ${patterns.lengthInsight.diff} points higher on average (${patterns.lengthInsight.longAvg} vs ${patterns.lengthInsight.shortAvg}). Adding context and specificity pays off.`,
      impact: "medium",
    });
  }

  if (patterns.consistencyScore > 12) {
    recs.push({
      title: "Focus on consistency",
      description: `Your scores vary by ±${patterns.consistencyScore} points. Using prompt templates or checklists can help maintain quality across sessions.`,
      impact: "low",
    });
  }

  if (correlations.length > 0) {
    const top = correlations[0];
    recs.push({
      title: `Keep ${top.dim} above ${top.threshold}`,
      description: `When your ${top.dim.toLowerCase()} scores ${top.threshold}+, your overall AES averages ${top.highAesAvg} (vs ${top.lowAesAvg} otherwise). This dimension is a key lever.`,
      impact: "high",
    });
  }

  if (velocity.trend === "up") {
    recs.push({
      title: "Maintain your momentum",
      description: `You're improving at ${velocity.pointsPerWeek} points/week. Keep experimenting with new techniques and reviewing your coaching tips.`,
      impact: "low",
    });
  } else if (velocity.trend === "down") {
    recs.push({
      title: "Reverse the decline",
      description: `Your AES dropped ${Math.abs(velocity.pointsPerWeek)} points last week. Review recent prompts to identify what changed in your approach.`,
      impact: "high",
    });
  }

  return recs;
}

// ---------------------------------------------------------------------------
// Sub-Components
// ---------------------------------------------------------------------------

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="readout text-[10px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mb-2 opacity-60">
      {children}
    </p>
  );
}

function PatternCard({
  icon: Icon,
  iconColor,
  iconBg,
  title,
  subtitle,
  delay,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  iconColor: string;
  iconBg: string;
  title: string;
  subtitle?: string;
  delay?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`glass-card gradient-border-card rounded-xl overflow-hidden animate-fade-in ${delay ?? ""} glow-effect`}
    >
      <div className="p-6">
        <div className="flex items-center gap-3 mb-5">
          <div className={`h-9 w-9 rounded-lg flex items-center justify-center ${iconBg}`}>
            <Icon className={`h-4.5 w-4.5 ${iconColor}`} />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[var(--foreground)] tracking-tight">{title}</h3>
            {subtitle && (
              <p className="text-xs text-[var(--muted-foreground)] mt-0.5">{subtitle}</p>
            )}
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

function HeatCell({ value }: { value: number }) {
  const bg =
    value >= 75
      ? "bg-emerald-500/20 text-emerald-400"
      : value >= 60
      ? "bg-teal-500/20 text-teal-400"
      : value >= 45
      ? "bg-amber-500/20 text-amber-400"
      : "bg-red-500/20 text-red-400";

  return (
    <td className={`px-2 py-2 text-center text-xs font-semibold rounded-md ${bg}`}>
      {value}
    </td>
  );
}

function ImpactBadge({ impact }: { impact: "high" | "medium" | "low" }) {
  const config = {
    high: { bg: "bg-red-500/10", border: "border-red-500/20", text: "text-red-400", label: "High Impact" },
    medium: { bg: "bg-amber-500/10", border: "border-amber-500/20", text: "text-amber-400", label: "Medium" },
    low: { bg: "bg-cyan-500/10", border: "border-cyan-500/20", text: "text-cyan-400", label: "Quick Win" },
  }[impact];

  return (
    <span className={`inline-flex items-center gap-1.5 text-[10px] font-semibold px-2.5 py-1 rounded-full border ${config.bg} ${config.border} ${config.text}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${config.text.replace("text-", "bg-")}`} />
      {config.label}
    </span>
  );
}

function TrendBadge({ value, suffix = "pts/wk" }: { value: number; suffix?: string }) {
  if (value > 0) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 ring-1 ring-emerald-500/20">
        <TrendingUp className="h-3 w-3" />
        +{value} {suffix}
      </span>
    );
  }
  if (value < 0) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-red-500/10 text-red-400 ring-1 ring-red-500/20">
        <TrendingDown className="h-3 w-3" />
        {value} {suffix}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[var(--secondary)] text-[var(--muted-foreground)] ring-1 ring-[var(--border)]">
      <Minus className="h-3 w-3" />
      Stable
    </span>
  );
}

// ---------------------------------------------------------------------------
// Skeleton
// ---------------------------------------------------------------------------

function PatternsSkeleton() {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="glass-card rounded-xl p-6">
            <div className="flex items-center gap-3 mb-5">
              <Skeleton className="h-9 w-9 rounded-lg" />
              <div>
                <Skeleton className="h-4 w-36 mb-1" />
                <Skeleton className="h-3 w-48" />
              </div>
            </div>
            <Skeleton className="h-32 w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Page
// ---------------------------------------------------------------------------

export default function PatternsPage() {
  const { data: overviewData, loading: overviewLoading, isDemo } = useDashboardOverview();
  const { data: analyticsData, loading: analyticsLoading } = useAnalytics();

  const loading = overviewLoading || analyticsLoading;

  const { recentInteractions } = overviewData;
  const { toolComparison, dimensionTrends, dailyMetrics } = analyticsData;

  // Compute all patterns
  const weakestDim = useMemo(
    () => computeWeakestDimension(recentInteractions, dimensionTrends),
    [recentInteractions, dimensionTrends],
  );

  const { matrix: toolDimMatrix, tools, bestPair } = useMemo(
    () => computeToolDimMatrix(toolComparison, dimensionTrends),
    [toolComparison, dimensionTrends],
  );

  const velocity = useMemo(
    () => computeImprovementVelocity(dailyMetrics),
    [dailyMetrics],
  );

  const patterns = useMemo(
    () => computeCommonPatterns(recentInteractions),
    [recentInteractions],
  );

  const correlations = useMemo(
    () => computeDimensionCorrelations(dimensionTrends),
    [dimensionTrends],
  );

  const recommendations = useMemo(
    () => generateRecommendations(weakestDim, bestPair, velocity, patterns, correlations),
    [weakestDim, bestPair, velocity, patterns, correlations],
  );

  return (
    <UpgradeGate feature="analytics" featureLabel="Prompt Patterns">
      <div className="space-y-8 pb-20 lg:pb-0">
        {/* Page header */}
        <div className="animate-fade-in">
          <SectionLabel>Pattern Analysis</SectionLabel>
          <h1 className="text-2xl font-bold text-[var(--foreground)] tracking-tight">
            Prompt Patterns
          </h1>
          <p className="text-sm text-[var(--muted-foreground)] mt-1">
            Deep analysis of your prompting habits, strengths, and blind spots
          </p>
        </div>

        {isDemo && !loading && <DemoBanner />}

        {loading ? (
          <PatternsSkeleton />
        ) : (
          <>
            {/* Row 1: Weakest Dimension + Improvement Velocity */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 animate-fade-in delay-100">
              {/* 1. Weakest Dimension Over Time */}
              <PatternCard
                icon={Target}
                iconColor="text-red-400"
                iconBg="bg-red-500/10"
                title="Weakest Dimension"
                subtitle="Consistently lowest-scoring area"
              >
                {weakestDim ? (
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <div>
                        <p className="text-sm text-[var(--foreground)]">
                          Your weakest area is{" "}
                          <span className="font-bold text-[var(--primary)]">
                            {weakestDim.dimension}
                          </span>
                        </p>
                        <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
                          Averaging {weakestDim.average} across your recent prompts
                        </p>
                      </div>
                      <ScoreBadge score={weakestDim.average} size="lg" />
                    </div>
                    <TrendChart
                      data={weakestDim.trendData}
                      height={140}
                      color="#ef4444"
                      showDots={false}
                      label={`${weakestDim.dimension} trend`}
                    />
                  </div>
                ) : (
                  <p className="text-sm text-[var(--muted-foreground)]">
                    Not enough data to identify your weakest dimension yet.
                  </p>
                )}
              </PatternCard>

              {/* 3. Improvement Velocity */}
              <PatternCard
                icon={Zap}
                iconColor="text-emerald-400"
                iconBg="bg-emerald-500/10"
                title="Improvement Velocity"
                subtitle="Week-over-week AES trajectory"
              >
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <p className="text-2xl font-bold text-[var(--foreground)]">
                        {velocity.pointsPerWeek > 0 ? "+" : ""}
                        {velocity.pointsPerWeek}
                      </p>
                      <p className="text-xs text-[var(--muted-foreground)]">points/week</p>
                    </div>
                    <TrendBadge value={velocity.pointsPerWeek} />
                  </div>
                  <TrendChart
                    data={velocity.sparkline}
                    height={140}
                    color={velocity.trend === "up" ? "#10b981" : velocity.trend === "down" ? "#ef4444" : "#14b8a6"}
                    showDots={false}
                    label="AES trajectory"
                  />
                </div>
              </PatternCard>
            </div>

            {/* Row 2: Tool × Dimension Matrix */}
            <div className="animate-fade-in delay-200">
              <PatternCard
                icon={BarChart3}
                iconColor="text-[var(--primary)]"
                iconBg="bg-[var(--primary)]/10"
                title="Tool-Specific Strengths"
                subtitle={
                  bestPair
                    ? `You're ${bestPair.diff} points better at ${DIMENSION_SHORT[bestPair.dim] ?? bestPair.dim} on ${TOOL_META[bestPair.tool]?.label ?? bestPair.tool} vs ${TOOL_META[bestPair.otherTool]?.label ?? bestPair.otherTool}`
                    : "Dimension scores by tool"
                }
              >
                <div className="overflow-x-auto -mx-2">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr>
                        <th className="text-left px-2 py-2 text-[var(--muted-foreground)] font-medium">
                          Tool
                        </th>
                        {DIMENSION_KEYS.map((dim) => (
                          <th
                            key={dim}
                            className="px-2 py-2 text-center text-[var(--muted-foreground)] font-medium"
                          >
                            {DIMENSION_SHORT[dim]}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {tools.map((tool) => {
                        const meta = TOOL_META[tool];
                        return (
                          <tr key={tool} className="border-t border-[var(--border)]/30">
                            <td className="px-2 py-2 text-sm font-semibold text-[var(--foreground)] whitespace-nowrap">
                              <span className="flex items-center gap-2">
                                <span
                                  className="h-2 w-2 rounded-full flex-shrink-0"
                                  style={{ backgroundColor: meta?.color ?? "#64748b" }}
                                />
                                {meta?.label ?? tool}
                              </span>
                            </td>
                            {DIMENSION_KEYS.map((dim) => (
                              <HeatCell key={dim} value={toolDimMatrix[tool]?.[dim] ?? 0} />
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </PatternCard>
            </div>

            {/* Row 3: Common Patterns + Dimension Correlations */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 animate-fade-in delay-300">
              {/* 4. Common Patterns */}
              <PatternCard
                icon={Dna}
                iconColor="text-amber-400"
                iconBg="bg-amber-500/10"
                title="Common Patterns"
                subtitle="Behavioral insights from your history"
              >
                <div className="space-y-4">
                  {/* Length insight */}
                  {patterns.lengthInsight ? (
                    <div className="flex items-start gap-3 bg-[var(--secondary)]/30 rounded-lg p-3 border border-[var(--border)]/50">
                      <div className="h-7 w-7 rounded-lg bg-[var(--primary)]/10 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <FileText className="h-3.5 w-3.5 text-[var(--primary)]" />
                      </div>
                      <div>
                        <p className="text-xs font-semibold text-[var(--foreground)]">
                          {patterns.lengthInsight.diff > 0 ? "Longer prompts score higher" : "Shorter prompts score higher"}
                        </p>
                        <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
                          Detailed prompts ({">"}300 tokens) average{" "}
                          <span className="font-semibold text-[var(--foreground)]">{patterns.lengthInsight.longAvg}</span>
                          {" "}vs concise prompts at{" "}
                          <span className="font-semibold text-[var(--foreground)]">{patterns.lengthInsight.shortAvg}</span>
                          {" "}({Math.abs(patterns.lengthInsight.diff)} pt difference)
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start gap-3 bg-[var(--secondary)]/30 rounded-lg p-3 border border-[var(--border)]/50">
                      <div className="h-7 w-7 rounded-lg bg-[var(--secondary)] flex items-center justify-center flex-shrink-0 mt-0.5">
                        <FileText className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
                      </div>
                      <p className="text-xs text-[var(--muted-foreground)]">
                        Need more prompts to analyze length patterns
                      </p>
                    </div>
                  )}

                  {/* Time-of-day insight */}
                  {patterns.timeInsight ? (
                    <div className="flex items-start gap-3 bg-[var(--secondary)]/30 rounded-lg p-3 border border-[var(--border)]/50">
                      <div className="h-7 w-7 rounded-lg bg-amber-500/10 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Clock className="h-3.5 w-3.5 text-amber-400" />
                      </div>
                      <div>
                        <p className="text-xs font-semibold text-[var(--foreground)]">
                          {patterns.timeInsight.diff > 0
                            ? `Morning prompts score ${Math.abs(patterns.timeInsight.diff)} points higher`
                            : patterns.timeInsight.diff < 0
                            ? `Evening prompts score ${Math.abs(patterns.timeInsight.diff)} points higher`
                            : "Similar scores throughout the day"}
                        </p>
                        <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
                          Morning avg:{" "}
                          <span className="font-semibold text-[var(--foreground)]">{patterns.timeInsight.morningAvg}</span>
                          {" "}| Evening avg:{" "}
                          <span className="font-semibold text-[var(--foreground)]">{patterns.timeInsight.eveningAvg}</span>
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start gap-3 bg-[var(--secondary)]/30 rounded-lg p-3 border border-[var(--border)]/50">
                      <div className="h-7 w-7 rounded-lg bg-[var(--secondary)] flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Clock className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
                      </div>
                      <p className="text-xs text-[var(--muted-foreground)]">
                        Need morning and evening data to compare
                      </p>
                    </div>
                  )}

                  {/* Consistency */}
                  <div className="flex items-start gap-3 bg-[var(--secondary)]/30 rounded-lg p-3 border border-[var(--border)]/50">
                    <div className={`h-7 w-7 rounded-lg flex items-center justify-center flex-shrink-0 mt-0.5 ${
                      patterns.consistencyScore <= 10
                        ? "bg-emerald-500/10"
                        : patterns.consistencyScore <= 15
                        ? "bg-amber-500/10"
                        : "bg-red-500/10"
                    }`}>
                      <Shuffle className={`h-3.5 w-3.5 ${
                        patterns.consistencyScore <= 10
                          ? "text-emerald-400"
                          : patterns.consistencyScore <= 15
                          ? "text-amber-400"
                          : "text-red-400"
                      }`} />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-[var(--foreground)]">
                        Consistency: ±{patterns.consistencyScore} points
                      </p>
                      <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
                        {patterns.consistencyScore <= 10
                          ? "Very consistent — your quality is reliable across prompts"
                          : patterns.consistencyScore <= 15
                          ? "Moderate variation — some prompts are significantly better than others"
                          : "High variation — focus on maintaining a baseline quality checklist"}
                      </p>
                    </div>
                  </div>
                </div>
              </PatternCard>

              {/* 5. Dimension Correlations */}
              <PatternCard
                icon={GitBranch}
                iconColor="text-cyan-400"
                iconBg="bg-cyan-500/10"
                title="Dimension Correlations"
                subtitle="How each dimension impacts overall AES"
              >
                {correlations.length > 0 ? (
                  <div className="space-y-3">
                    {correlations.slice(0, 4).map((corr) => (
                      <div
                        key={corr.dim}
                        className="bg-[var(--secondary)]/30 rounded-lg p-3 border border-[var(--border)]/50"
                      >
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-semibold text-[var(--foreground)]">
                            {corr.dim}
                          </span>
                          <span className="text-[10px] text-[var(--muted-foreground)]">
                            threshold: {corr.threshold}+
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          {/* High bar */}
                          <div className="flex-1">
                            <div className="flex items-center justify-between mb-1">
                              <span className="text-[10px] text-emerald-400 font-medium">
                                When {corr.threshold}+
                              </span>
                              <span className="text-xs font-bold text-emerald-400">{corr.highAesAvg}</span>
                            </div>
                            <div className="w-full h-2 rounded-full bg-[var(--secondary)] overflow-hidden">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${corr.highAesAvg}%`,
                                  background: "linear-gradient(90deg, #34d399, #10b981)",
                                }}
                              />
                            </div>
                          </div>
                          {/* Low bar */}
                          <div className="flex-1">
                            <div className="flex items-center justify-between mb-1">
                              <span className="text-[10px] text-amber-400 font-medium">
                                Below {corr.threshold}
                              </span>
                              <span className="text-xs font-bold text-amber-400">{corr.lowAesAvg}</span>
                            </div>
                            <div className="w-full h-2 rounded-full bg-[var(--secondary)] overflow-hidden">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${corr.lowAesAvg}%`,
                                  background: "linear-gradient(90deg, #fbbf24, #f59e0b)",
                                }}
                              />
                            </div>
                          </div>
                        </div>
                        <p className="text-[10px] text-[var(--muted-foreground)] mt-2">
                          AES is {corr.highAesAvg - corr.lowAesAvg} points higher when {corr.dim.toLowerCase()} exceeds {corr.threshold}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-[var(--muted-foreground)]">
                    Not enough data to identify dimension correlations yet. Keep prompting to unlock deeper insights.
                  </p>
                )}
              </PatternCard>
            </div>

            {/* Row 4: Personalized Recommendations */}
            <div className="animate-fade-in delay-400">
              <PatternCard
                icon={Lightbulb}
                iconColor="text-amber-400"
                iconBg="bg-amber-500/10"
                title="Personalized Recommendations"
                subtitle="Actionable next steps based on your patterns"
              >
                {recommendations.length > 0 ? (
                  <div className="space-y-3">
                    {recommendations.map((rec, idx) => (
                      <div
                        key={idx}
                        className="flex items-start gap-4 bg-[var(--secondary)]/30 rounded-lg p-4 border border-[var(--border)]/50 hover:border-[var(--primary)]/20 transition-colors"
                      >
                        <div className={`shrink-0 h-8 w-8 rounded-lg flex items-center justify-center ${
                          rec.impact === "high"
                            ? "bg-red-500/10"
                            : rec.impact === "medium"
                            ? "bg-amber-500/10"
                            : "bg-cyan-500/10"
                        }`}>
                          <ArrowUp className={`h-4 w-4 ${
                            rec.impact === "high"
                              ? "text-red-400"
                              : rec.impact === "medium"
                              ? "text-amber-400"
                              : "text-cyan-400"
                          }`} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1 flex-wrap">
                            <span className="text-sm font-bold text-[var(--foreground)]">
                              {rec.title}
                            </span>
                            <ImpactBadge impact={rec.impact} />
                          </div>
                          <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">
                            {rec.description}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-[var(--muted-foreground)]">
                    Keep scoring prompts to generate personalized recommendations.
                  </p>
                )}
              </PatternCard>
            </div>
          </>
        )}
      </div>
    </UpgradeGate>
  );
}
