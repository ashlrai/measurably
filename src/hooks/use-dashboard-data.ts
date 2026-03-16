"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useAuth } from "@/components/auth-provider";
import { createBrowserClient } from "@/lib/supabase/client";
import {
  getDailyMetrics,
  getRecentInteractions,
  getCurrentAES,
  getToolBreakdown,
  getSessions,
  getInteractionsForSessions,
  getImprovementTrends,
} from "@/lib/supabase/queries";
import type {
  DailyMetric,
  Interaction,
  Session,
  DimensionScores,
  WeeklyInsight,
  ToolType,
} from "@/lib/mock-data";

// ---------------------------------------------------------------------------
// useVisibleInterval — runs a callback on an interval, but only when the
// tab is visible. Automatically pauses/resumes on visibility changes.
// ---------------------------------------------------------------------------

const POLL_INTERVAL_MS = 30_000;

function useVisibleInterval(callback: () => void) {
  const savedCallback = useRef(callback);

  // Keep the ref up to date so we always call the latest callback
  useEffect(() => {
    savedCallback.current = callback;
  }, [callback]);

  useEffect(() => {
    let intervalId: ReturnType<typeof setInterval> | null = null;

    function start() {
      if (intervalId) return;
      intervalId = setInterval(() => savedCallback.current(), POLL_INTERVAL_MS);
    }

    function stop() {
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }
    }

    function handleVisibilityChange() {
      if (document.visibilityState === "visible") {
        // Refetch immediately when the tab becomes visible again, then resume
        savedCallback.current();
        start();
      } else {
        stop();
      }
    }

    // Start polling if the tab is currently visible
    if (document.visibilityState === "visible") {
      start();
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      stop();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);
}

// ---------------------------------------------------------------------------
// Shared types
// ---------------------------------------------------------------------------

type HookResult<T> = {
  data: T;
  loading: boolean;
  error: string | null;
  isDemo: boolean;
  /** True once on the first transition from demo → real data */
  justActivated: boolean;
};

// ---------------------------------------------------------------------------
// useDashboardOverview
// ---------------------------------------------------------------------------

type TodayMetrics = {
  pesScore: number;
  totalPrompts: number;
  periodTotalPrompts: number;
  tokenEfficiency: number;
  weekOverWeekChange: number;
  halfPeriodChange: number;
};

type DashboardOverviewData = {
  todayMetrics: TodayMetrics;
  trendData: { date: string; value: number }[];
  dimensionScores: DimensionScores;
  recentInteractions: Interaction[];
  weeklyInsight: WeeklyInsight;
  timeframeDays: number;
};

export function useDashboardOverview(timeframeDays = 30): HookResult<DashboardOverviewData> {
  const { user } = useAuth();
  const [data, setData] = useState<DashboardOverviewData>({
    todayMetrics: { pesScore: 0, totalPrompts: 0, periodTotalPrompts: 0, tokenEfficiency: 0, weekOverWeekChange: 0, halfPeriodChange: 0 },
    trendData: [],
    dimensionScores: { specificity: 0, contextEngineering: 0, taskDecomposition: 0, iterationQuality: 0, tokenEfficiency: 0, outputSpecification: 0 },
    recentInteractions: [],
    weeklyInsight: { summary: "", topPatterns: [], growthOpportunities: [], comparisons: [] },
    timeframeDays,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isDemo, setIsDemo] = useState(true);
  const [justActivated, setJustActivated] = useState(false);
  const wasDemoRef = useRef(true);

  const refetch = useCallback(async () => {
    if (!user) return;

    const supabase = createBrowserClient();

    try {
      const [metrics, pes, interactions, trends] = await Promise.all([
        getDailyMetrics(supabase, user.id, timeframeDays),
        getCurrentAES(supabase, user.id),
        getRecentInteractions(supabase, user.id, 10),
        getImprovementTrends(supabase, user.id, Math.ceil(timeframeDays / 7)),
      ]);

      // If no real data, stay on mock/demo
      if (!metrics || metrics.length === 0) {
        setIsDemo(true);
        setLoading(false);
        return;
      }

      // Build trend data from daily metrics
      const trendData = metrics.map((m) => ({
        date: m.date,
        value: m.avg_pes,
      }));

      // Average dimension scores from the most recent day that has them
      const latestWithDims = [...metrics]
        .reverse()
        .find((m) => m.dimension_averages && Object.keys(m.dimension_averages).length > 0);

      const dims = latestWithDims?.dimension_averages as Record<string, number> | undefined;
      const dimensionScores: DimensionScores = dims
        ? {
            specificity: Math.round(dims.specificity ?? 0),
            contextEngineering: Math.round(dims.contextEngineering ?? 0),
            taskDecomposition: Math.round(dims.taskDecomposition ?? 0),
            iterationQuality: Math.round(dims.iterationQuality ?? 0),
            tokenEfficiency: Math.round(dims.tokenEfficiency ?? 0),
            outputSpecification: Math.round(dims.outputSpecification ?? 0),
          }
        : { specificity: 0, contextEngineering: 0, taskDecomposition: 0, iterationQuality: 0, tokenEfficiency: 0, outputSpecification: 0 };

      // Map interactions to the display format
      const mappedInteractions: Interaction[] = (interactions ?? []).map(
        (int, i) => {
          const ts = new Date(int.timestamp);
          const dimJson = int.dimensions_json as Record<string, number> | null;
          const topDim = dimJson
            ? Object.entries(dimJson).sort(([, a], [, b]) => b - a)[0]?.[0] ?? "Specificity"
            : "Specificity";

          return {
            id: int.id,
            time: ts.toLocaleTimeString("en-US", {
              hour: "numeric",
              minute: "2-digit",
            }),
            tool: normalizeToolName(int.tool),
            pesScore: int.prompt_score,
            topDimension: formatDimensionName(topDim),
            tip: generateTip(topDim),
            prompt: `Interaction ${i + 1}`,
            tokenCount: int.token_count,
            rawPrompt: int.raw_prompt ?? null,
            scoringMethod: int.scoring_method === "llm" ? "llm" as const : "heuristic" as const,
          };
        }
      );

      // Period total prompts (sum across all days in the selected timeframe)
      const periodTotalPrompts = metrics.reduce((sum, m) => sum + (m.total_prompts ?? 0), 0);

      // Week-over-week change (last 7 days vs prior 7 days, for the trend badge)
      const lastWeek = metrics.slice(-7);
      const prevWeek = metrics.slice(-14, -7);
      const lastWeekAvg =
        lastWeek.length > 0
          ? lastWeek.reduce((s, m) => s + m.avg_pes, 0) / lastWeek.length
          : 0;
      const prevWeekAvg =
        prevWeek.length > 0
          ? prevWeek.reduce((s, m) => s + m.avg_pes, 0) / prevWeek.length
          : lastWeekAvg;
      const weekChange =
        prevWeekAvg > 0
          ? Math.round(((lastWeekAvg - prevWeekAvg) / prevWeekAvg) * 100)
          : 0;

      // Half-period comparison: first half of selected period vs second half
      const midpoint = Math.floor(metrics.length / 2);
      const firstHalf = metrics.slice(0, midpoint);
      const secondHalf = metrics.slice(midpoint);
      const firstHalfAvg = firstHalf.length > 0 ? firstHalf.reduce((s, m) => s + m.avg_pes, 0) / firstHalf.length : 0;
      const secondHalfAvg = secondHalf.length > 0 ? secondHalf.reduce((s, m) => s + m.avg_pes, 0) / secondHalf.length : 0;
      const halfPeriodChange = firstHalfAvg > 0
        ? Math.round(((secondHalfAvg - firstHalfAvg) / firstHalfAvg) * 100)
        : 0;

      // Compute token efficiency as the average of all 6 dimension scores
      const dimValues = dims
        ? Object.values(dims).filter((v) => typeof v === "number" && v > 0)
        : [];
      const tokenEfficiency =
        dimValues.length > 0
          ? Math.round(dimValues.reduce((a, b) => a + b, 0) / dimValues.length)
          : 0;

      const todayMetrics = {
        pesScore: pes.pesScore ?? lastWeek[lastWeek.length - 1]?.avg_pes ?? 0,
        totalPrompts: pes.totalPrompts,
        periodTotalPrompts,
        tokenEfficiency,
        weekOverWeekChange: weekChange,
        halfPeriodChange,
      };

      // Build a basic weekly insight from trends
      const latestTrend = trends && trends.length > 0 ? trends[trends.length - 1] : null;
      const weeklyInsight: WeeklyInsight = latestTrend
        ? {
            summary: latestTrend.insight_text,
            topPatterns: computeTopPatterns(dims),
            growthOpportunities: computeGrowthOpportunities(dims),
            comparisons: [],
          }
        : { summary: "", topPatterns: [], growthOpportunities: [], comparisons: [] };

      setData({
        todayMetrics,
        trendData,
        dimensionScores,
        recentInteractions: mappedInteractions,
        weeklyInsight,
        timeframeDays,
      });
      // Detect first transition from demo → real data
      if (wasDemoRef.current) {
        setJustActivated(true);
        wasDemoRef.current = false;
        // Auto-clear the celebration after 8 seconds
        setTimeout(() => setJustActivated(false), 8000);
      }
      setIsDemo(false);
    } catch (err) {
      console.error("Dashboard data fetch error:", err);
      setError(err instanceof Error ? err.message : "Failed to load data");
      // Keep mock data on error
    } finally {
      setLoading(false);
    }
  }, [user, timeframeDays]);

  // Fetch on mount and whenever timeframeDays changes
  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    refetch();
  }, [user, refetch]);

  // Poll every 30s while tab is visible
  useVisibleInterval(refetch);

  return { data, loading, error, isDemo, justActivated };
}

