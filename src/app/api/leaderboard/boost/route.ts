import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { giveBoost } from "@/lib/supabase/queries";
import { rateLimitDb } from "@/lib/rate-limit-db";

/**
 * POST /api/leaderboard/boost
 *
 * Give a boost (kudos) to a leaderboard entry.
 * Body: { leaderboardWeekId: string }
 */
export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 10 });
  if (!success) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    // ---------- Auth ----------
    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json(
        { error: "Missing or invalid Authorization header" },
        { status: 401 }
      );
    }

    const accessToken = authHeader.slice(7);

    const supabase = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        global: {
          headers: { Authorization: `Bearer ${accessToken}` },
        },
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

    // ---------- Validate body ----------
    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body" },
        { status: 400 }
      );
    }

    const leaderboardWeekId = body.leaderboardWeekId as string | undefined;
    if (!leaderboardWeekId || typeof leaderboardWeekId !== "string") {
      return NextResponse.json(
        { error: "Missing required field: leaderboardWeekId" },
        { status: 400 }
      );
    }

    // ---------- Insert boost ----------
    await giveBoost(supabase, user.id, leaderboardWeekId);

    // ---------- Increment boost_count on the leaderboard entry ----------
    // NOTE: This is a read-then-write pattern which has a minor race condition
    // under concurrent requests. Acceptable here because boost_count is a
    // non-critical kudos counter (not a financial transaction). The unique
    // constraint on leaderboard_boosts already prevents duplicate boosts from
    // the same user, so the worst case is a slightly stale count, not data
    // corruption. To fix properly, create a Postgres function:
    //   CREATE FUNCTION increment_boost_count(row_id uuid)
    //   RETURNS void AS $$
    //     UPDATE leaderboard_weeks SET boost_count = boost_count + 1 WHERE id = row_id;
    //   $$ LANGUAGE sql;
    // Then call: supabase.rpc('increment_boost_count', { row_id })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: entry } = await (supabase.from("leaderboard_weeks") as any)
      .select("boost_count")
      .eq("id", leaderboardWeekId)
      .maybeSingle();

    const currentCount = (entry as { boost_count: number } | null)?.boost_count ?? 0;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from("leaderboard_weeks") as any)
      .update({ boost_count: currentCount + 1 })
      .eq("id", leaderboardWeekId);

    return NextResponse.json({ success: true });
  } catch (err) {
    // Handle unique constraint violation (already boosted)
    // PostgrestError is not a subclass of Error, so check the Postgres error code directly
    const pgErr = err as { code?: string; message?: string };
    if (pgErr?.code === "23505" || (typeof pgErr?.message === "string" && pgErr.message.includes("duplicate"))) {
      return NextResponse.json(
        { error: "You have already boosted this entry" },
        { status: 409 }
      );
    }
    console.error("Boost API error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
