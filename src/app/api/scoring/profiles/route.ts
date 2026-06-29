import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateAiUser } from "@/lib/ai/auth";
import {
  validateProfileData,
  validateTeamProfileData,
  normalizeWeights,
  MAX_PROFILES_PER_USER,
  MAX_PROFILES_PER_TEAM,
  DIMENSION_KEYS,
  TEAM_ROLES,
  type ScoringProfileData,
  type TeamRole,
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
//
// Query params:
//   team_id=<uuid>        — fetch team-scoped profiles (requires auth)
//   role=<engineer|pm|…>  — further filter team profiles by role (optional)
//
// Without query params: returns the authenticated user's personal profiles.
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

  const { searchParams } = new URL(request.url);
  const teamId = searchParams.get("team_id");
  const role = searchParams.get("role") as TeamRole | null;

  // Validate role param if provided
  if (role && !TEAM_ROLES.includes(role)) {
    return NextResponse.json(
      { error: "validation_error", details: [`role must be one of: ${TEAM_ROLES.join(", ")}`] },
      { status: 400 }
    );
  }

  const supabase = makeSupabase(auth.accessToken);

  if (teamId) {
    // -----------------------------------------------------------------------
    // Team-scoped profile fetch
    // -----------------------------------------------------------------------
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let query = (supabase.from("team_scoring_profiles") as any)
      .select("id, team_id, role, label, description, dimension_weights, is_default, created_by, created_at, updated_at")
      .eq("team_id", teamId)
      .order("created_at", { ascending: false });

    if (role) {
      query = query.eq("role", role);
    }

    const { data, error } = await query;

    if (error) {
      console.error("[scoring/profiles GET team] DB error:", error);
      return NextResponse.json(
        { error: "db_error", message: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({ profiles: data ?? [] });
  }

  // -------------------------------------------------------------------------
  // Personal profile fetch (original behaviour)
  // -------------------------------------------------------------------------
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
//
// Creates a personal profile OR a team-scoped profile depending on whether
// team_id is present in the body.
//
// Personal body: { name, description?, dimension_weights, preset_templates? }
// Team body:     { team_id, role, label, description?, dimension_weights, is_default? }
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

  const supabase = makeSupabase(auth.accessToken);

  // -------------------------------------------------------------------------
  // Branch: team profile vs personal profile
  // -------------------------------------------------------------------------

  if (typeof body.team_id === "string") {
    // Team profile path
    const validation = validateTeamProfileData(body);
    if (!validation.valid) {
      return NextResponse.json(
        { error: "validation_error", details: validation.errors },
        { status: 400 }
      );
    }

    const teamId = (body.team_id as string).trim();
    const role = body.role as TeamRole;
    const label = (body.label as string).trim();
    const description = typeof body.description === "string" ? body.description.trim() : "";
    const rawWeights = body.dimension_weights as Record<DimensionKey, number>;
    const normalizedWeights = normalizeWeights(rawWeights);
    const isDefault = typeof body.is_default === "boolean" ? body.is_default : false;

    // Enforce per-team profile cap
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { count } = await (supabase.from("team_scoring_profiles") as any)
      .select("id", { count: "exact", head: true })
      .eq("team_id", teamId);

    if (typeof count === "number" && count >= MAX_PROFILES_PER_TEAM) {
      // Allow update to existing label
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: existing } = await (supabase.from("team_scoring_profiles") as any)
        .select("id")
        .eq("team_id", teamId)
        .eq("label", label)
        .eq("role", role)
        .maybeSingle();

      if (!existing) {
        return NextResponse.json(
          { error: "profile_limit_reached", message: `Maximum ${MAX_PROFILES_PER_TEAM} profiles allowed per team` },
          { status: 422 }
        );
      }
    }

    // If is_default=true, clear existing defaults for this (team, role) first
    if (isDefault) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from("team_scoring_profiles") as any)
        .update({ is_default: false, updated_at: new Date().toISOString() })
        .eq("team_id", teamId)
        .eq("role", role)
        .eq("is_default", true);
    }

    const payload = {
      team_id: teamId,
      role,
      label,
      description,
      dimension_weights: normalizedWeights,
      is_default: isDefault,
      created_by: auth.userId,
      updated_at: new Date().toISOString(),
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: upserted, error: upsertError } = await (supabase.from("team_scoring_profiles") as any)
      .upsert(payload, { onConflict: "team_id,role,label" })
      .select()
      .single();

    if (upsertError) {
      console.error("[scoring/profiles POST team] Upsert error:", upsertError);
      return NextResponse.json(
        { error: "db_error", message: upsertError.message },
        { status: 500 }
      );
    }

    console.log("[scoring/profiles] Upserted team profile", {
      userId: auth.userId,
      teamId,
      role,
      profileId: upserted?.id,
      label,
    });

    return NextResponse.json({ profile: upserted }, { status: 201 });
  }

  // -------------------------------------------------------------------------
  // Personal profile path (original behaviour)
  // -------------------------------------------------------------------------
  const validation = validateProfileData(body);
  if (!validation.valid) {
    return NextResponse.json(
      { error: "validation_error", details: validation.errors },
      { status: 400 }
    );
  }

  const profileData = body as unknown as ScoringProfileData;

  // Normalize weights before storing
  const rawWeights = profileData.dimension_weights as Record<DimensionKey, number>;
  const normalizedWeights = normalizeWeights(rawWeights);

  // Enforce per-user profile cap
  const { count } = await supabase
    .from("prompt_scoring_profiles")
    .select("id", { count: "exact", head: true })
    .eq("user_id", auth.userId);

  if (typeof count === "number" && count >= MAX_PROFILES_PER_USER) {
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
