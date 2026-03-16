import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { computeWeightedScore, generateHandle } from "@/lib/leaderboard";

/**
 * GET /api/cron/aggregate-leaderboard
 *
 * Called by Vercel Cron every Monday at 00:05 UTC.
 * Computes weekly leaderboard rankings from the previous Mon-Sun period
 * and upserts them into the leaderboard_weeks table.
 */
export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("[aggregate-leaderboard] Missing required env vars");
    return NextResponse.json({ error: "config_error" }, { status: 500 });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);

  try {
    // -----------------------------------------------------------------------
    // 1. Compute period boundaries: last Monday 00:00 UTC to last Sunday 23:59 UTC
    // -----------------------------------------------------------------------
    // When cron runs Monday at 00:05 UTC, "last week" = Mon to Sun 7 days before today's Monday
    const now = new Date();
    const dayOfWeek = now.getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
    // Days since last Monday (0 if today IS Monday)
    const daysSinceMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    // Start of THIS week's Monday (00:00 UTC)
    const thisMonday = new Date(now);
    thisMonday.setUTCDate(now.getUTCDate() - daysSinceMonday);
    thisMonday.setUTCHours(0, 0, 0, 0);
    // Start of LAST week's Monday
    const lastMonday = new Date(thisMonday);
    lastMonday.setUTCDate(thisMonday.getUTCDate() - 7);
    // End of last week = start of this Monday
    const lastSunday = new Date(thisMonday);

    const periodStart = lastMonday.toISOString().split("T")[0];
    // lastSunday points to thisMonday 00:00 UTC (exclusive upper bound).
    // For the inclusive date string we subtract 1 day to get the actual Sunday.
    const lastSundayDate = new Date(lastSunday);
    lastSundayDate.setUTCDate(lastSunday.getUTCDate() - 1);
    const periodEnd = lastSundayDate.toISOString().split("T")[0];

    // -----------------------------------------------------------------------
    // 2. Get all opted-in users
    // -----------------------------------------------------------------------
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: optedInUsers, error: usersError } = await (supabase.from("users") as any)
      .select("id, leaderboard_handle, leaderboard_opt_in")
      .eq("leaderboard_opt_in", true);

    if (usersError) throw usersError;

    const users = (optedInUsers ?? []) as {
      id: string;
      leaderboard_handle: string | null;
      leaderboard_opt_in: boolean;
    }[];

    if (users.length === 0) {
      return NextResponse.json({
        success: true,
        message: "No opted-in users",
        period: { start: periodStart, end: periodEnd },
        usersProcessed: 0,
        usersRanked: 0,
      });
    }

    const userIds = users.map((u) => u.id);

    // -----------------------------------------------------------------------
    // 3. Query daily_metrics for the period
    // -----------------------------------------------------------------------
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: metricsData, error: metricsError } = await (supabase.from("daily_metrics") as any)
      .select("user_id, avg_pes, total_prompts")
      .in("user_id", userIds)
      .gte("date", periodStart)
      .lte("date", periodEnd);

    if (metricsError) throw metricsError;

    const metrics = (metricsData ?? []) as {
      user_id: string;
      avg_pes: number;
      total_prompts: number;
    }[];

    // -----------------------------------------------------------------------
    // 4. Aggregate per user: avg AES + total prompt count
    // -----------------------------------------------------------------------
    const userAgg: Record<string, { totalPes: number; dayCount: number; promptCount: number }> = {};

    for (const row of metrics) {
      if (!userAgg[row.user_id]) {
        userAgg[row.user_id] = { totalPes: 0, dayCount: 0, promptCount: 0 };
      }
      userAgg[row.user_id].totalPes += row.avg_pes;
      userAgg[row.user_id].dayCount += 1;
      userAgg[row.user_id].promptCount += row.total_prompts;
    }

    // -----------------------------------------------------------------------
    // 5. Filter to users with >= 5 prompts, compute weighted scores
    // -----------------------------------------------------------------------
    const MIN_PROMPTS = 5;
    const scored: {
      userId: string;
      avgAes: number;
      promptCount: number;
      weightedScore: number;
    }[] = [];

    for (const [userId, agg] of Object.entries(userAgg)) {
      if (agg.promptCount < MIN_PROMPTS) continue;
      const avgAes = Math.round(agg.totalPes / agg.dayCount);
      const weightedScore = computeWeightedScore(avgAes, agg.promptCount);
      scored.push({ userId, avgAes, promptCount: agg.promptCount, weightedScore });
    }

    // -----------------------------------------------------------------------
    // 6. Generate handles for users who don't have one yet
    // -----------------------------------------------------------------------
    const userHandleMap = new Map(users.map((u) => [u.id, u.leaderboard_handle]));

    for (const entry of scored) {
      if (!userHandleMap.get(entry.userId)) {
        const handle = await generateHandle(entry.userId);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { error: handleError } = await (supabase.from("users") as any)
          .update({ leaderboard_handle: handle })
          .eq("id", entry.userId);
        if (handleError) {
          console.error(`Failed to set handle for ${entry.userId}:`, handleError);
        }
        userHandleMap.set(entry.userId, handle);
      }
    }

    // -----------------------------------------------------------------------
    // 7. Rank by weighted_score descending
    // -----------------------------------------------------------------------
    scored.sort((a, b) => b.weightedScore - a.weightedScore);

    const totalRanked = scored.length;

    // -----------------------------------------------------------------------
    // 8. Build leaderboard rows with rank & percentile, then upsert
    // -----------------------------------------------------------------------
    const rows = scored.map((entry, idx) => {
      const rank = idx + 1;
      // Percentile = % of ranked users who score below this user.
      // Rank 1 of 10 → 90th percentile, rank 10 of 10 → 0th.
      // Sole user gets 100th percentile (top of the board).
      const percentile = totalRanked > 1
        ? Math.round(((totalRanked - rank) / (totalRanked - 1)) * 100)
        : 100;
      return {
        user_id: entry.userId,
        period_start: periodStart,
        period_end: periodEnd,
        rank,
        percentile,
        avg_aes: entry.avgAes,
        prompt_count: entry.promptCount,
        weighted_score: Math.round(entry.weightedScore * 100) / 100,
        handle: userHandleMap.get(entry.userId) ?? "Anonymous",
      };
    });

    if (rows.length > 0) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: upsertError } = await (supabase.from("leaderboard_weeks") as any)
        .upsert(rows, { onConflict: "user_id,period_start" });

      if (upsertError) throw upsertError;
    }

    // -----------------------------------------------------------------------
    // 9. Return summary
    // -----------------------------------------------------------------------
    return NextResponse.json({
      success: true,
      period: { start: periodStart, end: periodEnd },
      usersProcessed: users.length,
      usersRanked: totalRanked,
      topScore: rows[0]?.weighted_score ?? null,
      topAvgAes: rows[0]?.avg_aes ?? null,
    });
  } catch (err) {
    console.error("aggregate-leaderboard failed:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
