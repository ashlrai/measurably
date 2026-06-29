import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";
import type { SubscriptionTier } from "@/lib/stripe/config";
import {
  compareVariants,
  validateABTestInput,
  type VariantInput,
} from "@/lib/analytics/ab-test-engine";

/**
 * POST /api/analytics/ab-test-framework
 *
 * Pro-only endpoint. Compares two prompt variants using Welch's t-test,
 * Cohen's d effect size, and 95% confidence intervals.
 *
 * Body:
 *   {
 *     token:        string          // Supabase auth token
 *     experimentId: string          // caller-supplied experiment identifier
 *     hypothesis?:  string          // optional hypothesis string
 *     variants: [
 *       {
 *         label:        string      // e.g. "A"
 *         prompt:       string      // the prompt text
 *         observations: Array<{
 *           overallScore: number,   // 0-100
 *           dimensions?: Partial<Record<DimensionKey, number>>
 *         }>
 *       },
 *       // exactly 2 variants for this endpoint
 *     ]
 *   }
 *
 * Response 200:
 *   ABTestResult + { experimentId, hypothesis, storedRunId }
 *
 * Rate limit: 30 req / 60 s per IP.
 */

const RATE_LIMIT = { window: 60, max: 30 };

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
  const validation = validateABTestInput(body);
  if (!validation.valid) {
    return NextResponse.json(
      { error: "validation_error", details: validation.errors },
      { status: 400 }
    );
  }

  // Require exactly 2 variants for this endpoint
  const rawVariants = body.variants as VariantInput[];
  if (rawVariants.length !== 2) {
    return NextResponse.json(
      {
        error: "validation_error",
        details: [
          "This endpoint requires exactly 2 variants. Use /api/analytics/ab-test/batch for multi-variant testing.",
        ],
      },
      { status: 400 }
    );
  }

  const token = body.token as string;
  const experimentId =
    typeof body.experimentId === "string"
      ? body.experimentId
      : `exp_${Date.now()}`;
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
          message: "A/B test framework requires a Pro subscription",
        },
        { status: 403 }
      );
    }

    // --- Run comparison ---
    const [variantA, variantB] = rawVariants;
    const result = compareVariants(variantA, variantB);

    // --- Persist experiment run ---
    const variantsMeta = rawVariants.map((v) => ({
      label: v.label,
      prompt: v.prompt.slice(0, 500), // truncate for storage
      n: v.observations.length,
    }));

    type ExperimentRunInsert = {
      user_id: string;
      experiment_id: string;
      hypothesis: string | null;
      variants_meta: typeof variantsMeta;
      winner: string | null;
      score_delta: number;
      p_value: number | null;
      cohens_d: number | null;
      is_significant: boolean;
      is_powered: boolean;
      recommendation: string;
      result_json: typeof result;
      is_batch: boolean;
    };

    const { data: runData, error: insertError } = await supabase
      .from("experiment_runs")
      .insert<ExperimentRunInsert>({
        user_id: user.id,
        experiment_id: experimentId,
        hypothesis,
        variants_meta: variantsMeta,
        winner: result.winner,
        score_delta: result.scoreDelta,
        p_value: result.pValue,
        cohens_d: result.cohensD,
        is_significant: result.isSignificant,
        is_powered: result.isPowered,
        recommendation: result.recommendation,
        result_json: result,
        is_batch: false,
      })
      .select("id")
      .single();

    if (insertError) {
      // Log but don't fail the request — the computation result is still valid
      console.error("[ab-test-framework] Failed to persist run:", insertError);
    }

    return NextResponse.json(
      {
        ...result,
        experimentId,
        hypothesis,
        storedRunId: runData?.id ?? null,
      },
      { status: 200 }
    );
  } catch (err) {
    console.error("[ab-test-framework] Error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