// ---------------------------------------------------------------------------
// useAnalytics
// ---------------------------------------------------------------------------

type ToolComparisonEntry = {
  avgPes: number;
  totalPrompts: number;
  avgTokens: number;
  topDimension: string;
  weakDimension: string;
  trend: { date: string; value: number }[];
};

type AnalyticsData = {
  toolComparison: Record<string, ToolComparisonEntry>;
  dimensionTrends: Record<string, { date: string; value: number }[]>;
  dailyMetrics: DailyMetric[];
};

export function useAnalytics(): HookResult<AnalyticsData> {
  const { user } = useAuth();
  const [data, setData] = useState<AnalyticsData>({
    toolComparison: {},
    dimensionTrends: {},
    dailyMetrics: [],
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isDemo, setIsDemo] = useState(true);

  const refetch = useCallback(async () => {
    if (!user) return;

    const supabase = createBrowserClient();

    try {
      const [metrics, breakdown] = await Promise.all([
        getDailyMetrics(supabase, user.id, 30),
        getToolBreakdown(supabase, user.id, 30),
      ]);

      if (!metrics || metrics.length === 0) {
        setIsDemo(true);
        setLoading(false);
        return;
      }

      // Build dailyMetrics in the mock shape
      const mappedMetrics: DailyMetric[] = metrics.map((m) => ({
        date: m.date,
        avgPes: m.avg_pes,
        promptCount: m.total_prompts,
        tokenUsage: m.total_tokens,
        costEstimate: Math.round(m.total_tokens * 0.003 * 100) / 100,
      }));

      // Build toolComparison dynamically from all tools in breakdown
      const toolComparison: Record<string, ToolComparisonEntry> = {};
      for (const [toolKey, stats] of Object.entries(breakdown.toolStats)) {
        toolComparison[toolKey] = {
          avgPes: stats.avgPes,
          totalPrompts: stats.totalPrompts,
          avgTokens: stats.avgTokens,
          topDimension: "",
          weakDimension: "",
          trend: breakdown.pesTrend.map((d) => ({ date: d.date, value: d.value })),
        };
      }

      // Map dimension trends (DB keys -> display names)
      const dimTrends: Record<string, { date: string; value: number }[]> = {};
      for (const [key, values] of Object.entries(breakdown.dimensionTrends)) {
        dimTrends[formatDimensionName(key)] = values;
      }

      setData({
        toolComparison,
        dimensionTrends: dimTrends,
        dailyMetrics: mappedMetrics,
      });
      setIsDemo(false);
    } catch (err) {
      console.error("Analytics data fetch error:", err);
      setError(err instanceof Error ? err.message : "Failed to load data");
    } finally {
      setLoading(false);
    }
  }, [user]);

  // Initial fetch
  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    refetch();
  }, [user, refetch]);

  // Poll every 30s while tab is visible
  useVisibleInterval(refetch);

  return { data, loading, error, isDemo, justActivated: false };
}

