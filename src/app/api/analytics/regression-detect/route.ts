import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";
import type { SubscriptionTier } from "@/lib/stripe/config";
import {
  runRegressionDetection,
  validateRegressionInput,
  REGRESSION_THRESHOLD,
  type ScoredInteraction,
  type DimensionBaseline,
  type DimensionKey,
} from "@/lib/insights/regression-engine";

/**
 * POST /api/analytics/regression-detect
 *
 * Pro-only endpoint. Ingests the user's last 20 interactions, detects any
 * dimension whose recent mean has dropped >10 points below the user's
 * best-ever baseline, and returns a list of regressions with severity.
 *
 * Body:
 *   { token: string, threshold?: number }
 *
 * Response:
 *   {
 *     regressions: DimensionRegression[],
 *     hasRegressions: boolean,
 *     skippedReason: string | null,
 *     meta: { totalScoresAnalyzed, recentWindowSize, threshold }
 *   }
 *
 * Rate limit: 30 req / 60 s per IP.
 */

const RATE_LIMIT = { window: 60, max: 30 };
const MAX_INTERACTIONS = 20;

export async function POST(request: NextRequest) {
  // --- Rate limit ---
  const { success: rateLimitOk } = await rateLimitDb(request, RATE_LIMIT);
  if (!rateLimitOk) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  // --- Parse body ---
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // --- Validate input ---
  const validation = validateRegressionInput(body);
  if (!validation.valid) {
    return NextResponse.json(
      { error: "validation_error", details: validation.errors },
      { status: 400 }
    );
  }

  const token = body.token as string;
  const threshold =
    body.threshold !== undefined
      ? Number(body.threshold)
      : REGRESSION_THRESHOLD;

  try {
    // --- Auth ---
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        global: { headers: { Authorization: `Bearer ${token}` } },
      }
    );

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(token);

    if (authError || !user) {
      return NextResponse.json(
        { error: "Invalid or expired token" },
        { status: 401 }
      );
    }

    // --- Tier gate (Pro required) ---
    const { data: userData, error: userError } = await supabase
      .from("users")
      .select("subscription_tier")
      .eq("id", user.id)
      .single();

    if (userError || !userData) {
      return NextResponse.json({ error: "User not found" }, { status: 400 });
    }

    const tier =
      ((userData as Record<string, unknown>).subscription_tier as SubscriptionTier) ??
      "free";

    if (!hasAccess(tier, "analytics")) {
      return NextResponse.json(
        {
          error: "upgrade_required",
          message: "Regression detection requires a Pro subscription",
        },
        { status: 403 }
      );
    }

    // --- Fetch last N interactions (most-recent window) ---
    type InteractionRow = {
      timestamp: string;
      dimensions_json: Record<string, number> | null;
    };

    const { data: rawRows, error: rowsErr } = await supabase
      .from("interactions")
      .select("timestamp, dimensions_json")
      .eq("user_id", user.id)
      .not("dimensions_json", "is", null)
      .order("timestamp", { ascending: false })
      .limit(MAX_INTERACTIONS);

    if (rowsErr) throw rowsErr;

    // Reverse so oldest→newest (engine expects that order)
    const rows: InteractionRow[] = ((rawRows ?? []) as InteractionRow[]).reverse();

    const interactions: ScoredInteraction[] = rows.map((r) => ({
      timestamp: r.timestamp,
      dimensionsJson: (r.dimensions_json ?? {}) as Partial<Record<DimensionKey, number>>,
    }));

    // --- Fetch dimension baselines ---
    const { data: baselineRows, error: baselineErr } = await supabase
      .from("dimension_baselines")
      .select("dimension, best_score, achieved_at")
      .eq("user_id", user.id);

    if (baselineErr) throw baselineErr;

    type BaselineRow = {
      dimension: string;
      best_score: number;
      achieved_at: string | null;
    };

    const baselines: DimensionBaseline[] = (
      (baselineRows ?? []) as BaselineRow[]
    ).map((b) => ({
      dimension: b.dimension as DimensionKey,
      bestScore: Number(b.best_score),
      achievedAt: b.achieved_at,
    }));

    // --- If no baselines, fall back to computing them from interactions ---
    if (baselines.length === 0 && interactions.length > 0) {
      const computedBaselines = computeBaselinesFromInteractions(interactions);
      baselines.push(...computedBaselines);
    }

    // --- Run detection ---
    const result = runRegressionDetection(interactions, baselines, threshold);

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    console.error("[regression-detect] Error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// Fallback: compute baselines from the interaction data itself
// (used when dimension_baselines table hasn't been populated yet)
// ---------------------------------------------------------------------------

function computeBaselinesFromInteractions(
  interactions: ScoredInteraction[]
): DimensionBaseline[] {
  const DIMS: DimensionKey[] = [
    "specificity",
    "contextEngineering",
    "taskDecomposition",
    "iterationQuality",
    "tokenEfficiency",
    "outputSpecification",
  ];

  return DIMS.flatMap((dim) => {
    let best = -Infinity;
    let bestTs: string | null = null;

    for (const row of interactions) {
      const v = row.dimensionsJson[dim];
      if (typeof v === "number" && v > best) {
        best = v;
        bestTs = row.timestamp;
      }
    }

    if (best === -Infinity) return [];
    return [{ dimension: dim, bestScore: best, achievedAt: bestTs }];
  });
}
