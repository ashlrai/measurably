/**
 * Dimension-Level Benchmarking
 *
 * Computes per-dimension percentile rankings for an authenticated user,
 * segmented by time period and optional cohort filters (same tool, same
 * company for Team tier, role-based).
 *
 * This powers the Team tier "benchmark hunger" conversion trigger described
 * in the monetization doc §Conversion Triggers.
 *
 * Key concepts:
 *   - DimensionKey          — the 6 scoreable dimensions
 *   - BenchmarkPeriod       — "7d" | "30d" | "alltime"
 *   - CohortFilter          — optional filters to narrow the comparison set
 *   - DimensionBenchmark    — per-dimension result: score, percentile, avg, median, peers
 *   - DimensionBenchmarks   — map of DimensionKey → DimensionBenchmark
 *   - computeDimensionBenchmarks — main entry point
 *
 * Caching strategy: results are intended to be backed by a Supabase
 * materialized view (mv_dimension_benchmarks) refreshed via cron, with a
 * 1-hour TTL on HTTP responses.  When the MV is unavailable the function
 * falls back to a live query against daily_metrics.
 */

import { SupabaseClient } from "@supabase/supabase-js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** The 6 scoreable prompt dimensions. */
export type DimensionKey =
  | "specificity"
  | "contextEngineering"
  | "taskDecomposition"
  | "iterationQuality"
  | "tokenEfficiency"
  | "outputSpecification";

export const DIMENSION_KEYS: DimensionKey[] = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
];

/** camelCase key → dimension_averages JSON key used in daily_metrics rows */
const DIMENSION_JSON_KEYS: Record<DimensionKey, string> = {
  specificity: "specificity",
  contextEngineering: "contextEngineering",
  taskDecomposition: "taskDecomposition",
  iterationQuality: "iterationQuality",
  tokenEfficiency: "tokenEfficiency",
  outputSpecification: "outputSpecification",
};

export type BenchmarkPeriod = "7d" | "30d" | "alltime";

export const VALID_PERIODS: BenchmarkPeriod[] = ["7d", "30d", "alltime"];

/**
 * Optional filters that narrow the comparison cohort.
 *
 * tool      — restrict to users whose most-used tool matches (string label)
 * companyId — restrict to users in the same company (Team tier only)
 * role      — restrict to users with a matching role label
 */
export interface CohortFilter {
  tool?: string;
  companyId?: string;
  role?: string;
}

/** Anonymized peer entry returned in the response */
export interface PeerEntry {
  /** Deterministic anonymized handle (e.g. "swift-lion") */
  handle: string;
  score: number;
}

/** Per-dimension benchmark result */
export interface DimensionBenchmark {
  /** Authenticated user's average score for this dimension (0-100) */
  userScore: number;
  /** Percentile rank within the cohort (0-100, higher = better) */
  percentile: number;
  /** Cohort arithmetic mean score */
  cohortAvg: number;
  /** Cohort median score */
  cohortMedian: number;
  /** Nearest-better peers (up to 3, anonymized) */
  nearestBetter: PeerEntry[];
  /** Nearest-worse peers (up to 3, anonymized) */
  nearestWorse: PeerEntry[];
  /** Number of users in the cohort for this dimension */
  cohortSize: number;
}

/** Full per-dimension benchmark map returned by the API */
export type DimensionBenchmarks = Record<DimensionKey, DimensionBenchmark>;

/** Internal per-user per-dimension score row */
interface UserDimScore {
  userId: string;
  /** Deterministic handle derived from userId */
  handle: string;
  score: number;
}

// ---------------------------------------------------------------------------
// Handle generation (sync, minimal — no crypto dependency for pure compute)
// ---------------------------------------------------------------------------

/**
 * Deterministic, anonymized handle from userId.
 * Uses djb2 hash (no async crypto) for fast in-process generation.
 * Output format: "<adj>-<noun>" e.g. "swift-lion".
 */

