import { SupabaseClient } from "@supabase/supabase-js";
import { Database } from "./types";
import type { DimensionVote } from "./types";
import type { LeaderboardPeriod } from "@/lib/leaderboard";
import type { TeamRole } from "@/lib/scoring/profile-engine";

type Client = SupabaseClient<Database>;

// Explicit row types to avoid TS inference issues with Supabase generics
type DailyMetricsRow = Database["public"]["Tables"]["daily_metrics"]["Row"];
type InteractionRow = Database["public"]["Tables"]["interactions"]["Row"];
type SessionRow = Database["public"]["Tables"]["sessions"]["Row"];
type ImprovementTrendRow = Database["public"]["Tables"]["improvement_trends"]["Row"];

// ---------------------------------------------------------------------------
// READ queries
// ---------------------------------------------------------------------------

/** Get daily metrics for last N days, ordered oldest-first */
export async function getDailyMetrics(
  client: Client,
  userId: string,
  days: number = 30
): Promise<DailyMetricsRow[]> {
  const since = daysAgoISO(days);
  const { data, error } = await client
    .from("daily_metrics")
    .select("*")
    .eq("user_id", userId)
    .gte("date", since)
    .order("date", { ascending: true });

  if (error) throw error;
  return (data ?? []) as DailyMetricsRow[];
}

/** Get recent interactions, newest-first */
export async function getRecentInteractions(
  client: Client,
  userId: string,
  limit: number = 10
): Promise<InteractionRow[]> {
  const { data, error } = await client
    .from("interactions")
    .select("*")
    .eq("user_id", userId)
    .order("timestamp", { ascending: false })
    .limit(limit);

  if (error) throw error;
  return (data ?? []) as InteractionRow[];
}

/** Get sessions for a date range, newest-first */
export async function getSessions(
  client: Client,
  userId: string,
  days: number = 7
): Promise<SessionRow[]> {
  const since = daysAgoISO(days);
  const { data, error } = await client
    .from("sessions")
    .select("*")
    .eq("user_id", userId)
    .gte("started_at", since)
    .order("started_at", { ascending: false });

  if (error) throw error;
  return (data ?? []) as SessionRow[];
}

/** Get interactions belonging to specific sessions */
export async function getInteractionsForSessions(
  client: Client,
  sessionIds: string[]
): Promise<InteractionRow[]> {
  if (sessionIds.length === 0) return [];
  const { data, error } = await client
    .from("interactions")
    .select("*")
    .in("session_id", sessionIds)
    .order("timestamp", { ascending: true });

  if (error) throw error;
  return (data ?? []) as InteractionRow[];
}

/** Get current AES — today's average or latest interaction score */
export async function getCurrentAES(
  client: Client,
  userId: string
): Promise<{ pesScore: number | null; totalPrompts: number }> {
  const todayStr = new Date().toISOString().split("T")[0];

  // Try today's daily_metrics first
  const { data: dailyData } = await client
    .from("daily_metrics")
    .select("avg_pes, total_prompts")
    .eq("user_id", userId)
    .eq("date", todayStr)
    .maybeSingle();

  const daily = dailyData as { avg_pes: number; total_prompts: number } | null;
  if (daily) {
    return {
      pesScore: daily.avg_pes,
      totalPrompts: daily.total_prompts,
    };
  }

  // Fall back to latest interaction
  const { data: latest } = await client
    .from("interactions")
    .select("prompt_score")
    .eq("user_id", userId)
    .order("timestamp", { ascending: false })
    .limit(1)
    .maybeSingle();

  const latestInt = latest as { prompt_score: number } | null;
  return {
    pesScore: latestInt?.prompt_score ?? null,
    totalPrompts: 0,
  };
}

/** Get improvement trends for the last N weeks */
export async function getImprovementTrends(
  client: Client,
  userId: string,
  weeks: number = 8
): Promise<ImprovementTrendRow[]> {
  const since = daysAgoISO(weeks * 7);
  const { data, error } = await client
    .from("improvement_trends")
    .select("*")
    .eq("user_id", userId)
    .gte("week", since)
    .order("week", { ascending: true });

  if (error) throw error;
  return (data ?? []) as ImprovementTrendRow[];
}

/** Get tool breakdown stats over the last N days */
export async function getToolBreakdown(
  client: Client,
  userId: string,
  days: number = 30
) {
  const since = daysAgoISO(days);
  const { data, error } = await client
    .from("daily_metrics")
    .select("tool_breakdown, dimension_averages, date, avg_pes, total_tokens")
    .eq("user_id", userId)
    .gte("date", since)
    .order("date", { ascending: true });

  if (error) throw error;

  const rows = (data ?? []) as Pick<
    DailyMetricsRow,
    "tool_breakdown" | "dimension_averages" | "date" | "avg_pes" | "total_tokens"
  >[];

  // Aggregate tool_breakdown across days
  const toolStats: Record<
    string,
    { totalPrompts: number; totalPes: number; days: number; totalTokens: number }
  > = {};

  for (const row of rows) {
    const breakdown = row.tool_breakdown as Record<
      string,
      { count: number; avg_pes: number }
    > | null;
    if (!breakdown) continue;
    for (const [tool, stats] of Object.entries(breakdown)) {
      if (!toolStats[tool]) {
        toolStats[tool] = { totalPrompts: 0, totalPes: 0, days: 0, totalTokens: 0 };
      }
      toolStats[tool].totalPrompts += stats.count;
      toolStats[tool].totalPes += stats.avg_pes * stats.count;
      toolStats[tool].days += 1;
    }
  }

  const result: Record<
    string,
    { avgPes: number; totalPrompts: number; avgTokens: number }
  > = {};
  for (const [tool, stats] of Object.entries(toolStats)) {
    result[tool] = {
      avgPes: stats.totalPrompts > 0 ? Math.round(stats.totalPes / stats.totalPrompts) : 0,
      totalPrompts: stats.totalPrompts,
      avgTokens: 0,
    };
  }

  // Build dimension trends per day
  const dimensionTrends: Record<string, { date: string; value: number }[]> = {};
  for (const row of rows) {
    const dims = row.dimension_averages as Record<string, number> | null;
    if (!dims) continue;
    for (const [dim, val] of Object.entries(dims)) {
      if (!dimensionTrends[dim]) dimensionTrends[dim] = [];
      dimensionTrends[dim].push({ date: row.date, value: Math.round(val) });
    }
  }

  // Daily token data
  const tokenData = rows.map((d) => ({
    date: d.date,
    value: Math.round((d.total_tokens ?? 0) / 100),
  }));

  // Daily AES trend data
  const pesTrend = rows.map((d) => ({
    date: d.date,
    value: d.avg_pes,
  }));

  return { toolStats: result, dimensionTrends, tokenData, pesTrend };
}

