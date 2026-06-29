"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useAuth } from "@/components/auth-provider";
import { createBrowserClient } from "@/lib/supabase/client";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface LeaderboardEntry {
  id: string;
  rank: number;
  handle: string;
  avgAes: number;
  promptCount: number;
  weightedScore: number;
  momentumScore?: number;
  percentile: number;
  /** Per-dimension percentile ranks (0-100). Present when dimension_percentiles is populated. */
  dimensionPercentiles?: Record<string, number>;
  boostCount: number;
  toolBreakdown: Record<string, { count: number; avg_pes: number }>;
  dimensionSnapshot: Record<string, number>;
  isCurrentUser?: boolean;
}

// ---------------------------------------------------------------------------
// Percentile history types (used by the percentile panel)
// ---------------------------------------------------------------------------

export interface PercentileWeek {
  week: string;
  overall: number;
  dimensions: Record<string, number>;
}

export interface UserPercentileData {
  current: {
    overall: number;
    dimensions: Record<string, number>;
    movement: { overall: "up" | "down" | "flat" | "new"; delta: number };
    rank: number | null;
    avgAes: number | null;
  } | null;
  history: PercentileWeek[];
  isLoading: boolean;
  error: string | null;
}

export interface UseLeaderboardResult {
  entries: LeaderboardEntry[];
  userEntry: LeaderboardEntry | null;
  nearby: LeaderboardEntry[];
  isLoading: boolean;
  error: string | null;
  isDemo: boolean;
  boostEntry: (entryId: string) => Promise<void>;
  boostedIds: Set<string>;
}

// ---------------------------------------------------------------------------
// Mock data
// ---------------------------------------------------------------------------

const ADJECTIVES = [
  "Swift", "Cosmic", "Neon", "Quantum", "Pixel", "Midnight", "Crystal",
  "Vivid", "Silent", "Nimble", "Cyber", "Echo", "Prism", "Drift", "Radiant",
  "Arc", "Flux", "Nova", "Frost", "Ember",
];

const NOUNS = [
  "Fox", "Falcon", "Owl", "Wolf", "Lynx", "Panda", "Hawk", "Otter",
  "Tiger", "Crane", "Raven", "Viper", "Puma", "Heron", "Drake",
  "Badger", "Mantis", "Osprey", "Jaguar", "Phoenix",
];

function generateMockHandle(index: number): string {
  return `${ADJECTIVES[index % ADJECTIVES.length]}${NOUNS[index % NOUNS.length]}`;
}

function generateMockDimensions(avgAes: number): Record<string, number> {
  const jitter = () => Math.round((Math.random() - 0.5) * 20);
  return {
    specificity: Math.min(100, Math.max(10, avgAes + jitter())),
    contextEngineering: Math.min(100, Math.max(10, avgAes + jitter())),
    taskDecomposition: Math.min(100, Math.max(10, avgAes + jitter())),
    iterationQuality: Math.min(100, Math.max(10, avgAes + jitter())),
    tokenEfficiency: Math.min(100, Math.max(10, avgAes + jitter())),
    outputSpecification: Math.min(100, Math.max(10, avgAes + jitter())),
  };
}

function generateMockToolBreakdown(
  avgAes: number
): Record<string, { count: number; avg_pes: number }> {
  const tools = ["chatgpt", "claude", "gemini"];
  const result: Record<string, { count: number; avg_pes: number }> = {};
  for (const tool of tools) {
    if (Math.random() > 0.4) {
      result[tool] = {
        count: Math.floor(Math.random() * 50) + 5,
        avg_pes: Math.round(avgAes + (Math.random() - 0.5) * 15),
      };
    }
  }
  return result;
}

function buildMockEntries(): LeaderboardEntry[] {
  // Top 3: high scores
  const scores = [
    92, 88, 84, 79, 77, 75, 73, 71, 69, 68,
    66, 65, 63, 62, 60, 59, 57, 56, 55, 53,
  ];

  const entries: LeaderboardEntry[] = scores.map((score, i) => ({
    id: `mock-${i + 1}`,
    rank: i + 1,
    handle: generateMockHandle(i),
    avgAes: score,
    promptCount: Math.floor(Math.random() * 140) + 10,
    weightedScore: score + Math.floor(Math.random() * 5),
    percentile: Math.round(((20 - i) / 20) * 100),
    boostCount: i < 5 ? Math.floor(Math.random() * 8) + 1 : Math.floor(Math.random() * 3),
    toolBreakdown: generateMockToolBreakdown(score),
    dimensionSnapshot: generateMockDimensions(score),
    isCurrentUser: i === 9, // Rank 10
  }));

  return entries;
}

const MOCK_ENTRIES = buildMockEntries();

// ---------------------------------------------------------------------------
// Polling interval
// ---------------------------------------------------------------------------

const LEADERBOARD_POLL_MS = 60_000;

