/**
 * materialized-views.ts
 *
 * Type definitions and query helpers for Supabase materialized views used
 * by the template benchmarking system.
 *
 * Primary view: mv_template_performance
 *   – Aggregated per-template scores, usage counts, and top/weak dimensions.
 *   – Refreshed periodically (cron) or on-demand via refreshTemplatePerfView().
 */

import { createServerClient } from "./server";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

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

/** DB column names for dimension scores in template_dimension_scores table */
export const DIMENSION_DB_COLS: Record<DimensionKey, string> = {
  specificity: "specificity",
  contextEngineering: "context_engineering",
  taskDecomposition: "task_decomposition",
  iterationQuality: "iteration_quality",
  tokenEfficiency: "token_efficiency",
  outputSpecification: "output_specification",
};

/** MV column names for averaged dimension scores */
export const DIMENSION_MV_COLS: Record<DimensionKey, string> = {
  specificity: "avg_specificity",
  contextEngineering: "avg_context_engineering",
  taskDecomposition: "avg_task_decomposition",
  iterationQuality: "avg_iteration_quality",
  tokenEfficiency: "avg_token_efficiency",
  outputSpecification: "avg_output_specification",
};

/** Row shape returned by the mv_template_performance materialized view */
export interface MvTemplatePerformanceRow {
  template_id: string;
  category: string;
  name: string;
  user_id: string;
  avg_overall_score: number;
  avg_specificity: number;
  avg_context_engineering: number;
  avg_task_decomposition: number;
  avg_task_decomposiiton: number; // keep for compat
  avg_iteration_quality: number;
  avg_token_efficiency: number;
  avg_output_specification: number;
  usage_count: number;
  usage_7d: number;
  usage_30d: number;
  refreshed_at: string;
}

/** Per-template benchmark result exposed by the API */
export interface TemplateBenchmark {
  template_id: string;
  name: string;
  category: string;
  avg_score: number;
  usage_count: number;
  usage_7d: number;
  usage_30d: number;
  favorite_dimension: DimensionKey;
  weakest_dimension: DimensionKey;
  dimension_scores: Record<DimensionKey, number>;
}

/** Trend direction derived from usage over 30 days */
export type TrendDirection = "improving" | "stable" | "declining";

/** Category-level aggregate */
export interface CategoryAggregate {
  category: string;
  top_templates: TemplateBenchmark[];
  adoption_rate: number; // fraction of templates used at least once in last 30d (0-1)
  trend: TrendDirection;
  template_count: number;
  avg_score: number;
}

/** Cross-category comparison matrix entry */
export interface CategoryComparisonEntry {
  category: string;
  dimension_scores: Record<DimensionKey, number>;
  avg_score: number;
  template_count: number;
}

/** Weekly adoption bucket for a single template */
export interface WeeklyAdoptionBucket {
  week_start: string; // ISO date string (Monday)
  user_count: number;
}

/** Adoption curve for one template */
export interface TemplatAdoptionCurve {
  template_id: string;
  weekly_buckets: WeeklyAdoptionBucket[];
}

/** Template recommendation for a user */
export interface TemplateRecommendation {
  template_id: string;
  name: string;
  category: string;
  avg_score: number;
  reason: string;
}

// ---------------------------------------------------------------------------
// MV query helpers
// ---------------------------------------------------------------------------

/**
 * Fetch rows from mv_template_performance for a list of template IDs.
 * Falls back to an empty array on error.
 */