/** Get community aggregate data for Compare page */
export async function getCommunityAggregates(
  client: Client,
  userId: string,
  days: number = 30
) {
  const since = daysAgoISO(days);

  // Get all users' daily_metrics for the period
  const { data, error } = await client
    .from("daily_metrics")
    .select("user_id, avg_pes, total_prompts, dimension_averages, tool_breakdown")
    .gte("date", since);

  if (error) throw error;

  const rows = (data ?? []) as {
    user_id: string;
    avg_pes: number;
    total_prompts: number;
    dimension_averages: Record<string, number> | null;
    tool_breakdown: Record<string, { count: number; avg_pes: number }> | null;
  }[];

  // Aggregate per-user averages
  const userScores: Record<string, { totalPes: number; count: number }> = {};
  for (const row of rows) {
    if (!userScores[row.user_id]) userScores[row.user_id] = { totalPes: 0, count: 0 };
    userScores[row.user_id].totalPes += row.avg_pes;
    userScores[row.user_id].count += 1;
  }

  const userAvgs = Object.entries(userScores).map(([uid, s]) => ({
    userId: uid,
    avgAES: Math.round(s.totalPes / s.count),
  }));

  const totalUsers = userAvgs.length;

  // Not enough users for meaningful comparison
  if (totalUsers < 10) {
    return null;
  }

  // Sort ascending for percentile calculation
  const sorted = userAvgs.map((u) => u.avgAES).sort((a, b) => a - b);
  const communityAvgAES = Math.round(sorted.reduce((s, v) => s + v, 0) / totalUsers);
  const top10Idx = Math.floor(totalUsers * 0.9);
  const top1Idx = Math.floor(totalUsers * 0.99);
  const top10AES = sorted[top10Idx] ?? sorted[sorted.length - 1];
  const top1AES = sorted[top1Idx] ?? sorted[sorted.length - 1];

  // Percentile = % of users who score below this user.
  // Consistent with the leaderboard cron's formula: (totalRanked - rank) / totalRanked.
  const currentUser = userAvgs.find((u) => u.userId === userId);
  const userAES = currentUser?.avgAES ?? 0;
  const belowCount = sorted.filter((s) => s < userAES).length;
  const userPercentile = totalUsers > 0 ? Math.round((belowCount / totalUsers) * 100) : 50;

  // Dimension community averages
  const dimSums: Record<string, number> = {};
  const dimCounts: Record<string, number> = {};
  for (const row of rows) {
    const dims = row.dimension_averages;
    if (!dims) continue;
    for (const [k, v] of Object.entries(dims)) {
      dimSums[k] = (dimSums[k] ?? 0) + v;
      dimCounts[k] = (dimCounts[k] ?? 0) + 1;
    }
  }
  const dimensionAverages: Record<string, number> = {};
  for (const [k, sum] of Object.entries(dimSums)) {
    dimensionAverages[k] = Math.round(sum / (dimCounts[k] ?? 1));
  }

  // Dimension top 10% (per-user dimension averages, take p90)
  const dimPerUser: Record<string, Record<string, { total: number; count: number }>> = {};
  for (const row of rows) {
    const dims = row.dimension_averages;
    if (!dims) continue;
    for (const [k, v] of Object.entries(dims)) {
      if (!dimPerUser[k]) dimPerUser[k] = {};
      if (!dimPerUser[k][row.user_id]) dimPerUser[k][row.user_id] = { total: 0, count: 0 };
      dimPerUser[k][row.user_id].total += v;
      dimPerUser[k][row.user_id].count += 1;
    }
  }
  const dimensionTop10: Record<string, number> = {};
  for (const [dim, users] of Object.entries(dimPerUser)) {
    const avgs = Object.values(users)
      .map((u) => Math.round(u.total / u.count))
      .sort((a, b) => a - b);
    const idx = Math.floor(avgs.length * 0.9);
    dimensionTop10[dim] = avgs[idx] ?? avgs[avgs.length - 1];
  }

  // Tool community averages
  const toolSums: Record<string, { totalPes: number; totalPrompts: number }> = {};
  for (const row of rows) {
    const tb = row.tool_breakdown;
    if (!tb) continue;
    for (const [tool, stats] of Object.entries(tb)) {
      if (!toolSums[tool]) toolSums[tool] = { totalPes: 0, totalPrompts: 0 };
      toolSums[tool].totalPes += stats.avg_pes * stats.count;
      toolSums[tool].totalPrompts += stats.count;
    }
  }
  const toolAverages: Record<string, number> = {};
  for (const [tool, stats] of Object.entries(toolSums)) {
    toolAverages[tool] = stats.totalPrompts > 0 ? Math.round(stats.totalPes / stats.totalPrompts) : 0;
  }

  return {
    totalUsers,
    communityAvgAES,
    top10AES,
    top1AES,
    userAES,
    userPercentile,
    dimensionAverages,
    dimensionTop10,
    toolAverages,
  };
}