const HANDLE_ADJECTIVES = [
  "swift","bold","keen","vivid","agile","brave","calm","deft","eager","fierce",
  "glad","honed","iron","jade","lucid","mild","noble","prime","quiet","rare",
  "sharp","true","vital","warm","young","zen","apex","crisp","fluid","grand",
  "hazel","indie","jolly","light","lunar","muted","nova","outer","polar","royal",
  "sonic","tidal","ultra","valor","wave","xenon","amber","brisk","cedar","delta",
];

const HANDLE_NOUNS = [
  "lion","falcon","vortex","prism","comet","ember","forge","glacier","haven","helix",
  "hydra","jasper","karma","latch","lotus","lynx","maven","nimbus","oasis","onyx",
  "orbit","quartz","radar","realm","rivet","saber","scout","sigma","slate","spark",
  "surge","synth","thorn","tiger","token","torch","trace","triad","turbo","valve",
  "vault","viper","vista","whale","wisp","wraith","zenith","zephyr","zinc","zone",
];

export function deriveHandle(userId: string): string {
  let hash = 5381;
  for (let i = 0; i < userId.length; i++) {
    hash = ((hash << 5) + hash) ^ userId.charCodeAt(i);
    hash = hash >>> 0; // keep 32-bit unsigned
  }
  const adjIdx = hash % HANDLE_ADJECTIVES.length;
  const nounIdx = Math.floor(hash / HANDLE_ADJECTIVES.length) % HANDLE_NOUNS.length;
  return `${HANDLE_ADJECTIVES[adjIdx]}-${HANDLE_NOUNS[nounIdx]}`;
}

// ---------------------------------------------------------------------------
// Date helpers
// ---------------------------------------------------------------------------

function daysAgoISO(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().split("T")[0];
}

function periodToDays(period: BenchmarkPeriod): number {
  if (period === "7d") return 7;
  if (period === "30d") return 30;
  return 365 * 10; // alltime
}

// ---------------------------------------------------------------------------
// Statistics helpers
// ---------------------------------------------------------------------------

/**
 * Compute percentile rank (0-100) using the "count below" method.
 * Consistent with getPeerPercentileData in queries.ts.
 */
export function computePercentile(targetScore: number, allScores: number[]): number {
  const n = allScores.length;
  if (n <= 1) return 100;
  const below = allScores.filter((s) => s < targetScore).length;
  return Math.round((below / (n - 1)) * 100);
}

/** Arithmetic mean (returns 0 for empty array) */
export function computeMean(scores: number[]): number {
  if (scores.length === 0) return 0;
  return Math.round((scores.reduce((s, v) => s + v, 0) / scores.length) * 10) / 10;
}

/** Median (returns 0 for empty array) */
export function computeMedian(scores: number[]): number {
  if (scores.length === 0) return 0;
  const sorted = [...scores].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10;
}

/**
 * Find nearest-better and nearest-worse peers relative to userScore.
 *
 * "Nearest-better" = users with the lowest scores strictly above userScore.
 * "Nearest-worse"  = users with the highest scores strictly below userScore.
 * The requesting user's own entry is excluded.
 * Returns up to `count` entries in each direction.
 */
export function findNearestPeers(
  userScore: number,
  userId: string,
  entries: UserDimScore[],
  count = 3
): { nearestBetter: PeerEntry[]; nearestWorse: PeerEntry[] } {
  const others = entries.filter((e) => e.userId !== userId);

  const better = others
    .filter((e) => e.score > userScore)
    .sort((a, b) => a.score - b.score) // ascending: smallest gap first
    .slice(0, count)
    .map((e) => ({ handle: e.handle, score: e.score }));

  const worse = others
    .filter((e) => e.score < userScore)
    .sort((a, b) => b.score - a.score) // descending: largest score first (closest below)
    .slice(0, count)
    .map((e) => ({ handle: e.handle, score: e.score }));

  return { nearestBetter: better, nearestWorse: worse };
}

// ---------------------------------------------------------------------------
// Build a DimensionBenchmark from a cohort of UserDimScore entries
// ---------------------------------------------------------------------------