function useVisibleInterval(callback: () => void, intervalMs: number) {
  const savedCallback = useRef(callback);

  useEffect(() => {
    savedCallback.current = callback;
  }, [callback]);

  useEffect(() => {
    let intervalId: ReturnType<typeof setInterval> | null = null;

    function start() {
      if (intervalId) return;
      intervalId = setInterval(() => savedCallback.current(), intervalMs);
    }

    function stop() {
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }
    }

    function handleVisibilityChange() {
      if (document.visibilityState === "visible") {
        savedCallback.current();
        start();
      } else {
        stop();
      }
    }

    if (document.visibilityState === "visible") {
      start();
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      stop();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [intervalMs]);
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export type LeaderboardDimensionFilter =
  | "overall"
  | "specificity"
  | "contextEngineering"
  | "taskDecomposition"
  | "iterationQuality"
  | "tokenEfficiency"
  | "outputSpecification";

export type LeaderboardPeriodFilter = "current" | "prev" | "1d" | "7d" | "30d" | "alltime";

export interface UseLeaderboardOptions {
  period?: LeaderboardPeriodFilter;
  dimension?: LeaderboardDimensionFilter;
  scoreMinimum?: number;
}

export function useLeaderboard(
  periodOrOptions: LeaderboardPeriodFilter | UseLeaderboardOptions = "current"
): UseLeaderboardResult {
  // Support both legacy string arg and new options object
  const options: UseLeaderboardOptions =
    typeof periodOrOptions === "string"
      ? { period: periodOrOptions }
      : periodOrOptions;

  const period = options.period ?? "current";
  const dimension = options.dimension ?? "overall";
  const scoreMinimum = options.scoreMinimum ?? 0;

  const { user } = useAuth();
  const [entries, setEntries] = useState<LeaderboardEntry[]>(MOCK_ENTRIES);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isDemo, setIsDemo] = useState(true);
  const [boostedIds, setBoostedIds] = useState<Set<string>>(new Set());

  const refetch = useCallback(async () => {
    if (!user) return;

    try {
      const supabase = createBrowserClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.access_token) {
        setIsDemo(true);
        setIsLoading(false);
        return;
      }

      const params = new URLSearchParams({
        period,
        limit: "100",
        ...(dimension !== "overall" ? { dimension } : {}),
        ...(scoreMinimum > 0 ? { scoreMinimum: String(scoreMinimum) } : {}),
      });

      const res = await fetch(
        `/api/leaderboard?${params.toString()}`,
        {
          headers: {
            Authorization: `Bearer ${session.access_token}`,
          },
        }
      );

      if (!res.ok) {
        // API not ready yet — use mock data
        setIsDemo(true);
        setIsLoading(false);
        return;
      }

      const json = await res.json();

      if (!json.entries || json.entries.length === 0) {
        setIsDemo(true);
        setIsLoading(false);
        return;
      }

      setEntries(json.entries);
      setIsDemo(false);
    } catch (err) {
      console.error("Leaderboard fetch error:", err);
      setError(err instanceof Error ? err.message : "Failed to load leaderboard");
      setIsDemo(true);
    } finally {
      setIsLoading(false);
    }
  }, [user, period, dimension, scoreMinimum]);

  // Initial fetch
  useEffect(() => {
    if (!user) {
      setIsLoading(false);
      return;
    }
    refetch();
  }, [user, refetch]);

  // Poll every 60s
  useVisibleInterval(refetch, LEADERBOARD_POLL_MS);

  // Derived: user entry and nearby entries
  const userEntry = entries.find((e) => e.isCurrentUser) ?? null;
  const nearby = userEntry
    ? entries.filter(
        (e) =>
          Math.abs(e.rank - userEntry.rank) <= 3 && e.rank !== userEntry.rank
      )
    : [];

  // Boost an entry
  const boostEntry = useCallback(
    async (entryId: string) => {
      if (boostedIds.has(entryId)) return;

      // Optimistic update
      setBoostedIds((prev) => new Set([...prev, entryId]));
      setEntries((prev) =>
        prev.map((e) =>
          e.id === entryId ? { ...e, boostCount: e.boostCount + 1 } : e
        )
      );

      try {
        const supabase = createBrowserClient();
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (session?.access_token) {
          const res = await fetch("/api/leaderboard/boost", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({ leaderboardWeekId: entryId }),
          });
          if (!res.ok) throw new Error("Boost failed");
        }
      } catch {
        // Revert on failure
        setBoostedIds((prev) => {
          const next = new Set(prev);
          next.delete(entryId);
          return next;
        });
        setEntries((prev) =>
          prev.map((e) =>
            e.id === entryId ? { ...e, boostCount: e.boostCount - 1 } : e
          )
        );
      }
    },
    [boostedIds]
  );

  return { entries, userEntry, nearby, isLoading, error, isDemo, boostEntry, boostedIds };
}

// ---------------------------------------------------------------------------
// usePercentiles — fetches /api/leaderboard/percentiles for the current user
// ---------------------------------------------------------------------------

export function usePercentiles(weeks: number = 8): UserPercentileData {
  const { user } = useAuth();
  const [current, setCurrent] = useState<UserPercentileData["current"]>(null);
  const [history, setHistory] = useState<PercentileWeek[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) {
      setIsLoading(false);
      return;
    }

    let cancelled = false;

    async function fetch() {
      try {
        const supabase = createBrowserClient();
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) {
          if (!cancelled) setIsLoading(false);
          return;
        }

        const res = await globalThis.fetch(
          `/api/leaderboard/percentiles?weeks=${weeks}`,
          { headers: { Authorization: `Bearer ${session.access_token}` } }
        );

        if (!res.ok) {
          if (!cancelled) setIsLoading(false);
          return;
        }

        const json = await res.json();
        if (!cancelled) {
          setCurrent(json.current ?? null);
          setHistory(json.history ?? []);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load percentiles");
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    fetch();
    return () => { cancelled = true; };
  }, [user, weeks]);

  return { current, history, isLoading, error };
}
