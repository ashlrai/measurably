import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { scorePrompt } from "@/lib/scoring/engine";
import { rateLimitDb } from "@/lib/rate-limit-db";
import type { DimensionKey } from "@/lib/scoring/types";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const VALID_CATEGORIES = [
  "coding",
  "writing",
  "research",
  "analysis",
  "creative",
  "business",
] as const;

export const VALID_DIMENSIONS: DimensionKey[] = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
];

const MAX_RAW_PROMPT_CHARS = 10_000;
const MAX_TAGS = 10;
const MAX_TAG_LENGTH = 50;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

// ---------------------------------------------------------------------------
// Auto-tagging — detect dimension patterns in raw_prompt text
// ---------------------------------------------------------------------------

/**
 * Inspect a raw prompt and produce dimension-based tags by matching
 * heuristic keyword patterns for each scoring dimension.
 */
export function autoGenerateTags(rawPrompt: string): string[] {
  const lower = rawPrompt.toLowerCase();
  const tags: string[] = [];

  // specificity signals
  if (/\b(exactly|precisely|must|required|no more than|at least|limit to)\b/.test(lower)) {
    tags.push("specific-constraints");
  }

  // contextEngineering signals
  if (/\b(context|background|given that|assume|environment|setup|you are|act as|role)\b/.test(lower)) {
    tags.push("context-rich");
  }

  // taskDecomposition signals
  if (/(\d+[\)\.]|\bstep\b|\bfirst\b.*\bthen\b|\bpart\b|\bphase\b|\btask\b)/.test(lower)) {
    tags.push("multi-step");
  }

  // outputSpecification signals
  if (/\b(format|return|output|respond with|provide|include|list|table|json|markdown|bullet)\b/.test(lower)) {
    tags.push("output-specified");
  }

  // iterationQuality signals
  if (/\b(refine|iterate|improve|revise|edit|version|draft|update)\b/.test(lower)) {
    tags.push("iterative");
  }

  // tokenEfficiency signals — concise prompts (< 200 chars) with clear intent
  if (rawPrompt.length < 200 && /\b(write|create|build|generate|explain|summarize)\b/.test(lower)) {
    tags.push("concise");
  }

  // domain tags
  if (/\b(typescript|javascript|python|code|function|api|sql|react|node)\b/.test(lower)) {
    tags.push("coding");
  }
  if (/\b(email|article|blog|essay|copy|write|letter)\b/.test(lower)) {
    tags.push("writing");
  }
  if (/\b(analyze|analysis|data|chart|metric|trend|compare)\b/.test(lower)) {
    tags.push("analysis");
  }
  if (/\b(research|study|literature|survey|review|benchmark)\b/.test(lower)) {
    tags.push("research");
  }

  // Deduplicate and cap at MAX_TAGS
  return [...new Set(tags)].slice(0, MAX_TAGS);
}

// ---------------------------------------------------------------------------
// Auth helper — shared by POST/PUT/DELETE
// ---------------------------------------------------------------------------

async function resolveUserId(request: NextRequest): Promise<string | null> {
  const authHeader = request.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const accessToken = authHeader.slice(7);
    const supabaseAuth = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
    );
    const {
      data: { user },
      error,
    } = await supabaseAuth.auth.getUser(accessToken);
    return error || !user ? null : user.id;
  }

  // Cookie-based auth (webapp)
  const cookieStore = await cookies();
  const supabaseCookie = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(
          cookiesToSet: {
            name: string;
            value: string;
            options?: Record<string, unknown>;
          }[]
        ) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              cookieStore.set(name, value, options as any)
            );
          } catch {}
        },
      },
    }
  );
  const {
    data: { user },
  } = await supabaseCookie.auth.getUser();
  return user?.id ?? null;
}

function serviceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function validateDimensionWeights(
  weights: unknown
): { ok: true; value: Record<string, number> } | { ok: false; error: string } {
  if (weights === undefined || weights === null) return { ok: true, value: {} };
  if (typeof weights !== "object" || Array.isArray(weights)) {
    return { ok: false, error: "dimension_weights must be an object" };
  }
  const w = weights as Record<string, unknown>;
  for (const [k, v] of Object.entries(w)) {
    if (!VALID_DIMENSIONS.includes(k as DimensionKey)) {
      return { ok: false, error: `Unknown dimension key: ${k}` };
    }
    if (typeof v !== "number" || v < 0 || v > 1) {
      return {
        ok: false,
        error: `dimension_weights.${k} must be a number between 0 and 1`,
      };
    }
  }
  return { ok: true, value: w as Record<string, number> };
}

function validateTags(
  tags: unknown
): { ok: true; value: string[] } | { ok: false; error: string } {
  if (tags === undefined || tags === null) return { ok: true, value: [] };
  if (!Array.isArray(tags)) return { ok: false, error: "tags must be an array" };
  if (tags.length > MAX_TAGS) {
    return { ok: false, error: `tags must have at most ${MAX_TAGS} items` };
  }
  for (const t of tags) {
    if (typeof t !== "string") return { ok: false, error: "each tag must be a string" };
    if (t.length > MAX_TAG_LENGTH) {
      return {
        ok: false,
        error: `each tag must be at most ${MAX_TAG_LENGTH} characters`,
      };
    }
  }
  return { ok: true, value: tags as string[] };
}