export function buildDimensionBenchmark(
  userId: string,
  userScore: number,
  cohort: UserDimScore[]
): DimensionBenchmark {
  // Ensure the user is represented in the cohort even with no data
  const fullCohort = cohort.some((e) => e.userId === userId)
    ? cohort
    : [...cohort, { userId, handle: deriveHandle(userId), score: userScore }];

  const allScores = fullCohort.map((e) => e.score);

  const percentile = computePercentile(userScore, allScores);
  const cohortAvg = computeMean(allScores);
  const cohortMedian = computeMedian(allScores);
  const { nearestBetter, nearestWorse } = findNearestPeers(userScore, userId, fullCohort);

  return {
    userScore,
    percentile,
    cohortAvg,
    cohortMedian,
    nearestBetter,
    nearestWorse,
    cohortSize: fullCohort.length,
  };
}

// ---------------------------------------------------------------------------
// Main computation function
// ---------------------------------------------------------------------------

type DailyMetricsRow = {
  user_id: string;
  avg_pes: number;
  dimension_averages: Record<string, number> | null;
  tool_breakdown: Record<string, { count: number; avg_pes: number }> | null;
};

/**
 * Attempt to load from the mv_dimension_benchmarks materialized view.
 * Returns null on any error (triggers live fallback).
 */
async function tryLoadFromMv(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: SupabaseClient<any>,
  userId: string,
  period: BenchmarkPeriod,
  filter: CohortFilter
): Promise<DimensionBenchmarks | null> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let query = (client.from("mv_dimension_benchmarks") as any)
      .select("*")
      .eq("period", period);

    if (filter.companyId) query = query.eq("company_id", filter.companyId);
    if (filter.role) query = query.eq("role", filter.role);
    if (filter.tool) query = query.eq("tool", filter.tool);

    const { data, error } = await query.eq("user_id", userId).maybeSingle();
    if (error || !data) return null;

    // MV row shape: { dimension, user_score, percentile, cohort_avg, cohort_median,
    //                  nearest_better: PeerEntry[], nearest_worse: PeerEntry[], cohort_size }
    // If the MV stores the full benchmarks as a JSONB column:
    const row = data as {
      benchmarks: DimensionBenchmarks;
      refreshed_at: string;
    };
    if (row.benchmarks) return row.benchmarks;
    return null;
  } catch {
    return null;
  }
}

/**
 * Compute per-user average for a dimension from daily_metrics rows.
 * Returns null when the user has no rows with that dimension.
 */
function computeUserDimAvg(
  rows: DailyMetricsRow[],
  userId: string,
  dim: DimensionKey
): number | null {
  const userRows = rows.filter((r) => r.user_id === userId);
  if (userRows.length === 0) return null;

  const jsonKey = DIMENSION_JSON_KEYS[dim];
  const vals: number[] = [];
  for (const r of userRows) {
    const v = r.dimension_averages?.[jsonKey];
    if (typeof v === "number") vals.push(v);
  }
  return vals.length > 0
    ? vals.reduce((s, v) => s + v, 0) / vals.length
    : null;
}

/**
 * Build per-user per-dimension average scores from daily_metrics rows.
 * Returns a Map<userId, Map<DimensionKey, number>>.
 */
function buildUserDimScores(
  rows: DailyMetricsRow[]
): Map<string, Map<DimensionKey, number>> {
  const result = new Map<string, Map<DimensionKey, number>>();

  const userIds = [...new Set(rows.map((r) => r.user_id))];

  for (const uid of userIds) {
    const dimMap = new Map<DimensionKey, number>();
    for (const dim of DIMENSION_KEYS) {
      const avg = computeUserDimAvg(rows, uid, dim);
      if (avg !== null) {
        dimMap.set(dim, Math.round(avg * 10) / 10);
      }
    }
    if (dimMap.size > 0) {
      result.set(uid, dimMap);
    }
  }

  return result;
}

