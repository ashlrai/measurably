import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import {
  getLeaderboardData,
  getUserLeaderboardEntry,
  getNearbyEntries,
} from "@/lib/supabase/queries";
import { rateLimitDb } from "@/lib/rate-limit-db";
import {
  LEADERBOARD_DIMENSIONS,
  LEADERBOARD_PERIODS,
  momentumScore,
  type LeaderboardDimension,
  type LeaderboardPeriod,
} from "@/lib/leaderboard";

/**
 * GET /api/leaderboard
 *
 * Returns the anonymous leaderboard for the requested period.
 *
 * Query params:
 *   period=current|prev|1d|7d|30d|alltime   (default: current)
 *   dimension=overall|specificity|contextEngineering|...  (default: overall)
 *   scoreMinimum=0-100                        (default: 0 — no floor)
 *   limit=1-500                               (default: 100)
 *
 * CRITICAL: user_id is stripped from all entries before returning.
 */
export async function GET(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 30 });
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

    // ---------- Parse + validate query params ----------
    const url = new URL(request.url);

    // period — accept new extended values; fall back to "current" for unknown
    const rawPeriod = url.searchParams.get("period") ?? "current";
    const period: LeaderboardPeriod = (LEADERBOARD_PERIODS as readonly string[]).includes(rawPeriod)
      ? (rawPeriod as LeaderboardPeriod)
      : "current";

    // dimension — validate against known list; fall back to "overall"
    const rawDimension = url.searchParams.get("dimension") ?? "overall";
    const dimension: LeaderboardDimension = (LEADERBOARD_DIMENSIONS as readonly string[]).includes(rawDimension)
      ? (rawDimension as LeaderboardDimension)
      : "overall";

    // scoreMinimum — clamp to 0-100
    const rawScoreMin = parseInt(url.searchParams.get("scoreMinimum") ?? "0", 10);
    const scoreMinimum = isNaN(rawScoreMin) ? 0 : Math.min(100, Math.max(0, rawScoreMin));

    // limit — clamp to 1-500
    const limit = Math.min(
      Math.max(1, parseInt(url.searchParams.get("limit") ?? "100", 10) || 100),
      500
    );

    // ---------- Fetch data ----------
    const [entries, userEntry, nearby] = await Promise.all([
      getLeaderboardData(supabase, period, limit, {
        dimension: dimension !== "overall" ? dimension : undefined,
        scoreMinimum: scoreMinimum > 0 ? scoreMinimum : undefined,
      }),
      getUserLeaderboardEntry(supabase, user.id, period),
      getNearbyEntries(supabase, user.id, period),
    ]);

    // ---------- Annotate momentum score ----------
    const entriesWithMomentum = entries.map((entry) => {
      const avgAes = (entry.avg_aes ?? entry.avgAes ?? 0) as number;
      const promptCount = (entry.prompt_count ?? entry.promptCount ?? 0) as number;
      const lastActivity = (entry.period_end ?? entry.updated_at ?? null) as string | null;
      const ms = momentumScore(avgAes, promptCount, lastActivity);
      return { ...entry, momentum_score: Math.round(ms * 100) / 100 };
    });

    // ---------- Strip user_id (and internal fields) from all entries ----------
    const stripSensitive = (entry: Record<string, unknown>) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { user_id, _dimensionScore, ...rest } = entry;
      return rest;
    };

    return NextResponse.json({
      entries: entriesWithMomentum.map(stripSensitive),
      userEntry: userEntry ? stripSensitive({ ...userEntry }) : null,
      nearby: nearby.map(stripSensitive),
      meta: {
        period,
        dimension,
        scoreMinimum,
        limit,
      },
    });
  } catch (err) {
    console.error("Leaderboard API error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
