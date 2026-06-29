import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";
import type { SubscriptionTier } from "@/lib/stripe/config";
import {
  batchCompareVariants,
  validateBatchABTestInput,
  type VariantInput,
} from "@/lib/analytics/ab-test-engine";

/**
 * POST /api/analytics/ab-test/batch
 *
 * Pro-only endpoint. Runs all pairwise A/B comparisons across N variants
 * (N >= 2). Returns per-pair Welch's t-test results and an overall winner
 * determined by win-count across all pairwise comparisons.
 *
 * Body:
 *   {
 *     token:        string
 *     experimentId: string
 *     hypothesis?:  string
 *     variants:     VariantInput[]   // 2–10 variants
 *   }
 *
 * Response 200:
 *   BatchABTestResult + { hypothesis, storedRunId }
 *
 * Rate limit: 20 req / 60 s per IP (heavier compute).
 */

const RATE_LIMIT = { window: 60, max: 20 };
const MAX_VARIANTS = 10;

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
  const validation = validateBatchABTestInput(body);
  if (!validation.valid) {
    return NextResponse.json(
      { error: "validation_error", details: validation.errors },
      { status: 400 }
    );
  }

  const rawVariants = body.variants as VariantInput[];
  if (rawVariants.length > MAX_VARIANTS) {
    return NextResponse.json(
      {
        error: "validation_error",
        details: [`Maximum ${MAX_VARIANTS} variants allowed per batch request`],
      },
      { status: 400 }
    );
  }

  const token = body.token as string;
  const experimentId = body.experimentId as string;
  const hypothesis =
    typeof body.hypothesis === "string" ? body.hypothesis : null;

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
      (
        (userData as Record<string, unknown>)
          .subscription_tier as SubscriptionTier
      ) ?? "free";

    if (!hasAccess(tier, "analytics")) {
      return NextResponse.json(
        {
          error: "upgrade_required",
          message: "Batch A/B testing requires a Pro subscription",
        },
        { status: 403 }
      );
    }

    // --- Run batch comparison ---
    const result = batchCompareVariants({
      experimentId,
      hypothesis: hypothesis ?? undefined,
      variants: rawVariants,
    });

    // --- Persist experiment run ---
    const variantsMeta = rawVariants.map((v) => ({
      label: v.label,
      prompt: v.prompt.slice(0, 500),
      n: v.observations.length,
    }));

    type ExperimentRunInsert = {
      user_id: string;
      experiment_id: string;
      hypothesis: string | null;
      variants_meta: typeof variantsMeta;
      winner: string | null;
      score_delta: null;
      p_value: null;
      cohens_d: null;
      is_significant: boolean;
      is_powered: boolean;
      recommendation: string | null;
      result_json: typeof result;
      is_batch: boolean;
    };

    // For batch, summarise significance across all pairs
    const significantPairs = result.pairwiseResults.filter(
      (p) => p.result.isSignificant
    );
    const allPowered = result.pairwiseResults.every((p) => p.result.isPowered);

    const { data: runData, error: insertError } = await supabase
      .from("experiment_runs")
      .insert<ExperimentRunInsert>({
        user_id: user.id,
        experiment_id: experimentId,
        hypothesis,
        variants_meta: variantsMeta,
        winner: result.overallWinner,
        score_delta: null, // N/A for batch
        p_value: null,
        cohens_d: null,
        is_significant: significantPairs.length > 0,
        is_powered: allPowered,
        recommendation: result.overallWinner
          ? `Overall winner: ${result.overallWinner} (${significantPairs.length}/${result.comparisonCount} comparisons significant)`
          : null,
        result_json: result,
        is_batch: true,
      })
      .select("id")
      .single();

    if (insertError) {
      console.error("[ab-test/batch] Failed to persist run:", insertError);
    }

    return NextResponse.json(
      {
        ...result,
        hypothesis,
        storedRunId: runData?.id ?? null,
      },
      { status: 200 }
    );
  } catch (err) {
    console.error("[ab-test/batch] Error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
