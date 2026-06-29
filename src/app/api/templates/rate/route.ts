/**
 * POST /api/templates/rate
 *
 * Submit or update a star rating (1-5) for a marketplace template.
 *
 * Request body:
 * {
 *   template_id: string  (required)
 *   rating: number       (required, integer 1-5)
 * }
 *
 * Response 200:
 * { success: true, community_rating: number, rating_count: number }
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createServerClient as createServerClientSSR } from "@supabase/ssr";
import { cookies } from "next/headers";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { aggregateRating, updateRating } from "@/lib/templates/marketplace-engine";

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
    const { data: { user }, error } = await client.auth.getUser(token);
    return error || !user ? null : user.id;
  }

  const cookieStore = await cookies();
  const client = createServerClientSSR(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return cookieStore.getAll(); },
        setAll(list: { name: string; value: string; options?: Record<string, unknown> }[]) {
          try {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            list.forEach(({ name, value, options }) => cookieStore.set(name, value, options as any));
          } catch {}
        },
      },
    }
  );
  const { data: { user } } = await client.auth.getUser();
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

export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 30 });
  if (!success) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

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

  const templateId = typeof body.template_id === "string" ? body.template_id.trim() : "";
  if (!templateId) {
    return NextResponse.json({ error: "template_id is required" }, { status: 400 });
  }

  const ratingRaw = body.rating;
  if (typeof ratingRaw !== "number" || !Number.isInteger(ratingRaw) || ratingRaw < 1 || ratingRaw > 5) {
    return NextResponse.json({ error: "rating must be an integer between 1 and 5" }, { status: 400 });
  }
  const newRating = ratingRaw as number;

  const supabase = serviceClient();

  try {
    // Check if user has already rated this template
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: existing } = await (supabase.from("template_ratings") as any)
      .select("rating")
      .eq("template_id", templateId)
      .eq("user_id", userId)
      .single();

    // Fetch current aggregate
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: meta, error: metaError } = await (supabase.from("template_marketplace_metadata") as any)
      .select("community_rating, rating_count")
      .eq("template_id", templateId)
      .single();

    if (metaError || !meta) {
      return NextResponse.json({ error: "Template not found in marketplace" }, { status: 404 });
    }

    const currentSum = meta.community_rating * meta.rating_count;
    let newAggregate: { community_rating: number; rating_count: number };

    if (existing) {
      // Update existing rating
      newAggregate = updateRating(
        { existing_sum: currentSum, existing_count: meta.rating_count },
        existing.rating,
        newRating
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from("template_ratings") as any)
        .update({ rating: newRating, updated_at: new Date().toISOString() })
        .eq("template_id", templateId)
        .eq("user_id", userId);
    } else {
      // New rating
      newAggregate = aggregateRating(
        { existing_sum: currentSum, existing_count: meta.rating_count },
        newRating
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from("template_ratings") as any)
        .insert({ template_id: templateId, user_id: userId, rating: newRating });
    }

    // Update marketplace metadata aggregate
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: updateError } = await (supabase.from("template_marketplace_metadata") as any)
      .update({
        community_rating: newAggregate.community_rating,
        rating_count: newAggregate.rating_count,
        updated_at: new Date().toISOString(),
      })
      .eq("template_id", templateId);

    if (updateError) {
      console.error("templates/rate: update metadata error", updateError);
      return NextResponse.json({ error: "Failed to update rating" }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      community_rating: newAggregate.community_rating,
      rating_count: newAggregate.rating_count,
    });
  } catch (err) {
    console.error("templates/rate POST unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
