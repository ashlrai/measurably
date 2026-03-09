"use client";

import { BarChart3, Cpu, TrendingUp, TrendingDown, Minus, ChevronDown, DollarSign, Coins } from "lucide-react";
import ScoreBadge from "@/components/ui/score-badge";
import TrendChart from "@/components/ui/trend-chart";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoBanner } from "@/components/ui/demo-banner";
import { useAnalytics } from "@/hooks/use-dashboard-data";
import { UpgradeGate } from "@/components/upgrade-gate";

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="readout text-[10px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mb-2 opacity-60">
      {children}
    </p>
  );
}

function TrendBadge({ change }: { change: number }) {
  if (change > 0) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 ring-1 ring-emerald-500/20">
        <TrendingUp className="h-3 w-3" />
        +{change} pts
      </span>
    );
  }
  if (change < 0) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-red-500/10 text-red-400 ring-1 ring-red-500/20">
        <TrendingDown className="h-3 w-3" />
        {change} pts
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

function ToolCard({
  name,
  data,
  color,
  label,
  accentClass,
  delay,
}: {
  name: string;
  data: { avgPes: number; totalPrompts: number; avgTokens: number; topDimension: string; weakDimension: string; trend: { date: string; value: number }[] };
  color: string;
  label: string;
  accentClass: string;
  delay: string;
}) {
  return (
    <div
      className={`gradient-border-card glass-card rounded-xl overflow-hidden animate-fade-in ${delay} glow-effect`}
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
      {/* Colored accent line at top */}
      <div className="h-1" style={{ background: `linear-gradient(90deg, ${color}, ${color}88, transparent)` }} />

      <div className="p-6">
        {/* Header row */}
        <div className="flex items-center gap-3 mb-5">
          <div
            className={`h-11 w-11 rounded-xl flex items-center justify-center text-sm font-bold text-white shadow-lg ${accentClass}`}
            style={{ backgroundColor: color }}
          >
            {label}
          </div>
          <div className="flex-1">
            <h3 className="text-sm font-semibold text-[var(--foreground)]">{name}</h3>
            <p className="text-xs text-[var(--muted-foreground)]">{data.totalPrompts} prompts this month</p>
          </div>
          <ScoreBadge score={data.avgPes} size="lg" />
        </div>

        {/* Metrics grid */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
          <div className="rounded-lg bg-[var(--secondary)]/40 p-3">
            <p className="readout text-[10px] uppercase tracking-[0.1em] text-[var(--muted-foreground)] mb-1">Avg Tokens</p>
            <p className="text-xl font-bold text-[var(--foreground)]">{data.avgTokens.toLocaleString()}</p>
          </div>
          <div className="rounded-lg bg-emerald-500/5 p-3 ring-1 ring-emerald-500/10">
            <p className="readout text-[10px] uppercase tracking-[0.1em] text-emerald-400/70 mb-1">Strongest</p>
            <p className="text-sm font-semibold text-emerald-400">{data.topDimension}</p>
          </div>
          <div className="rounded-lg bg-amber-500/5 p-3 ring-1 ring-amber-500/10">
            <p className="readout text-[10px] uppercase tracking-[0.1em] text-amber-400/70 mb-1">Weakest</p>
            <p className="text-sm font-semibold text-amber-400">{data.weakDimension}</p>
          </div>
        </div>

        {/* Trend chart */}
        <TrendChart data={data.trend} height={140} color={color} showDots={false} />
      </div>
    </div>
  );
}

function DimensionDetailCard({
  dimension,
  trendData,
  delay,
}: {
  dimension: string;
  trendData: { date: string; value: number }[];
  delay: string;
}) {
  const latestValue = trendData[trendData.length - 1]?.value ?? 0;
  const previousValue = trendData[trendData.length - 8]?.value ?? latestValue;
  const change = latestValue - previousValue;

  return (
    <details className={`gradient-border-card glass-card rounded-xl animate-fade-in ${delay} group overflow-hidden`}>
      <summary className="flex items-center justify-between p-5 cursor-pointer list-none select-none">
        <div className="flex items-center gap-3">
          <ScoreBadge score={latestValue} size="md" />
          <div>
            <h4 className="text-sm font-semibold text-[var(--foreground)]">{dimension}</h4>
            <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
              {change > 0 ? "+" : ""}
              {change} pts this week
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <TrendBadge change={change} />
          <div className="h-7 w-7 rounded-full bg-[var(--secondary)]/60 flex items-center justify-center">
            <ChevronDown className="h-4 w-4 text-[var(--muted-foreground)] transition-transform duration-300 ease-out group-open:rotate-180" />
          </div>
        </div>
      </summary>
      <div
        className="px-5 pb-5 pt-0"
        style={{
          animation: "fade-in 0.3s ease-out",
        }}
      >
        <div className="pt-3 border-t border-[var(--border)]/40">
          <TrendChart data={trendData} height={160} showDots={false} />
        </div>
      </div>
    </details>
  );
}

function ToolCardSkeleton() {
  return (
    <div className="glass-card rounded-xl overflow-hidden">
      <Skeleton className="h-1 w-full" />
      <div className="p-6">
        <div className="flex items-center gap-3 mb-5">
          <Skeleton className="h-11 w-11 rounded-xl" />
          <div className="flex-1">
            <Skeleton className="h-4 w-24 mb-1" />
            <Skeleton className="h-3 w-32" />
          </div>
          <Skeleton className="h-8 w-12" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
          <Skeleton className="h-16 rounded-lg" />
          <Skeleton className="h-16 rounded-lg" />
          <Skeleton className="h-16 rounded-lg" />
        </div>
        <Skeleton className="h-[140px] w-full" />
      </div>
    </div>
  );
}

function DimensionSkeleton() {
  return (
    <div className="glass-card rounded-xl p-5">
      <div className="flex items-center gap-3">
        <Skeleton className="h-8 w-12" />
        <div>
          <Skeleton className="h-4 w-24 mb-1" />
          <Skeleton className="h-3 w-20" />
        </div>
        <div className="ml-auto">
          <Skeleton className="h-5 w-16 rounded-full" />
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

  const totalCost = dailyMetrics.reduce((sum, d) => sum + d.costEstimate, 0);

  const dimensionEntries = Object.entries(dimensionTrends);
  const dimensionDelays = ["delay-100", "delay-200", "delay-300", "delay-400", "delay-500", "delay-600"];

  return (
    <UpgradeGate feature="analytics" featureLabel="Advanced Analytics">
    <div className="space-y-8 pb-20 lg:pb-0">
      {/* Page header */}
      <div className="animate-fade-in">
        <SectionLabel>Analytics</SectionLabel>
        <h1 className="text-2xl font-bold text-[var(--foreground)]">Deep Dive</h1>
        <p className="text-sm text-[var(--muted-foreground)] mt-1">
          Per-tool and per-dimension analysis
        </p>
      </div>

      {isDemo && !loading && <DemoBanner />}

      {/* Tool comparison */}
      <div className="animate-fade-in delay-100">
        <div className="flex items-center gap-2 mb-3">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--primary)]" />
          <SectionLabel>Per-Tool Breakdown</SectionLabel>
        </div>
        {loading ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ToolCardSkeleton />
            <ToolCardSkeleton />
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {Object.entries(toolComparison).map(([key, toolData], idx) => {
              const toolMeta: Record<string, { name: string; color: string; label: string }> = {
                chatgpt: { name: "ChatGPT", color: "#10b981", label: "G" },
                claude: { name: "Claude", color: "#f59e0b", label: "C" },
                gemini: { name: "Gemini", color: "#4285f4", label: "Ge" },
                grok: { name: "Grok", color: "#1d9bf0", label: "Gr" },
                deepseek: { name: "DeepSeek", color: "#0066ff", label: "D" },
                perplexity: { name: "Perplexity", color: "#20b2aa", label: "P" },
                copilot: { name: "Copilot", color: "#14b8a6", label: "Co" },
                cursor: { name: "Cursor", color: "#14b8a6", label: "Cu" },
              };
              const meta = toolMeta[key] || { name: key, color: "#14b8a6", label: key[0]?.toUpperCase() || "?" };
              const delays = ["delay-100", "delay-200", "delay-300", "delay-400", "delay-500", "delay-600"];
              return (
                <ToolCard
                  key={key}
                  name={meta.name}
                  data={toolData}
                  color={meta.color}
                  label={meta.label}
                  accentClass={`shadow-[0_0_20px_${meta.color}40]`}
                  delay={delays[idx] || "delay-100"}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Dimension details */}
      <div className="animate-fade-in delay-200">
        <div className="flex items-center gap-2 mb-3">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          <SectionLabel>Per-Dimension Detail</SectionLabel>
        </div>
        {loading ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <DimensionSkeleton key={i} />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {dimensionEntries.map(([dim, trendData], idx) => (
              <DimensionDetailCard
                key={dim}
                dimension={dim}
                trendData={trendData}
                delay={dimensionDelays[idx] || "delay-100"}
              />
            ))}
          </div>
        )}
      </div>

      {/* Token usage */}
      <div className="animate-fade-in delay-300">
        <div className="flex items-center gap-2 mb-3">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
          <SectionLabel>Token Usage</SectionLabel>
        </div>
        {loading ? (
          <div className="glass-card gradient-border-card rounded-xl overflow-hidden">
            <div className="p-6">
              <Skeleton className="h-4 w-48 mb-1" />
              <Skeleton className="h-3 w-64 mb-4" />
              <Skeleton className="h-[200px] w-full" />
            </div>
          </div>
        ) : (
          <div className="glass-card gradient-border-card rounded-xl overflow-hidden glow-effect">
            {/* Gradient accent line */}
            <div
              className="h-1"
              style={{
                background: "linear-gradient(90deg, #f59e0b, #f59e0b88, transparent)",
              }}
            />
            <div className="p-6">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-5">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--foreground)] mb-1 flex items-center gap-2">
                    <Coins className="h-4 w-4 text-amber-400" />
                    Token Usage — Last 30 Days
                  </h2>
                  <p className="text-xs text-[var(--muted-foreground)]">
                    Daily tokens used (hundreds)
                  </p>
                </div>
                {/* Prominent cost readout */}
                <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500/8 ring-1 ring-amber-500/15 self-start">
                  <div className="h-8 w-8 rounded-lg bg-amber-500/15 flex items-center justify-center flex-shrink-0">
                    <DollarSign className="h-4.5 w-4.5 text-amber-400" />
                  </div>
                  <div>
                    <p className="readout text-[10px] uppercase tracking-[0.1em] text-amber-400/70">Est. Cost</p>
                    <p className="text-lg font-bold text-amber-400">${totalCost.toFixed(2)}</p>
                  </div>
                </div>
              </div>
              <TrendChart data={tokenData} height={200} color="#f59e0b" label="Tokens (hundreds)" />
            </div>
          </div>
        )}
      </div>
    </div>
    </UpgradeGate>
  );
}