export async function fetchMvRowsByIds(
  templateIds: string[]
): Promise<MvTemplatePerformanceRow[]> {
  if (templateIds.length === 0) return [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = createServerClient() as any;
  const { data, error } = await db
    .from("mv_template_performance")
    .select("*")
    .in("template_id", templateIds);

  if (error) return [];
  return (data ?? []) as MvTemplatePerformanceRow[];
}

/**
 * Fetch all MV rows for a given category.
 */
export async function fetchMvRowsByCategory(
  category: string
): Promise<MvTemplatePerformanceRow[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = createServerClient() as any;
  const { data, error } = await db
    .from("mv_template_performance")
    .select("*")
    .eq("category", category)
    .order("avg_overall_score", { ascending: false });

  if (error) return [];
  return (data ?? []) as MvTemplatePerformanceRow[];
}

/**
 * Fetch all MV rows (for cross-category comparison).
 */
export async function fetchAllMvRows(): Promise<MvTemplatePerformanceRow[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = createServerClient() as any;
  const { data, error } = await db
    .from("mv_template_performance")
    .select("*")
    .order("avg_overall_score", { ascending: false });

  if (error) return [];
  return (data ?? []) as MvTemplatePerformanceRow[];
}

/**
 * Trigger an async refresh of the materialized view (best-effort, non-blocking).
 * Uses the service-role key so it can call SQL directly.
 */
export async function refreshTemplatePerfView(): Promise<void> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = createServerClient() as any;
    await db.rpc("refresh_mv_template_performance");
  } catch {
    // Non-critical — view refresh failures should not break API responses
  }
}

// ---------------------------------------------------------------------------
// Dimension helpers
// ---------------------------------------------------------------------------

/**
 * Extract per-dimension scores from an MV row into a typed Record.
 */
export function extractDimensionScores(
  row: MvTemplatePerformanceRow
): Record<DimensionKey, number> {
  return {
    specificity: Number(row.avg_specificity) || 0,
    contextEngineering: Number(row.avg_context_engineering) || 0,
    taskDecomposition: Number(row.avg_task_decomposition) || 0,
    iterationQuality: Number(row.avg_iteration_quality) || 0,
    tokenEfficiency: Number(row.avg_token_efficiency) || 0,
    outputSpecification: Number(row.avg_output_specification) || 0,
  };
}

/**
 * Find the dimension with the highest score (favorite) and lowest (weakest).
 */
export function findFavoriteAndWeakest(
  scores: Record<DimensionKey, number>
): { favorite: DimensionKey; weakest: DimensionKey } {
  let favorite: DimensionKey = "specificity";
  let weakest: DimensionKey = "specificity";
  let maxScore = -Infinity;
  let minScore = Infinity;

  for (const dim of DIMENSION_KEYS) {
    const s = scores[dim];
    if (s > maxScore) {
      maxScore = s;
      favorite = dim;
    }
    if (s < minScore) {
      minScore = s;
      weakest = dim;
    }
  }
  return { favorite, weakest };
}

/**
 * Convert an MV row into a TemplateBenchmark API object.
 */
export function mvRowToBenchmark(row: MvTemplatePerformanceRow): TemplateBenchmark {
  const dimension_scores = extractDimensionScores(row);
  const { favorite, weakest } = findFavoriteAndWeakest(dimension_scores);
  return {
    template_id: row.template_id,
    name: row.name ?? row.template_id,
    category: row.category,
    avg_score: Number(row.avg_overall_score) || 0,
    usage_count: Number(row.usage_count) || 0,
    usage_7d: Number(row.usage_7d) || 0,
    usage_30d: Number(row.usage_30d) || 0,
    favorite_dimension: favorite,
    weakest_dimension: weakest,
    dimension_scores,
  };
}

// ---------------------------------------------------------------------------
// Trend detection
// ---------------------------------------------------------------------------

/**
 * Detect trend for a set of templates (aggregate 30d usage vs prior 30d).
 *
 * Strategy: compare sum(usage_30d) against sum(usage_7d) * 4 as a rough
 * projection of where the prior 30d would have been.  When usage is
 * accelerating (recent 7d rate × 4 > 30d total) we call it "improving";
 * when much lower, "declining"; otherwise "stable".
 *
 * This avoids requiring a 60d window in the MV while still being meaningful.
 */
export function detectTrend(
  rows: MvTemplatePerformanceRow[]
): TrendDirection {
  if (rows.length === 0) return "stable";

  const total30d = rows.reduce((s, r) => s + (Number(r.usage_30d) || 0), 0);
  const total7d = rows.reduce((s, r) => s + (Number(r.usage_7d) || 0), 0);

  if (total30d === 0 && total7d === 0) return "stable";

  // Projected monthly rate based on most-recent 7 days
  const projected = total7d * (30 / 7);

  const ratio = total30d === 0 ? (projected > 0 ? Infinity : 1) : projected / total30d;

  if (ratio > 1.25) return "improving";
  if (ratio < 0.75) return "declining";
  return "stable";
}