// ---------------------------------------------------------------------------
// useSessions
// ---------------------------------------------------------------------------

type SessionsData = {
  sessions: Session[];
};

export function useSessions(): HookResult<SessionsData> {
  const { user } = useAuth();
  const [data, setData] = useState<SessionsData>({ sessions: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isDemo, setIsDemo] = useState(true);

  const refetch = useCallback(async () => {
    if (!user) return;

    const supabase = createBrowserClient();

    try {
      const sessionsRaw = await getSessions(supabase, user.id, 7);

      if (!sessionsRaw || sessionsRaw.length === 0) {
        setIsDemo(true);
        setLoading(false);
        return;
      }

      // Fetch interactions for all sessions
      const sessionIds = sessionsRaw.map((s) => s.id);
      const interactions = await getInteractionsForSessions(
        supabase,
        sessionIds
      );

      // Group interactions by session
      const intsBySession: Record<string, typeof interactions> = {};
      for (const int of interactions ?? []) {
        if (!intsBySession[int.session_id]) intsBySession[int.session_id] = [];
        intsBySession[int.session_id].push(int);
      }

      const mappedSessions: Session[] = sessionsRaw.map((s) => {
        const sInts = intsBySession[s.id] ?? [];
        const startDate = new Date(s.started_at);
        const endDate = s.ended_at ? new Date(s.ended_at) : startDate;

        // Build dimension averages from interactions
        const dimSums: Record<string, number> = {};
        const dimCounts: Record<string, number> = {};
        for (const int of sInts) {
          const dims = int.dimensions_json as Record<string, number> | null;
          if (!dims) continue;
          for (const [k, v] of Object.entries(dims)) {
            dimSums[k] = (dimSums[k] ?? 0) + v;
            dimCounts[k] = (dimCounts[k] ?? 0) + 1;
          }
        }

        const dimensions: DimensionScores = {
          specificity: Math.round((dimSums["specificity"] ?? 0) / (dimCounts["specificity"] ?? 1)),
          contextEngineering: Math.round((dimSums["contextEngineering"] ?? 0) / (dimCounts["contextEngineering"] ?? 1)),
          taskDecomposition: Math.round((dimSums["taskDecomposition"] ?? 0) / (dimCounts["taskDecomposition"] ?? 1)),
          iterationQuality: Math.round((dimSums["iterationQuality"] ?? 0) / (dimCounts["iterationQuality"] ?? 1)),
          tokenEfficiency: Math.round((dimSums["tokenEfficiency"] ?? 0) / (dimCounts["tokenEfficiency"] ?? 1)),
          outputSpecification: Math.round((dimSums["outputSpecification"] ?? 0) / (dimCounts["outputSpecification"] ?? 1)),
        };

        const mappedInts: Interaction[] = sInts.map((int, i) => {
          const ts = new Date(int.timestamp);
          const dimJson = int.dimensions_json as Record<string, number> | null;
          const topDim = dimJson
            ? Object.entries(dimJson).sort(([, a], [, b]) => b - a)[0]?.[0] ?? "Specificity"
            : "Specificity";

          return {
            id: int.id,
            time: ts.toLocaleTimeString("en-US", {
              hour: "numeric",
              minute: "2-digit",
            }),
            tool: normalizeToolName(int.tool),
            pesScore: int.prompt_score,
            topDimension: formatDimensionName(topDim),
            tip: generateTip(topDim),
            prompt: `Prompt ${i + 1} in session`,
            tokenCount: int.token_count,
            rawPrompt: int.raw_prompt ?? null,
            scoringMethod: int.scoring_method === "llm" ? "llm" as const : "heuristic" as const,
          };
        });

        return {
          id: s.id,
          date: startDate.toISOString().split("T")[0],
          tool: normalizeToolName(s.tool),
          startTime: startDate.toLocaleTimeString("en-US", {
            hour: "numeric",
            minute: "2-digit",
          }),
          endTime: endDate.toLocaleTimeString("en-US", {
            hour: "numeric",
            minute: "2-digit",
          }),
          promptCount: s.prompt_count,
          avgPes: s.avg_pes,
          dimensions,
          interactions: mappedInts,
        };
      });

      setData({ sessions: mappedSessions });
      setIsDemo(false);
    } catch (err) {
      console.error("Sessions data fetch error:", err);
      setError(err instanceof Error ? err.message : "Failed to load data");
    } finally {
      setLoading(false);
    }
  }, [user]);

  // Initial fetch
  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    refetch();
  }, [user, refetch]);

  // Poll every 30s while tab is visible
  useVisibleInterval(refetch);

  return { data, loading, error, isDemo, justActivated: false };
}