// ---------------------------------------------------------------------------
// WRITE queries
// ---------------------------------------------------------------------------

/** Upsert daily metrics for a given date */
export async function upsertDailyMetrics(
  client: Client,
  userId: string,
  date: string,
  data: {
    total_prompts: number;
    avg_pes: number;
    total_tokens: number;
    tool_breakdown: Record<string, { count: number; avg_pes: number }>;
    dimension_averages: Record<string, number>;
  }
) {
  const payload = {
    user_id: userId,
    date,
    ...data,
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("daily_metrics") as any).upsert(payload, {
    onConflict: "user_id,date",
  });

  if (error) throw error;
}

/** Insert a new interaction */
export async function insertInteraction(
  client: Client,
  data: {
    session_id: string;
    user_id: string;
    tool: string;
    prompt_score: number;
    token_count: number;
    dimensions_json: {
      specificity: number;
      contextEngineering: number;
      taskDecomposition: number;
      iterationQuality: number;
      tokenEfficiency: number;
      outputSpecification: number;
    };
    metadata?: Record<string, unknown>;
    raw_prompt?: string | null;
    scoring_method?: string;
  }
): Promise<InteractionRow> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: row, error } = await (client.from("interactions") as any)
    .insert(data)
    .select()
    .single();

  if (error) throw error;
  return row as InteractionRow;
}

// ---------------------------------------------------------------------------
// LEADERBOARD queries
// ---------------------------------------------------------------------------

/** Helper to compute current/previous week boundaries */
function getWeekBounds(period: "current" | "prev"): { start: string; end: string } {
  const now = new Date();
  const dayOfWeek = now.getUTCDay(); // 0=Sun
  const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;

  const monday = new Date(now);
  monday.setUTCDate(now.getUTCDate() + mondayOffset);
  monday.setUTCHours(0, 0, 0, 0);

  if (period === "prev") {
    monday.setUTCDate(monday.getUTCDate() - 7);
  }

  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);

  return {
    start: monday.toISOString().split("T")[0],
    end: sunday.toISOString().split("T")[0],
  };
}

/**
 * Resolve a LeaderboardPeriod to a `date >=` lower bound ISO string.
 * Returns null for "current" / "prev" (handled by getWeekBounds separately).
 */
function periodToDateBound(period: LeaderboardPeriod): string | null {
  const now = new Date();
  switch (period) {
    case "1d": {
      const d = new Date(now);
      d.setUTCDate(d.getUTCDate() - 1);
      return d.toISOString().split("T")[0];
    }
    case "7d": {
      const d = new Date(now);
      d.setUTCDate(d.getUTCDate() - 7);
      return d.toISOString().split("T")[0];
    }
    case "30d": {
      const d = new Date(now);
      d.setUTCDate(d.getUTCDate() - 30);
      return d.toISOString().split("T")[0];
    }
    case "alltime":
      return "1970-01-01";
    default:
      return null; // "current" | "prev" — caller uses getWeekBounds
  }
}

export interface LeaderboardFilters {
  /** Filter by a specific scoring dimension. "overall" = no dimension filter. */
  dimension?: LeaderboardPeriod | string;
  /** Minimum avg_aes (0-100). Entries below this are excluded. */
  scoreMinimum?: number;
}

/** Get top leaderboard entries for a period */
export async function getLeaderboardData(
  client: Client,
  period: LeaderboardPeriod | "current" | "prev",
  limit: number = 100,
  filters: LeaderboardFilters = {}
) {
  const normalised = period as LeaderboardPeriod;
  const dateBound = periodToDateBound(normalised);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query = (client.from("leaderboard_weeks") as any)
    .select("*")
    .order("rank", { ascending: true })
    .limit(limit);

  if (dateBound !== null) {
    // New periods: filter by period_start >= lower bound
    query = query.gte("period_start", dateBound);
  } else {
    // Legacy week-based periods
    const { start } = getWeekBounds(period as "current" | "prev");
    query = query.eq("period_start", start);
  }

  if (typeof filters.scoreMinimum === "number" && filters.scoreMinimum > 0) {
    query = query.gte("avg_aes", filters.scoreMinimum);
  }

  const { data, error } = await query;
  if (error) throw error;

  let rows = (data ?? []) as Record<string, unknown>[];

  // Dimension filter: if a specific dimension is requested (not "overall"),
  // re-sort entries by that dimension's snapshot value so callers can re-rank.
  const { dimension } = filters;
  if (dimension && dimension !== "overall") {
    rows = rows
      .map((row) => {
        const snap = (row.dimension_snapshot ?? row.dimension_averages ?? {}) as Record<string, number>;
        const dimScore = snap[dimension] ?? 0;
        return { ...row, _dimensionScore: dimScore };
      })
      .sort((a, b) => {
        const da = (a as Record<string, unknown>)._dimensionScore as number;
        const db = (b as Record<string, unknown>)._dimensionScore as number;
        return db - da;
      })
      // Re-assign rank within the filtered set
      .map((row, idx) => ({ ...row, rank: idx + 1 }));
  }

  return rows;
}

/**
 * Resolve any LeaderboardPeriod to a week-start ISO date string for
 * getUserLeaderboardEntry / getNearbyEntries lookups.
 * Extended periods (1d, 7d, 30d, alltime) fall back to the current week
 * so the user's personal entry can still be located.
 */
function resolveWeekStart(period: LeaderboardPeriod | "current" | "prev"): string {
  if (period === "current" || period === "prev") {
    return getWeekBounds(period).start;
  }
  // For non-week periods fall back to current week for user-specific lookups
  return getWeekBounds("current").start;
}

