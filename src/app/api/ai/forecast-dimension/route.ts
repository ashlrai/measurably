import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateProUser } from "@/lib/ai/auth";
import {
  computeDimensionForecast,
  validateForecastInput,
  DIMENSION_KEYS,
  type DimensionForecast,
  type ScoreDataPoint,
} from "@/lib/insights/forecast-engine";
import type { DimensionKey } from "@/lib/scoring/types";

export const maxDuration = 30;

/**
 * POST /api/ai/forecast-dimension
 *
 * Pro-only. Given a dimension (and optionally a horizonDays count), fetches
 * the user's last 20–30 scored interactions from Supabase, fits a least-
 * squares linear regression, and returns a N-day/week forward prediction.
 *
 * Body:
 *   {
 *     dimension: DimensionKey,
 *     horizonDays?: number,      // 1-90, default 14
 *     scores?: number[],         // optional override (testing / extension sync)
 *   }
 *
 * Response:
 *   {
 *     dimension: string,
 *     currentScore: number,
 *     predictedScores: [{ day, prediction, confidence }],
 *     trendVector: number,        // regression slope
 *     interceptDate: string|null, // projected date score hits 0
 *     volatility: number,         // std-dev of residuals
 *     hasSufficientData: boolean,
 *     thirtyDayAverage: number|null,
 *     needsRecoveryCoaching: boolean,
 *   }
 *
 * Rate limit: 20 req / 60 s.
 */

const RATE_LIMIT = { window: 60, max: 20 };

export async function POST(request: NextRequest) {
  // --- Rate limit ---
  const { success: rateLimitOk } = await rateLimitDb(request, RATE_LIMIT);
  if (!rateLimitOk) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  // --- Auth (Pro required) ---
  const auth = await authenticateProUser(request.headers.get("authorization"));
  if (!auth.ok) return auth.response;

  // --- Parse body ---
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // --- Validate ---
  const validation = validateForecastInput(body);
  if (!validation.valid) {
    return NextResponse.json({ error: validation.errors[0], errors: validation.errors }, { status: 400 });
  }

  const dimension = body.dimension as DimensionKey;
  const horizonDays = body.horizonDays !== undefined ? Number(body.horizonDays) : 14;

  // --- Resolve scores: use override if provided, else fetch from DB ---
  let scores: number[];

  if (Array.isArray(body.scores) && body.scores.length > 0) {
    scores = (body.scores as number[]).slice(-30);
  } else {
    scores = await fetchDimensionScores(auth.accessToken, auth.userId, dimension);
  }

  // --- Compute forecast ---
  const forecast: DimensionForecast = computeDimensionForecast(
    dimension,
    scores,
    horizonDays,
    new Date()
  );

  return NextResponse.json(forecast, { status: 200 });
}

// ---------------------------------------------------------------------------
// DB helpers
// ---------------------------------------------------------------------------

/**
 * Fetch the user's last 30 dimension scores for a given dimension from
 * the scored_interactions table.
 */
async function fetchDimensionScores(
  accessToken: string,
  userId: string,
  dimension: DimensionKey
): Promise<number[]> {
  try {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        global: {
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      }
    );

    // Fetch last 30 interactions with dimension scores, sorted oldest→newest
    const { data, error } = await supabase
      .from("scored_interactions")
      .select("created_at, dimensions_json")
      .eq("user_id", userId)
      .order("created_at", { ascending: true })
      .limit(30);

    if (error || !data) {
      console.error("[forecast-dimension] DB query error:", error);
      return [];
    }

    // Extract the specific dimension score from each row
    const scores: number[] = [];
    for (const row of data as Array<{ created_at: string; dimensions_json: Record<string, unknown> }>) {
      const dimData = row.dimensions_json?.[dimension];
      // dimensions_json can store either a number or { score: number }
      let score: number | null = null;
      if (typeof dimData === "number") {
        score = dimData;
      } else if (dimData && typeof dimData === "object" && "score" in dimData) {
        const s = (dimData as Record<string, unknown>).score;
        if (typeof s === "number") score = s;
      }
      if (score !== null && score >= 0 && score <= 100) {
        scores.push(score);
      }
    }

    return scores;
  } catch (err) {
    console.error("[forecast-dimension] Unexpected error:", err);
    return [];
  }
}
