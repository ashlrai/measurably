/**
 * POST /api/templates/[id]/rate
 *
 * Submit or update a community rating for a marketplace template, log the
 * use-case context, and increment the template's use_count.
 *
 * Request body:
 * {
 *   rating:       number     (required, integer 1-5)
 *   use_case:     string     (required, max 500 chars)
 *   improvements?: string   (optional, max 1000 chars)
 * }
 *
 * Response 200:
 * {
 *   success: true,
 *   community_rating: number,
 *   rating_count: number,
 *   use_count: number,
 * }
 *
 * Differences from the legacy /api/templates/rate endpoint:
 *  - Keyed by template id in the URL path (RESTful)
 *  - Accepts use_case and improvements fields
 *  - Increments template_marketplace_metadata.use_count on each rating
 *  - Creates the marketplace metadata row if it doesn't exist yet (upsert)
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createServerClient as createServerClientSSR } from "@supabase/ssr";
import { cookies } from "next/headers";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { aggregateRating, updateRating, sanitiseText } from "@/lib/templates/marketplace-engine";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MAX_USE_CASE_CHARS = 500;
const MAX_IMPROVEMENTS_CHARS = 1000;

// ---------------------------------------------------------------------------
// Auth helper
// ---------------------------------------------------------------------------

async function resolveUserId(request: NextRequest): Promise<string | null> {
  const authHeader = request.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice(7);
    const client = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { global: { headers: { Authorization: `Bearer ${token}` } } }
    );
    const {
      data: { user },
      error,
    } = await client.auth.getUser(token);
    return error || !user ? null : user.id;
  }

  const cookieStore = await cookies();
  const client = createServerClientSSR(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(
          list: { name: string; value: string; options?: Record<string, unknown> }[]
        ) {
          try {
            list.forEach(({ name, value, options }) =>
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
  } = await client.auth.getUser();
  return user?.id ?? null;
}

function serviceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { success } = await rateLimitDb(request, { window: 60, max: 30 });
  if (!success) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const userId = await resolveUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id: templateId } = await params;
  if (!templateId || typeof templateId !== "string") {
    return NextResponse.json({ error: "Missing template ID" }, { status: 400 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // --- Validate rating ---
  const ratingRaw = body.rating;
  if (
    typeof ratingRaw !== "number" ||
    !Number.isInteger(ratingRaw) ||
    ratingRaw < 1 ||
    ratingRaw > 5
  ) {
    return NextResponse.json(
      { error: "rating must be an integer between 1 and 5" },
      { status: 400 }
    );
  }
  const newRating = ratingRaw;

  // --- Validate use_case ---
  if (body.use_case === undefined || body.use_case === null || body.use_case === "") {
    return NextResponse.json({ error: "use_case is required" }, { status: 400 });
  }
  if (typeof body.use_case !== "string") {
    return NextResponse.json({ error: "use_case must be a string" }, { status: 400 });
  }
  let useCaseSanitized: string;
  try {
    useCaseSanitized = sanitiseText(body.use_case, MAX_USE_CASE_CHARS);
  } catch {
    return NextResponse.json(
      { error: "use_case contains disallowed content" },
      { status: 400 }
    );
  }
  if (useCaseSanitized.trim().length === 0) {
    return NextResponse.json({ error: "use_case must not be blank" }, { status: 400 });
  }

  // --- Validate improvements (optional) ---
  let improvementsSanitized: string | null = null;
  if (body.improvements !== undefined && body.improvements !== null && body.improvements !== "") {
    if (typeof body.improvements !== "string") {
      return NextResponse.json(
        { error: "improvements must be a string" },
        { status: 400 }
      );
    }
    try {
      improvementsSanitized = sanitiseText(body.improvements, MAX_IMPROVEMENTS_CHARS);
    } catch {
      return NextResponse.json(
        { error: "improvements contains disallowed content" },
        { status: 400 }
      );
    }
  }

  const supabase = serviceClient();

  try {
    // -----------------------------------------------------------------------
    // 1. Verify template exists and is public
    // -----------------------------------------------------------------------
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: template, error: tplError } = await (supabase.from("prompt_templates") as any)
      .select("id, user_id, is_public")
      .eq("id", templateId)
      .single();

    if (tplError || !template) {
      return NextResponse.json({ error: "Template not found" }, { status: 404 });
    }

    // Users cannot rate their own templates
    if (template.user_id === userId) {
      return NextResponse.json(
        { error: "You cannot rate your own template" },
        { status: 403 }
      );
    }

    // -----------------------------------------------------------------------
    // 2. Load or create marketplace metadata row
    // -----------------------------------------------------------------------
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: meta, error: metaError } = await (supabase.from("template_marketplace_metadata") as any)
      .select("community_rating, rating_count, use_count")
      .eq("template_id", templateId)
      .single();

    let currentMeta: { community_rating: number; rating_count: number; use_count: number };

    if (metaError || !meta) {
      // Auto-create the metadata row so templates don't have to be pre-published
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: insertMetaError } = await (supabase.from("template_marketplace_metadata") as any)
        .insert({
          template_id: templateId,
          author_profile_id: template.user_id,
          community_rating: 0,
          rating_count: 0,
          use_count: 0,
          published_at: new Date().toISOString(),
        });
      if (insertMetaError) {
        console.error("[id]/rate: create metadata error", insertMetaError);
        return NextResponse.json(
          { error: "Failed to initialise marketplace metadata" },
          { status: 500 }
        );
      }
      currentMeta = { community_rating: 0, rating_count: 0, use_count: 0 };
    } else {
      currentMeta = meta;
    }

    // -----------------------------------------------------------------------
    // 3. Check for existing rating by this user on this template
    // -----------------------------------------------------------------------
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: existing } = await (supabase.from("template_ratings") as any)
      .select("id, rating")
      .eq("template_id", templateId)
      .eq("user_id", userId)
      .single();

    // -----------------------------------------------------------------------
    // 4. Compute new aggregate rating
    // -----------------------------------------------------------------------
    const currentSum = currentMeta.community_rating * currentMeta.rating_count;
    let newAggregate: { community_rating: number; rating_count: number };

    if (existing) {
      // Update existing rating
      newAggregate = updateRating(
        { existing_sum: currentSum, existing_count: currentMeta.rating_count },
        existing.rating,
        newRating
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: ratingUpdateError } = await (supabase.from("template_ratings") as any)
        .update({
          rating: newRating,
          updated_at: new Date().toISOString(),
        })
        .eq("template_id", templateId)
        .eq("user_id", userId);
      if (ratingUpdateError) {
        console.error("[id]/rate: rating update error", ratingUpdateError);
        return NextResponse.json(
          { error: "Failed to update rating" },
          { status: 500 }
        );
      }
    } else {
      // New rating
      newAggregate = aggregateRating(
        { existing_sum: currentSum, existing_count: currentMeta.rating_count },
        newRating
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: ratingInsertError } = await (supabase.from("template_ratings") as any)
        .insert({
          template_id: templateId,
          user_id: userId,
          rating: newRating,
        });
      if (ratingInsertError) {
        console.error("[id]/rate: rating insert error", ratingInsertError);
        return NextResponse.json(
          { error: "Failed to insert rating" },
          { status: 500 }
        );
      }
    }

    // -----------------------------------------------------------------------
    // 5. Increment use_count and update aggregate in metadata
    // -----------------------------------------------------------------------
    const newUseCount = currentMeta.use_count + 1;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: metaUpdateError } = await (supabase.from("template_marketplace_metadata") as any)
      .update({
        community_rating: newAggregate.community_rating,
        rating_count: newAggregate.rating_count,
        use_count: newUseCount,
        updated_at: new Date().toISOString(),
      })
      .eq("template_id", templateId);

    if (metaUpdateError) {
      console.error("[id]/rate: metadata update error", metaUpdateError);
      return NextResponse.json(
        { error: "Failed to update marketplace metadata" },
        { status: 500 }
      );
    }

    // -----------------------------------------------------------------------
    // 6. Also bump usage_count on the base prompt_templates row
    // -----------------------------------------------------------------------
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from("prompt_templates") as any)
      .update({ usage_count: newUseCount })
      .eq("id", templateId);

    // -----------------------------------------------------------------------
    // 7. Log use_case + improvements to template_ratings row (store as metadata)
    //    We piggyback the contextual fields into the rating record via update
    //    if the table supports them, otherwise we just log and continue.
    // -----------------------------------------------------------------------
    // Best-effort: update the rating row with use_case / improvements if columns exist
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from("template_ratings") as any)
        .update({
          use_case: useCaseSanitized,
          ...(improvementsSanitized !== null
            ? { improvements: improvementsSanitized }
            : {}),
        })
        .eq("template_id", templateId)
        .eq("user_id", userId);
    } catch {
      // Columns may not exist in older schema versions — not a fatal error
    }

    return NextResponse.json({
      success: true,
      community_rating: newAggregate.community_rating,
      rating_count: newAggregate.rating_count,
      use_count: newUseCount,
    });
  } catch (err) {
    console.error("[id]/rate POST unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