/** Get the current user's leaderboard entry */
export async function getUserLeaderboardEntry(
  client: Client,
  userId: string,
  period: LeaderboardPeriod | "current" | "prev"
) {
  const start = resolveWeekStart(period);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.from("leaderboard_weeks") as any)
    .select("*")
    .eq("period_start", start)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw error;
  return (data ?? null) as Record<string, unknown> | null;
}

/** Get entries near the user's rank (±range positions) */
export async function getNearbyEntries(
  client: Client,
  userId: string,
  period: LeaderboardPeriod | "current" | "prev",
  range: number = 3
) {
  const userEntry = await getUserLeaderboardEntry(client, userId, period);
  if (!userEntry || typeof userEntry.rank !== "number") return [];

  const rank = userEntry.rank as number;
  const start = resolveWeekStart(period);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.from("leaderboard_weeks") as any)
    .select("*")
    .eq("period_start", start)
    .gte("rank", Math.max(1, rank - range))
    .lte("rank", rank + range)
    .order("rank", { ascending: true });

  if (error) throw error;
  return (data ?? []) as Record<string, unknown>[];
}

/** Get all personal records for a user */
export async function getPersonalRecords(
  client: Client,
  userId: string
) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.from("personal_records") as any)
    .select("*")
    .eq("user_id", userId);

  if (error) throw error;
  return (data ?? []) as Record<string, unknown>[];
}

/** Upsert a personal record if the new score beats the current one */
export async function upsertPersonalRecord(
  client: Client,
  userId: string,
  dimension: string,
  score: number,
  tool: string
) {
  // Fetch current record
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: existing } = await (client.from("personal_records") as any)
    .select("record_score")
    .eq("user_id", userId)
    .eq("dimension", dimension)
    .maybeSingle();

  const current = existing as { record_score: number } | null;

  // Only upsert if it's a new record
  if (current && current.record_score >= score) {
    return { isNew: false };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("personal_records") as any)
    .upsert(
      {
        user_id: userId,
        dimension,
        record_score: score,
        set_at: new Date().toISOString(),
        tool,
        previous_record: current?.record_score ?? null,
      },
      { onConflict: "user_id,dimension" }
    );

  if (error) throw error;
  return { isNew: true, previousRecord: current?.record_score ?? null };
}

/**
 * Batch-check personal records: fetch all existing records in one query,
 * compare locally, and only upsert the ones that improved.
 * Reduces N+1 pattern (7 reads + up to 7 writes → 1 read + 0-2 writes).
 */
export async function batchCheckPersonalRecords(
  client: Client,
  userId: string,
  scores: { dimension: string; score: number }[],
  tool: string
): Promise<{ dimension: string; score: number; previousRecord: number | null }[]> {
  // 1. Fetch ALL existing personal records for this user in one query
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: existingRecords, error: prReadError } = await (client.from("personal_records") as any)
    .select("dimension, record_score")
    .eq("user_id", userId);
  if (prReadError) throw prReadError;

  const recordMap = new Map<string, number>();
  for (const r of (existingRecords ?? []) as { dimension: string; record_score: number }[]) {
    recordMap.set(r.dimension, r.record_score);
  }

  // 2. Compare locally — find which dimensions actually improved
  const improved: { dimension: string; score: number; previousRecord: number | null }[] = [];
  const upsertPayloads: {
    user_id: string;
    dimension: string;
    record_score: number;
    set_at: string;
    tool: string;
    previous_record: number | null;
  }[] = [];

  const now = new Date().toISOString();

  for (const { dimension, score } of scores) {
    const current = recordMap.get(dimension) ?? null;
    if (current !== null && current >= score) continue; // Not a new record

    improved.push({ dimension, score, previousRecord: current });
    upsertPayloads.push({
      user_id: userId,
      dimension,
      record_score: score,
      set_at: now,
      tool,
      previous_record: current,
    });
  }

  // 3. Batch upsert only the improved records (typically 0-2)
  if (upsertPayloads.length > 0) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (client.from("personal_records") as any)
      .upsert(upsertPayloads, { onConflict: "user_id,dimension" });

    if (error) throw error;
  }

  return improved;
}

/** Insert a boost (kudos) for a leaderboard entry */
export async function giveBoost(
  client: Client,
  userId: string,
  leaderboardWeekId: string
) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("leaderboard_boosts") as any)
    .insert({
      given_by: userId,
      leaderboard_week_id: leaderboardWeekId,
    });

  if (error) throw error;
}

/** Get monthly improvement: compare avg AES of last 30 days vs prior 30 days */
export async function getMonthlyImprovement(
  client: Client,
  userId: string
): Promise<{ userImprovement: number; communityImprovement: number } | null> {
  const now = new Date();
  const thirtyDaysAgo = new Date(now);
  thirtyDaysAgo.setDate(now.getDate() - 30);
  const sixtyDaysAgo = new Date(now);
  sixtyDaysAgo.setDate(now.getDate() - 60);

  const recentStart = thirtyDaysAgo.toISOString().split("T")[0];
  const priorStart = sixtyDaysAgo.toISOString().split("T")[0];

  // User's metrics
  const { data: recentData } = await client
    .from("daily_metrics")
    .select("avg_pes")
    .eq("user_id", userId)
    .gte("date", recentStart);

  const { data: priorData } = await client
    .from("daily_metrics")
    .select("avg_pes")
    .eq("user_id", userId)
    .gte("date", priorStart)
    .lt("date", recentStart);

  const recentRows = (recentData ?? []) as { avg_pes: number }[];
  const priorRows = (priorData ?? []) as { avg_pes: number }[];

  if (recentRows.length < 7) return null; // Insufficient data

  const recentAvg = recentRows.reduce((s, r) => s + r.avg_pes, 0) / recentRows.length;
  const priorAvg = priorRows.length > 0
    ? priorRows.reduce((s, r) => s + r.avg_pes, 0) / priorRows.length
    : recentAvg;

  const userImprovement = Math.round(recentAvg - priorAvg);

  // Community metrics (all users)
  const { data: communityRecent } = await client
    .from("daily_metrics")
    .select("avg_pes")
    .gte("date", recentStart);

  const { data: communityPrior } = await client
    .from("daily_metrics")
    .select("avg_pes")
    .gte("date", priorStart)
    .lt("date", recentStart);

  const comRecentRows = (communityRecent ?? []) as { avg_pes: number }[];
  const comPriorRows = (communityPrior ?? []) as { avg_pes: number }[];

  const comRecentAvg = comRecentRows.length > 0
    ? comRecentRows.reduce((s, r) => s + r.avg_pes, 0) / comRecentRows.length
    : 0;
  const comPriorAvg = comPriorRows.length > 0
    ? comPriorRows.reduce((s, r) => s + r.avg_pes, 0) / comPriorRows.length
    : comRecentAvg;

  const communityImprovement = Math.round(comRecentAvg - comPriorAvg);

  return { userImprovement, communityImprovement };
}

