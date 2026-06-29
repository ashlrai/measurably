"use client";

import { useState, useEffect, useCallback, useMemo, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import { TrendingUp, TrendingDown, Minus, ChevronDown, DollarSign, Coins, Users, BarChart3, Dna, Activity } from "lucide-react";
import ScoreBadge from "@/components/ui/score-badge";
import TrendChart from "@/components/ui/trend-chart";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoBanner } from "@/components/ui/demo-banner";
import { useAnalytics } from "@/hooks/use-dashboard-data";
import { UpgradeGate } from "@/components/upgrade-gate";
import { ToolIconTile, TOOL_META } from "@/components/tool-badge";
import { useAuth } from "@/components/auth-provider";
import { createBrowserClient } from "@/lib/supabase/client";
import { getCommunityAggregates, getSuggestionStats, type SuggestionStats } from "@/lib/supabase/queries";
import { DIMENSION_COLORS } from "@/lib/dimension-colors";
import { TabNav } from "@/components/ui/tab-nav";
import { PatternsContent } from "./patterns-content";
import { CompareContent } from "./compare-content";
import { ForecastContent } from "./forecast-content";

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

// Map display dimension names back to camelCase keys for color lookup
const DISPLAY_TO_KEY: Record<string, keyof typeof DIMENSION_COLORS> = {
  "Specificity": "specificity",
  "Context Engineering": "contextEngineering",
  "Task Decomposition": "taskDecomposition",
  "Iteration Quality": "iterationQuality",
  "Token Efficiency": "tokenEfficiency",
  "Output Specification": "outputSpecification",
};

function ComparisonBar({ label, userScore, communityAvg, color }: { label: string; userScore: number; communityAvg: number; color: string }) {
  const diff = userScore - communityAvg;
  return (
    <div className="flex items-center gap-3">
      <span className="text-[10px] w-8 text-right font-medium text-[var(--muted-foreground)]">{label}</span>
      <div className="flex-1 h-2 rounded-full bg-[var(--secondary)] overflow-hidden relative">
        <div
          className="h-full rounded-full"
          style={{ width: `${userScore}%`, background: color }}
        />
        {/* Community avg marker */}
        <div
          className="absolute top-0 h-full w-0.5 bg-[var(--muted-foreground)]"
          style={{ left: `${communityAvg}%` }}
          title={`Community avg: ${communityAvg}`}
        />
      </div>
      <span className={`text-[10px] font-bold w-10 text-right ${diff >= 0 ? "text-emerald-400" : "text-red-400"}`}>
        {diff >= 0 ? "+" : ""}{diff}
      </span>
    </div>
  );
}