// ---------------------------------------------------------------------------
// Category aggregate builder
// ---------------------------------------------------------------------------

/**
 * Build a CategoryAggregate from a slice of MV rows belonging to one category.
 */
export function buildCategoryAggregate(
  category: string,
  rows: MvTemplatePerformanceRow[]
): CategoryAggregate {
  const benchmarks = rows.map(mvRowToBenchmark);

  // Top 3 by avg_score
  const top_templates = [...benchmarks]
    .sort((a, b) => b.avg_score - a.avg_score)
    .slice(0, 3);

  // Adoption rate: templates used at least once in last 30d / total
  const usedInLast30d = rows.filter((r) => (Number(r.usage_30d) || 0) > 0).length;
  const adoption_rate = rows.length === 0 ? 0 : usedInLast30d / rows.length;

  const trend = detectTrend(rows);

  const avg_score =
    benchmarks.length === 0
      ? 0
      : Math.round(
          (benchmarks.reduce((s, b) => s + b.avg_score, 0) / benchmarks.length) * 100
        ) / 100;

  return {
    category,
    top_templates,
    adoption_rate: Math.round(adoption_rate * 1000) / 1000,
    trend,
    template_count: rows.length,
    avg_score,
  };
}

// ---------------------------------------------------------------------------
// Comparison matrix builder
// ---------------------------------------------------------------------------

/**
 * Build a cross-category comparison matrix entry.
 */
export function buildCategoryComparisonEntry(
  category: string,
  rows: MvTemplatePerformanceRow[]
): CategoryComparisonEntry {
  if (rows.length === 0) {
    return {
      category,
      dimension_scores: {
        specificity: 0,
        contextEngineering: 0,
        taskDecomposition: 0,
        iterationQuality: 0,
        tokenEfficiency: 0,
        outputSpecification: 0,
      },
      avg_score: 0,
      template_count: 0,
    };
  }

  // Average across all templates in the category
  const sumScores: Record<DimensionKey, number> = {
    specificity: 0,
    contextEngineering: 0,
    taskDecomposition: 0,
    iterationQuality: 0,
    tokenEfficiency: 0,
    outputSpecification: 0,
  };

  for (const row of rows) {
    const ds = extractDimensionScores(row);
    for (const dim of DIMENSION_KEYS) {
      sumScores[dim] += ds[dim];
    }
  }

  const avgDimScores: Record<DimensionKey, number> = {} as Record<DimensionKey, number>;
  for (const dim of DIMENSION_KEYS) {
    avgDimScores[dim] = Math.round((sumScores[dim] / rows.length) * 100) / 100;
  }

  const avg_score =
    Math.round(
      (rows.reduce((s, r) => s + (Number(r.avg_overall_score) || 0), 0) / rows.length) *
        100
    ) / 100;

  return {
    category,
    dimension_scores: avgDimScores,
    avg_score,
    template_count: rows.length,
  };
}

// ---------------------------------------------------------------------------
// Adoption curve helper
// ---------------------------------------------------------------------------

export interface RawAdoptionRow {
  template_id: string;
  week_start: string;
  user_count: number;
}

/**
 * Fetch weekly adoption buckets for a set of template IDs.
 * Queries template_usage_events grouped by week.
 */
export async function fetchAdoptionCurves(
  templateIds: string[],
  weeksBack = 12
): Promise<TemplatAdoptionCurve[]> {
  if (templateIds.length === 0) return [];
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = createServerClient() as any;
    const since = new Date();
    since.setDate(since.getDate() - weeksBack * 7);

    const { data, error } = await db
      .from("template_usage_events")
      .select("template_id, used_at, user_id")
      .in("template_id", templateIds)
      .gte("used_at", since.toISOString())
      .order("used_at", { ascending: true });

    if (error || !data) return templateIds.map((id) => ({ template_id: id, weekly_buckets: [] }));

    // Group into weekly buckets per template
    const bucketMap: Map<string, Map<string, Set<string>>> = new Map();
    for (const id of templateIds) bucketMap.set(id, new Map());

    for (const row of data as Array<{ template_id: string; used_at: string; user_id: string }>) {
      const weekStart = getWeekStart(row.used_at);
      const tMap = bucketMap.get(row.template_id);
      if (!tMap) continue;
      if (!tMap.has(weekStart)) tMap.set(weekStart, new Set());
      tMap.get(weekStart)!.add(row.user_id);
    }

    return templateIds.map((id) => {
      const tMap = bucketMap.get(id) ?? new Map();
      const weekly_buckets: WeeklyAdoptionBucket[] = Array.from(tMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([week_start, users]) => ({ week_start, user_count: users.size }));
      return { template_id: id, weekly_buckets };
    });
  } catch {
    return templateIds.map((id) => ({ template_id: id, weekly_buckets: [] }));
  }
}

