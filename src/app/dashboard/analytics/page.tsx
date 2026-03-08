"use client";

import { BarChart3, Cpu, TrendingUp, TrendingDown, Minus, ChevronDown } from "lucide-react";
import ScoreBadge from "@/components/ui/score-badge";
import TrendChart from "@/components/ui/trend-chart";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoBanner } from "@/components/ui/demo-banner";
import { useAnalytics } from "@/hooks/use-dashboard-data";

function ToolCard({
  name,
  data,
  color,
  label,
}: {
  name: string;
  data: { avgPes: number; totalPrompts: number; avgTokens: number; topDimension: string; weakDimension: string; trend: { date: string; value: number }[] };
  color: string;
  label: string;
}) {
  return (
    <div className="glass-card rounded-xl p-6 animate-fade-in">
      <div className="flex items-center gap-3 mb-4">
        <div
          className="h-10 w-10 rounded-lg flex items-center justify-center text-sm font-bold text-white"
          style={{ backgroundColor: color }}
        >
          {label}
        </div>
        <div>
          <h3 className="text-sm font-semibold text-[var(--foreground)]">{name}</h3>
          <p className="text-xs text-[var(--muted-foreground)]">{data.totalPrompts} prompts this month</p>
        </div>
        <div className="ml-auto">
          <ScoreBadge score={data.avgPes} size="lg" />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-4 mb-4">
        <div>
          <p className="text-xs text-[var(--muted-foreground)]">Avg Tokens</p>
          <p className="text-lg font-bold text-[var(--foreground)]">{data.avgTokens}</p>
        </div>
        <div>
          <p className="text-xs text-[var(--muted-foreground)]">Strongest</p>
          <p className="text-sm font-medium text-emerald-400">{data.topDimension}</p>
        </div>
        <div>
          <p className="text-xs text-[var(--muted-foreground)]">Weakest</p>
          <p className="text-sm font-medium text-orange-400">{data.weakDimension}</p>
        </div>
      </div>
      <TrendChart data={data.trend} height={140} color={color} showDots={false} />
    </div>
  );
}

function DimensionDetailCard({
  dimension,
  trendData,
}: {
  dimension: string;
  trendData: { date: string; value: number }[];
}) {
  const latestValue = trendData[trendData.length - 1]?.value ?? 0;
  const previousValue = trendData[trendData.length - 8]?.value ?? latestValue;
  const change = latestValue - previousValue;

  return (
    <details className="glass-card rounded-xl animate-fade-in group">
      <summary className="flex items-center justify-between p-6 cursor-pointer list-none">
        <div className="flex items-center gap-3">
          <ScoreBadge score={latestValue} size="md" />
          <div>
            <h4 className="text-sm font-semibold text-[var(--foreground)]">{dimension}</h4>
            <p className="text-xs text-[var(--muted-foreground)]">
              {change > 0 ? "+" : ""}
              {change} pts this week
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {change > 0 ? (
            <TrendingUp className="h-4 w-4 text-emerald-400" />
          ) : change < 0 ? (
            <TrendingDown className="h-4 w-4 text-red-400" />
          ) : (
            <Minus className="h-4 w-4 text-[var(--muted-foreground)]" />
          )}
          <ChevronDown className="h-4 w-4 text-[var(--muted-foreground)] transition-transform group-open:rotate-180" />
        </div>
      </summary>
      <div className="px-6 pb-6 pt-0">
        <TrendChart data={trendData} height={160} showDots={false} />
      </div>
    </details>
  );
}

function ToolCardSkeleton() {
  return (
    <div className="glass-card rounded-xl p-6">
      <div className="flex items-center gap-3 mb-4">
        <Skeleton className="h-10 w-10" />
        <div className="flex-1">
          <Skeleton className="h-4 w-24 mb-1" />
          <Skeleton className="h-3 w-32" />
        </div>
        <Skeleton className="h-8 w-12" />
      </div>
      <Skeleton className="h-[140px] w-full" />
    </div>
  );
}

function DimensionSkeleton() {
  return (
    <div className="glass-card rounded-xl p-6">
      <div className="flex items-center gap-3">
        <Skeleton className="h-8 w-12" />
        <div>
          <Skeleton className="h-4 w-24 mb-1" />
          <Skeleton className="h-3 w-20" />
        </div>
      </div>
    </div>
  );
}

export default function AnalyticsPage() {
  const { data, loading, isDemo } = useAnalytics();
  const { toolComparison, dimensionTrends, dailyMetrics } = data;

  const tokenData = dailyMetrics.map((d) => ({
    date: d.date,
    value: Math.round(d.tokenUsage / 100),
  }));

  return (
    <div className="space-y-6 pb-20 lg:pb-0">
      {/* Page header */}
      <div>
        <h1 className="text-2xl font-bold text-[var(--foreground)]">Analytics</h1>
        <p className="text-sm text-[var(--muted-foreground)] mt-1">
          Deep dive into your AI usage patterns
        </p>
      </div>

      {isDemo && !loading && <DemoBanner />}

      {/* Tool comparison */}
      <div>
        <h2 className="text-sm font-semibold text-[var(--foreground)] mb-3 flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-[var(--primary)]" />
          Per-Tool Breakdown
        </h2>
        {loading ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ToolCardSkeleton />
            <ToolCardSkeleton />
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ToolCard name="ChatGPT" data={toolComparison.chatgpt} color="#10b981" label="G" />
            <ToolCard name="Claude" data={toolComparison.claude} color="#f97316" label="C" />
          </div>
        )}
      </div>

      {/* Dimension details */}
      <div>
        <h2 className="text-sm font-semibold text-[var(--foreground)] mb-3 flex items-center gap-2">
          <Cpu className="h-4 w-4 text-[var(--primary)]" />
          Per-Dimension Detail
        </h2>
        {loading ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <DimensionSkeleton key={i} />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {Object.entries(dimensionTrends).map(([dim, trendData]) => (
              <DimensionDetailCard key={dim} dimension={dim} trendData={trendData} />
            ))}
          </div>
        )}
      </div>

      {/* Token usage */}
      {loading ? (
        <div className="glass-card rounded-xl p-6">
          <Skeleton className="h-4 w-48 mb-1" />
          <Skeleton className="h-3 w-64 mb-4" />
          <Skeleton className="h-[200px] w-full" />
        </div>
      ) : (
        <div className="glass-card rounded-xl p-6 animate-fade-in">
          <h2 className="text-sm font-semibold text-[var(--foreground)] mb-1">
            Token Usage — Last 30 Days
          </h2>
          <p className="text-xs text-[var(--muted-foreground)] mb-4">
            Daily tokens used (hundreds) &middot; Estimated cost: $
            {dailyMetrics.reduce((sum, d) => sum + d.costEstimate, 0).toFixed(2)} total
          </p>
          <TrendChart data={tokenData} height={200} color="#f59e0b" label="Tokens (hundreds)" />
        </div>
      )}
    </div>
  );
}