export type SuggestionStats = {
  totalShown: number;
  totalAccepted: number;
  acceptanceRate: number;
  avgScoreLift: number | null;
  topDimension: string | null;
};

/** Get suggestion effectiveness stats for a user over the last N days */
export async function getSuggestionStats(
  client: Client,
  userId: string,
  days: number = 7
): Promise<SuggestionStats> {
  const since = daysAgoISO(days);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.from('interactions') as any)
    .select('suggestion_shown, suggestion_accepted, suggestion_dimension, score_before_suggestion, score_after_suggestion')
    .eq('user_id', userId)
    .eq('suggestion_shown', true)
    .gte('timestamp', `${since}T00:00:00.000Z`);

  if (error) throw error;

  const rows = (data ?? []) as {
    suggestion_shown: boolean;
    suggestion_accepted: boolean;
    suggestion_dimension: string | null;
    score_before_suggestion: number | null;
    score_after_suggestion: number | null;
  }[];

  const totalShown = rows.length;
  const totalAccepted = rows.filter((r) => r.suggestion_accepted).length;
  const acceptanceRate = totalShown > 0 ? Math.round((totalAccepted / totalShown) * 100) : 0;

  const acceptedWithScores = rows.filter(
    (r) => r.suggestion_accepted && r.score_before_suggestion != null && r.score_after_suggestion != null
  );
  const avgScoreLift = acceptedWithScores.length > 0
    ? Math.round(
        acceptedWithScores.reduce(
          (s, r) => s + ((r.score_after_suggestion ?? 0) - (r.score_before_suggestion ?? 0)),
          0
        ) / acceptedWithScores.length
      )
    : null;

  // Best dimension by acceptance count
  const dimCounts: Record<string, { shown: number; accepted: number }> = {};
  for (const r of rows) {
    const dim = r.suggestion_dimension ?? 'unknown';
    if (!dimCounts[dim]) dimCounts[dim] = { shown: 0, accepted: 0 };
    dimCounts[dim].shown++;
    if (r.suggestion_accepted) dimCounts[dim].accepted++;
  }

  const topDimension = Object.entries(dimCounts)
    .filter(([d]) => d !== 'unknown')
    .sort(([, a], [, b]) => b.accepted - a.accepted)[0]?.[0] ?? null;

  return { totalShown, totalAccepted, acceptanceRate, avgScoreLift, topDimension };
}

// ---------------------------------------------------------------------------
// PERCENTILE queries
// ---------------------------------------------------------------------------

/**
 * Per-week percentile snapshot for one user, ordered oldest-first.
 * Returned rows come from the leaderboard_percentile_history view.
 */
export interface PercentileHistoryRow {
  period_start: string;
  period_end: string;
  rank: number;
  overall_percentile: number;
  pct_specificity: number;
  pct_context_engineering: number;
  pct_task_decomposition: number;
  pct_iteration_quality: number;
  pct_token_efficiency: number;
  pct_output_specification: number;
  avg_aes: number;
  weighted_score: number;
}

/**
 * Fetch the last N weeks of percentile history for a user.
 * Returns rows ordered oldest → newest (good for sparkline rendering).
 */
export async function getPercentileHistory(
  client: Client,
  userId: string,
  weeks: number = 8
): Promise<PercentileHistoryRow[]> {
  const since = daysAgoISO(weeks * 7);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.from("leaderboard_percentile_history") as any)
    .select("*")
    .eq("user_id", userId)
    .gte("period_start", since)
    .order("period_start", { ascending: true });

  if (error) throw error;
  return (data ?? []) as PercentileHistoryRow[];
}

/**
 * Get just the most-recent percentile row for a user
 * (used to display current standing without fetching full history).
 */
export async function getCurrentPercentile(
  client: Client,
  userId: string
): Promise<PercentileHistoryRow | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.from("leaderboard_percentile_history") as any)
    .select("*")
    .eq("user_id", userId)
    .order("period_start", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return (data ?? null) as PercentileHistoryRow | null;
}

// ---------------------------------------------------------------------------
// PEER PERCENTILE queries
// ---------------------------------------------------------------------------

export interface PeerPercentileRaw {
  score: number;
  percentile: number;
  cohortSize: number;
  trend: "improving" | "stable" | "declining";
  roleRank?: {
    rank: number;
    cohortSize: number;
    role: string;
  };
}

/**
 * Compute a user's peer percentile for a given dimension and period.
 *
 * Algorithm:
 *   1. Fetch all users' daily_metrics for the current period.
 *   2. Compute per-user averages for the requested dimension (or overall avg_pes).
 *   3. Rank: percentile = count(users with lower score) / totalUsers * 100.
 *   4. Compare current score vs prior period score to derive trend.
 *   5. If role provided, filter to users matching that role and compute role rank.
 *
 * New users with no data return score=0, percentile=0, cohortSize=1, trend="stable".
 * Tied scores all receive the same percentile (count-below formula).
 */