// ---------------------------------------------------------------------------
// useInsights
// ---------------------------------------------------------------------------

type InsightsData = {
  weeklyInsight: WeeklyInsight;
};

export function useInsights(): HookResult<InsightsData> {
  const { user } = useAuth();
  const [data, setData] = useState<InsightsData>({
    weeklyInsight: { summary: "", topPatterns: [], growthOpportunities: [], comparisons: [] },
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isDemo, setIsDemo] = useState(true);

  const refetch = useCallback(async () => {
    if (!user) return;

    const supabase = createBrowserClient();

    try {
      const [trends, metrics] = await Promise.all([
        getImprovementTrends(supabase, user.id, 8),
        getDailyMetrics(supabase, user.id, 30),
      ]);

      if (!trends || trends.length === 0) {
        setIsDemo(true);
        setLoading(false);
        return;
      }

      const latestTrend = trends[trends.length - 1];

      // Compute dimension comparisons from metrics
      const dimSums: Record<string, number> = {};
      const dimCounts: Record<string, number> = {};
      for (const m of metrics ?? []) {
        const dims = m.dimension_averages as Record<string, number> | null;
        if (!dims) continue;
        for (const [k, v] of Object.entries(dims)) {
          dimSums[k] = (dimSums[k] ?? 0) + v;
          dimCounts[k] = (dimCounts[k] ?? 0) + 1;
        }
      }

      const comparisons: WeeklyInsight["comparisons"] = Object.entries(dimSums).map(
        ([key, sum]) => {
          const avg = Math.round(sum / (dimCounts[key] ?? 1));
          return {
            dimension: formatDimensionName(key),
            percentile: avg,
            trend: (latestTrend.pes_delta > 0
              ? "up"
              : latestTrend.pes_delta < 0
              ? "down"
              : "stable") as "up" | "down" | "stable",
          };
        }
      );

      // Build averaged dimension scores for pattern/opportunity computation
      const avgDims: Record<string, number> = {};
      for (const [k, sum] of Object.entries(dimSums)) {
        avgDims[k] = Math.round(sum / (dimCounts[k] ?? 1));
      }

      const weeklyInsight: WeeklyInsight = {
        summary: latestTrend.insight_text,
        topPatterns: computeTopPatterns(Object.keys(avgDims).length > 0 ? avgDims : undefined),
        growthOpportunities: computeGrowthOpportunities(Object.keys(avgDims).length > 0 ? avgDims : undefined),
        comparisons,
      };

      setData({ weeklyInsight });
      setIsDemo(false);
    } catch (err) {
      console.error("Insights data fetch error:", err);
      setError(err instanceof Error ? err.message : "Failed to load data");
    } finally {
      setLoading(false);
    }
  }, [user]);

  // Initial fetch
  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    refetch();
  }, [user, refetch]);

  // Poll every 30s while tab is visible
  useVisibleInterval(refetch);

  return { data, loading, error, isDemo, justActivated: false };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Known tool names that map to ToolType. Anything else passes through as-is. */
