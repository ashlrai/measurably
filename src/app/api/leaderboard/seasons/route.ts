import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import {
  getCurrentSeason,
  getArchivedSeasons,
  buildSeasonSummary,
} from "@/lib/leaderboard/seasons";
import { rateLimitDb } from "@/lib/rate-limit-db";

/**
 * GET /api/leaderboard/seasons
 *
 * Returns the current active season + archived season history for the
 * authenticated user.
 *
 * Response shape:
 * {
 *   current: SeasonSummary | null,   // active season with user's rank/tier
 *   history: SeasonSummary[],        // locked seasons, newest first
 * }
 *
 * Each SeasonSummary includes:
 *   season_id, name, start_date, end_date, status,
 *   user_rank, tier, rewards_earned, next_season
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
      { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
    );

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(accessToken);

    if (authError || !user) {
      return NextResponse.json({ error: "Invalid or expired token" }, { status: 401 });
    }

    // ---------- Query ----------
    // We use the service-role client for season data to avoid RLS complexity
    // on reads, but user identity comes from the anon client above.
    const serviceClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
    );

    const [currentSeason, archived] = await Promise.all([
      getCurrentSeason(serviceClient),
      getArchivedSeasons(serviceClient, 10),
    ]);

    // Build next-season info: if current is active, show its end date as "when next resets"
    // Otherwise look for the most recently archived to infer next start
    const nextSeasonContext = currentSeason ?? null;

    const [currentSummary, historySummaries] = await Promise.all([
      currentSeason
        ? buildSeasonSummary(serviceClient, currentSeason, user.id, nextSeasonContext)
        : Promise.resolve(null),
      Promise.all(
        archived.map((s) =>
          buildSeasonSummary(serviceClient, s, user.id, currentSeason)
        )
      ),
    ]);

    return NextResponse.json({
      current: currentSummary,
      history: historySummaries,
    });
  } catch (err) {
    console.error("[GET /api/leaderboard/seasons] error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
