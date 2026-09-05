import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { rateLimitDb } from "@/lib/rate-limit-db";
import {
  DIVISIONS,
  DIVISION_METADATA,
  assignDivisions,
  computeDivisionBoundaries,
  type Division,
  type UserDivisionEntry,
} from "@/lib/leaderboard/divisions";
import {
  LEADERBOARD_PERIODS,
  momentumScore,
  type LeaderboardPeriod,
} from "@/lib/leaderboard";
import { computeSkillLevelWeight } from "@/lib/gamification/skill-progression";
import {
  hydrateWeeklyStreakSnapshots,
  isMissingWeeklyStreakColumn,
} from "@/lib/leaderboard/streak-snapshots";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getWeekBounds(period: "current" | "prev"): { start: string; end: string } {
  const now = new Date();
  const dayOfWeek = now.getUTCDay();
  const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const monday = new Date(now);
  monday.setUTCDate(now.getUTCDate() + mondayOffset);
  monday.setUTCHours(0, 0, 0, 0);
  if (period === "prev") monday.setUTCDate(monday.getUTCDate() - 7);
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  return {
    start: monday.toISOString().split("T")[0],
    end: sunday.toISOString().split("T")[0],
  };
}

function periodDateBound(period: LeaderboardPeriod): string | null {
  const now = new Date();
  switch (period) {
    case "1d": { const d = new Date(now); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().split("T")[0]; }
    case "7d": { const d = new Date(now); d.setUTCDate(d.getUTCDate() - 7); return d.toISOString().split("T")[0]; }
    case "30d": { const d = new Date(now); d.setUTCDate(d.getUTCDate() - 30); return d.toISOString().split("T")[0]; }
    case "alltime": return "1970-01-01";
    default: return null;
  }
}