// ---------------------------------------------------------------------------
// GET /api/templates — list with pagination, filters, and trending mode
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 100 });
  if (!success)
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    const url = new URL(request.url);
    const trending = url.searchParams.get("trending") === "true";
    const category = url.searchParams.get("category");
    const tagsParam = url.searchParams.get("tags"); // comma-separated
    const isPublicParam = url.searchParams.get("public");
    const sort = url.searchParams.get("sort") ?? "popular";
    const page = Math.max(1, parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
    const limit = Math.min(
      Math.max(1, parseInt(url.searchParams.get("limit") ?? String(DEFAULT_PAGE_SIZE), 10) || DEFAULT_PAGE_SIZE),
      MAX_PAGE_SIZE
    );
    const offset = (page - 1) * limit;

    const supabase = serviceClient();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let query = (supabase.from("prompt_templates") as any).select(
      "id, user_id, name, title, category, raw_prompt, template_text, dimension_weights, tags, is_public, usage_count, times_used, avg_aes, created_at",
      { count: "exact" }
    );

    // Trending: public templates sorted by usage_count DESC (last 30 days)
    if (trending) {
      query = query.eq("is_public", true);
      query = query.order("usage_count", { ascending: false });
      query = query.range(offset, offset + limit - 1);
      const { data, error, count } = await query;
      if (error) {
        console.error("Templates GET trending error:", error);
        return NextResponse.json({ error: "Failed to fetch trending templates" }, { status: 500 });
      }
      return NextResponse.json({
        templates: normalizeRows(data ?? []),
        total: count ?? 0,
        page,
        limit,
        trending: true,
      });
    }

    // Determine visibility filter
    // If ?public=true → only public; if ?public=false → only private (auth required); default: public only
    if (isPublicParam === "false") {
      // Caller must be authenticated; we'll handle this below by checking auth
      const userId = await resolveUserId(request);
      if (!userId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
      query = query.eq("user_id", userId).eq("is_public", false);
    } else {
      // Default: show all public templates
      query = query.eq("is_public", true);
    }

    // Category filter
    if (category) {
      if (!VALID_CATEGORIES.includes(category as (typeof VALID_CATEGORIES)[number])) {
        return NextResponse.json(
          { error: `category must be one of: ${VALID_CATEGORIES.join(", ")}` },
          { status: 400 }
        );
      }
      query = query.eq("category", category);
    }

    // Tags filter (template must contain ALL requested tags)
    if (tagsParam) {
      const filterTags = tagsParam
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      if (filterTags.length > 0) {
        query = query.contains("tags", filterTags);
      }
    }

    // Sorting
    if (sort === "newest") {
      query = query.order("created_at", { ascending: false });
    } else if (sort === "highest_score") {
      query = query.order("avg_aes", { ascending: false });
    } else {
      // popular — default
      query = query.order("usage_count", { ascending: false });
    }

    query = query.range(offset, offset + limit - 1);

    const { data, error, count } = await query;

    if (error) {
      console.error("Templates GET error:", error);
      return NextResponse.json({ error: "Failed to fetch templates" }, { status: 500 });
    }

    return NextResponse.json({
      templates: normalizeRows(data ?? []),
      total: count ?? 0,
      page,
      limit,
    });
  } catch (err) {
    console.error("Templates GET unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// POST /api/templates — create template from scored prompt (auth required)
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 100 });
  if (!success)
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  const userId = await resolveUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // --- Validate name ---
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length < 1) {
    return NextResponse.json({ error: "name is required" }, { status: 400 });
  }
  if (name.length > 200) {
    return NextResponse.json({ error: "name must be at most 200 characters" }, { status: 400 });
  }

  // --- Validate category ---
  const category = body.category as string | undefined;
  if (category && !VALID_CATEGORIES.includes(category as (typeof VALID_CATEGORIES)[number])) {
    return NextResponse.json(
      { error: `category must be one of: ${VALID_CATEGORIES.join(", ")}` },
      { status: 400 }
    );
  }

  // --- Validate raw_prompt ---
  const rawPrompt = typeof body.raw_prompt === "string" ? body.raw_prompt : undefined;
  if (!rawPrompt) {
    return NextResponse.json({ error: "raw_prompt is required" }, { status: 400 });
  }
  if (rawPrompt.length > MAX_RAW_PROMPT_CHARS) {
    return NextResponse.json(
      { error: `raw_prompt must be at most 10,000 characters` },
      { status: 400 }
    );
  }
  if (rawPrompt.trim().length === 0) {
    return NextResponse.json({ error: "raw_prompt must not be blank" }, { status: 400 });
  }

  // --- Validate dimension_weights ---
  const dwResult = validateDimensionWeights(body.dimension_weights);
  if (!dwResult.ok) {
    return NextResponse.json({ error: dwResult.error }, { status: 400 });
  }

  // --- Validate tags ---
  const tagsResult = validateTags(body.tags);
  if (!tagsResult.ok) {
    return NextResponse.json({ error: tagsResult.error }, { status: 400 });
  }

  // --- is_public ---
  const isPublic = body.is_public === true; // private unless explicitly published

  // Score the prompt
  const score = scorePrompt(rawPrompt, { weights: dwResult.value as Record<DimensionKey, number> });

  // Auto-generate tags, merge with user-supplied tags
  const autoTags = autoGenerateTags(rawPrompt);
  const mergedTags = [...new Set([...tagsResult.value, ...autoTags])].slice(0, MAX_TAGS);

  const supabase = serviceClient();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from("prompt_templates") as any)
    .insert({
      user_id: userId,
      name,
      title: name, // keep legacy column in sync
      category: category ?? "general",
      raw_prompt: rawPrompt,
      template_text: rawPrompt, // keep legacy column in sync
      dimension_weights: dwResult.value,
      tags: mergedTags,
      is_public: isPublic,
      usage_count: 0,
      times_used: 0,
      avg_aes: score.overall,
    })
    .select()
    .single();

  if (error) {
    console.error("Templates POST error:", error);
    return NextResponse.json({ error: "Failed to create template" }, { status: 500 });
  }

  return NextResponse.json({ success: true, template: normalizeRow(data) }, { status: 201 });
}

// ---------------------------------------------------------------------------
// Row normalizer — maps DB row to canonical API shape
// ---------------------------------------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeRow(row: any) {
  return {
    id: row.id,
    user_id: row.user_id,
    name: row.name ?? row.title ?? null,
    category: row.category,
    raw_prompt: row.raw_prompt ?? row.template_text ?? null,
    dimension_weights: row.dimension_weights ?? {},
    tags: row.tags ?? [],
    is_public: row.is_public ?? true,
    usage_count: row.usage_count ?? row.times_used ?? 0,
    avg_aes: row.avg_aes ?? 0,
    created_at: row.created_at,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeRows(rows: any[]) {
  return rows.map(normalizeRow);
}
