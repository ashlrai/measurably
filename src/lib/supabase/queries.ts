import { SupabaseClient } from "@supabase/supabase-js";
import { Database } from "./types";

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
// Helpers
// ---------------------------------------------------------------------------

function daysAgoISO(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().split("T")[0];
}
