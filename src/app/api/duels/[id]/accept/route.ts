import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { applyEloUpdate } from "@/lib/leaderboard/duel-matchmaking";

function authenticatedClient(accessToken: string) {
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );
}

// ---------------------------------------------------------------------------
// POST /api/duels/[id]/accept — accept or decline a matchmaking duel
// ---------------------------------------------------------------------------

/**
 * Accept or decline a duel created via matchmaking.
 *
 * Body: { action: "accept" | "decline" }
 *
 * "accept" — sets status to "active", records acceptance timestamp
 * "decline" — sets status to "declined", opens challenger to find another opponent
 *
 * After a duel is completed and this endpoint is called with action "complete_elo",
 * it applies Elo rating updates to both players.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { success } = await rateLimitDb(request, { window: 60, max: 20 });
  if (!success) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    const { id: duelId } = await params;

    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Missing or invalid Authorization header" }, { status: 401 });
    }

    const accessToken = authHeader.slice(7);
    const supabase = authenticatedClient(accessToken);

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(accessToken);

    if (authError || !user) {
      return NextResponse.json({ error: "Invalid or expired token" }, { status: 401 });
    }

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const action = body.action as string;
    if (!["accept", "decline", "complete_elo"].includes(action)) {
      return NextResponse.json(
        { error: 'Invalid action. Must be "accept", "decline", or "complete_elo"' },
        { status: 400 }
      );
    }

    // Fetch the duel
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: duel, error: fetchError } = await (supabase.from("duels") as any)
      .select("*")
      .eq("id", duelId)
      .single();

    if (fetchError || !duel) {
      return NextResponse.json({ error: "Duel not found" }, { status: 404 });
    }

    const d = duel as Record<string, unknown>;

    // -----------------------------------------------------------------------
    // accept
    // -----------------------------------------------------------------------
    if (action === "accept") {
      // Must be the opponent
      if (d.opponent_id !== user.id) {
        return NextResponse.json({ error: "Only the invited opponent can accept this duel" }, { status: 403 });
      }

      if (d.status !== "pending") {
        return NextResponse.json({ error: "Duel is not in a pending state" }, { status: 400 });
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: updated, error: updateError } = await (supabase.from("duels") as any)
        .update({
          status: "active",
          accepted_at: new Date().toISOString(),
        })
        .eq("id", duelId)
        .select("*")
        .single();

      if (updateError) {
        return NextResponse.json({ error: "Failed to accept duel" }, { status: 500 });
      }

      return NextResponse.json({ duel: updated, message: "Duel accepted" });
    }

    // -----------------------------------------------------------------------
    // decline
    // -----------------------------------------------------------------------
    if (action === "decline") {
      if (d.opponent_id !== user.id && d.challenger_id !== user.id) {
        return NextResponse.json({ error: "You are not a participant in this duel" }, { status: 403 });
      }

      if (!["pending", "active"].includes(d.status as string)) {
        return NextResponse.json({ error: "Duel cannot be declined in its current state" }, { status: 400 });
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: updated, error: updateError } = await (supabase.from("duels") as any)
        .update({
          status: "declined",
          declined_at: new Date().toISOString(),
          declined_by: user.id,
        })
        .eq("id", duelId)
        .select("*")
        .single();

      if (updateError) {
        return NextResponse.json({ error: "Failed to decline duel" }, { status: 500 });
      }

      return NextResponse.json({ duel: updated, message: "Duel declined" });
    }

    // -----------------------------------------------------------------------
    // complete_elo — apply Elo rating update after duel completion
    // -----------------------------------------------------------------------
    if (action === "complete_elo") {
      // Check participation first (challenger always set; opponent may be null for unmatched duels)
      const isParticipant = d.challenger_id === user.id || (d.opponent_id && d.opponent_id === user.id);
      if (!isParticipant) {
        return NextResponse.json({ error: "You are not a participant in this duel" }, { status: 403 });
      }

      if (d.status !== "completed") {
        return NextResponse.json({ error: "Duel must be completed before applying Elo updates" }, { status: 400 });
      }

      // Check if Elo already applied (idempotent)
      if (d.elo_change_challenger !== null && d.elo_change_challenger !== undefined) {
        return NextResponse.json({
          message: "Elo already applied",
          elo_change_challenger: d.elo_change_challenger,
          elo_change_opponent: d.elo_change_opponent,
        });
      }

      if (!d.opponent_id) {
        return NextResponse.json({ error: "Duel has no opponent; cannot apply Elo" }, { status: 400 });
      }

      const { deltaChallenger, deltaOpponent } = await applyEloUpdate(supabase, {
        duel_id: duelId,
        winner_id: (d.winner_id as string) ?? null,
        challenger_id: d.challenger_id as string,
        opponent_id: d.opponent_id as string,
        challenger_score: (d.challenger_score as number) ?? 0,
        opponent_score: (d.opponent_score as number) ?? 0,
        completed_at: (d.ends_at as string) ?? new Date().toISOString(),
      });

      return NextResponse.json({
        message: "Elo ratings updated",
        elo_change_challenger: deltaChallenger,
        elo_change_opponent: deltaOpponent,
      });
    }

    return NextResponse.json({ error: "Unhandled action" }, { status: 400 });
  } catch (err) {
    console.error("Duel accept API error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
