import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateAiUser } from "@/lib/ai/auth";
import {
  validateProfileData,
  normalizeWeights,
  MAX_PROFILES_PER_USER,
  DIMENSION_KEYS,
  type ScoringProfileData,
} from "@/lib/scoring/profile-engine";
import { DimensionKey } from "@/lib/scoring/types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeSupabase(accessToken: string) {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );
}

// ---------------------------------------------------------------------------
// GET /api/scoring/profiles
// List all scoring profiles for the authenticated user.
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 60 });
  if (!success) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const auth = await authenticateAiUser(
    request.headers.get("authorization"),
    "score"
  );
  if (!auth.ok) return auth.response;

  const supabase = makeSupabase(auth.accessToken);

  const { data, error } = await supabase
    .from("prompt_scoring_profiles")
    .select("id, name, description, dimension_weights, preset_templates, created_at, updated_at")
    .eq("user_id", auth.userId)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("[scoring/profiles GET] DB error:", error);
    return NextResponse.json(
      { error: "db_error", message: error.message },
      { status: 500 }
    );
  }

  return NextResponse.json({ profiles: data ?? [] });
}

// ---------------------------------------------------------------------------
// POST /api/scoring/profiles
// Create or upsert a scoring profile for the authenticated user.
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 30 });
  if (!success) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const auth = await authenticateAiUser(
    request.headers.get("authorization"),
    "score"
  );
  if (!auth.ok) return auth.response;

  // Parse body
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // Validate profile data
  const validation = validateProfileData(body);
  if (!validation.valid) {
    return NextResponse.json(
      { error: "validation_error", details: validation.errors },
      { status: 400 }
    );
  }

  const profileData = body as unknown as ScoringProfileData;

  // Normalize the weights before storing (ensure they sum to 1.0)
  const rawWeights = profileData.dimension_weights as Record<DimensionKey, number>;
  const normalizedWeights = normalizeWeights(rawWeights);

  const supabase = makeSupabase(auth.accessToken);

  // Enforce per-user profile cap (best-effort count check)
  const { count } = await supabase
    .from("prompt_scoring_profiles")
    .select("id", { count: "exact", head: true })
    .eq("user_id", auth.userId);

  // Only block if we can confirm we're at the cap and the name is new
  // (upsert on existing name is always allowed)
  if (typeof count === "number" && count >= MAX_PROFILES_PER_USER) {
    // Check if this is an update to an existing name
    const { data: existing } = await supabase
      .from("prompt_scoring_profiles")
      .select("id")
      .eq("user_id", auth.userId)
      .eq("name", profileData.name.trim())
      .maybeSingle();

    if (!existing) {
      return NextResponse.json(
        { error: "profile_limit_reached", message: `Maximum ${MAX_PROFILES_PER_USER} profiles allowed per user` },
        { status: 422 }
      );
    }
  }

  // Upsert: match on (user_id, name)
  const payload = {
    user_id: auth.userId,
    name: profileData.name.trim(),
    description: profileData.description?.trim() ?? "",
    dimension_weights: normalizedWeights,
    preset_templates: profileData.preset_templates ?? [],
    updated_at: new Date().toISOString(),
  };

  const { data: upserted, error: upsertError } = await supabase
    .from("prompt_scoring_profiles")
    .upsert(payload, { onConflict: "user_id,name" })
    .select()
    .single();

  if (upsertError) {
    console.error("[scoring/profiles POST] Upsert error:", upsertError);
    return NextResponse.json(
      { error: "db_error", message: upsertError.message },
      { status: 500 }
    );
  }

  console.log("[scoring/profiles] Upserted profile", {
    userId: auth.userId,
    profileId: upserted?.id,
    name: payload.name,
    normalizedWeightKeys: DIMENSION_KEYS,
  });

  return NextResponse.json({ profile: upserted }, { status: 201 });
}