export async function getPeerPercentileData(
  client: Client,
  userId: string,
  dimension: string,
  period: "7d" | "30d" | "alltime",
  role: string | null
): Promise<PeerPercentileRaw> {
  const periodDays = period === "7d" ? 7 : period === "30d" ? 30 : 365 * 10;
  const since = daysAgoISO(periodDays);
  const priorSince = daysAgoISO(periodDays * 2);

  // --- Fetch current period metrics for ALL users ---
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: currentData, error: currentErr } = await (client.from("daily_metrics") as any)
    .select("user_id, avg_pes, dimension_averages")
    .gte("date", since);

  if (currentErr) throw currentErr;

  // --- Fetch prior period metrics for trend comparison ---
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: priorData, error: priorErr } = await (client.from("daily_metrics") as any)
    .select("user_id, avg_pes, dimension_averages")
    .gte("date", priorSince)
    .lt("date", since);

  if (priorErr) throw priorErr;

  type MetricsRow = {
    user_id: string;
    avg_pes: number;
    dimension_averages: Record<string, number> | null;
  };

  const currentRows = (currentData ?? []) as MetricsRow[];
  const priorRows = (priorData ?? []) as MetricsRow[];

  // --- Helper: compute per-user average for the requested dimension ---
  function extractScore(rows: MetricsRow[], uid: string): number | null {
    const userRows = rows.filter((r) => r.user_id === uid);
    if (userRows.length === 0) return null;

    if (dimension === "overall") {
      const sum = userRows.reduce((s, r) => s + (r.avg_pes ?? 0), 0);
      return sum / userRows.length;
    }

    // Dimension-specific: average across days that have this dimension
    const vals: number[] = [];
    for (const r of userRows) {
      const v = r.dimension_averages?.[dimension];
      if (typeof v === "number") vals.push(v);
    }
    return vals.length > 0 ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
  }

  // --- Build global cohort scores ---
  function buildCohortScores(rows: MetricsRow[]): Map<string, number> {
    const userIds = [...new Set(rows.map((r) => r.user_id))];
    const map = new Map<string, number>();
    for (const uid of userIds) {
      const s = extractScore(rows, uid);
      if (s !== null) map.set(uid, Math.round(s));
    }
    return map;
  }

  const currentScores = buildCohortScores(currentRows);
  const priorScores = buildCohortScores(priorRows);

  const userCurrentScore = currentScores.get(userId) ?? 0;

  // Ensure the user is counted in the cohort even if they have no data
  const cohortScores = Array.from(currentScores.values());
  if (!currentScores.has(userId)) cohortScores.push(0);

  const cohortSize = cohortScores.length;
  const belowCount = cohortScores.filter((s) => s < userCurrentScore).length;
  const percentile =
    cohortSize > 1 ? Math.round((belowCount / (cohortSize - 1)) * 100) : 0;

  // --- Trend: compare current vs prior period score ---
  const userPriorScore = priorScores.get(userId) ?? null;
  let trend: "improving" | "stable" | "declining" = "stable";
  if (userPriorScore !== null) {
    const delta = userCurrentScore - userPriorScore;
    if (delta >= 2) trend = "improving";
    else if (delta <= -2) trend = "declining";
    else trend = "stable";
  }

  // --- Role rank (optional) ---
  let roleRank: PeerPercentileRaw["roleRank"] | undefined;
  if (role) {
    // Fetch users with this role from users table
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: roleUsers, error: roleErr } = await (client.from("users") as any)
      .select("id")
      .eq("role", role);

    if (!roleErr && roleUsers) {
      const roleUserIds = new Set(
        (roleUsers as { id: string }[]).map((u) => u.id)
      );
      // Include current user regardless
      roleUserIds.add(userId);

      const roleScores: number[] = [];
      for (const [uid, score] of currentScores) {
        if (roleUserIds.has(uid)) roleScores.push(score);
      }
      if (!currentScores.has(userId)) roleScores.push(0);

      if (roleScores.length >= 2) {
        const roleBelowCount = roleScores.filter((s) => s < userCurrentScore).length;
        const roleSortedDesc = [...roleScores].sort((a, b) => b - a);
        // rank = position in descending order (1-based)
        const roleRankPos = roleSortedDesc.findIndex((s) => s <= userCurrentScore) + 1;

        roleRank = {
          rank: roleRankPos,
          cohortSize: roleScores.length,
          role,
        };
        void roleBelowCount; // computed but we use rank-based position above
      }
    }
  }

  return {
    score: userCurrentScore,
    percentile: Math.max(0, Math.min(100, percentile)),
    cohortSize,
    trend,
    roleRank,
  };
}

// ---------------------------------------------------------------------------
// COACHING FEEDBACK queries
// ---------------------------------------------------------------------------

export interface CoachingAcceptanceRate {
  /** Total feedback rows in the window */
  total: number;
  /** Rows with action 'accepted' or 'applied' */
  accepted: number;
  /** Rows with action 'dismissed' */
  dismissed: number;
  /** Rows with action 'applied' */
  applied: number;
  /** accepted / total (0–100), null when total === 0 */
  acceptanceRatePct: number | null;
  /** applied / total (0–100), null when total === 0 */
  applyRatePct: number | null;
  /**
   * Per-dimension breakdown (keyed by tip_id prefix, e.g. "specificity").
   * Only present when the caller didn't already filter to a single dimension.
   */
  byDimension: Record<
    string,
    { total: number; accepted: number; dismissed: number; applied: number; acceptanceRatePct: number | null }
  >;
}

/**
 * Compute coaching acceptance rates for a user over the last `days` days.
 *
 * @param client    Supabase client (user-scoped or service-role)
 * @param userId    The user whose coaching_feedback rows to query
 * @param dimension Optional tip_id prefix to filter to a single dimension
 *                  (e.g. "specificity"). When omitted, all dimensions are returned.
 * @param days      Look-back window in days (default: 30)
 */