const KNOWN_TOOLS: Record<string, ToolType> = {
  chatgpt: "chatgpt",
  claude: "claude",
  gemini: "gemini",
  grok: "grok",
  deepseek: "deepseek",
  perplexity: "perplexity",
  "github-copilot": "github-copilot",
  "microsoft-copilot": "microsoft-copilot",
  "openai-codex": "openai-codex",
};

/**
 * Normalize a tool name from the DB to a ToolType.
 * Preserves distinct tool names (gemini, grok, deepseek, perplexity, claude-code, etc.)
 * instead of collapsing everything to "chatgpt" or "claude".
 * Falls back to "claude" only for truly unrecognizable values.
 */
function normalizeToolName(raw: string | null | undefined): ToolType {
  if (!raw) return "claude";
  const lower = raw.trim().toLowerCase();
  if (KNOWN_TOOLS[lower]) return KNOWN_TOOLS[lower];
  // Pass through hyphenated/underscored variants as their closest known match
  if (lower.startsWith("chatgpt")) return "chatgpt";
  if (lower === "openai-codex" || lower.startsWith("codex")) return "openai-codex";
  if (lower.startsWith("openai")) return "chatgpt";
  if (lower.startsWith("claude")) return "claude";
  if (lower.startsWith("gemini") || lower.startsWith("google")) return "gemini";
  if (lower.startsWith("grok")) return "grok";
  if (lower.startsWith("deepseek")) return "deepseek";
  if (lower.startsWith("perplexity")) return "perplexity";
  if (lower === "github-copilot" || lower.startsWith("copilot")) return "github-copilot";
  if (lower === "microsoft-copilot" || lower.startsWith("microsoft")) return "microsoft-copilot";
  // Return as-is for custom/unknown tools
  return lower as ToolType;
}

