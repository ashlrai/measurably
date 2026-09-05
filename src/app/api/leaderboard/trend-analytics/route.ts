/**
 * POST /api/leaderboard/trend-analytics
 *
 * Returns a comprehensive trend analytics report for the authenticated user:
 *   - Current division + percentile rank within that division
 *   - Historical tier progression across season boundaries
 *   - 30/60/90-day momentum score (composite of engagement, volatility, consistency)
 *   - Predicted next tier with confidence % and estimated days to reach it
 *   - Dimension-specific trends (improving vs regressing, ranked by recent delta)
 *   - Peer cohort rank within the user's top-3 most-competitive dimensions
 *
 * Body (JSON):
 *   user_id       — resolved from auth (ignored if provided, always uses authed user)
 *   lookback_days — int 1-365, default 90
 *   granularity   — "daily" | "weekly" | "season", default "weekly"
 *
 * Response:
 * {
 *   currentDivision: Division,
 *   percentileInDivision: number,       // 0-100, user's rank within their division
 *   trendHistory: Array<{
 *     season: string, division: Division, percentile: number, avgAes: number
 *   }>,
 *   momentumScore: number,              // 0-100
 *   predictedNextDivision: Division,
 *   daysToNextDivision: number,         // ±30 error band; -1 if no promotion path
 *   predictionConfidencePct: number,    // 0-100
 *   dimensionTrends: Array<{
 *     dimension: string, recent30dDelta: number, velocity: number,
 *     direction: "improving"|"regressing"|"stable"
 *   }>,
 *   peerCohortRank: Array<{
 *     dimension: string, rank: number, cohortSize: number, percentile: number
 *   }>,
 *   meta: { lookback_days, granularity, computed_at }
 * }
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { rateLimitDb } from "@/lib/rate-limit-db";
import {
  assignDivision,
  DIVISIONS,
  computeDivisionBoundaries,
  type Division,
} from "@/lib/leaderboard/divisions";
import {
  computeMomentumScore,
  computeDimensionTrends,
  computePercentileVelocity,
  forecastNextDivision,
  computePeerCohortRank,
  linearRegressionForecast,
} from "@/lib/leaderboard/forecast-engine";
import { DIMENSION_KEYS } from "@/lib/leaderboard/composite-ranking";
import {
  hydrateWeeklyStreakSnapshots,
  isMissingWeeklyStreakColumn,
} from "@/lib/leaderboard/streak-snapshots";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const RATE_LIMIT = { window: 60, max: 20 };
const DEFAULT_LOOKBACK = 90;
const MAX_LOOKBACK = 365;
const VALID_GRANULARITIES = ["daily", "weekly", "season"] as const;
type Granularity = typeof VALID_GRANULARITIES[number];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function dateOffsetISO(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().split("T")[0];
}

function isValidGranularity(v: unknown): v is Granularity {
  return typeof v === "string" && (VALID_GRANULARITIES as readonly string[]).includes(v);
}

// ---------------------------------------------------------------------------
// POST handler
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  // --- Rate limit ---
  const { success: rlOk } = await rateLimitDb(request, RATE_LIMIT);
  if (!rlOk) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  // --- Auth ---
  const authHeader = request.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return NextResponse.json(
      { error: "Missing or invalid Authorization header" },
      { status: 401 },
    );
  }
  const accessToken = authHeader.slice(7);

  const supabase = createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } },
  );

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser(accessToken);

  if (authError || !user) {
    return NextResponse.json({ error: "Invalid or expired token" }, { status: 401 });
  }

  // --- Parse body ---
  let body: Record<string, unknown> = {};
  try {
    body = await request.json();
  } catch {
    /* empty body — use defaults */
  }

  const rawLookback = parseInt(String(body.lookback_days ?? DEFAULT_LOOKBACK), 10);
  const lookbackDays = isNaN(rawLookback)
    ? DEFAULT_LOOKBACK
    : Math.min(MAX_LOOKBACK, Math.max(1, rawLookback));

  const granularity: Granularity = isValidGranularity(body.granularity)
    ? body.granularity
    : "weekly";

  const lookbackStart = dateOffsetISO(lookbackDays);

  try {
    // -----------------------------------------------------------------------
    // 1. Fetch user's leaderboard_weeks rows within the lookback window
    // -----------------------------------------------------------------------
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let { data: weekRows, error: weekErr } = await (supabase.from("leaderboard_weeks") as any)
      .select(
        "user_id, avg_aes, weighted_score, prompt_count, period_start, period_end, " +
        "current_streak_days, dimension_snapshot",
      )
      .eq("user_id", user.id)
      .gte("period_start", lookbackStart)
      .order("period_start", { ascending: true });

    if (weekErr && isMissingWeeklyStreakColumn(weekErr)) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const fallback = await (supabase.from("leaderboard_weeks") as any)
        .select(
          "user_id, avg_aes, weighted_score, prompt_count, period_start, period_end, dimension_snapshot"
        )
        .eq("user_id", user.id)
        .gte("period_start", lookbackStart)
        .order("period_start", { ascending: true });
      if (fallback.error) throw fallback.error;

      const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!serviceRoleKey) throw new Error("streak_fallback_config_error");
      const streakClient = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        serviceRoleKey,
        { auth: { persistSession: false, autoRefreshToken: false } }
      );
      weekRows = await hydrateWeeklyStreakSnapshots(
        streakClient,
        (fallback.data ?? []) as Array<{ user_id: string; period_end: string | null }>
      );
      weekErr = null;
    }

    if (weekErr) throw weekErr;

    type WeekRow = {
      user_id: string;
      avg_aes: number;
      weighted_score: number;
      prompt_count: number;
      period_start: string;
      period_end: string | null;
      current_streak_days: number;
      dimension_snapshot: Record<string, number> | null;
    };
    const rows: WeekRow[] = (weekRows ?? []) as WeekRow[];

    // -----------------------------------------------------------------------
    // 2. Fetch ALL leaderboard_weeks for current week (for cohort percentile)
    // -----------------------------------------------------------------------
    const currentWeekStart = dateOffsetISO(7);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: cohortRows } = await (supabase.from("leaderboard_weeks") as any)
      .select("user_id, weighted_score, dimension_snapshot")
      .gte("period_start", currentWeekStart);

    type CohortRow = {
      user_id: string;
      weighted_score: number;
      dimension_snapshot: Record<string, number> | null;
    };
    const allCohortRows: CohortRow[] = (cohortRows ?? []) as CohortRow[];

    // -----------------------------------------------------------------------
    // 3. Compute current division + percentile
    // -----------------------------------------------------------------------
    const allScores = allCohortRows.map((r) => r.weighted_score ?? 0);
    const userCurrentScore = rows.length > 0
      ? rows[rows.length - 1].weighted_score ?? 0
      : 0;

    let currentDivision: Division = "bronze";
    let globalPercentile = 0;
    let percentileInDivision = 0;

    if (allScores.length > 1) {
      const below = allScores.filter((s) => s < userCurrentScore).length;
      globalPercentile = Math.round((below / (allScores.length - 1)) * 100);
      currentDivision = assignDivision(globalPercentile);

      // Percentile within division
      const boundaries = computeDivisionBoundaries(allScores);
      const divBounds = boundaries[currentDivision];
      if (divBounds.max_score > divBounds.min_score) {
        percentileInDivision = Math.round(
          Math.min(
            100,
            Math.max(
              0,
              ((userCurrentScore - divBounds.min_score) /
                (divBounds.max_score - divBounds.min_score)) *
                100,
            ),
          ),
        );
      } else {
        percentileInDivision = 100;
      }
    } else if (allScores.length === 1) {
      globalPercentile = 100;
      currentDivision = "diamond";
      percentileInDivision = 100;
    }

    // -----------------------------------------------------------------------
    // 4. Historical tier progression from season_ranks
    // -----------------------------------------------------------------------
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: seasonRankRows } = await (supabase.from("season_ranks") as any)
      .select("season_id, percentile, avg_aes")
      .eq("user_id", user.id)
      .order("snapshotted_at", { ascending: true });

    type SeasonRankRow = {
      season_id: string;
      percentile: number;
      avg_aes: number;
    };
    const seasonRanks: SeasonRankRow[] = (seasonRankRows ?? []) as SeasonRankRow[];

    // Fetch season names for enrichment (best-effort)
    const seasonNameMap = new Map<string, string>();
    if (seasonRanks.length > 0) {
      const seasonIds = seasonRanks.map((r) => r.season_id);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: seasonData } = await (supabase.from("leaderboard_seasons") as any)
        .select("id, name")
        .in("id", seasonIds);
      if (seasonData) {
        for (const s of seasonData as { id: string; name: string }[]) {
          seasonNameMap.set(s.id, s.name);
        }
      }
    }

    const trendHistory = seasonRanks.map((r) => ({
      season: seasonNameMap.get(r.season_id) ?? r.season_id,
      division: assignDivision(r.percentile ?? 0),
      percentile: r.percentile ?? 0,
      avgAes: Math.round((r.avg_aes ?? 0) * 100) / 100,
    }));

    // -----------------------------------------------------------------------
    // 5. Momentum score from lookback window rows
    // -----------------------------------------------------------------------
    const lookbackScores = rows.map((r) => r.avg_aes ?? 0);
    const activeDays = rows.reduce((s, r) => s + (r.prompt_count ?? 0 > 0 ? 1 : 0), 0);

    // Adjust denominator based on granularity
    const granularityDivisor = granularity === "daily" ? 1 : granularity === "weekly" ? 7 : 30;
    const effectiveDays = Math.max(1, lookbackDays / granularityDivisor) * granularityDivisor;

    const momentumComponents = computeMomentumScore(
      lookbackScores,
      activeDays,
      effectiveDays,
    );
    const momentumScore = momentumComponents.momentum;

    // -----------------------------------------------------------------------
    // 6. Predict next division
    // -----------------------------------------------------------------------
    // Build percentile snapshots from week rows for velocity calc
    const allWeekScoresForPercentile = allCohortRows.map((r) => r.weighted_score ?? 0);

    const percentileSnapshots = rows.map((r) => {
      const rowScore = r.weighted_score ?? 0;
      const n = allWeekScoresForPercentile.length;
      const below = n > 1
        ? allWeekScoresForPercentile.filter((s) => s < rowScore).length
        : 0;
      const pct = n > 1 ? Math.round((below / (n - 1)) * 100) : 100;
      return { date: r.period_start, percentile: pct };
    });

    // Fall back to season-based snapshots if fewer than 2 week rows
    const velocityInput =
      percentileSnapshots.length >= 2
        ? percentileSnapshots
        : trendHistory.map((h, i) => ({
            date: new Date(Date.now() - (trendHistory.length - i) * 30 * 86400000)
              .toISOString()
              .split("T")[0],
            percentile: h.percentile,
          }));

    const { velocity: percentileVelocity, r2 } = computePercentileVelocity(velocityInput);

    const forecast = forecastNextDivision(
      globalPercentile,
      currentDivision,
      percentileVelocity,
      r2,
    );

    // -----------------------------------------------------------------------
    // 7. Dimension trends
    // -----------------------------------------------------------------------
    // Collect per-dimension score series from week rows
    const dimensionScoreMap: Record<string, number[]> = {};
    for (const key of DIMENSION_KEYS) {
      dimensionScoreMap[key] = [];
    }
    for (const row of rows) {
      const snap = row.dimension_snapshot ?? {};
      for (const key of DIMENSION_KEYS) {
        const val = snap[key];
        if (typeof val === "number") {
          dimensionScoreMap[key].push(val);
        }
      }
    }
    // Filter out dimensions with no data
    const filteredDimScores: Record<string, number[]> = {};
    for (const [k, v] of Object.entries(dimensionScoreMap)) {
      if (v.length > 0) filteredDimScores[k] = v;
    }

    const dimensionTrends = computeDimensionTrends(filteredDimScores);

    // -----------------------------------------------------------------------
    // 8. Peer cohort rank for top-3 most competitive dimensions
    // -----------------------------------------------------------------------
    // "Most competitive" = top-3 dimensions by recent30dDelta magnitude
    const top3Dimensions = dimensionTrends
      .slice(0, 3)
      .map((d) => d.dimension);

    // Build user's latest dimension snapshot
    const userLatestSnapshot: Record<string, number> = {};
    if (rows.length > 0) {
      const lastSnap = rows[rows.length - 1].dimension_snapshot ?? {};
      for (const key of DIMENSION_KEYS) {
        userLatestSnapshot[key] = lastSnap[key] ?? 0;
      }
    }

    // Build peer snapshots from cohort (exclude self)
    const peerSnapshots: Array<Record<string, number>> = allCohortRows
      .filter((r) => r.user_id !== user.id)
      .map((r) => {
        const snap = r.dimension_snapshot ?? {};
        const out: Record<string, number> = {};
        for (const key of DIMENSION_KEYS) {
          out[key] = snap[key] ?? 0;
        }
        return out;
      });

    const cohortRankMap =
      top3Dimensions.length > 0 && peerSnapshots.length > 0
        ? computePeerCohortRank(userLatestSnapshot, peerSnapshots, top3Dimensions)
        : {};

    const peerCohortRank = top3Dimensions
      .filter((d) => cohortRankMap[d] !== undefined)
      .map((d) => ({
        dimension: d,
        rank: cohortRankMap[d].rank,
        cohortSize: cohortRankMap[d].cohortSize,
        percentile: cohortRankMap[d].percentile,
      }));

    // -----------------------------------------------------------------------
    // 9. Build response
    // -----------------------------------------------------------------------
    return NextResponse.json({
      currentDivision,
      percentileInDivision,
      trendHistory,
      momentumScore,
      predictedNextDivision: forecast.predictedDivision,
      daysToNextDivision: forecast.daysToReach,
      predictionConfidencePct: forecast.confidencePct,
      dimensionTrends,
      peerCohortRank,
      meta: {
        lookback_days: lookbackDays,
        granularity,
        computed_at: new Date().toISOString(),
      },
    });
  } catch (err) {
    console.error("[POST /api/leaderboard/trend-analytics] error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
