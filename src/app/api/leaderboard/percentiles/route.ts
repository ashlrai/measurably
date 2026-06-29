import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { getPercentileHistory, getCurrentPercentile } from "@/lib/supabase/queries";
import { rateLimitDb } from "@/lib/rate-limit-db";

/**
 * GET /api/leaderboard/percentiles
 *
 * Returns the authenticated user's current percentile rank and per-dimension
 * percentiles, plus up to N weeks of historical weekly snapshots for sparklines.
 *
 * Query params:
 *   weeks=1-52   Number of historical weeks to return (default: 8)
 *
 * Response shape:
 * {
 *   current: {
 *     overall: number,          // 0-100 overall percentile (100 = top)
 *     dimensions: {
 *       specificity: number,
 *       contextEngineering: number,
 *       taskDecomposition: number,
 *       iterationQuality: number,
 *       tokenEfficiency: number,
 *       outputSpecification: number,
 *     },
 *     movement: {               // relative to the prior week
 *       overall: "up" | "down" | "flat" | "new",
 *       delta: number,          // signed integer: +5, -3, 0
 *     },
 *     rank: number | null,
 *     avgAes: number | null,
 *   } | null,
 *   history: Array<{
 *     week: string,             // ISO date (period_start)
 *     overall: number,
 *     dimensions: { [dim]: number },
 *   }>,
 *   meta: { weeks: number },
 * }
 *
 * CRITICAL: no user_id is ever returned.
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
      return NextResponse.json(
        { error: "Invalid or expired token" },
        { status: 401 }
      );
    }

    // ---------- Parse query params ----------
    const url = new URL(request.url);
    const rawWeeks = parseInt(url.searchParams.get("weeks") ?? "8", 10);
    const weeks = isNaN(rawWeeks) ? 8 : Math.min(52, Math.max(1, rawWeeks));

    // ---------- Fetch data (current + history in parallel) ----------
    const [current, history] = await Promise.all([
      getCurrentPercentile(supabase, user.id),
      getPercentileHistory(supabase, user.id, weeks),
    ]);

    // ---------- Shape history for response ----------
    const historyOut = history.map((row) => ({
      week: row.period_start,
      overall: row.overall_percentile ?? 0,
      dimensions: {
        specificity:         row.pct_specificity         ?? 0,
        contextEngineering:  row.pct_context_engineering ?? 0,
        taskDecomposition:   row.pct_task_decomposition  ?? 0,
        iterationQuality:    row.pct_iteration_quality   ?? 0,
        tokenEfficiency:     row.pct_token_efficiency    ?? 0,
        outputSpecification: row.pct_output_specification ?? 0,
      },
    }));

    // ---------- Compute movement (current vs prior week) ----------
    if (!current) {
      return NextResponse.json({
        current: null,
        history: historyOut,
        meta: { weeks },
      });
    }

    const currentOverall = current.overall_percentile ?? 0;

    // Find prior week row (second-newest in history, if exists)
    const priorRow = history.length >= 2 ? history[history.length - 2] : null;
    const priorOverall = priorRow?.overall_percentile ?? null;

    let movementDirection: "up" | "down" | "flat" | "new" = "new";
    let movementDelta = 0;

    if (priorOverall !== null) {
      movementDelta = currentOverall - priorOverall;
      if (movementDelta > 0)      movementDirection = "up";
      else if (movementDelta < 0) movementDirection = "down";
      else                        movementDirection = "flat";
    }

    const currentOut = {
      overall: currentOverall,
      dimensions: {
        specificity:         current.pct_specificity         ?? 0,
        contextEngineering:  current.pct_context_engineering ?? 0,
        taskDecomposition:   current.pct_task_decomposition  ?? 0,
        iterationQuality:    current.pct_iteration_quality   ?? 0,
        tokenEfficiency:     current.pct_token_efficiency    ?? 0,
        outputSpecification: current.pct_output_specification ?? 0,
      },
      movement: {
        overall: movementDirection,
        delta:   movementDelta,
      },
      rank:   current.rank   ?? null,
      avgAes: current.avg_aes ?? null,
    };

    return NextResponse.json({
      current: currentOut,
      history: historyOut,
      meta: { weeks },
    });
  } catch (err) {
    console.error("Leaderboard percentiles API error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