export async function getCoachingAcceptanceRate(
  client: Client,
  userId: string,
  dimension?: string,
  days: number = 30
): Promise<CoachingAcceptanceRate> {
  const since = new Date();
  since.setDate(since.getDate() - days);
  const sinceISO = since.toISOString();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query = (client.from("coaching_feedback") as any)
    .select("tip_id, action")
    .eq("user_id", userId)
    .gte("created_at", sinceISO);

  // Dimension filter: tip_ids are expected to be prefixed with the dimension key
  // e.g. "specificity:2026-06-01T..." or just "specificity"
  if (dimension) {
    query = query.like("tip_id", `${dimension}%`);
  }

  const { data, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as { tip_id: string; action: string }[];

  const total = rows.length;
  const accepted = rows.filter((r) => r.action === "accepted" || r.action === "applied").length;
  const dismissed = rows.filter((r) => r.action === "dismissed").length;
  const applied = rows.filter((r) => r.action === "applied").length;

  // Per-dimension breakdown — extract prefix before ":" (or full tip_id if no ":")
  const dimMap: Record<
    string,
    { total: number; accepted: number; dismissed: number; applied: number }
  > = {};

  for (const r of rows) {
    const dim = r.tip_id.includes(":") ? r.tip_id.split(":")[0] : r.tip_id;
    if (!dimMap[dim]) dimMap[dim] = { total: 0, accepted: 0, dismissed: 0, applied: 0 };
    dimMap[dim].total++;
    if (r.action === "accepted" || r.action === "applied") dimMap[dim].accepted++;
    if (r.action === "dismissed") dimMap[dim].dismissed++;
    if (r.action === "applied") dimMap[dim].applied++;
  }

  const byDimension: CoachingAcceptanceRate["byDimension"] = {};
  for (const [dim, stats] of Object.entries(dimMap)) {
    byDimension[dim] = {
      ...stats,
      acceptanceRatePct: stats.total > 0 ? Math.round((stats.accepted / stats.total) * 100) : null,
    };
  }

  return {
    total,
    accepted,
    dismissed,
    applied,
    acceptanceRatePct: total > 0 ? Math.round((accepted / total) * 100) : null,
    applyRatePct: total > 0 ? Math.round((applied / total) * 100) : null,
    byDimension,
  };
}

// ---------------------------------------------------------------------------
// TEAM SCORING PROFILE queries
// ---------------------------------------------------------------------------

export interface TeamScoringProfileRow {
  id: string;
  team_id: string;
  role: TeamRole;
  label: string;
  description: string;
  dimension_weights: Record<string, number>;
  is_default: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
}

/**
 * Fetch all team scoring profiles for a team, optionally filtered by role.
 */
export async function getTeamScoringProfiles(
  client: Client,
  teamId: string,
  role?: TeamRole
): Promise<TeamScoringProfileRow[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query = (client.from('team_scoring_profiles') as any)
    .select('*')
    .eq('team_id', teamId)
    .order('created_at', { ascending: false });

  if (role) {
    query = query.eq('role', role);
  }

  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as TeamScoringProfileRow[];
}

/**
 * Fetch the default team scoring profile for a (team_id, role) pair.
 * Returns null if no default is set for that role.
 */
export async function getDefaultTeamProfile(
  client: Client,
  teamId: string,
  role: TeamRole
): Promise<TeamScoringProfileRow | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.from('team_scoring_profiles') as any)
    .select('*')
    .eq('team_id', teamId)
    .eq('role', role)
    .eq('is_default', true)
    .maybeSingle();

  if (error) throw error;
  return (data ?? null) as TeamScoringProfileRow | null;
}

/**
 * Upsert a team scoring profile row. Uses (team_id, role, label) as the
 * logical key so updating by label is idempotent.
 */
export async function upsertTeamScoringProfile(
  client: Client,
  payload: Omit<TeamScoringProfileRow, 'id' | 'created_at' | 'updated_at'>
): Promise<TeamScoringProfileRow> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.from('team_scoring_profiles') as any)
    .upsert(
      { ...payload, updated_at: new Date().toISOString() },
      { onConflict: 'team_id,role,label' }
    )
    .select()
    .single();

  if (error) throw error;
  return data as TeamScoringProfileRow;
}

/**
 * Clear the is_default flag for all profiles in (team_id, role), then set
 * is_default=true on the given profile id.  Used by apply-to-team endpoint.
 */
export async function setDefaultTeamProfile(
  client: Client,
  teamId: string,
  role: TeamRole,
  profileId: string
): Promise<void> {
  // Unset existing defaults for this (team, role)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: clearError } = await (client.from('team_scoring_profiles') as any)
    .update({ is_default: false, updated_at: new Date().toISOString() })
    .eq('team_id', teamId)
    .eq('role', role)
    .eq('is_default', true);

  if (clearError) throw clearError;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: setError } = await (client.from('team_scoring_profiles') as any)
    .update({ is_default: true, updated_at: new Date().toISOString() })
    .eq('id', profileId)
    .eq('team_id', teamId);

  if (setError) throw setError;
}

// ---------------------------------------------------------------------------
// COLLABORATIVE SCORING queries
// ---------------------------------------------------------------------------

/** Aggregated dimension votes with confidence interval. */
export interface DimensionVoteAggregate {
  /** Weighted average score (0–100). */
  weightedAvg: number;
  /** Raw average score (0–100). */
  rawAvg: number;
  /** Number of votes. */
  voteCount: number;
  /** Confidence interval lower bound (0–1). */
  confidenceLow: number;
  /** Confidence interval upper bound (0–1). */
  confidenceHigh: number;
  /** Overall confidence (0–1). */
  confidence: number;
}

