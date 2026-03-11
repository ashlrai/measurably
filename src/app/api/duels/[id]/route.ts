import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { rateLimitDb } from "@/lib/rate-limit-db";

function authenticatedClient(accessToken: string) {
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );
}

// ---------------------------------------------------------------------------
// POST /api/duels/[id] — join, score, or complete a duel
// ---------------------------------------------------------------------------

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { success } = await rateLimitDb(request, { window: 60, max: 30 });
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
    if (!["join", "score", "complete"].includes(action)) {
      return NextResponse.json({ error: 'Invalid action. Must be "join", "score", or "complete"' }, { status: 400 });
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

    // -----------------------------------------------------------------------
    // ACTION: join
    // -----------------------------------------------------------------------
    if (action === "join") {
      const inviteCode = body.invite_code as string;
      if (!inviteCode) {
        return NextResponse.json({ error: "invite_code is required" }, { status: 400 });
      }

      if (duel.invite_code !== inviteCode) {
        return NextResponse.json({ error: "Invalid invite code" }, { status: 403 });
      }

      if (duel.challenger_id === user.id) {
        return NextResponse.json({ error: "You cannot join your own duel" }, { status: 400 });
      }

      if (duel.status !== "pending") {
        return NextResponse.json({ error: "This duel is no longer accepting challengers" }, { status: 400 });
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: updated, error: updateError } = await (supabase.from("duels") as any)
        .update({
          opponent_id: user.id,
          status: "active",
        })
        .eq("id", duelId)
        .select("*")
        .single();

      if (updateError) {
        console.error("Duel join error:", updateError);
        return NextResponse.json({ error: "Failed to join duel" }, { status: 500 });
      }

      return NextResponse.json({ duel: updated });
    }

    // -----------------------------------------------------------------------
    // ACTION: score
    // -----------------------------------------------------------------------
    if (action === "score") {
      if (duel.status !== "active") {
        return NextResponse.json({ error: "Duel is not active" }, { status: 400 });
      }

      // Check if duel period has ended
      if (new Date(duel.ends_at).getTime() < Date.now()) {
        return NextResponse.json({ error: "Duel period has ended. Complete the duel first." }, { status: 400 });
      }

      const score = body.score as number;
      if (typeof score !== "number" || score < 0 || score > 100) {
        return NextResponse.json({ error: "Score must be a number between 0 and 100" }, { status: 400 });
      }

      const isChallenger = duel.challenger_id === user.id;
      const isOpponent = duel.opponent_id === user.id;

      if (!isChallenger && !isOpponent) {
        return NextResponse.json({ error: "You are not a participant in this duel" }, { status: 403 });
      }

      // Compute running average: newAvg = ((oldAvg * count) + newScore) / (count + 1)
      const scoreField = isChallenger ? "challenger_score" : "opponent_score";
      const promptField = isChallenger ? "challenger_prompts" : "opponent_prompts";
      const currentScore = (duel[scoreField] as number) ?? 0;
      const currentPrompts = (duel[promptField] as number) ?? 0;
      const newPrompts = currentPrompts + 1;
      const newAvg = Math.round(((currentScore * currentPrompts) + score) / newPrompts);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: updated, error: updateError } = await (supabase.from("duels") as any)
        .update({
          [scoreField]: newAvg,
          [promptField]: newPrompts,
        })
        .eq("id", duelId)
        .select("*")
        .single();

      if (updateError) {
        console.error("Duel score error:", updateError);
        return NextResponse.json({ error: "Failed to update score" }, { status: 500 });
      }

      return NextResponse.json({ duel: updated });
    }

    // -----------------------------------------------------------------------
    // ACTION: complete
    // -----------------------------------------------------------------------
    if (action === "complete") {
      if (user.id !== duel.challenger_id && user.id !== duel.opponent_id) {
        return NextResponse.json({ error: "You are not a participant in this duel" }, { status: 403 });
      }

      if (duel.status === "completed") {
        return NextResponse.json({ duel });
      }

      if (duel.status !== "active") {
        return NextResponse.json({ error: "Only active duels can be completed" }, { status: 400 });
      }

      // Only allow completion after the duel period ends
      if (new Date(duel.ends_at).getTime() > Date.now()) {
        return NextResponse.json({ error: "Duel period has not ended yet" }, { status: 400 });
      }

      // Determine winner
      let winnerId: string | null = null;
      const cScore = (duel.challenger_score as number) ?? 0;
      const oScore = (duel.opponent_score as number) ?? 0;

      if (cScore > oScore) winnerId = duel.challenger_id;
      else if (oScore > cScore) winnerId = duel.opponent_id;
      // null = tie

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: updated, error: updateError } = await (supabase.from("duels") as any)
        .update({
          status: "completed",
          winner_id: winnerId,
        })
        .eq("id", duelId)
        .select("*")
        .single();

      if (updateError) {
        console.error("Duel complete error:", updateError);
        return NextResponse.json({ error: "Failed to complete duel" }, { status: 500 });
      }

      return NextResponse.json({ duel: updated });
    }

    return NextResponse.json({ error: "Unhandled action" }, { status: 400 });
  } catch (err) {
    console.error("Duels [id] API error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
