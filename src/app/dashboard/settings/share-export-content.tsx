"use client";

import { useState, useMemo, useEffect, useCallback } from "react";
import {
  BarChart3,
  Trophy,
  Flame,
  TrendingUp,
  TrendingDown,
  Minus,
  Medal,
  FileDown,
  Calendar,
  Copy,
  Check,
  Share2,
  Download,
  Sparkles,
  Zap,
  Target,
  MessageSquare,
  Coins,
  Database,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { jsPDF } from "jspdf";
import ShareScoreCard from "@/components/share-score-card";
import type { ShareCardType } from "@/components/share-score-card";
import { UpgradeGate } from "@/components/upgrade-gate";
import { ToolBadge } from "@/components/tool-badge";
import { useDashboardOverview, useAnalytics } from "@/hooks/use-dashboard-data";
import { usePersonalRecords } from "@/hooks/use-personal-records";
import { useAuth } from "@/components/auth-provider";
import { createBrowserClient } from "@/lib/supabase/client";
import { useToast } from "@/hooks/use-toast";
import {
  calculateStreak,
  getNextMilestone,
  checkAchievements,
  mergeWithDbRecords,
  getTotalAchievementCount,
} from "@/lib/gamification";
import type { Achievement, AchievementRow, UserStats } from "@/lib/gamification";
import {
  dimensionScores as mockDimensionScores,
  dailyMetrics as mockDailyMetrics,
  toolComparison as mockToolComparison,
  weeklyInsight as mockWeeklyInsight,
} from "@/lib/mock-data";
import type { DimensionScores } from "@/lib/mock-data";
import { FadeIn } from "@/components/ui/fade-in";
import { LoadingButton } from "@/components/ui/loading-button";

/* ══════════════════════════════════════════════════════════════════════════
   Share Section
   ══════════════════════════════════════════════════════════════════════════ */

const SHARE_TABS: { id: ShareCardType; label: string; icon: React.ElementType }[] = [
  { id: "score", label: "Score", icon: BarChart3 },
  { id: "achievement", label: "Achievement", icon: Trophy },
  { id: "streak", label: "Streak", icon: Flame },
  { id: "improvement", label: "Improvement", icon: TrendingUp },
  { id: "pr", label: "Personal Record", icon: Medal },
];

/* ══════════════════════════════════════════════════════════════════════════
   Export helpers
   ══════════════════════════════════════════════════════════════════════════ */

type DateRange = "7" | "30" | "90" | "custom";

const dimensionMeta: {
  key: keyof DimensionScores;
  label: string;
  gradient: string;
  icon: typeof Target;
}[] = [
  { key: "specificity", label: "Specificity", gradient: "from-teal-500 to-teal-400", icon: Target },
  { key: "contextEngineering", label: "Context Engineering", gradient: "from-cyan-500 to-cyan-400", icon: Sparkles },
  { key: "taskDecomposition", label: "Task Decomposition", gradient: "from-emerald-500 to-emerald-400", icon: BarChart3 },
  { key: "iterationQuality", label: "Iteration Quality", gradient: "from-amber-500 to-amber-400", icon: Zap },
  { key: "tokenEfficiency", label: "Token Efficiency", gradient: "from-emerald-500 to-emerald-400", icon: Coins },
  { key: "outputSpecification", label: "Output Specification", gradient: "from-amber-500 to-amber-400", icon: MessageSquare },
];

function useReportData(days: number) {
  const { data: overview, isDemo: overviewDemo } = useDashboardOverview();
  const { data: analytics, isDemo: analyticsDemo } = useAnalytics();

  return useMemo(() => {
    const isDemo = overviewDemo || analyticsDemo;
    const allMetrics = analytics.dailyMetrics.length > 0 ? analytics.dailyMetrics : mockDailyMetrics;
    const metrics = allMetrics.slice(-days);

    const avgAES =
      metrics.length > 0
        ? Math.round(metrics.reduce((s, m) => s + m.avgPes, 0) / metrics.length)
        : 0;

    const half = Math.floor(metrics.length / 2);
    const firstHalf = metrics.slice(0, half);
    const secondHalf = metrics.slice(half);
    const firstAvg =
      firstHalf.length > 0
        ? firstHalf.reduce((s, m) => s + m.avgPes, 0) / firstHalf.length
        : 0;
    const secondAvg =
      secondHalf.length > 0
        ? secondHalf.reduce((s, m) => s + m.avgPes, 0) / secondHalf.length
        : 0;
    const trendDelta = Math.round(secondAvg - firstAvg);

    const dims: DimensionScores =
      overview.dimensionScores.specificity > 0
        ? overview.dimensionScores
        : mockDimensionScores;

    const toolData = analytics.toolComparison ?? mockToolComparison;
    const toolUsage = Object.entries(toolData).map(([tool, stats]) => ({
      tool: tool.charAt(0).toUpperCase() + tool.slice(1),
      prompts: stats.totalPrompts,
      avgScore: stats.avgPes,
    }));

    const totalPrompts = metrics.reduce((s, m) => s + m.promptCount, 0);
    const totalTokens = metrics.reduce((s, m) => s + m.tokenUsage, 0);

    const insight = overview.weeklyInsight ?? mockWeeklyInsight;
    const topInsights = [
      insight.summary,
      ...(insight.topPatterns ?? []).slice(0, 2),
    ].filter(Boolean);

    const opportunities = (insight.growthOpportunities ?? []).slice(0, 3);

    return {
      isDemo,
      avgAES,
      trendDelta,
      dims,
      toolUsage,
      totalPrompts,
      totalTokens,
      topInsights,
      opportunities,
      metrics,
    };
  }, [overview, analytics, days, overviewDemo, analyticsDemo]);
}

function scoreColor(score: number): string {
  if (score >= 75) return "text-emerald-400";
  if (score >= 55) return "text-amber-400";
  return "text-red-400";
}

function scoreBg(score: number): string {
  if (score >= 75) return "bg-emerald-500/10 border-emerald-500/20";
  if (score >= 55) return "bg-amber-500/10 border-amber-500/20";
  return "bg-red-500/10 border-red-500/20";
}

function generateCSV(
  reportData: ReturnType<typeof useReportData>,
  dims: DimensionScores,
  _days: number
) {
  const header =
    "date,prompts,avg_score,tokens,specificity,context_engineering,task_decomposition,iteration_quality,token_efficiency,output_specification";
  const rows = reportData.metrics.map((m) => {
    return `${m.date},${m.promptCount},${m.avgPes},${m.tokenUsage},${dims.specificity},${dims.contextEngineering},${dims.taskDecomposition},${dims.iterationQuality},${dims.tokenEfficiency},${dims.outputSpecification}`;
  });
  return [header, ...rows].join("\n");
}

function generateClipboardText(
  reportData: ReturnType<typeof useReportData>,
  days: number
) {
  const {
    avgAES,
    trendDelta,
    dims,
    toolUsage,
    totalPrompts,
    totalTokens,
    topInsights,
  } = reportData;
  const trendStr = trendDelta > 0 ? `+${trendDelta}` : `${trendDelta}`;

  const lines = [
    `AI Effectiveness Report - Last ${days} Days`,
    `Generated by Measurably`,
    ``,
    `Overall AES: ${avgAES}/100 (${trendStr} trend)`,
    `Total Prompts: ${totalPrompts.toLocaleString()}`,
    `Total Tokens: ${totalTokens.toLocaleString()}`,
    ``,
    `--- Dimension Scores ---`,
    `Specificity: ${dims.specificity}`,
    `Context Engineering: ${dims.contextEngineering}`,
    `Task Decomposition: ${dims.taskDecomposition}`,
    `Iteration Quality: ${dims.iterationQuality}`,
    `Token Efficiency: ${dims.tokenEfficiency}`,
    `Output Specification: ${dims.outputSpecification}`,
    ``,
    `--- Tool Usage ---`,
    ...toolUsage.map((t) => `${t.tool}: ${t.prompts} prompts, avg ${t.avgScore}`),
    ``,
    `--- Key Insights ---`,
    ...topInsights.map((ins, i) => `${i + 1}. ${ins}`),
  ];
  return lines.join("\n");
}

function EmptyState({ icon, message }: { icon: React.ReactNode; message: string }) {
  return (
    <div className="flex flex-col items-center gap-4 py-16 text-center">
      {icon}
      <p className="text-sm text-[var(--muted-foreground)]">{message}</p>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════════
   Combined Share & Export Content
   ══════════════════════════════════════════════════════════════════════════ */

export function ShareExportContent() {
  return (
    <div className="space-y-12">
      <ShareSection />
      <div className="border-t border-[var(--border)]" />
      <ExportSection />
    </div>
  );
}

/* ── Share Section ────────────────────────────────────────────────────── */

function ShareSection() {
  const [activeTab, setActiveTab] = useState<ShareCardType>("score");
  const [selectedAchievementId, setSelectedAchievementId] = useState<string | null>(null);
  const [selectedPRDimension, setSelectedPRDimension] = useState<string | null>(null);
  const { user } = useAuth();
  const { data: overviewData, isDemo: isOverviewDemo } = useDashboardOverview();
  const { data: analyticsData } = useAnalytics();
  const { records: personalRecords } = usePersonalRecords();

  const userName = useMemo(() => {
    if (!user) return "Anonymous";
    const meta = user.user_metadata;
    if (meta?.full_name) return meta.full_name as string;
    if (meta?.name) return meta.name as string;
    if (user.email) return user.email.split("@")[0];
    return "Anonymous";
  }, [user]);

  const streakData = useMemo(() => {
    const metrics = isOverviewDemo
      ? mockDailyMetrics
      : analyticsData.dailyMetrics;
    return calculateStreak(metrics);
  }, [isOverviewDemo, analyticsData.dailyMetrics]);

  const streakMilestone = useMemo(() => {
    if (streakData.currentStreak >= 100) return "AI Sage";
    if (streakData.currentStreak >= 60) return "Transcendent";
    if (streakData.currentStreak >= 30) return "Legendary";
    if (streakData.currentStreak >= 14) return "Unstoppable";
    if (streakData.currentStreak >= 7) return "On Fire";
    if (streakData.currentStreak >= 3) return "Warming Up";
    const next = getNextMilestone(streakData.currentStreak);
    return next?.name || undefined;
  }, [streakData.currentStreak]);

  const [achievements, setAchievements] = useState<Achievement[]>([]);
  const [totalAchievements] = useState(getTotalAchievementCount());

  useEffect(() => {
    async function loadAchievements() {
      const dims = isOverviewDemo
        ? mockDimensionScores
        : overviewData.dimensionScores;

      const userStats: UserStats = {
        currentStreak: streakData.currentStreak,
        longestStreak: streakData.longestStreak,
        totalPrompts: overviewData.todayMetrics.totalPrompts,
        currentPes: overviewData.todayMetrics.pesScore,
        highestPes: overviewData.todayMetrics.pesScore,
        dimensionScores: dims,
        pesImprovement30d: overviewData.todayMetrics.weekOverWeekChange,
        pesImprovementTotal: overviewData.todayMetrics.weekOverWeekChange,
        toolsUsed: Object.keys(analyticsData.toolComparison),
        hasPerfect100: overviewData.todayMetrics.pesScore === 100,
        personalRecords: personalRecords.map((r) => ({
          dimension: r.dimension,
          score: r.recordScore,
          setAt: r.setAt,
        })),
        suggestionAcceptanceRate: 0,
        totalSuggestionsAccepted: 0,
        leaderboardRank: null,
        leaderboardPercentile: null,
        dailyPromptCount: 0,
        weeklyPromptCount: 0,
        todayHighScore: 0,
        weeklyAvgAes: 0,
      };

      const computed = checkAchievements(userStats);

      if (user) {
        try {
          const supabase = createBrowserClient();
          const { data: dbRows } = await supabase
            .from("achievements" as string)
            .select("*")
            .eq("user_id", user.id);

          if (dbRows && dbRows.length > 0) {
            const merged = mergeWithDbRecords(
              computed,
              dbRows as unknown as AchievementRow[]
            );
            setAchievements(merged);
            return;
          }
        } catch {
          // Fall through to computed
        }
      }

      setAchievements(computed);
    }

    loadAchievements();
  }, [user, overviewData, analyticsData, personalRecords, streakData, isOverviewDemo]);

  const score = overviewData.todayMetrics.pesScore;
  const dimensions = isOverviewDemo
    ? mockDimensionScores
    : overviewData.dimensionScores;

  const toolBreakdown = useMemo(() => {
    const result: Record<string, number> = {};
    for (const [tool, info] of Object.entries(analyticsData.toolComparison)) {
      if (info && typeof info === "object" && "avgPes" in info) {
        result[tool] = (info as { avgPes: number }).avgPes;
      }
    }
    return Object.keys(result).length > 0 ? result : undefined;
  }, [analyticsData.toolComparison]);

  const unlockedAchievements = useMemo(() => {
    const tierOrder = { platinum: 4, gold: 3, silver: 2, bronze: 1 };
    return achievements
      .filter((a) => a.unlockedAt)
      .sort((a, b) => {
        const tierDiff = (tierOrder[b.tier] || 0) - (tierOrder[a.tier] || 0);
        if (tierDiff !== 0) return tierDiff;
        return new Date(b.unlockedAt!).getTime() - new Date(a.unlockedAt!).getTime();
      });
  }, [achievements]);

  const selectedAchievement = useMemo(() => {
    if (unlockedAchievements.length === 0) return null;
    if (selectedAchievementId) {
      return unlockedAchievements.find((a) => a.id === selectedAchievementId) || unlockedAchievements[0];
    }
    return unlockedAchievements[0];
  }, [unlockedAchievements, selectedAchievementId]);

  const unlockedCount = unlockedAchievements.length;

  const improvementData = useMemo(() => {
    const trend = overviewData.trendData;
    if (trend.length < 4) {
      return { currentScore: score, previousScore: Math.max(0, score - 7), period: "This Month" };
    }
    const mid = Math.floor(trend.length / 2);
    const firstHalf = trend.slice(0, mid);
    const secondHalf = trend.slice(mid);
    const prevAvg =
      firstHalf.length > 0
        ? Math.round(firstHalf.reduce((s, d) => s + d.value, 0) / firstHalf.length)
        : score;
    const currAvg =
      secondHalf.length > 0
        ? Math.round(secondHalf.reduce((s, d) => s + d.value, 0) / secondHalf.length)
        : score;
    return { currentScore: currAvg, previousScore: prevAvg, period: "This Month" };
  }, [overviewData.trendData, score]);

  const selectedPR = useMemo(() => {
    if (personalRecords.length === 0) return null;
    if (selectedPRDimension) {
      return personalRecords.find((r) => r.dimension === selectedPRDimension) || personalRecords[0];
    }
    return personalRecords.reduce((best, r) =>
      r.recordScore > best.recordScore ? r : best
    );
  }, [personalRecords, selectedPRDimension]);

  useEffect(() => {
    if (activeTab === "achievement" && !selectedAchievementId && unlockedAchievements.length > 0) {
      setSelectedAchievementId(unlockedAchievements[0].id);
    }
    if (activeTab === "pr" && !selectedPRDimension && personalRecords.length > 0) {
      const best = personalRecords.reduce((b, r) => (r.recordScore > b.recordScore ? r : b));
      setSelectedPRDimension(best.dimension);
    }
  }, [activeTab, selectedAchievementId, selectedPRDimension, unlockedAchievements, personalRecords]);

  return (
    <div className="space-y-8">
      <FadeIn>
        <h2 className="text-lg font-bold text-[var(--foreground)]">Share Your Progress</h2>
        <p className="text-sm text-[var(--muted-foreground)] mt-1">
          Create shareable cards to show off your AI effectiveness
        </p>
      </FadeIn>

      {/* Tab bar */}
      <FadeIn delay={1}>
        <div className="flex gap-1 p-1 rounded-xl bg-[var(--card)] border border-[var(--border)] overflow-x-auto">
          {SHARE_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all duration-200 whitespace-nowrap
                  ${
                    isActive
                      ? "bg-[var(--primary)]/15 text-[var(--primary)] ring-1 ring-[var(--primary)]/25"
                      : "text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--muted)]/50"
                  }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </FadeIn>

      {/* Selector pills */}
      {activeTab === "achievement" && unlockedAchievements.length > 1 && (
        <FadeIn delay={2}>
          <p className="readout text-[9px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mb-3 text-center opacity-60">
            Select Achievement to Share
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            {unlockedAchievements.slice(0, 8).map((a) => (
              <button
                key={a.id}
                onClick={() => setSelectedAchievementId(a.id)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-all duration-200 cursor-pointer
                  ${
                    a.id === selectedAchievement?.id
                      ? "bg-[var(--primary)]/15 border-[var(--primary)]/30 text-[var(--primary)]"
                      : "bg-[var(--card)] border-[var(--border)] text-[var(--muted-foreground)] hover:border-[var(--primary)]/20"
                  }`}
              >
                {a.tier === "platinum"
                  ? "\u{1F451}"
                  : a.tier === "gold"
                  ? "\u{1F3C6}"
                  : a.tier === "silver"
                  ? "\u{2B50}"
                  : "\u{1F3AF}"}{" "}
                {a.name}
              </button>
            ))}
          </div>
        </FadeIn>
      )}

      {activeTab === "pr" && personalRecords.length > 1 && (
        <FadeIn delay={2}>
          <p className="readout text-[9px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mb-3 text-center opacity-60">
            Select Record to Share
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            {personalRecords.map((r) => (
              <button
                key={r.dimension}
                onClick={() => setSelectedPRDimension(r.dimension)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-all duration-200 cursor-pointer
                  ${
                    r.dimension === selectedPR?.dimension
                      ? "bg-[var(--primary)]/15 border-[var(--primary)]/30 text-[var(--primary)]"
                      : "bg-[var(--card)] border-[var(--border)] text-[var(--muted-foreground)] hover:border-[var(--primary)]/20"
                  }`}
              >
                {r.dimension}: {r.recordScore}
              </button>
            ))}
          </div>
        </FadeIn>
      )}

      {/* Card */}
      <FadeIn delay={3} className="flex justify-center">
        {activeTab === "score" && (
          <ShareScoreCard
            cardType="score"
            score={score}
            dimensions={dimensions}
            userName={userName}
            toolBreakdown={toolBreakdown}
          />
        )}

        {activeTab === "achievement" && selectedAchievement && (
          <ShareScoreCard
            cardType="achievement"
            userName={userName}
            achievementName={selectedAchievement.name}
            achievementDescription={selectedAchievement.description}
            achievementIcon={selectedAchievement.icon}
            achievementTier={selectedAchievement.tier}
            totalUnlocked={unlockedCount}
            totalAchievements={totalAchievements}
          />
        )}

        {activeTab === "achievement" && !selectedAchievement && (
          <EmptyState
            icon={<Trophy className="h-12 w-12 text-[var(--muted-foreground)] opacity-30" />}
            message="No achievements unlocked yet. Keep using AI tools to earn your first badge."
          />
        )}

        {activeTab === "streak" && (
          <ShareScoreCard
            cardType="streak"
            userName={userName}
            currentStreak={streakData.currentStreak}
            longestStreak={streakData.longestStreak}
            milestone={streakMilestone}
            isAtRisk={streakData.isAtRisk}
          />
        )}

        {activeTab === "improvement" && (
          <ShareScoreCard
            cardType="improvement"
            userName={userName}
            currentScore={improvementData.currentScore}
            previousScore={improvementData.previousScore}
            period={improvementData.period}
          />
        )}

        {activeTab === "pr" && selectedPR && (
          <ShareScoreCard
            cardType="pr"
            userName={userName}
            dimension={selectedPR.dimension}
            recordScore={selectedPR.recordScore}
            previousRecord={selectedPR.previousRecord}
            tool={selectedPR.tool}
          />
        )}

        {activeTab === "pr" && !selectedPR && (
          <EmptyState
            icon={<Medal className="h-12 w-12 text-[var(--muted-foreground)] opacity-30" />}
            message="No personal records set yet. Score more prompts to set your first PR."
          />
        )}
      </FadeIn>
    </div>
  );
}

/* ── Export Section ───────────────────────────────────────────────────── */

// ---------------------------------------------------------------------------
// Batch history types (mirrors API response)
// ---------------------------------------------------------------------------

interface PromptScoreRecord {
  id: string;
  session_id: string;
  timestamp: string;
  tool: string;
  promptText: string | null;
  score: number;
  dimensions: Record<string, number> | null;
  tags: string[];
  categories: string[];
  token_count: number;
  scoring_method: string | null;
}

interface BatchHistoryPreview {
  // raw records response
  total?: number;
  limit?: number;
  offset?: number;
  records?: PromptScoreRecord[];
  // aggregated response
  total_buckets?: number;
  aggregate?: string;
  buckets?: Record<string, unknown>[];
}

// ---------------------------------------------------------------------------
// BatchHistoryPanel — preview + download for /api/batch-score-history
// ---------------------------------------------------------------------------

function BatchHistoryPanel() {
  const { user } = useAuth();
  const supabase = useMemo(() => createBrowserClient(), []);
  const [preview, setPreview] = useState<BatchHistoryPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [batchRange, setBatchRange] = useState("2025-01-01,2026-06-29");
  const [aggregate, setAggregate] = useState<"" | "daily" | "weekly">("");
  const { toast } = useToast();

  const fetchPreview = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error("Not authenticated");

      const params = new URLSearchParams({ limit: "5", offset: "0" });
      if (batchRange) params.set("dateRange", batchRange);
      if (aggregate) params.set("aggregate", aggregate);

      const res = await fetch(`/api/batch-score-history?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error ?? `HTTP ${res.status}`);
      }
      const data = await res.json();
      setPreview(data);
      setExpanded(true);
    } catch (err) {
      toast({
        title: "Failed to load history",
        description: err instanceof Error ? err.message : "Unknown error",
        type: "error",
      });
    } finally {
      setLoading(false);
    }
  }, [user, supabase, batchRange, aggregate, toast]);

  const downloadJSON = useCallback(async () => {
    if (!user) return;
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error("Not authenticated");

      const params = new URLSearchParams({ limit: "200", offset: "0", format: "json" });
      if (batchRange) params.set("dateRange", batchRange);
      if (aggregate) params.set("aggregate", aggregate);

      const res = await fetch(`/api/batch-score-history?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `measurably-history-${new Date().toISOString().split("T")[0]}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast({ title: "History downloaded", type: "success" });
    } catch (err) {
      toast({
        title: "Download failed",
        description: err instanceof Error ? err.message : "Unknown error",
        type: "error",
      });
    }
  }, [user, supabase, batchRange, aggregate, toast]);

  return (
    <div className="glass-card rounded-xl p-6 space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-[var(--primary)]" />
          <h3 className="text-sm font-semibold text-[var(--foreground)]">
            Batch Score History API
          </h3>
        </div>
        <span className="text-[10px] uppercase tracking-widest text-[var(--muted-foreground)] bg-[var(--secondary)] px-2 py-0.5 rounded-full">
          Pro
        </span>
      </div>

      <p className="text-xs text-[var(--muted-foreground)]">
        Retrieve your full scoring history for third-party integrations, personal data portability,
        and custom analysis. Paginated with optional daily/weekly rollup aggregation.
      </p>

      {/* Controls */}
      <div className="flex flex-wrap gap-3 items-end">
        <div className="flex flex-col gap-1">
          <label className="text-[10px] uppercase tracking-widest text-[var(--muted-foreground)]">
            Date Range
          </label>
          <input
            type="text"
            value={batchRange}
            onChange={(e) => setBatchRange(e.target.value)}
            placeholder="YYYY-MM-DD,YYYY-MM-DD"
            className="px-3 py-1.5 rounded-lg text-xs bg-[var(--secondary)] border border-[var(--border)] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-1 focus:ring-[var(--primary)]/50 w-52"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[10px] uppercase tracking-widest text-[var(--muted-foreground)]">
            Aggregate
          </label>
          <select
            value={aggregate}
            onChange={(e) => setAggregate(e.target.value as "" | "daily" | "weekly")}
            className="px-3 py-1.5 rounded-lg text-xs bg-[var(--secondary)] border border-[var(--border)] text-[var(--foreground)] focus:outline-none focus:ring-1 focus:ring-[var(--primary)]/50"
          >
            <option value="">None (raw records)</option>
            <option value="daily">Daily rollup</option>
            <option value="weekly">Weekly rollup</option>
          </select>
        </div>
      </div>

      {/* Actions */}
      <div className="flex flex-wrap gap-2">
        <LoadingButton
          loading={loading}
          onClick={fetchPreview}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-[var(--primary)]/10 text-[var(--primary)] hover:bg-[var(--primary)]/20 transition-all duration-200 border border-[var(--primary)]/20"
        >
          <Database className="h-3.5 w-3.5" />
          Preview (5 records)
        </LoadingButton>
        <button
          onClick={downloadJSON}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-[var(--secondary)] text-[var(--foreground)] hover:bg-[var(--secondary)]/80 transition-all duration-200 border border-[var(--border)]"
        >
          <FileDown className="h-3.5 w-3.5" />
          Download JSON
        </button>
      </div>

      {/* Preview panel */}
      {preview && (
        <div className="rounded-lg border border-[var(--border)] overflow-hidden">
          <button
            onClick={() => setExpanded((e) => !e)}
            className="w-full flex items-center justify-between px-4 py-2.5 bg-[var(--card)] hover:bg-[var(--secondary)]/50 transition-colors"
          >
            <span className="text-xs font-medium text-[var(--foreground)]">
              {aggregate
                ? `${preview.total_buckets ?? 0} ${aggregate} buckets`
                : `${preview.total?.toLocaleString() ?? 0} total records (showing ${preview.records?.length ?? 0})`}
            </span>
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
            )}
          </button>

          {expanded && (
            <div className="overflow-x-auto max-h-64 overflow-y-auto">
              {aggregate ? (
                <table className="w-full text-[11px]">
                  <thead className="sticky top-0 bg-[var(--card)] border-b border-[var(--border)]">
                    <tr>
                      {["Bucket", "Count", "Avg", "Min", "Max", "p50"].map((h) => (
                        <th key={h} className="px-3 py-2 text-left text-[var(--muted-foreground)] font-medium">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(preview.buckets ?? []).slice(0, 10).map((b: Record<string, unknown>, i: number) => (
                      <tr key={i} className="border-b border-[var(--border)] last:border-0 hover:bg-[var(--secondary)]/30">
                        <td className="px-3 py-2 text-[var(--foreground)]">{String(b.bucket)}</td>
                        <td className="px-3 py-2 text-[var(--muted-foreground)]">{String(b.record_count)}</td>
                        <td className="px-3 py-2 text-[var(--foreground)] font-medium">{String(b.avg_score)}</td>
                        <td className="px-3 py-2 text-red-400">{String(b.min_score)}</td>
                        <td className="px-3 py-2 text-emerald-400">{String(b.max_score)}</td>
                        <td className="px-3 py-2 text-[var(--muted-foreground)]">{String(b.p50_score)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-[11px]">
                  <thead className="sticky top-0 bg-[var(--card)] border-b border-[var(--border)]">
                    <tr>
                      {["Date", "Tool", "Score", "Tokens", "Tags"].map((h) => (
                        <th key={h} className="px-3 py-2 text-left text-[var(--muted-foreground)] font-medium">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(preview.records ?? []).map((r: PromptScoreRecord) => (
                      <tr key={r.id} className="border-b border-[var(--border)] last:border-0 hover:bg-[var(--secondary)]/30">
                        <td className="px-3 py-2 text-[var(--muted-foreground)]">
                          {new Date(r.timestamp).toLocaleDateString()}
                        </td>
                        <td className="px-3 py-2 text-[var(--foreground)]">{r.tool}</td>
                        <td className="px-3 py-2 font-medium text-[var(--foreground)]">{r.score}</td>
                        <td className="px-3 py-2 text-[var(--muted-foreground)]">{r.token_count}</td>
                        <td className="px-3 py-2 text-[var(--muted-foreground)]">
                          {r.tags.length > 0 ? r.tags.join(", ") : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ExportSection() {
  const [range, setRange] = useState<DateRange>("30");
  const [copied, setCopied] = useState(false);
  const [shareStub, setShareStub] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [csvLoading, setCsvLoading] = useState(false);
  const { toast } = useToast();

  const days = range === "custom" ? 30 : parseInt(range, 10);
  const reportData = useReportData(days);
  const {
    isDemo,
    avgAES,
    trendDelta,
    dims,
    toolUsage,
    totalPrompts,
    totalTokens,
    topInsights,
    opportunities,
  } = reportData;

  const handleCopy = useCallback(async () => {
    try {
      const text = generateClipboardText(reportData, days);
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast({ title: "Copied to clipboard", type: "success" });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: "Failed to copy", type: "error" });
    }
  }, [reportData, days, toast]);

  const handleCSV = useCallback(() => {
    setCsvLoading(true);
    try {
      const csv = generateCSV(reportData, dims, days);
      const blob = new Blob([csv], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `measurably-report-${days}d.csv`;
      a.click();
      URL.revokeObjectURL(url);
      toast({ title: "CSV downloaded", type: "success" });
    } catch {
      toast({ title: "CSV export failed", type: "error" });
    } finally {
      setCsvLoading(false);
    }
  }, [reportData, dims, days, toast]);

  const handlePDF = useCallback(() => {
    setPdfLoading(true);
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const pageW = doc.internal.pageSize.getWidth();
    const margin = 20;
    let y = 20;

    doc.setFillColor(13, 148, 136);
    doc.rect(0, 0, pageW, 14, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(11);
    doc.setFont("helvetica", "bold");
    doc.text("Measurably \u2014 AI Effectiveness Report", margin, 9);
    doc.setFontSize(8);
    doc.setFont("helvetica", "normal");
    doc.text(
      new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }),
      pageW - margin,
      9,
      { align: "right" }
    );

    y = 26;

    doc.setTextColor(13, 148, 136);
    doc.setFontSize(28);
    doc.setFont("helvetica", "bold");
    doc.text(`${avgAES}`, margin, y);
    doc.setFontSize(10);
    doc.setTextColor(100, 100, 100);
    doc.text("/100  AES", margin + 20, y);
    const trendStr = trendDelta > 0 ? `+${trendDelta}` : `${trendDelta}`;
    doc.text(`Trend: ${trendStr}   |   ${totalPrompts.toLocaleString()} prompts   |   ${totalTokens >= 1000 ? `${(totalTokens / 1000).toFixed(1)}k` : totalTokens.toLocaleString()} tokens`, margin + 50, y);

    y += 12;
    doc.setDrawColor(220, 220, 220);
    doc.line(margin, y, pageW - margin, y);
    y += 8;

    doc.setTextColor(13, 148, 136);
    doc.setFontSize(12);
    doc.setFont("helvetica", "bold");
    doc.text("Dimension Scores", margin, y);
    y += 8;

    doc.setFontSize(10);
    doc.setFont("helvetica", "normal");
    dimensionMeta.forEach((dim) => {
      const s = dims[dim.key];
      doc.setTextColor(60, 60, 60);
      doc.text(dim.label, margin, y);
      doc.setTextColor(13, 148, 136);
      doc.text(`${s}`, margin + 70, y);

      doc.setFillColor(235, 235, 235);
      doc.roundedRect(margin + 80, y - 3, 80, 4, 2, 2, "F");
      doc.setFillColor(13, 148, 136);
      doc.roundedRect(margin + 80, y - 3, (s / 100) * 80, 4, 2, 2, "F");

      y += 8;
    });

    y += 4;
    doc.setDrawColor(220, 220, 220);
    doc.line(margin, y, pageW - margin, y);
    y += 8;

    doc.setTextColor(13, 148, 136);
    doc.setFontSize(12);
    doc.setFont("helvetica", "bold");
    doc.text("Tool Usage", margin, y);
    y += 8;

    doc.setFontSize(10);
    doc.setFont("helvetica", "normal");
    toolUsage.forEach((tool) => {
      const pct = totalPrompts > 0 ? Math.round((tool.prompts / totalPrompts) * 100) : 0;
      doc.setTextColor(60, 60, 60);
      doc.text(tool.tool, margin, y);
      doc.text(`${tool.prompts} prompts (${pct}%)`, margin + 40, y);
      doc.setTextColor(13, 148, 136);
      doc.text(`avg ${tool.avgScore}`, margin + 100, y);
      y += 7;
    });

    y += 4;
    doc.setDrawColor(220, 220, 220);
    doc.line(margin, y, pageW - margin, y);
    y += 8;

    if (topInsights.length > 0) {
      doc.setTextColor(13, 148, 136);
      doc.setFontSize(12);
      doc.setFont("helvetica", "bold");
      doc.text("Key Insights", margin, y);
      y += 8;

      doc.setFontSize(9);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(60, 60, 60);
      topInsights.forEach((insight, i) => {
        const lines = doc.splitTextToSize(`${i + 1}. ${insight}`, pageW - margin * 2);
        doc.text(lines, margin, y);
        y += lines.length * 5 + 2;
      });
    }

    y = doc.internal.pageSize.getHeight() - 10;
    doc.setFontSize(7);
    doc.setTextColor(160, 160, 160);
    doc.text("Generated by Measurably \u2014 measurably.dev", margin, y);
    doc.text(`Last ${days} days`, pageW - margin, y, { align: "right" });

    doc.save(`measurably-report-${days}d.pdf`);
    toast({ title: "PDF downloaded", type: "success" });
    setPdfLoading(false);
  }, [avgAES, trendDelta, totalPrompts, totalTokens, dims, toolUsage, topInsights, days, toast]);

  const handleShare = useCallback(async () => {
    const shareData = {
      title: "Measurably AI Effectiveness Report",
      text: `My AI Effectiveness Score: ${avgAES}/100. Track yours at measurably.dev`,
      url: "https://measurably.dev",
    };
    try {
      if (navigator.share) {
        await navigator.share(shareData);
      } else {
        await navigator.clipboard.writeText(
          `${shareData.text}\n${shareData.url}`
        );
        setShareStub(true);
        toast({ title: "Share link copied", type: "success" });
        setTimeout(() => setShareStub(false), 2500);
      }
    } catch {
      // User cancelled or share failed
    }
  }, [avgAES, toast]);

  const TrendIcon =
    trendDelta > 0 ? TrendingUp : trendDelta < 0 ? TrendingDown : Minus;
  const trendColor =
    trendDelta > 0
      ? "text-emerald-400"
      : trendDelta < 0
      ? "text-red-400"
      : "text-[var(--muted-foreground)]";

  return (
    <UpgradeGate feature="export" featureLabel="Data Export">
    <FadeIn className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-[var(--foreground)]">
            AI Effectiveness Report
          </h2>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            Generate a performance-review-ready summary of your AI usage
          </p>
        </div>
        {isDemo && (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-amber-500/10 text-amber-400 border border-amber-500/20">
            <Sparkles className="h-3 w-3" />
            Demo Data
          </span>
        )}
      </div>

      {/* Date Range Picker */}
      <div className="glass-card rounded-xl p-4 flex flex-wrap items-center gap-3">
        <Calendar className="h-4 w-4 text-[var(--primary)]" />
        <span className="text-sm font-medium text-[var(--foreground)]">
          Time Range
        </span>
        <div className="flex gap-2">
          {(
            [
              { value: "7", label: "7 Days" },
              { value: "30", label: "30 Days" },
              { value: "90", label: "90 Days" },
            ] as { value: DateRange; label: string }[]
          ).map((opt) => (
            <button
              key={opt.value}
              onClick={() => setRange(opt.value)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all duration-200 ${
                range === opt.value
                  ? "bg-[var(--primary)] text-white shadow-md shadow-teal-500/20"
                  : "bg-[var(--secondary)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--secondary)]/80"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Report Preview Card */}
      <div className="gradient-border-card p-px">
        <div className="bg-[var(--card)] rounded-[calc(1rem-1px)] p-6 sm:p-8 space-y-8">
          {/* Report Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[var(--border)] pb-6">
            <div>
              <p className="text-xs uppercase tracking-widest text-[var(--muted-foreground)] mb-1">
                Measurably Report
              </p>
              <p className="text-base sm:text-lg font-semibold text-[var(--foreground)]">
                AI Effectiveness Summary &mdash; Last {days} Days
              </p>
            </div>
            <div className="text-left sm:text-right text-xs text-[var(--muted-foreground)]">
              <p>Generated {new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}</p>
            </div>
          </div>

          {/* Overall AES Score */}
          <div className="flex flex-col sm:flex-row items-center gap-6 sm:gap-10">
            <div className="relative flex-shrink-0">
              <svg width="140" height="140" viewBox="0 0 140 140" className="transform -rotate-90">
                <circle cx="70" cy="70" r="60" fill="none" stroke="rgba(255,255,255,0.04)" strokeWidth="10" />
                <circle cx="70" cy="70" r="60" fill="none" stroke="url(#aes-grad-export)" strokeWidth="10" strokeLinecap="round" strokeDasharray={`${(avgAES / 100) * 377} 377`} className="animate-score-fill" />
                <defs>
                  <linearGradient id="aes-grad-export" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#0d9488" />
                    <stop offset="100%" stopColor="#10b981" />
                  </linearGradient>
                </defs>
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-4xl font-bold text-[var(--foreground)] animate-score-count">{avgAES}</span>
                <span className="text-[10px] uppercase tracking-widest text-[var(--muted-foreground)]">AES</span>
              </div>
            </div>

            <div className="flex-1 grid grid-cols-2 sm:grid-cols-3 gap-4">
              <div className="glass-card rounded-lg p-4 text-center">
                <p className="text-2xl font-bold text-[var(--foreground)]">{totalPrompts.toLocaleString()}</p>
                <p className="text-[10px] uppercase tracking-widest text-[var(--muted-foreground)] mt-1">Total Prompts</p>
              </div>
              <div className="glass-card rounded-lg p-4 text-center">
                <p className="text-2xl font-bold text-[var(--foreground)]">{totalTokens >= 1000 ? `${(totalTokens / 1000).toFixed(1)}k` : totalTokens.toLocaleString()}</p>
                <p className="text-[10px] uppercase tracking-widest text-[var(--muted-foreground)] mt-1">Tokens Used</p>
              </div>
              <div className="glass-card rounded-lg p-4 text-center col-span-2 sm:col-span-1">
                <div className={`flex items-center justify-center gap-1.5 text-2xl font-bold ${trendColor}`}>
                  <TrendIcon className="h-5 w-5" />
                  {trendDelta > 0 ? "+" : ""}{trendDelta}
                </div>
                <p className="text-[10px] uppercase tracking-widest text-[var(--muted-foreground)] mt-1">Score Trend</p>
              </div>
            </div>
          </div>

          {/* Dimension Scores Grid */}
          <div>
            <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
              <Target className="h-4 w-4 text-[var(--primary)]" />
              Dimension Breakdown
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {dimensionMeta.map((dim) => {
                const s = dims[dim.key];
                const Icon = dim.icon;
                return (
                  <div key={dim.key} className={`rounded-lg border p-4 transition-all duration-200 hover:scale-[1.02] ${scoreBg(s)}`}>
                    <div className="flex items-center gap-2 mb-2">
                      <Icon className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
                      <span className="text-xs text-[var(--muted-foreground)]">{dim.label}</span>
                    </div>
                    <div className="flex items-end gap-1.5">
                      <span className={`text-2xl font-bold ${scoreColor(s)}`}>{s}</span>
                      <span className="text-xs text-[var(--muted-foreground)] mb-0.5">/100</span>
                    </div>
                    <div className="mt-2 h-1 rounded-full bg-[var(--secondary)] overflow-hidden">
                      <div className={`h-full rounded-full bg-gradient-to-r ${dim.gradient}`} style={{ width: `${s}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Tool Usage */}
          <div>
            <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
              <Zap className="h-4 w-4 text-[var(--primary)]" />
              Tool Usage
            </h3>
            <div className="space-y-3">
              {toolUsage.map((tool) => {
                const pct = totalPrompts > 0 ? Math.round((tool.prompts / totalPrompts) * 100) : 0;
                return (
                  <div key={tool.tool} className="glass-card rounded-lg p-4 flex items-center gap-4">
                    <ToolBadge tool={tool.tool.toLowerCase()} />
                    <div className="flex-1">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-sm text-[var(--foreground)]">{tool.prompts} prompts</span>
                        <span className="text-xs text-[var(--muted-foreground)]">{pct}%</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[var(--secondary)] overflow-hidden">
                        <div className="h-full rounded-full bg-gradient-to-r from-[var(--primary)] to-[var(--primary-light)] transition-all duration-700" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                    <div className="text-right">
                      <span className={`text-lg font-bold ${scoreColor(tool.avgScore)}`}>{tool.avgScore}</span>
                      <p className="text-[10px] text-[var(--muted-foreground)]">avg</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Top Insights */}
          <div>
            <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[var(--primary)]" />
              Key Insights
            </h3>
            <div className="space-y-2">
              {topInsights.map((insight, i) => (
                <div key={i} className="glass-card rounded-lg px-4 py-3 flex items-start gap-3">
                  <span className="flex-shrink-0 w-5 h-5 rounded-full bg-[var(--primary)]/10 text-[var(--primary)] flex items-center justify-center text-[10px] font-bold mt-0.5">
                    {i + 1}
                  </span>
                  <p className="text-sm text-[var(--foreground)] leading-relaxed">{insight}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Growth Opportunities */}
          {opportunities.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-emerald-400" />
                Growth Opportunities
              </h3>
              <div className="grid sm:grid-cols-3 gap-3">
                {opportunities.map((opp, i) => (
                  <div key={i} className="glass-card rounded-lg p-4 border-l-2 border-[var(--primary)]">
                    <p className="text-xs font-semibold text-[var(--primary)] mb-1">{opp.area}</p>
                    <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">{opp.tip}</p>
                    <div className="mt-2 flex items-center gap-1.5">
                      <div className="h-1 flex-1 rounded-full bg-[var(--secondary)] overflow-hidden">
                        <div className="h-full rounded-full bg-[var(--primary)]" style={{ width: `${opp.percentile}%` }} />
                      </div>
                      <span className="text-[10px] text-[var(--muted-foreground)]">{opp.percentile}th %ile</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Footer */}
          <div className="pt-4 border-t border-[var(--border)] flex items-center justify-between">
            <p className="text-[10px] text-[var(--muted-foreground)]">
              Measurably &mdash; AI Effectiveness Tracking &mdash; {new Date().getFullYear()}
            </p>
            <p className="text-[10px] text-[var(--muted-foreground)]">measurably.app</p>
          </div>
        </div>
      </div>

      {/* Batch Score History */}
      <BatchHistoryPanel />

      {/* Export Actions */}
      <div className="glass-card rounded-xl p-6">
        <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4">Export Options</h3>
        <div className="flex flex-wrap gap-3">
          <LoadingButton
            loading={pdfLoading}
            onClick={handlePDF}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium bg-[var(--primary)] text-white hover:bg-[var(--primary-dark)] transition-all duration-200 shadow-md shadow-teal-500/20 hover:shadow-lg hover:shadow-teal-500/30"
          >
            <Download className="h-4 w-4" />
            Download PDF
          </LoadingButton>
          <LoadingButton
            loading={csvLoading}
            onClick={handleCSV}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium bg-[var(--secondary)] text-[var(--foreground)] hover:bg-[var(--secondary)]/80 transition-all duration-200 border border-[var(--border)]"
          >
            <FileDown className="h-4 w-4" />
            Download CSV
          </LoadingButton>
          <button
            onClick={handleCopy}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium bg-[var(--secondary)] text-[var(--foreground)] hover:bg-[var(--secondary)]/80 transition-all duration-200 border border-[var(--border)]"
          >
            {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
            {copied ? "Copied!" : "Copy to Clipboard"}
          </button>
          <button
            onClick={handleShare}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium bg-gradient-to-r from-[var(--primary)] to-cyan-500 text-white hover:opacity-90 transition-all duration-200 shadow-md shadow-cyan-500/20"
          >
            <Share2 className="h-4 w-4" />
            {shareStub ? "Link Copied!" : "Share Report"}
          </button>
        </div>
        <p className="mt-3 text-xs text-[var(--muted-foreground)]">
          Export your AI effectiveness data in PDF, CSV, or clipboard format.
        </p>
      </div>
    </FadeIn>
    </UpgradeGate>
  );
}
