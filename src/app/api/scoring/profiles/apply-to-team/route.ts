import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateAiUser } from "@/lib/ai/auth";
import {
  validateTeamProfileData,
  normalizeWeights,
  TEAM_ROLES,
  type TeamRole,
} from "@/lib/scoring/profile-engine";
import { DimensionKey } from "@/lib/scoring/types";

// ---------------------------------------------------------------------------
// POST /api/scoring/profiles/apply-to-team
//
// Bulk-sets default scoring profiles by role for a team.
//
// Body:
// {
//   team_id: string,
//   assignments: Array<{
//     role: 'engineer' | 'pm' | 'designer' | 'analyst',
//     profile_id?: string,           // use existing profile as default
//     dimension_weights?: {...},      // OR inline weights (creates/upserts profile)
//     label?: string,                 // required when dimension_weights provided
//     description?: string,
//   }>
// }
//
// Each assignment item sets exactly one default per (team, role).
// Passing profile_id points to an existing team_scoring_profiles row.
// Passing dimension_weights + label creates/upserts a profile then sets it default.
//
// Returns: { applied: [{role, profile_id}] }
// ---------------------------------------------------------------------------

function makeSupabase(accessToken: string) {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );
}

type AssignmentItem = {
  role: TeamRole;
  profile_id?: string;
  dimension_weights?: Record<DimensionKey, number>;
  label?: string;
  description?: string;
};

export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 10 });
  if (!success) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const auth = await authenticateAiUser(
    request.headers.get("authorization"),
    "score"
  );
  if (!auth.ok) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // Validate top-level shape
  if (typeof body.team_id !== "string" || body.team_id.trim().length === 0) {
    return NextResponse.json(
      { error: "validation_error", details: ["team_id is required"] },
      { status: 400 }
    );
  }

  if (!Array.isArray(body.assignments) || body.assignments.length === 0) {
    return NextResponse.json(
      { error: "validation_error", details: ["assignments must be a non-empty array"] },
      { status: 400 }
    );
  }

  const teamId = body.team_id.trim();
  const assignments = body.assignments as AssignmentItem[];

  // --- Authorization: caller must be an admin/owner of this team ---
  // Without this check, any Pro user could overwrite another team's default
  // profiles. Mirror the RLS policy: team_members row with matching team_id +
  // user_id and an elevated role.
  const supabase = makeSupabase(auth.accessToken);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: membership, error: membershipError } = await (
    supabase.from("team_members") as any
  )
    .select("role")
    .eq("team_id", teamId)
    .eq("user_id", auth.userId)
    .in("role", ["owner", "admin"])
    .maybeSingle();

  if (membershipError || !membership) {
    return NextResponse.json(
      { error: "forbidden", message: "You must be an owner or admin of this team" },
      { status: 403 }
    );
  }

  // Validate each assignment item
  const itemErrors: string[] = [];
  for (let i = 0; i < assignments.length; i++) {
    const item = assignments[i];
    if (!TEAM_ROLES.includes(item.role)) {
      itemErrors.push(`assignments[${i}].role must be one of: ${TEAM_ROLES.join(", ")}`);
    }
    if (!item.profile_id && !item.dimension_weights) {
      itemErrors.push(`assignments[${i}] must have either profile_id or dimension_weights`);
    }
    if (item.dimension_weights && !item.label) {
      itemErrors.push(`assignments[${i}].label is required when dimension_weights is provided`);
    }
    if (item.dimension_weights) {
      const dimValidation = validateTeamProfileData({
        team_id: teamId,
        role: item.role,
        label: item.label ?? "",
        dimension_weights: item.dimension_weights,
      });
      if (!dimValidation.valid) {
        itemErrors.push(...dimValidation.errors.map((e) => `assignments[${i}]: ${e}`));
      }
    }
  }

  if (itemErrors.length > 0) {
    return NextResponse.json(
      { error: "validation_error", details: itemErrors },
      { status: 400 }
    );
  }

  const applied: { role: TeamRole; profile_id: string }[] = [];
  const errors: string[] = [];

  for (const item of assignments) {
    try {
      let profileId: string;

      if (item.profile_id) {
        // Verify the profile belongs to this team
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: existingProfile, error: fetchError } = await (supabase.from("team_scoring_profiles") as any)
          .select("id")
          .eq("id", item.profile_id)
          .eq("team_id", teamId)
          .maybeSingle();

        if (fetchError || !existingProfile) {
          errors.push(`Role ${item.role}: profile_id ${item.profile_id} not found in this team`);
          continue;
        }
        profileId = item.profile_id;
      } else {
        // Upsert an inline profile then use its id
        const normalizedWeights = normalizeWeights(
          item.dimension_weights as Record<DimensionKey, number>
        );
        const upsertPayload = {
          team_id: teamId,
          role: item.role,
          label: item.label!.trim(),
          description: item.description?.trim() ?? "",
          dimension_weights: normalizedWeights,
          is_default: false, // will be set true below
          created_by: auth.userId,
          updated_at: new Date().toISOString(),
        };

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: upserted, error: upsertError } = await (supabase.from("team_scoring_profiles") as any)
          .upsert(upsertPayload, { onConflict: "team_id,role,label" })
          .select("id")
          .single();

        if (upsertError || !upserted) {
          errors.push(`Role ${item.role}: failed to upsert inline profile — ${upsertError?.message ?? "unknown error"}`);
          continue;
        }
        profileId = (upserted as { id: string }).id;
      }

      // Clear existing default for this (team, role)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from("team_scoring_profiles") as any)
        .update({ is_default: false, updated_at: new Date().toISOString() })
        .eq("team_id", teamId)
        .eq("role", item.role)
        .eq("is_default", true);

      // Set new default
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: setDefaultError } = await (supabase.from("team_scoring_profiles") as any)
        .update({ is_default: true, updated_at: new Date().toISOString() })
        .eq("id", profileId)
        .eq("team_id", teamId);

      if (setDefaultError) {
        errors.push(`Role ${item.role}: failed to set default — ${setDefaultError.message}`);
        continue;
      }

      applied.push({ role: item.role, profile_id: profileId });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "unknown error";
      errors.push(`Role ${item.role}: ${msg}`);
    }
  }

  console.log("[scoring/profiles/apply-to-team]", {
    userId: auth.userId,
    teamId,
    applied,
    errors,
  });

  const status = applied.length === 0 ? 422 : errors.length > 0 ? 207 : 200;
  return NextResponse.json({ applied, errors }, { status });
}
