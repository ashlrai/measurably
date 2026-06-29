/**
 * GET /api/templates/marketplace
 *
 * Returns paginated high-scoring public templates with marketplace metadata.
 *
 * Query params:
 *   sort     = "trending" | "highest_rated" | "most_used"  (default: "trending")
 *   category = "code_gen" | "writing" | "analysis" | any VALID_CATEGORIES value
 *   page     = integer >= 1  (default: 1)
 *   limit    = integer 1-50  (default: 20)
 *
 * Response 200:
 * {
 *   templates: MarketplaceEntry[],
 *   total: number,
 *   page: number,
 *   limit: number,
 *   sort: string,
 * }
 *
 * Each MarketplaceEntry:
 * {
 *   id, name, category, tags, avg_aes,
 *   avg_rating, use_count, view_count, trending_score,
 *   download_count, creator_handle,
 *   created_at, published_at,
 * }
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;

/** Aliases accepted by this endpoint → canonical prompt_templates category values */
const CATEGORY_ALIASES: Record<string, string> = {
  code_gen: "coding",
  writing: "writing",
  analysis: "analysis",
  coding: "coding",
  research: "research",
  creative: "creative",
  business: "business",
};

const VALID_SORTS = ["trending", "highest_rated", "most_used"] as const;
type SortMode = (typeof VALID_SORTS)[number];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function serviceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

/**
 * Derive a display handle from a user_id without exposing the real identity.
 * Format: "creator_<first8chars>" — deterministic, anonymous.
 */
function anonymizeHandle(userId: string | null | undefined): string {
  if (!userId) return "anonymous";
  return `creator_${userId.replace(/-/g, "").slice(0, 8)}`;
}

/**
 * Compute a trending score for a template entry.
 *
 * Formula: trending_score = (use_count * 2 + rating_count * 3 + avg_rating * 10)
 *          × decay_factor
 *
 * decay_factor = 1 / (1 + days_since_published / 30)
 * This means a template published 30 days ago gets 50% of its raw score,
 * 60 days ago 33%, etc. — rewarding recent activity.
 */
