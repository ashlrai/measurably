/**
 * POST /api/leaderboard/verify-profile
 *
 * Audits a user's prompt history for statistical anomalies and returns
 * an integrity_score (0-100) plus component breakdown.
 *
 * Only the authenticated user may verify their own profile (or an admin
 * using the service role key).
 *
 * Body (optional JSON):
 *   { "user_id": "<uuid>" }   — defaults to the authenticated user
 *
 * Response:
 *   {
 *     integrity_score: number,          // 0-100
 *     certified: boolean,               // score >= 85
 *     components: {
 *       distributionShape: number,
 *       velocity: number,
 *       patternConsistency: number,
 *       tokenEfficiency: number,
 *     },
 *     flags: string[],
 *     prompt_count: number,
 *     analysed_at: string,
 *   }
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { computeIntegrityScore, type PromptRecord } from "@/lib/leaderboard/integrity-verification";

export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 10 });
  if (!success) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  // ---- Auth ----------------------------------------------------------------
  const authHeader = request.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return NextResponse.json(
      { error: "Missing or invalid Authorization header" },
      { status: 401 }
    );
  }

  const accessToken = authHeader.slice(7);

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    }
  );

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser(accessToken);

  if (authError || !user) {
    return NextResponse.json(
      { error: "Invalid or expired token" },
      { status: 401 }
    );
  }

  // ---- Parse body ----------------------------------------------------------
  let targetUserId = user.id;
  try {
    const body = await request.json().catch(() => ({}));
    if (body?.user_id && typeof body.user_id === "string") {
      // Only allow querying another user's data if it's your own ID
      // (admin override would use service role key, not handled here)
      if (body.user_id !== user.id) {
        return NextResponse.json(
          { error: "Forbidden: you may only verify your own profile" },
          { status: 403 }
        );
      }
      targetUserId = body.user_id;
    }
  } catch {
    // body parsing failure — use authenticated user
  }

  // ---- Fetch prompt history ------------------------------------------------
  const supabaseAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: interactions, error: fetchError } = await (supabaseAdmin.from("interactions") as any)
    .select("scored_at, aes_score, token_count, tool")
    .eq("user_id", targetUserId)
    .order("scored_at", { ascending: false })
    .limit(1000);

  if (fetchError) {
    console.error("[verify-profile] Failed to fetch interactions:", fetchError);
    return NextResponse.json({ error: "Failed to fetch prompt history" }, { status: 500 });
  }

  const prompts: PromptRecord[] = ((interactions ?? []) as {
    scored_at: string;
    aes_score: number;
    token_count: number | null;
    tool: string | null;
  }[]).map((row) => ({
    scored_at: row.scored_at,
    aes_score: row.aes_score ?? 0,
    token_count: row.token_count,
    tool: row.tool,
  }));

  // ---- Compute integrity ---------------------------------------------------
  const result = computeIntegrityScore(prompts);

  // ---- Persist to user_integrity_scores ------------------------------------
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: upsertError } = await (supabaseAdmin.from("user_integrity_scores") as any)
    .upsert(
      {
        user_id: targetUserId,
        integrity_score: result.integrity_score,
        certified: result.certified,
        components: result.components,
        flags: result.flags,
        prompt_count: result.prompt_count,
        last_verified_at: result.analysed_at,
      },
      { onConflict: "user_id" }
    );

  if (upsertError) {
    // Non-fatal — log and continue
    console.error("[verify-profile] Failed to persist integrity score:", upsertError);
  }

  return NextResponse.json(result);
}
