import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { checkStreakBroken } from "@/lib/leaderboard/streak-engine";

/**
 * POST /api/cron/break-streaks
 *
 * Called by Vercel Cron every night at 00:10 UTC.
 * Scans the streaks table for users whose last_activity_date is more than
 * 1 day in the past and resets their current_streak_days to 0.
 *
 * Authorization: Bearer <CRON_SECRET>
 */
export async function POST(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("[break-streaks] Missing required env vars");
    return NextResponse.json({ error: "config_error" }, { status: 500 });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);

  try {
    const result = await checkStreakBroken(supabase);

    return NextResponse.json({
      success: true,
      brokenStreaks: result.broken,
    });
  } catch (err) {
    console.error("[break-streaks] cron failed:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