function DimensionDetailCard({
  dimension,
  trendData,
  index,
  communityAvg,
}: {
  dimension: string;
  trendData: { date: string; value: number }[];
  index: number;
  communityAvg?: number;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const reducedMotion = useReducedMotion();

  // Guard against missing or empty trend data
  if (!trendData || trendData.length === 0) return null;

  const latestValue = trendData[trendData.length - 1]?.value ?? 0;
  // Use 7-day-ago value for week-over-week delta; fall back to oldest
  // available entry so new users don't always see a misleading "0 pts"
  const previousValue = trendData.length >= 8
    ? trendData[trendData.length - 8].value
    : trendData[0]?.value ?? latestValue;
  const change = latestValue - previousValue;
  const dimKey = DISPLAY_TO_KEY[dimension];
  const dimColor = dimKey ? DIMENSION_COLORS[dimKey] : "#14b8a6";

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
              <div className="pt-3 border-t border-[var(--border)]/40 space-y-4">
                <TrendChart data={trendData} height={160} showDots={false} color={dimColor} />

                {/* You vs Community */}
                {communityAvg !== undefined && communityAvg > 0 && (
                  <div className="pt-3 border-t border-[var(--border)]/30">
                    <p className="readout text-[10px] uppercase tracking-[0.1em] text-[var(--muted-foreground)] mb-2 flex items-center gap-1.5">
                      <Users className="h-3 w-3" />
                      You vs Community
                    </p>
                    <ComparisonBar
                      label="You"
                      userScore={latestValue}
                      communityAvg={communityAvg}
                      color={dimColor}
                    />
                    <p className="text-[10px] text-[var(--muted-foreground)] mt-1.5">
                      Community avg: <span className="font-medium">{communityAvg}</span>
                    </p>
                  </div>
                )}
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

// ---------------------------------------------------------------------------
// AES Momentum styling
// ---------------------------------------------------------------------------

const MOMENTUM_CONFIG = {
  improving: { classes: "bg-emerald-500/10 text-emerald-400 ring-emerald-500/20", Icon: TrendingUp, label: "Improving" },
  declining: { classes: "bg-red-500/10 text-red-400 ring-red-500/20", Icon: TrendingDown, label: "Declining" },
  stable: { classes: "bg-[var(--secondary)] text-[var(--muted-foreground)] ring-[var(--border)]", Icon: Minus, label: "Stable" },
} as const;

// ---------------------------------------------------------------------------
// Overview Tab Content (original analytics page content)
// ---------------------------------------------------------------------------

function OverviewContent() {
  const { data, loading, isDemo } = useAnalytics();
  const { toolComparison, dimensionTrends, dailyMetrics } = data;
  const { user } = useAuth();
  const reducedMotion = useReducedMotion();

  // Fetch suggestion stats
  const [suggStats, setSuggStats] = useState<SuggestionStats | null>(null);
  useEffect(() => {
    if (!user) return;
    const supabase = createBrowserClient();
    getSuggestionStats(supabase, user.id, 30).then(setSuggStats).catch(() => {});
  }, [user]);

  // Fetch community aggregates for comparison bars
  const [communityDims, setCommunityDims] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!user) return;
    const supabase = createBrowserClient();
    getCommunityAggregates(supabase, user.id, 30)
      .then((agg) => {
        if (!agg?.dimensionAverages) return;
        const mapped: Record<string, number> = {};
        for (const [displayName, camelKey] of Object.entries(DISPLAY_TO_KEY)) {
          const val = agg.dimensionAverages[camelKey as string];
          if (val !== undefined) {
            mapped[displayName] = Math.round(val);
          }
        }
        setCommunityDims(mapped);
      })
      .catch(() => {
        // Community data is optional — silently fail
      });
  }, [user]);

  const tokenData = dailyMetrics.map((d) => ({
    date: d.date,
    value: Math.round(d.tokenUsage / 100),
  }));

  const totalCost = dailyMetrics.reduce((sum, d) => sum + d.costEstimate, 0);

  const dimensionEntries = Object.entries(dimensionTrends);

  // AES momentum: compare last 7 days vs prior 7 days (within last 14)
  const aesMomentum = useMemo(() => {
    const last14 = dailyMetrics.slice(-14);
    if (last14.length < 2) return null;
    const mid = Math.floor(last14.length / 2);
    const first = last14.slice(0, mid);
    const second = last14.slice(mid);
    const firstAvg = first.reduce((s, d) => s + d.avgPes, 0) / first.length;
    const secondAvg = second.reduce((s, d) => s + d.avgPes, 0) / second.length;
    const delta = secondAvg - firstAvg;
    if (delta > 2) return "improving";
    if (delta < -2) return "declining";
    return "stable";
  }, [dailyMetrics]);

  return (
    <div className="space-y-8">
      {isDemo && !loading && <DemoBanner />}
      {/* AES Momentum badge */}
      {!loading && !isDemo && aesMomentum && (() => {
        const mc = MOMENTUM_CONFIG[aesMomentum];
        return (
          <div className="flex items-center gap-2">
            <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold ring-1 ${mc.classes}`}>
              <mc.Icon className="h-3.5 w-3.5" />
              {mc.label} — last 14 days
            </span>
          </div>
        );
      })()}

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
                communityAvg={communityDims[dim]}
              />
            ))}
          </div>
        )}
      </div>

      {/* Suggestion Effectiveness */}
      {suggStats && suggStats.totalShown > 0 && (
        <div>
          <div className="flex items-center gap-2 mb-3">
            <span className="h-1.5 w-1.5 rounded-full bg-teal-400" />
            <SectionLabel>Suggestion Effectiveness</SectionLabel>
          </div>
          <motion.div
            className="glass-card gradient-border-card rounded-xl overflow-hidden glow-effect"
            initial={reducedMotion ? false : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.25 }}
          >
            <div className="h-1" style={{ background: "linear-gradient(90deg, #0d9488, #06b6d4, transparent)" }} />
            <div className="p-6">
              <h2 className="text-sm font-semibold text-[var(--foreground)] mb-4">
                Suggestion Effectiveness — Last 30 Days
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="rounded-lg bg-[var(--secondary)]/40 p-3">
                  <p className="readout text-[10px] uppercase tracking-[0.1em] text-[var(--muted-foreground)] mb-1">Shown</p>
                  <p className="text-xl font-bold text-[var(--foreground)]">{suggStats.totalShown}</p>
                </div>
                <div className="rounded-lg bg-emerald-500/5 p-3 ring-1 ring-emerald-500/10">
                  <p className="readout text-[10px] uppercase tracking-[0.1em] text-emerald-400/70 mb-1">Accepted</p>
                  <p className="text-xl font-bold text-emerald-400">{suggStats.totalAccepted}</p>
                  <p className="text-[10px] text-emerald-400/70">{suggStats.acceptanceRate}% rate</p>
                </div>
                {suggStats.avgScoreLift !== null && (
                  <div className="rounded-lg bg-teal-500/5 p-3 ring-1 ring-teal-500/10">
                    <p className="readout text-[10px] uppercase tracking-[0.1em] text-teal-400/70 mb-1">Avg Lift</p>
                    <p className={`text-xl font-bold ${suggStats.avgScoreLift >= 0 ? "text-teal-400" : "text-red-400"}`}>
                      {suggStats.avgScoreLift >= 0 ? "+" : ""}{suggStats.avgScoreLift}
                    </p>
                    <p className="text-[10px] text-teal-400/70">pts when accepted</p>
                  </div>
                )}
                {suggStats.topDimension && (
                  <div className="rounded-lg bg-amber-500/5 p-3 ring-1 ring-amber-500/10">
                    <p className="readout text-[10px] uppercase tracking-[0.1em] text-amber-400/70 mb-1">Top Dimension</p>
                    <p className="text-xs font-semibold text-amber-400 capitalize">{suggStats.topDimension.replace(/([A-Z])/g, " $1")}</p>
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        </div>
      )}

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
  );
}

// ---------------------------------------------------------------------------
// Tab definitions
// ---------------------------------------------------------------------------

const TABS = [
  { key: "overview", label: "Overview", icon: BarChart3 },
  { key: "patterns", label: "Patterns", icon: Dna },
  { key: "compare", label: "Compare", icon: Users },
  { key: "forecast", label: "Dimension Forecast", icon: Activity },
];

// ---------------------------------------------------------------------------
// Inner component that uses useSearchParams (needs Suspense boundary)
// ---------------------------------------------------------------------------

function AnalyticsPageInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const reducedMotion = useReducedMotion();

  const initialTab = searchParams.get("tab") || "overview";
  const [activeTab, setActiveTab] = useState(initialTab);

  // Sync tab state when URL changes externally
  useEffect(() => {
    const urlTab = searchParams.get("tab") || "overview";
    if (urlTab !== activeTab) {
      setActiveTab(urlTab);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const handleTabChange = useCallback(
    (key: string) => {
      setActiveTab(key);
      router.replace(`/dashboard/analytics?tab=${key}`, { scroll: false });
    },
    [router],
  );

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
            Per-tool breakdown, prompt patterns, and community comparison
          </p>
        </motion.div>

        {/* Tab navigation */}
        <TabNav tabs={TABS} activeTab={activeTab} onChange={handleTabChange} />

        {/* Tab content */}
        {activeTab === "overview" && <OverviewContent />}
        {activeTab === "patterns" && <PatternsContent />}
        {activeTab === "compare" && <CompareContent />}
        {activeTab === "forecast" && <ForecastContent />}
      </div>
    </UpgradeGate>
  );
}

// ---------------------------------------------------------------------------
// Default export with Suspense wrapper
// ---------------------------------------------------------------------------

export default function AnalyticsPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-8 pb-20 lg:pb-0">
          <div>
            <Skeleton className="h-3 w-16 mb-2" />
            <Skeleton className="h-7 w-32 mb-1" />
            <Skeleton className="h-4 w-64" />
          </div>
          <Skeleton className="h-10 w-full max-w-md rounded-xl" />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Skeleton className="h-64 rounded-xl" />
            <Skeleton className="h-64 rounded-xl" />
          </div>
        </div>
      }
    >
      <AnalyticsPageInner />
    </Suspense>
  );
}