/** Returns the ISO date string of the Monday of the week containing `dateStr`. */
function getWeekStart(dateStr: string): string {
  const d = new Date(dateStr);
  const day = d.getUTCDay(); // 0=Sun, 1=Mon...
  const diff = (day + 6) % 7; // days since Monday
  d.setUTCDate(d.getUTCDate() - diff);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Recommendation engine
// ---------------------------------------------------------------------------

/**
 * Generate template recommendations for a user.
 *
 * Strategy:
 *  1. Identify categories the user has used (from their usage events).
 *  2. For each category they haven't tried: recommend the top-scoring template.
 *  3. For categories they have used: recommend the top-scoring template they
 *     haven't tried yet.
 *  4. Fill remaining slots with global top performers.
 *
 * Returns up to `limit` recommendations.
 */
export async function generateRecommendations(
  userId: string,
  allRows: MvTemplatePerformanceRow[],
  limit = 5
): Promise<TemplateRecommendation[]> {
  if (!userId || allRows.length === 0) return [];

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = createServerClient() as any;

    // Templates this user has already used
    const { data: usageData } = await db
      .from("template_usage_events")
      .select("template_id")
      .eq("user_id", userId);

    const usedIds = new Set<string>(
      ((usageData ?? []) as Array<{ template_id: string }>).map((r) => r.template_id)
    );

    // Categories the user has used
    const usedCategories = new Set<string>(
      allRows.filter((r) => usedIds.has(r.template_id)).map((r) => r.category)
    );

    const recommendations: TemplateRecommendation[] = [];
    const addedIds = new Set<string>();

    const addRec = (row: MvTemplatePerformanceRow, reason: string) => {
      if (addedIds.has(row.template_id)) return;
      addedIds.add(row.template_id);
      recommendations.push({
        template_id: row.template_id,
        name: row.name ?? row.template_id,
        category: row.category,
        avg_score: Number(row.avg_overall_score) || 0,
        reason,
      });
    };

    // Group rows by category, sorted by score desc
    const byCategory: Map<string, MvTemplatePerformanceRow[]> = new Map();
    for (const row of allRows) {
      if (!byCategory.has(row.category)) byCategory.set(row.category, []);
      byCategory.get(row.category)!.push(row);
    }
    for (const rows of byCategory.values()) {
      rows.sort((a, b) => (Number(b.avg_overall_score) || 0) - (Number(a.avg_overall_score) || 0));
    }

    // 1. Top unused template in categories the user HAS used
    for (const cat of usedCategories) {
      const catRows = byCategory.get(cat) ?? [];
      const unused = catRows.find((r) => !usedIds.has(r.template_id));
      if (unused) addRec(unused, `Top-rated unused template in your active category "${cat}"`);
      if (recommendations.length >= limit) break;
    }

    // 2. Top template in categories the user has NOT used
    for (const [cat, catRows] of byCategory) {
      if (usedCategories.has(cat)) continue;
      const top = catRows[0];
      if (top) addRec(top, `Top performer in a new category for you: "${cat}"`);
      if (recommendations.length >= limit) break;
    }

    // 3. Global fill: top-scoring templates not yet recommended
    if (recommendations.length < limit) {
      const globalTop = [...allRows].sort(
        (a, b) => (Number(b.avg_overall_score) || 0) - (Number(a.avg_overall_score) || 0)
      );
      for (const row of globalTop) {
        if (recommendations.length >= limit) break;
        addRec(row, "Globally top-performing template");
      }
    }

    return recommendations.slice(0, limit);
  } catch {
    return [];
  }
}
