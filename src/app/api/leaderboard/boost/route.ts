import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { giveBoost } from "@/lib/supabase/queries";
import { rateLimit } from "@/lib/rate-limit";

/**
 * POST /api/leaderboard/boost
 *
 * Give a boost (kudos) to a leaderboard entry.
 * Body: { leaderboardWeekId: string }
 */
export async function POST(request: NextRequest) {
  const { success } = rateLimit(request, { window: 60, max: 10 });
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
    if (err instanceof Error && err.message.includes("duplicate")) {
      return NextResponse.json(
        { error: "You have already boosted this entry" },
        { status: 409 }
      );
    }
    console.error("Boost API error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Internal server error" },
      { status: 500 }
    );
  }
}
