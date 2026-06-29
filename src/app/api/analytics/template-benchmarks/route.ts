/**
 * POST /api/analytics/template-benchmarks
 *
 * Compare template performance across categories.
 *
 * Request body (all fields optional — at least one of template_ids or category required):
 * {
 *   template_ids?: string[]      // filter to specific templates
 *   category?: string            // filter to a single category
 *   include_adoption?: boolean   // include weekly adoption curves (default: true)
 *   include_comparison?: boolean // include cross-category comparison matrix (default: true)
 *   recommendation_user_id?: string // generate recommendations for this user
 *   weeks_back?: number          // adoption curve lookback in weeks (1-52, default: 12)
 * }
 *
 * Response:
 * {
 *   templates: TemplateBenchmark[]         // per-template stats
 *   categories: CategoryAggregate[]        // per-category aggregates
 *   comparison_matrix: CategoryComparisonEntry[]  // cross-category comparison
 *   adoption_curves: TemplatAdoptionCurve[]       // weekly user adoption per template
 *   recommendations: TemplateRecommendation[]     // only if recommendation_user_id provided
 *   query_ms: number                       // server-side query time
 * }
 */

import { NextRequest, NextResponse } from "next/server";
import { rateLimitDb } from "@/lib/rate-limit-db";
import {
  DIMENSION_KEYS,
  MvTemplatePerformanceRow,
  mvRowToBenchmark,
  buildCategoryAggregate,
  buildCategoryComparisonEntry,
  fetchAdoptionCurves,
  generateRecommendations,
  extractDimensionScores,
  detectTrend,
} from "@/lib/supabase/materialized-views";
import { createServerClient } from "@/lib/supabase/server";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MAX_TEMPLATE_IDS = 200;
const DEFAULT_WEEKS_BACK = 12;
const MAX_WEEKS_BACK = 52;

// ---------------------------------------------------------------------------
// In-memory fallback scoring for templates without MV data
// ---------------------------------------------------------------------------

/**
 * When the materialized view has no data for a template (e.g. brand-new),
 * return a zero-score placeholder so the API still returns a row.
 */
