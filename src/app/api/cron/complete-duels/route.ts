import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export async function GET(request: NextRequest) {
  try {
    // Verify cron secret
    const cronSecret = process.env.CRON_SECRET;
    const authHeader = request.headers.get("authorization");
    if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceRoleKey) {
      console.error("[complete-duels] Missing required env vars");
      return NextResponse.json({ error: "config_error" }, { status: 500 });
    }
    const supabase = createClient(supabaseUrl, serviceRoleKey);

    // Find expired duels that are still active
    const now = new Date().toISOString();
    const { data: expiredDuels, error } = await (supabase.from("duels") as any)
      .select("*")
      .eq("status", "active")
      .lt("expires_at", now);

    if (error) throw error;

    let completed = 0;
    for (const duel of (expiredDuels ?? []) as Record<string, any>[]) {
      // Compute scores from real interactions during duel period
      const challengerScore = await computeDuelScore(supabase, duel.challenger_id, duel.dimension, duel.created_at, duel.expires_at);
      const opponentScore = duel.opponent_id
        ? await computeDuelScore(supabase, duel.opponent_id, duel.dimension, duel.created_at, duel.expires_at)
        : 0;

      const winnerId = challengerScore > opponentScore
        ? duel.challenger_id
        : opponentScore > challengerScore
        ? duel.opponent_id
        : null; // tie

      await (supabase.from("duels") as any)
        .update({
          status: "completed",
          challenger_score: challengerScore,
          opponent_score: opponentScore,
          winner_id: winnerId,
        })
        .eq("id", duel.id);

      completed++;
    }

    return NextResponse.json({ completed });
  } catch (err) {
    console.error("Complete duels cron error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

async function computeDuelScore(
  supabase: any,
  userId: string,
  dimension: string,
  startDate: string,
  endDate: string
): Promise<number> {
  const { data } = await supabase
    .from("interactions")
    .select("dimensions_json")
    .eq("user_id", userId)
    .gte("timestamp", startDate)
    .lte("timestamp", endDate);

  const interactions = (data ?? []) as { dimensions_json: Record<string, number> | null }[];
  if (interactions.length === 0) return 0;

  const scores = interactions
    .map((i) => i.dimensions_json?.[dimension] ?? 0)
    .filter((s) => s > 0);

  if (scores.length === 0) return 0;
  return Math.round(scores.reduce((sum, s) => sum + s, 0) / scores.length);
}
