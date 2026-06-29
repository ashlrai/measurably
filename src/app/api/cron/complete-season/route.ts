import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { completeSeason, getCurrentSeason } from "@/lib/leaderboard/seasons";

/**
 * POST /api/cron/complete-season
 *
 * Called by Vercel Cron on a weekly or monthly schedule (configurable via
 * vercel.json). Completes the current active season:
 *
 *   1. Locks the current season
 *   2. Snapshots final ranks + tiers from leaderboard_weeks
 *   3. Awards badges/XP to top 1%, 5%, 10%, 25%
 *   4. Creates the next season
 *
 * Authentication: requires CRON_SECRET via Authorization: Bearer header.
 *
 * Optional body JSON:
 *   { "season_id": "<uuid>", "cadence": "weekly"|"monthly", "create_next": true }
 *   If season_id is omitted the current active season is used.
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
    console.error("[complete-season] Missing required env vars");
    return NextResponse.json({ error: "config_error" }, { status: 500 });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);

  try {
    // Parse optional body params
    let body: { season_id?: string; cadence?: "weekly" | "monthly"; create_next?: boolean } = {};
    try {
      body = await request.json();
    } catch {
      // empty body is fine
    }

    const cadence = body.cadence ?? "monthly";
    const createNext = body.create_next !== false; // default true

    // Resolve season ID
    let seasonId = body.season_id;
    if (!seasonId) {
      const current = await getCurrentSeason(supabase);
      if (!current) {
        return NextResponse.json(
          { error: "No active season found. Create one first." },
          { status: 404 }
        );
      }
      seasonId = current.id;
    }

    const result = await completeSeason(supabase, seasonId, { createNext, cadence });

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (err) {
    console.error("[complete-season] error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

/**
 * GET variant — also callable by Vercel Cron (cron jobs hit GET by default).
 * Delegates to the POST handler after injecting an empty body.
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
    console.error("[complete-season] Missing required env vars");
    return NextResponse.json({ error: "config_error" }, { status: 500 });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);

  try {
    const current = await getCurrentSeason(supabase);
    if (!current) {
      return NextResponse.json(
        { error: "No active season found." },
        { status: 404 }
      );
    }

    const result = await completeSeason(supabase, current.id, {
      createNext: true,
      cadence: "monthly",
    });

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    console.error("[complete-season] GET error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