function computeTrendingScore(
  useCount: number,
  ratingCount: number,
  avgRating: number,
  publishedAt: string | null
): number {
  const rawScore = useCount * 2 + ratingCount * 3 + avgRating * 10;
  let decayFactor = 1;
  if (publishedAt) {
    const daysSince =
      (Date.now() - new Date(publishedAt).getTime()) / (1000 * 60 * 60 * 24);
    decayFactor = 1 / (1 + Math.max(0, daysSince) / 30);
  }
  return Math.round(rawScore * decayFactor * 100) / 100;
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

    // --- sort ---
    const sortParam = (url.searchParams.get("sort") ?? "trending") as string;
    if (!VALID_SORTS.includes(sortParam as SortMode)) {
      return NextResponse.json(
        { error: `sort must be one of: ${VALID_SORTS.join(", ")}` },
        { status: 400 }
      );
    }
    const sort = sortParam as SortMode;

    // --- category ---
    const categoryParam = url.searchParams.get("category");
    let categoryFilter: string | null = null;
    if (categoryParam) {
      categoryFilter = CATEGORY_ALIASES[categoryParam] ?? null;
      if (!categoryFilter) {
        return NextResponse.json(
          {
            error: `category must be one of: ${Object.keys(CATEGORY_ALIASES).join(", ")}`,
          },
          { status: 400 }
        );
      }
    }

    // --- pagination ---
    const page = Math.max(
      1,
      parseInt(url.searchParams.get("page") ?? "1", 10) || 1
    );
    const limit = Math.min(
      Math.max(
        1,
        parseInt(
          url.searchParams.get("limit") ?? String(DEFAULT_PAGE_SIZE),
          10
        ) || DEFAULT_PAGE_SIZE
      ),
      MAX_PAGE_SIZE
    );
    const offset = (page - 1) * limit;

    const supabase = serviceClient();

    // -----------------------------------------------------------------------
    // Try to query templates_marketplace view first; fall back to direct join
    // -----------------------------------------------------------------------

    // Primary: query from the materialized view (if it exists)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let rows: any[] = [];
    let total = 0;
    let usedView = false;

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let viewQuery = (supabase.from("templates_marketplace") as any).select(
        "*",
        { count: "exact" }
      );

      if (categoryFilter) {
        viewQuery = viewQuery.eq("category", categoryFilter);
      }

      // Sort order
      if (sort === "highest_rated") {
        viewQuery = viewQuery.order("avg_rating", { ascending: false });
      } else if (sort === "most_used") {
        viewQuery = viewQuery.order("use_count", { ascending: false });
      } else {
        // trending — sorted by trending_score DESC
        viewQuery = viewQuery.order("trending_score", { ascending: false });
      }

      viewQuery = viewQuery.range(offset, offset + limit - 1);

      const { data, error, count } = await viewQuery;
      if (!error && data) {
        rows = data;
        total = count ?? 0;
        usedView = true;
      }
    } catch {
      // View may not exist in this environment; fall through to direct query
    }

    // Fallback: query prompt_templates + template_marketplace_metadata join
    if (!usedView) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let baseQuery = (supabase.from("prompt_templates") as any).select(
        `id, user_id, name, title, category, tags, avg_aes, usage_count, times_used, created_at,
         template_marketplace_metadata (
           community_rating, rating_count, use_count, published_at, description
         )`,
        { count: "exact" }
      );

      baseQuery = baseQuery.eq("is_public", true).not(
        "template_marketplace_metadata",
        "is",
        null
      );

      if (categoryFilter) {
        baseQuery = baseQuery.eq("category", categoryFilter);
      }

      // Apply sort — we can only sort by columns on prompt_templates in fallback
      if (sort === "highest_rated") {
        baseQuery = baseQuery.order("avg_aes", { ascending: false });
      } else {
        baseQuery = baseQuery.order("usage_count", { ascending: false });
      }

      baseQuery = baseQuery.range(offset, offset + limit - 1);

      const { data, error, count } = await baseQuery;
      if (error) {
        console.error("marketplace GET fallback error:", error);
        return NextResponse.json(
          { error: "Failed to fetch marketplace templates" },
          { status: 500 }
        );
      }
      rows = data ?? [];
      total = count ?? 0;
    }

    // -----------------------------------------------------------------------
    // Normalise rows to the MarketplaceEntry shape
    // -----------------------------------------------------------------------
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const templates = rows.map((row: any) => {
      // Unpack nested metadata (fallback path) or flat view columns
      const meta = row.template_marketplace_metadata ?? {};
      const useCount =
        row.use_count ?? meta.use_count ?? row.usage_count ?? row.times_used ?? 0;
      const avgRating =
        row.avg_rating ?? meta.community_rating ?? 0;
      const ratingCount =
        row.rating_count ?? meta.rating_count ?? 0;
      const viewCount = row.view_count ?? 0;
      const publishedAt = row.published_at ?? meta.published_at ?? row.created_at ?? null;

      const trendingScore =
        row.trending_score ??
        computeTrendingScore(useCount, ratingCount, avgRating, publishedAt);

      return {
        id: row.id,
        name: row.name ?? row.title ?? null,
        category: row.category,
        tags: row.tags ?? [],
        avg_aes: row.avg_aes ?? 0,
        avg_rating: Math.round(avgRating * 100) / 100,
        use_count: useCount,
        view_count: viewCount,
        trending_score: trendingScore,
        download_count: useCount, // use_count doubles as download count
        creator_handle: anonymizeHandle(row.user_id ?? row.author_user_id),
        created_at: row.created_at,
        published_at: publishedAt,
      };
    });

    // Client-side re-sort for trending when using fallback (no view trending_score)
    if (!usedView && sort === "trending") {
      templates.sort((a, b) => b.trending_score - a.trending_score);
    }

    return NextResponse.json({
      templates,
      total,
      page,
      limit,
      sort,
    });
  } catch (err) {
    console.error("marketplace GET unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