// ---------------------------------------------------------------------------
// POST /api/leaderboard/divisions
//
// Compute or refresh division boundaries for the current score distribution
// and return division leaderboards. Optionally scoped to a single division.
//
// Body (JSON, all optional):
//   period   — same as GET /api/leaderboard (default: "current")
//   division — filter to a specific division (default: all)
//   limit    — per-division limit 1-500 (default: 100)
//   season_id — UUID of current season (optional, stored in boundaries record)
//
// Returns:
//   boundaries — computed score bands for each division
//   divisions  — map of division → ranked entries (filtered if ?division=X)
//   meta       — { period, total_users, computed_at }
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 20 });
  if (!success) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    // --- Auth ---
    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Missing or invalid Authorization header" }, { status: 401 });
    }
    const accessToken = authHeader.slice(7);

    const supabase = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
    );

    const { data: { user }, error: authError } = await supabase.auth.getUser(accessToken);
    if (authError || !user) {
      return NextResponse.json({ error: "Invalid or expired token" }, { status: 401 });
    }

    // --- Parse body ---
    let body: Record<string, unknown> = {};
    try { body = await request.json(); } catch { /* empty body is fine */ }

    const rawPeriod = (body.period as string) ?? "current";
    const period: LeaderboardPeriod = (LEADERBOARD_PERIODS as readonly string[]).includes(rawPeriod)
      ? (rawPeriod as LeaderboardPeriod)
      : "current";

    const rawDivision = body.division as string | undefined;
    const divisionFilter: Division | null =
      rawDivision && (DIVISIONS as readonly string[]).includes(rawDivision)
        ? (rawDivision as Division)
        : null;

    const rawLimit = parseInt(String(body.limit ?? "100"), 10);
    const limit = isNaN(rawLimit) ? 100 : Math.min(500, Math.max(1, rawLimit));

    const seasonId = (body.season_id as string) ?? null;

    const dateBound = periodDateBound(period);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const withPeriodFilter = (query: any) => dateBound !== null
      ? query.gte("period_start", dateBound)
      : query.eq("period_start", getWeekBounds(period as "current" | "prev").start);

    // --- Fetch leaderboard_weeks rows ---
    let { data: rawRows, error: fetchErr } = await withPeriodFilter(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase.from("leaderboard_weeks") as any)
        .select("user_id, handle, avg_aes, prompt_count, weighted_score, period_end, current_streak_days, dimension_snapshot")
    );

    if (fetchErr && isMissingWeeklyStreakColumn(fetchErr)) {
      const fallback = await withPeriodFilter(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase.from("leaderboard_weeks") as any)
          .select("user_id, handle, avg_aes, prompt_count, weighted_score, period_end, dimension_snapshot")
      );
      if (fallback.error) throw fallback.error;

      const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!serviceRoleKey) throw new Error("streak_fallback_config_error");
      const streakClient = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        serviceRoleKey,
        { auth: { persistSession: false, autoRefreshToken: false } }
      );
      rawRows = await hydrateWeeklyStreakSnapshots(
        streakClient,
        (fallback.data ?? []) as Array<{ user_id: string; period_end: string | null }>
      );
      fetchErr = null;
    }

    if (fetchErr) throw fetchErr;

    const rows = (rawRows ?? []) as Array<{
      user_id: string;
      handle: string | null;
      avg_aes: number;
      prompt_count: number;
      weighted_score: number;
      period_end: string | null;
      current_streak_days: number;
      dimension_snapshot: Record<string, number> | null;
    }>;

    if (rows.length === 0) {
      return NextResponse.json({
        boundaries: null,
        divisions: {},
        meta: { period, total_users: 0, computed_at: new Date().toISOString() },
      });
    }

    // --- Annotate momentum + skill level authority weight ---
    const enriched = rows.map((row) => {
      const ms = momentumScore(
        row.avg_aes ?? 0,
        row.prompt_count ?? 0,
        row.period_end,
        row.current_streak_days ?? 0
      );
      // Apply an additive skill-level weight (0–25) derived from the user's
      // per-dimension levels. This lifts skilled prompters within a division
      // band so that division + skill = rank authority.
      const dimensionSnapshot = (row.dimension_snapshot ?? {}) as Record<string, number>;
      const skillWeight = computeSkillLevelWeight(dimensionSnapshot);
      const baseScore = row.weighted_score ?? 0;
      return {
        user_id: row.user_id,
        handle: row.handle ?? "Anonymous",
        raw_score: Math.round((baseScore + skillWeight) * 1000) / 1000,
        avg_aes: row.avg_aes ?? 0,
        prompt_count: row.prompt_count ?? 0,
        momentum_score: Math.round(ms * 100) / 100,
      };
    });

    // --- Compute boundaries ---
    const scores = enriched.map((e) => e.raw_score);
    const boundaries = computeDivisionBoundaries(scores);

    // --- Assign divisions ---
    const allEntries = assignDivisions(enriched);

    // --- Fetch division transition counts from history table ---
    // Best-effort — if table doesn't exist yet, skip gracefully
    const transitionCountMap = new Map<string, number>();
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: histRows } = await (supabase.from("user_division_history") as any)
        .select("user_id")
        .not("promoted_at", "is", null)
        .not("demoted_at", "is", null);

      if (histRows) {
        for (const r of histRows as { user_id: string }[]) {
          transitionCountMap.set(r.user_id, (transitionCountMap.get(r.user_id) ?? 0) + 1);
        }
      }
    } catch { /* table may not exist yet */ }

    // --- Build division-grouped response ---
    const divisionMap: Record<string, UserDivisionEntry[]> = {};

    for (const div of DIVISIONS) {
      if (divisionFilter && div !== divisionFilter) continue;
      const group = allEntries
        .filter((e) => e.division === div)
        .slice(0, limit)
        .map((e) => ({
          ...e,
          division_transitions: transitionCountMap.get(e.user_id) ?? 0,
          division_badge: DIVISION_METADATA[div].badge,
          division_label: DIVISION_METADATA[div].label,
          division_color: DIVISION_METADATA[div].color,
          // Strip user_id from public response
          user_id: undefined,
        }));
      divisionMap[div] = group as unknown as UserDivisionEntry[];
    }

    // --- Persist boundaries snapshot (best-effort, non-blocking) ---
    const computedAt = new Date().toISOString();
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from("leaderboard_divisions") as any)
        .insert({
          season_id: seasonId,
          computed_at: computedAt,
          total_users: rows.length,
          boundaries,
        });
    } catch { /* table may not exist yet — migration handles it */ }

    return NextResponse.json({
      boundaries,
      divisions: divisionMap,
      meta: {
        period,
        total_users: rows.length,
        computed_at: computedAt,
        season_id: seasonId,
        division_filter: divisionFilter ?? null,
        limit,
      },
    });
  } catch (err) {
    console.error("[POST /api/leaderboard/divisions] error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// GET /api/leaderboard/divisions
//
// Convenience GET wrapper — mirrors the POST body params as query params:
//   period, division, limit, season_id
//
// Returns the same shape as POST.
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 30 });
  if (!success) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    // --- Auth ---
    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Missing or invalid Authorization header" }, { status: 401 });
    }
    const accessToken = authHeader.slice(7);

    const supabase = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
    );

    const { data: { user }, error: authError } = await supabase.auth.getUser(accessToken);
    if (authError || !user) {
      return NextResponse.json({ error: "Invalid or expired token" }, { status: 401 });
    }

    // Delegate to POST handler by forwarding as a synthesised body
    const url = new URL(request.url);
    const syntheticBody = {
      period: url.searchParams.get("period") ?? "current",
      division: url.searchParams.get("division") ?? undefined,
      limit: url.searchParams.get("limit") ?? "100",
      season_id: url.searchParams.get("season_id") ?? undefined,
    };

    // Build a new request with JSON body
    const syntheticReq = new NextRequest(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(syntheticBody),
    });

    return POST(syntheticReq);
  } catch (err) {
    console.error("[GET /api/leaderboard/divisions] error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
