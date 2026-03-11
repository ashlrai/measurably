"use client";

import { useState } from "react";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import { TrendingUp, TrendingDown, Minus, ChevronDown, DollarSign, Coins } from "lucide-react";
import ScoreBadge from "@/components/ui/score-badge";
import TrendChart from "@/components/ui/trend-chart";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoBanner } from "@/components/ui/demo-banner";
import { useAnalytics } from "@/hooks/use-dashboard-data";
import { UpgradeGate } from "@/components/upgrade-gate";
import { ToolIconTile, TOOL_META } from "@/components/tool-badge";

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
  toolKey,
  data,
  color,
  index,
}: {
  name: string;
  toolKey: string;
  data: { avgPes: number; totalPrompts: number; avgTokens: number; topDimension: string; weakDimension: string; trend: { date: string; value: number }[] };
  color: string;
  index: number;
}) {
  const reducedMotion = useReducedMotion();

  return (
    <motion.div
      className="gradient-border-card glass-card rounded-xl overflow-hidden glow-effect"
      initial={reducedMotion ? false : { opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.08, duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
      whileHover={reducedMotion ? undefined : { y: -4 }}
    >
      {/* Colored accent line at top */}
      <div className="h-1" style={{ background: `linear-gradient(90deg, ${color}, ${color}88, transparent)` }} />

      <div className="p-6">
        {/* Header row */}
        <div className="flex items-center gap-3 mb-5">
          <ToolIconTile tool={toolKey} size={44} />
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
    </motion.div>
  );
}

function DimensionDetailCard({
  dimension,
  trendData,
  index,
}: {
  dimension: string;
  trendData: { date: string; value: number }[];
  index: number;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const reducedMotion = useReducedMotion();
  const latestValue = trendData[trendData.length - 1]?.value ?? 0;
  const previousValue = trendData[trendData.length - 8]?.value ?? latestValue;
  const change = latestValue - previousValue;

  return (
    <motion.div
      className="gradient-border-card glass-card rounded-xl overflow-hidden"
      initial={reducedMotion ? false : { opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.06, duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
    >
      <button
        className="flex items-center justify-between w-full p-5 text-left"
        onClick={() => setIsOpen(!isOpen)}
      >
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
          <motion.div
            className="h-7 w-7 rounded-full bg-[var(--secondary)]/60 flex items-center justify-center"
            animate={{ rotate: isOpen ? 180 : 0 }}
            transition={{ duration: 0.3 }}
          >
            <ChevronDown className="h-4 w-4 text-[var(--muted-foreground)]" />
          </motion.div>
        </div>
      </button>
      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            className="overflow-hidden"
          >
            <div className="px-5 pb-5 pt-0">
              <div className="pt-3 border-t border-[var(--border)]/40">
                <TrendChart data={trendData} height={160} showDots={false} />
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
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
  const reducedMotion = useReducedMotion();

  const tokenData = dailyMetrics.map((d) => ({
    date: d.date,
    value: Math.round(d.tokenUsage / 100),
  }));

  const totalCost = dailyMetrics.reduce((sum, d) => sum + d.costEstimate, 0);

  const dimensionEntries = Object.entries(dimensionTrends);

  return (
    <UpgradeGate feature="analytics" featureLabel="Advanced Analytics">
    <div className="space-y-8 pb-20 lg:pb-0">
      {/* Page header */}
      <motion.div
        initial={reducedMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
      >
        <SectionLabel>Analytics</SectionLabel>
        <h1 className="text-2xl font-bold text-[var(--foreground)]">Deep Dive</h1>
        <p className="text-sm text-[var(--muted-foreground)] mt-1">
          Per-tool and per-dimension analysis
        </p>
      </motion.div>

      {isDemo && !loading && <DemoBanner />}

      {/* Tool comparison */}
      <div>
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
              const meta = TOOL_META[key] || { label: key, color: "#14b8a6" };
              return (
                <ToolCard
                  key={key}
                  name={meta.label}
                  toolKey={key}
                  data={toolData}
                  color={meta.color}
                  index={idx}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Dimension details */}
      <div>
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
                index={idx}
              />
            ))}
          </div>
        )}
      </div>

      {/* Token usage */}
      <div>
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
          <motion.div
            className="glass-card gradient-border-card rounded-xl overflow-hidden glow-effect"
            initial={reducedMotion ? false : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.3 }}
          >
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
          </motion.div>
        )}
      </div>
    </div>
    </UpgradeGate>
  );
}
