import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import {
  getLeaderboardData,
  getUserLeaderboardEntry,
  getNearbyEntries,
} from "@/lib/supabase/queries";
import { rateLimit } from "@/lib/rate-limit";

/**
 * GET /api/leaderboard
 *
 * Returns the anonymous leaderboard for the requested period.
 * Query params: period=current|prev, limit=100
 *
 * CRITICAL: user_id is stripped from all entries before returning.
 */
export async function GET(request: NextRequest) {
  const { success } = rateLimit(request, { window: 60, max: 30 });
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

    // ---------- Parse query params ----------
    const url = new URL(request.url);
    const period = url.searchParams.get("period") === "prev" ? "prev" : "current";
    const limit = Math.min(Math.max(1, parseInt(url.searchParams.get("limit") ?? "100", 10) || 100), 500);

    // ---------- Fetch data ----------
    const [entries, userEntry, nearby] = await Promise.all([
      getLeaderboardData(supabase, period, limit),
      getUserLeaderboardEntry(supabase, user.id, period),
      getNearbyEntries(supabase, user.id, period),
    ]);

    // ---------- Strip user_id from all entries ----------
    const stripUserId = (entry: Record<string, unknown>) => {
      const { user_id, ...rest } = entry;
      return rest;
    };

    return NextResponse.json({
      entries: entries.map(stripUserId),
      userEntry: userEntry ? stripUserId(userEntry) : null,
      nearby: nearby.map(stripUserId),
    });
  } catch (err) {
    console.error("Leaderboard API error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Internal server error" },
      { status: 500 }
    );
  }
}
