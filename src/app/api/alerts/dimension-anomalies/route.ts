/**
 * GET /api/alerts/dimension-anomalies
 *
 * Detects unusual dimension performance shifts for the authenticated user
 * by applying z-score analysis and CUSUM changepoint detection over their
 * last 30 days of daily dimension scores.
 *
 * Response shape:
 * {
 *   alerts: [{
 *     dimension:      string,
 *     severity:       "high" | "medium",
 *     zScore:         number,
 *     shiftDate:      string | null,      // "YYYY-MM-DD"
 *     lastGoodValue:  number,
 *     hypothesis:     string,
 *   }],
 *   meta: { ... }
 * }
 *
 * Query params:
 *   z_threshold?  number  Override the default z-score threshold (default 1.5).
 *                         Clamped to [0.5, 4.0].
 *
 * Auth: Bearer token (Pro+ subscription required — same gate as other alert endpoints).
 * Rate limit: 60 requests / 60s.
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateProUser } from "@/lib/ai/auth";
import {
  detectDimensionAnomalies,
  groupScoresByDimension,
  Z_THRESHOLD,
} from "@/lib/analytics/anomaly-detector";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeSupabase(accessToken: string) {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );
}

/** ISO date string for N days ago (UTC). */
function daysAgo(n: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// GET handler
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest): Promise<NextResponse> {
  // Rate limit
  const { success } = await rateLimitDb(request, { window: 60, max: 60 });
  if (!success) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  // Auth (Pro+ gate)
  const auth = await authenticateProUser(request.headers.get("authorization"));
  if (!auth.ok) return auth.response;

  // Parse optional z_threshold override
  const { searchParams } = new URL(request.url);
  const zParam = searchParams.get("z_threshold");
  let zThreshold = Z_THRESHOLD;
  if (zParam !== null) {
    const parsed = Number(zParam);
    if (!isNaN(parsed)) {
      zThreshold = Math.min(4.0, Math.max(0.5, parsed));
    }
  }

  const supabase = makeSupabase(auth.accessToken);

  // Fetch last 30 days of daily dimension scores
  const startDate = daysAgo(30);
  const today = new Date().toISOString().slice(0, 10);

  const { data: rows, error: dbError } = await supabase
    .from("daily_dimension_scores")
    .select("date, dimension, avg_score")
    .eq("user_id", auth.userId)
    .gte("date", startDate)
    .lte("date", today)
    .order("date", { ascending: true });

  if (dbError) {
    console.error("[alerts/dimension-anomalies GET] DB error:", dbError);
    return NextResponse.json(
      { error: "db_error", message: dbError.message },
      { status: 500 }
    );
  }

  if (!rows || rows.length === 0) {
    return NextResponse.json({
      alerts: [],
      meta: {
        dimensionsAnalyzed: 0,
        dimensionsFlagged: 0,
        zThreshold,
        recentDays: 3,
        evaluatedAt: new Date().toISOString(),
        note: "insufficient_data",
      },
    });
  }

  // Group into per-dimension arrays and run detection
  const scoresByDimension = groupScoresByDimension(
    rows as Array<{ date: string; dimension: string; avg_score: number }>
  );
  const result = detectDimensionAnomalies(scoresByDimension, zThreshold);

  return NextResponse.json(result);
}