function formatDimensionName(key: string): string {
  const map: Record<string, string> = {
    specificity: "Specificity",
    contextEngineering: "Context Engineering",
    taskDecomposition: "Task Decomposition",
    iterationQuality: "Iteration Quality",
    tokenEfficiency: "Token Efficiency",
    outputSpecification: "Output Specification",
  };
  return map[key] ?? key;
}

function generateTip(dimension: string): string {
  const tips: Record<string, string> = {
    specificity: "Try specifying the exact output format you need",
    contextEngineering: "Add more context about your project goals",
    taskDecomposition: "Break complex requests into smaller steps",
    iterationQuality: "Provide an example of your desired output",
    tokenEfficiency: "Remove filler words and be more concise",
    outputSpecification: "Specify whether you want bullet points, JSON, prose, etc.",
  };
  return tips[dimension] ?? "Keep refining your prompts for better results";
}

function computeTopPatterns(dims: Record<string, number> | undefined): string[] {
  if (!dims) return [];
  const sorted = Object.entries(dims).sort(([, a], [, b]) => b - a);
  return sorted.slice(0, 3).map(([key, score]) => {
    const name = formatDimensionName(key);
    if (score >= 80) return `Strong ${name} — consistently scoring ${score}+`;
    if (score >= 60) return `Good ${name} — averaging ${score}, keep pushing`;
    return `${name} at ${score} — focus area for improvement`;
  });
}

function computeGrowthOpportunities(dims: Record<string, number> | undefined): { area: string; tip: string; percentile: number }[] {
  if (!dims) return [];
  const sorted = Object.entries(dims).sort(([, a], [, b]) => a - b);
  return sorted.slice(0, 3).map(([key, score]) => ({
    area: formatDimensionName(key),
    tip: generateTip(key),
    percentile: score,
  }));
}