function makeZeroRow(templateId: string, name: string, category: string, userId: string): MvTemplatePerformanceRow {
  return {
    template_id: templateId,
    category,
    name,
    user_id: userId,
    avg_overall_score: 0,
    avg_specificity: 0,
    avg_context_engineering: 0,
    avg_task_decomposition: 0,
    avg_task_decomposiiton: 0,
    avg_iteration_quality: 0,
    avg_token_efficiency: 0,
    avg_output_specification: 0,
    usage_count: 0,
    usage_7d: 0,
    usage_30d: 0,
    refreshed_at: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest): Promise<NextResponse> {
  const startMs = Date.now();

  // --- Rate limit: 60 requests per minute per IP ---
  const { success: rateLimitOk } = await rateLimitDb(request, { window: 60, max: 60 });
  if (!rateLimitOk) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  // --- Parse body ---
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  // --- Validate inputs ---
  const templateIds = body.template_ids as string[] | undefined;
  const categoryFilter = body.category as string | undefined;
  const includeAdoption = body.include_adoption !== false;
  const includeComparison = body.include_comparison !== false;
  const recommendationUserId = body.recommendation_user_id as string | undefined;
  const weeksBack = Math.min(
    MAX_WEEKS_BACK,
    Math.max(1, Number(body.weeks_back) || DEFAULT_WEEKS_BACK)
  );

  // Must supply at least template_ids or category
  if (
    (!templateIds || templateIds.length === 0) &&
    (categoryFilter === undefined || categoryFilter === null || categoryFilter === "")
  ) {
    return NextResponse.json(
      { error: "Provide at least one of: template_ids, category" },
      { status: 400 }
    );
  }

  if (templateIds !== undefined && !Array.isArray(templateIds)) {
    return NextResponse.json({ error: "template_ids must be an array" }, { status: 400 });
  }

  if (templateIds && templateIds.length > MAX_TEMPLATE_IDS) {
    return NextResponse.json(
      { error: `template_ids may contain at most ${MAX_TEMPLATE_IDS} entries` },
      { status: 400 }
    );
  }

  if (templateIds) {
    for (let i = 0; i < templateIds.length; i++) {
      if (typeof templateIds[i] !== "string" || templateIds[i].trim() === "") {
        return NextResponse.json(
          { error: `template_ids[${i}] must be a non-empty string` },
          { status: 400 }
        );
      }
    }
  }

  // --- Fetch MV rows ---
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = createServerClient() as any;

  let mvRows: MvTemplatePerformanceRow[] = [];

  try {
    if (templateIds && templateIds.length > 0 && categoryFilter) {
      // Both filters: intersection
      const { data, error } = await db
        .from("mv_template_performance")
        .select("*")
        .in("template_id", templateIds)
        .eq("category", categoryFilter)
        .order("avg_overall_score", { ascending: false });

      if (error) throw error;
      mvRows = (data ?? []) as MvTemplatePerformanceRow[];
    } else if (templateIds && templateIds.length > 0) {
      const { data, error } = await db
        .from("mv_template_performance")
        .select("*")
        .in("template_id", templateIds)
        .order("avg_overall_score", { ascending: false });

      if (error) throw error;
      mvRows = (data ?? []) as MvTemplatePerformanceRow[];

      // For any template_id not in the MV (new template), fetch metadata and add zero row
      const mvIds = new Set(mvRows.map((r) => r.template_id));
      const missingIds = templateIds.filter((id) => !mvIds.has(id));
      if (missingIds.length > 0) {
        const { data: tplData } = await db
          .from("prompt_templates")
          .select("id, name, category, user_id")
          .in("id", missingIds);

        for (const tpl of (tplData ?? []) as Array<{ id: string; name: string; category: string; user_id: string }>) {
          mvRows.push(makeZeroRow(tpl.id, tpl.name, tpl.category, tpl.user_id));
        }
      }
    } else if (categoryFilter) {
      const { data, error } = await db
        .from("mv_template_performance")
        .select("*")
        .eq("category", categoryFilter)
        .order("avg_overall_score", { ascending: false });

      if (error) throw error;
      mvRows = (data ?? []) as MvTemplatePerformanceRow[];
    }
  } catch {
    return NextResponse.json({ error: "database_error" }, { status: 500 });
  }

  // --- Build per-template benchmarks ---
  const templates = mvRows.map(mvRowToBenchmark);

  // --- Build per-category aggregates ---
  const categoryMap: Map<string, MvTemplatePerformanceRow[]> = new Map();
  for (const row of mvRows) {
    if (!categoryMap.has(row.category)) categoryMap.set(row.category, []);
    categoryMap.get(row.category)!.push(row);
  }

  const categories = Array.from(categoryMap.entries()).map(([cat, rows]) =>
    buildCategoryAggregate(cat, rows)
  );

  // --- Build cross-category comparison matrix ---
  let comparison_matrix: ReturnType<typeof buildCategoryComparisonEntry>[] = [];
  if (includeComparison) {
    // If filtering by specific templates, compare across their categories
    // Otherwise compare all categories present in the result set
    const allCategoryRows: Map<string, MvTemplatePerformanceRow[]> = new Map();

    if (categoryFilter) {
      // If a single category was requested, compare against all other categories for context
      try {
        const { data: allData } = await db
          .from("mv_template_performance")
          .select("*")
          .order("avg_overall_score", { ascending: false });

        for (const row of ((allData ?? []) as MvTemplatePerformanceRow[])) {
          if (!allCategoryRows.has(row.category)) allCategoryRows.set(row.category, []);
          allCategoryRows.get(row.category)!.push(row);
        }
      } catch {
        // Fall back to just the filtered results
        for (const [cat, rows] of categoryMap) allCategoryRows.set(cat, rows);
      }
    } else {
      for (const [cat, rows] of categoryMap) allCategoryRows.set(cat, rows);
    }

    comparison_matrix = Array.from(allCategoryRows.entries()).map(([cat, rows]) =>
      buildCategoryComparisonEntry(cat, rows)
    );
  }

  // --- Fetch adoption curves ---
  let adoption_curves: Awaited<ReturnType<typeof fetchAdoptionCurves>> = [];
  if (includeAdoption && mvRows.length > 0) {
    const ids = mvRows.map((r) => r.template_id);
    adoption_curves = await fetchAdoptionCurves(ids, weeksBack);
  }

  // --- Generate recommendations ---
  let recommendations: Awaited<ReturnType<typeof generateRecommendations>> = [];
  if (recommendationUserId) {
    // Fetch all rows for the recommendation engine (needs broader context)
    let allRows: MvTemplatePerformanceRow[] = mvRows;
    try {
      const { data: allData } = await db
        .from("mv_template_performance")
        .select("*")
        .order("avg_overall_score", { ascending: false });
      allRows = (allData ?? mvRows) as MvTemplatePerformanceRow[];
    } catch {
      // Use filtered rows as fallback
    }
    recommendations = await generateRecommendations(recommendationUserId, allRows);
  }

  // --- Scoring method note ---
  // Per-template dimension scores are computed from template_dimension_scores records
  // (aggregated in mv_template_performance). Templates with zero usage return 0 scores.

  const query_ms = Date.now() - startMs;

  return NextResponse.json(
    {
      templates,
      categories,
      comparison_matrix,
      adoption_curves,
      recommendations,
      query_ms,
      template_count: templates.length,
    },
    { status: 200 }
  );
}

// ---------------------------------------------------------------------------
// Re-exports for testing dimension utilities directly
// ---------------------------------------------------------------------------

export {
  DIMENSION_KEYS,
  mvRowToBenchmark,
  buildCategoryAggregate,
  buildCategoryComparisonEntry,
  detectTrend,
  extractDimensionScores,
};