/**
 * Identify the primary tool for each user from their tool_breakdown.
 * Returns a Map<userId, primaryTool>.
 */
function buildUserPrimaryTools(rows: DailyMetricsRow[]): Map<string, string> {
  const toolTotals = new Map<string, Map<string, number>>();

  for (const row of rows) {
    const { user_id, tool_breakdown } = row;
    if (!tool_breakdown) continue;
    if (!toolTotals.has(user_id)) toolTotals.set(user_id, new Map());
    const userTools = toolTotals.get(user_id)!;
    for (const [tool, stats] of Object.entries(tool_breakdown)) {
      userTools.set(tool, (userTools.get(tool) ?? 0) + stats.count);
    }
  }

  const result = new Map<string, string>();
  for (const [uid, tools] of toolTotals) {
    let topTool = "";
    let topCount = -1;
    for (const [tool, count] of tools) {
      if (count > topCount) {
        topCount = count;
        topTool = tool;
      }
    }
    if (topTool) result.set(uid, topTool);
  }
  return result;
}

/**
 * Compute per-dimension benchmarks by querying daily_metrics live.
 *
 * Algorithm:
 *   1. Fetch daily_metrics for all users in the requested period.
 *   2. Apply cohort filters (tool, role, companyId).
 *   3. For each dimension: compute per-user averages, then
 *      percentile/avg/median/peers for the authenticated user.
 */
export async function computeDimensionBenchmarks(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: SupabaseClient<any>,
  userId: string,
  period: BenchmarkPeriod,
  filter: CohortFilter = {}
): Promise<DimensionBenchmarks> {
  // --- Try MV cache first ---
  const cached = await tryLoadFromMv(client, userId, period, filter);
  if (cached) return cached;

  // --- Live fallback: fetch daily_metrics ---
  const days = periodToDays(period);
  const since = daysAgoISO(days);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: rawData, error } = await (client.from("daily_metrics") as any)
    .select("user_id, avg_pes, dimension_averages, tool_breakdown")
    .gte("date", since);

  if (error) throw error;

  const allRows = (rawData ?? []) as DailyMetricsRow[];

  // --- Build per-user primary tools map (for tool cohort filter) ---
  const userPrimaryTools = filter.tool ? buildUserPrimaryTools(allRows) : new Map<string, string>();

  // --- Apply role/companyId filters by fetching users table ---
  let allowedUserIds: Set<string> | null = null;

  if (filter.role || filter.companyId) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let uq = (client.from("users") as any).select("id");
    if (filter.role) uq = uq.eq("role", filter.role);
    if (filter.companyId) uq = uq.eq("company_id", filter.companyId);
    const { data: usersData } = await uq;
    if (usersData) {
      allowedUserIds = new Set(
        (usersData as { id: string }[]).map((u) => u.id)
      );
      // Always include the requesting user
      allowedUserIds.add(userId);
    }
  }

  // --- Filter rows to cohort ---
  const cohortRows = allRows.filter((r) => {
    if (allowedUserIds && !allowedUserIds.has(r.user_id)) return false;
    if (filter.tool) {
      const primaryTool = userPrimaryTools.get(r.user_id);
      if (primaryTool !== filter.tool) return false;
    }
    return true;
  });

  // --- Compute per-user per-dimension averages ---
  const userDimScores = buildUserDimScores(cohortRows);

  // --- Build DimensionBenchmarks ---
  const result = {} as DimensionBenchmarks;

  for (const dim of DIMENSION_KEYS) {
    // Collect all users that have a score for this dimension
    const cohortEntries: UserDimScore[] = [];
    for (const [uid, dimMap] of userDimScores) {
      const score = dimMap.get(dim);
      if (score !== undefined) {
        cohortEntries.push({ userId: uid, handle: deriveHandle(uid), score });
      }
    }

    // Requesting user's score (0 if no data)
    const userScore = userDimScores.get(userId)?.get(dim) ?? 0;

    result[dim] = buildDimensionBenchmark(userId, userScore, cohortEntries);
  }

  return result;
}
