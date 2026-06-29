/**
 * GET /api/templates/search
 *
 * Search and filter community marketplace templates.
 *
 * Query params:
 *   dimension=specificity|contextEngineering|...  (optional — boost that dimension)
 *   minRating=0-5                                  (optional — default 0)
 *   tags=api,typescript                            (optional — comma-separated, must match ALL)
 *   q=<text>                                       (optional — text search on name/description)
 *   page=1                                         (optional — default 1)
 *   limit=20                                       (optional — default 20, max 100)
 *
 * Response 200:
 * {
 *   templates: MarketplaceTemplateCard[]
 *   total: number
 *   page: number
 *   limit: number
 * }
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import {
  MARKETPLACE_DIMENSIONS,
  searchAndRankTemplates,
  type MarketplaceTemplateRow,
  type SearchFilters,
} from "@/lib/templates/marketplace-engine";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

// ---------------------------------------------------------------------------
// Supabase service client
// ---------------------------------------------------------------------------

function serviceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 60 });
  if (!success) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  try {
    const url = new URL(request.url);

    // --- Parse filters ---
    const dimensionParam = url.searchParams.get("dimension") ?? undefined;
    const minRatingParam = url.searchParams.get("minRating");
    const tagsParam = url.searchParams.get("tags");
    const queryParam = url.searchParams.get("q") ?? undefined;
    const page = Math.max(1, parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
    const limit = Math.min(
      MAX_PAGE_SIZE,
      Math.max(1, parseInt(url.searchParams.get("limit") ?? String(DEFAULT_PAGE_SIZE), 10) || DEFAULT_PAGE_SIZE)
    );

    // --- Validate dimension ---
    if (dimensionParam && !MARKETPLACE_DIMENSIONS.includes(dimensionParam as (typeof MARKETPLACE_DIMENSIONS)[number])) {
      return NextResponse.json(
        { error: `dimension must be one of: ${MARKETPLACE_DIMENSIONS.join(", ")}` },
        { status: 400 }
      );
    }

    // --- Validate minRating ---
    let minRating = 0;
    if (minRatingParam !== null) {
      minRating = parseFloat(minRatingParam);
      if (isNaN(minRating) || minRating < 0 || minRating > 5) {
        return NextResponse.json({ error: "minRating must be between 0 and 5" }, { status: 400 });
      }
    }

    // --- Parse tags ---
    const tags = tagsParam
      ? tagsParam.split(",").map((t) => t.trim()).filter(Boolean)
      : [];

    const filters: SearchFilters = {
      dimension: dimensionParam,
      minRating,
      tags: tags.length > 0 ? tags : undefined,
      query: queryParam,
    };

    // --- Fetch published templates with marketplace metadata ---
    const supabase = serviceClient();

    // Join prompt_templates with template_marketplace_metadata
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase.from("template_marketplace_metadata") as any)
      .select(`
        template_id,
        description,
        example_output,
        author_profile_id,
        community_rating,
        rating_count,
        use_count,
        avg_score_when_used,
        avg_specificity,
        avg_context_engineering,
        avg_task_decomposition,
        avg_iteration_quality,
        avg_token_efficiency,
        avg_output_specification,
        published_at,
        prompt_templates!inner (
          id,
          name,
          template_text,
          raw_prompt,
          tags,
          category,
          is_public
        )
      `)
      .eq("prompt_templates.is_public", true)
      .gte("community_rating", minRating);

    if (error) {
      console.error("templates/search GET error:", error);
      return NextResponse.json({ error: "Failed to fetch templates" }, { status: 500 });
    }

    // --- Shape into MarketplaceTemplateRow ---
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows: MarketplaceTemplateRow[] = (data ?? []).map((row: any) => ({
      id: row.template_id,
      name: row.prompt_templates?.name ?? "",
      description: row.description ?? null,
      tags: row.prompt_templates?.tags ?? [],
      community_rating: Number(row.community_rating ?? 0),
      rating_count: Number(row.rating_count ?? 0),
      use_count: Number(row.use_count ?? 0),
      avg_score_when_used: Number(row.avg_score_when_used ?? 0),
      avg_specificity: Number(row.avg_specificity ?? 0),
      avg_context_engineering: Number(row.avg_context_engineering ?? 0),
      avg_task_decomposition: Number(row.avg_task_decomposition ?? 0),
      avg_iteration_quality: Number(row.avg_iteration_quality ?? 0),
      avg_token_efficiency: Number(row.avg_token_efficiency ?? 0),
      avg_output_specification: Number(row.avg_output_specification ?? 0),
      published_at: row.published_at,
      template_text: row.prompt_templates?.template_text ?? row.prompt_templates?.raw_prompt ?? "",
      category: row.prompt_templates?.category ?? "",
      author_profile_id: row.author_profile_id ?? null,
    }));

    // --- Search, filter and rank in-memory ---
    const ranked = searchAndRankTemplates(rows, filters);

    // --- Paginate ---
    const total = ranked.length;
    const offset = (page - 1) * limit;
    const paginated = ranked.slice(offset, offset + limit);

    // --- Shape response ---
    const templates = paginated.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      tags: t.tags,
      category: t.category,
      author_profile_id: t.author_profile_id,
      community_rating: t.community_rating,
      rating_count: t.rating_count,
      use_count: t.use_count,
      avg_score_when_used: t.avg_score_when_used,
      dimension_score_breakdown: {
        specificity: t.avg_specificity,
        contextEngineering: t.avg_context_engineering,
        taskDecomposition: t.avg_task_decomposition,
        iterationQuality: t.avg_iteration_quality,
        tokenEfficiency: t.avg_token_efficiency,
        outputSpecification: t.avg_output_specification,
      },
      published_at: t.published_at,
      relevance_score: t.relevance_score,
    }));

    return NextResponse.json({ templates, total, page, limit });
  } catch (err) {
    console.error("templates/search GET unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