/** A resolved score adjustment ready to apply. */
export interface ResolvedAdjustment {
  id: string;
  dimension: string;
  old_score: number;
  new_score: number;
  reasoning: string;
  validation_count: number;
}

/** Weight multiplier by subscription tier. */
const TIER_WEIGHTS: Record<string, number> = {
  free: 1.0,
  pro: 1.5,
  team: 2.0,
  enterprise: 2.0,
};

/**
 * Aggregate votes for a single dimension with tier-based weighting.
 * Returns confidence interval using Wilson score approximation.
 */
export function aggregateDimensionVotes(
  votes: DimensionVote[]
): DimensionVoteAggregate {
  if (votes.length === 0) {
    return {
      weightedAvg: 0,
      rawAvg: 0,
      voteCount: 0,
      confidenceLow: 0,
      confidenceHigh: 0,
      confidence: 0,
    };
  }

  const totalWeight = votes.reduce((s, v) => s + v.weight, 0);
  const weightedSum = votes.reduce((s, v) => s + v.score * v.weight, 0);
  const weightedAvg = totalWeight > 0 ? weightedSum / totalWeight : 0;
  const rawAvg = votes.reduce((s, v) => s + v.score, 0) / votes.length;

  // Variance-based confidence: lower variance → higher confidence
  const variance =
    votes.reduce((s, v) => s + Math.pow(v.score - weightedAvg, 2) * v.weight, 0) /
    totalWeight;
  const stdDev = Math.sqrt(variance);

  // Confidence increases with more votes and lower stddev
  // Normalise score spread (0–100 scale) to 0–1
  const spreadNorm = Math.min(stdDev / 50, 1);
  const voteFactor = Math.min(votes.length / 10, 1); // saturates at 10 votes
  const confidence = Math.max(0, Math.min(1, voteFactor * (1 - spreadNorm)));

  // 95% CI half-width (approx ±1.96*stdDev/sqrt(n)), normalised to 0–1
  const halfWidth = (1.96 * stdDev) / Math.sqrt(votes.length) / 100;
  const confidenceLow = Math.max(0, confidence - halfWidth);
  const confidenceHigh = Math.min(1, confidence + halfWidth);

  return {
    weightedAvg: Math.round(weightedAvg * 10) / 10,
    rawAvg: Math.round(rawAvg * 10) / 10,
    voteCount: votes.length,
    confidenceLow: Math.round(confidenceLow * 1000) / 1000,
    confidenceHigh: Math.round(confidenceHigh * 1000) / 1000,
    confidence: Math.round(confidence * 1000) / 1000,
  };
}

/**
 * Resolve the tier-weight for a user by looking up their subscription_tier.
 * Falls back to 1.0 (free tier) if lookup fails.
 */
export async function resolveUserTierWeight(
  client: Client,
  userId: string
): Promise<number> {
  try {
    const { data } = await client
      .from('users')
      .select('subscription_tier')
      .eq('id', userId)
      .maybeSingle();

    const tier = (data as { subscription_tier: string } | null)?.subscription_tier ?? 'free';
    return TIER_WEIGHTS[tier] ?? 1.0;
  } catch {
    return 1.0;
  }
}

/**
 * Upsert a collaborative score row.
 * If a row for (prompt_id, user_id) already exists, merges new votes in.
 */
export async function upsertCollaborativeScore(
  client: Client,
  payload: {
    prompt_id: string;
    user_id: string;
    base_score: number;
    dimension_votes: Record<string, DimensionVote[]>;
    suggestions: string[];
    confidence: number;
  }
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from('collaborative_scores') as any).upsert(
    { ...payload, created_at: new Date().toISOString() },
    { onConflict: 'prompt_id,user_id' }
  );
  if (error) throw error;
}

/**
 * Fetch all collaborative scores for a given prompt_id.
 * Enforces RLS: caller must supply the user's org_id or team_id for isolation.
 */
export async function getCollaborativeScoresForPrompt(
  client: Client,
  promptId: string
): Promise<
  {
    id: string;
    user_id: string;
    base_score: number;
    dimension_votes: Record<string, DimensionVote[]>;
    suggestions: string[];
    confidence: number;
    created_at: string;
  }[]
> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.from('collaborative_scores') as any)
    .select('*')
    .eq('prompt_id', promptId)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return (data ?? []) as {
    id: string;
    user_id: string;
    base_score: number;
    dimension_votes: Record<string, DimensionVote[]>;
    suggestions: string[];
    confidence: number;
    created_at: string;
  }[];
}

/**
 * Insert a score adjustment proposed by one user for another.
 */
export async function insertScoreAdjustment(
  client: Client,
  payload: {
    from_user: string;
    to_user: string;
    dimension: string;
    old_score: number;
    new_score: number;
    reasoning: string;
  }
): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.from('score_adjustments') as any)
    .insert({
      ...payload,
      validation_count: 0,
      applied: false,
      created_at: new Date().toISOString(),
    })
    .select('id')
    .single();

  if (error) throw error;
  return (data as { id: string }).id;
}

/**
 * Fetch unapplied score adjustments for a given (to_user, dimension).
 * Returns only adjustments that have >= 1 validation.
 */
export async function getPendingAdjustments(
  client: Client,
  toUser: string,
  dimension?: string
): Promise<ResolvedAdjustment[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query = (client.from('score_adjustments') as any)
    .select('*')
    .eq('to_user', toUser)
    .eq('applied', false)
    .gte('validation_count', 1)
    .order('validation_count', { ascending: false });

  if (dimension) {
    query = query.eq('dimension', dimension);
  }

  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as ResolvedAdjustment[];
}

/**
 * Mark a score adjustment as applied.
 */
export async function markAdjustmentApplied(
  client: Client,
  adjustmentId: string
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from('score_adjustments') as any)
    .update({ applied: true })
    .eq('id', adjustmentId);

  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function daysAgoISO(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().split("T")[0];
}
