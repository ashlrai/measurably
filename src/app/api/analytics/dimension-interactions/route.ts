import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";
import type { SubscriptionTier } from "@/lib/stripe/config";
import {
  validateInteractionInput,
  analyzeDimensionInteractions,
  computePromptFingerprint,
  type DimensionKey,
  type UserPromptEntry,
} from "@/lib/insights/dimension-interactions";

/**
 * POST /api/analytics/dimension-interactions
 *
 * Pro-only endpoint. Analyzes how improvements in one scoring dimension
 * causally affect others using Granger causality over the user's 30-day
 * prompt history. Returns a directed causal graph, leverage points, and
 * optionally a per-prompt ROI fingerprint.
 *
 * Body:
 *   {
 *     token:        string                   // Supabase auth token
 *     window?:      "30d" | "alltime"        // default "30d"
 *     promptScores?: Record<DimensionKey, number>  // optional: per-prompt fingerprint
 *   }
 *
 * Response 200:
 *   {
 *     graph:              DimensionCausalGraph,
 *     leveragePoints:     LeveragePoint[],
 *     topLeveragePoints:  LeveragePoint[],      // top 3
 *     fingerprint?:       PromptCausalityFingerprint,
 *     meta: { promptsAnalyzed, window, generatedAt, isStationary, sufficientData }
 *   }
 *
 * Rate limit: 20 req / 60 s per IP.
 */

const RATE_LIMIT = { window: 60, max: 20 };
const MAX_PROMPTS = 500;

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
  const validation = validateInteractionInput(body);
  if (!validation.valid) {
    return NextResponse.json(
      { error: "validation_error", details: validation.errors },
      { status: 400 }
    );
  }

  const token = body.token as string;
  const window = (body.window as "30d" | "alltime") ?? "30d";
  const promptScores = body.promptScores as Record<DimensionKey, number> | undefined;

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

    // --- Tier gate (Pro required for analytics) ---
    const { data: userData, error: userError } = await supabase
      .from("users")
      .select("subscription_tier")
      .eq("id", user.id)
      .single();

    if (userError || !userData) {
      return NextResponse.json({ error: "User not found" }, { status: 400 });
    }

    const tier =
      ((userData as Record<string, unknown>).subscription_tier as SubscriptionTier) ?? "free";

    if (!hasAccess(tier, "analytics")) {
      return NextResponse.json(
        {
          error: "upgrade_required",
          message: "Dimension interaction analysis requires a Pro subscription",
        },
        { status: 403 }
      );
    }

    // --- Fetch scored interactions ---
    type InteractionRow = {
      timestamp: string;
      dimensions_json: Record<string, number> | null;
    };

    const { data: rawRows, error: rowsErr } = await supabase
      .from("interactions")
      .select("timestamp, dimensions_json")
      .eq("user_id", user.id)
      .not("dimensions_json", "is", null)
      .order("timestamp", { ascending: true })
      .limit(MAX_PROMPTS);

    if (rowsErr) throw rowsErr;

    const rows: InteractionRow[] = (rawRows ?? []) as InteractionRow[];

    const prompts: UserPromptEntry[] = rows
      .filter((r) => r.dimensions_json && typeof r.dimensions_json === "object")
      .map((r) => ({
        timestamp: r.timestamp,
        dimensions: r.dimensions_json as Record<DimensionKey, number>,
      }));

    // --- Run dimension interaction analysis ---
    const result = analyzeDimensionInteractions(prompts, window);

    // --- Optional per-prompt fingerprint ---
    let fingerprint = undefined;
    if (promptScores) {
      fingerprint = computePromptFingerprint(promptScores, result.graph, prompts);
    }

    return NextResponse.json(
      {
        graph: result.graph,
        leveragePoints: result.leveragePoints,
        topLeveragePoints: result.topLeveragePoints,
        ...(fingerprint !== undefined && { fingerprint }),
        meta: result.meta,
      },
      { status: 200 }
    );
  } catch (err) {
    console.error("[dimension-interactions] Error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
