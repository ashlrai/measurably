import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";
import type { SubscriptionTier } from "@/lib/stripe/config";
import {
  validateHeatmapInput,
  computeHeatmap,
  detectCorrelationChanges,
  type UserPromptEntry,
  type DimensionKey,
} from "@/lib/analytics/correlation-analysis";

/**
 * POST /api/analytics/dimension-correlations
 *
 * Pro-only endpoint. Computes a 6x6 Pearson correlation matrix across all user
 * scoring dimensions over a configurable window (7d / 30d / alltime), along
 * with p-values, significance flags, and period-over-period change-point
 * detection to surface which dimension pairs shifted this period.
 *
 * Body:
 *   {
 *     token:  string               // Supabase auth token
 *     window: "7d" | "30d" | "alltime"  // default "30d"
 *   }
 *
 * Response 200:
 *   {
 *     heatmap: DimensionCorrelationHeatmap,
 *     changeReport: CorrelationChangeReport,
 *     meta: { promptsAnalyzed, window, generatedAt }
 *   }
 *
 * Rate limit: 30 req / 60 s per IP.
 */

const RATE_LIMIT = { window: 60, max: 30 };
const MAX_PROMPTS = 500; // cap to avoid excessive compute on large histories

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
  const validation = validateHeatmapInput(body);
  if (!validation.valid) {
    return NextResponse.json(
      { error: "validation_error", details: validation.errors },
      { status: 400 }
    );
  }

  const token = body.token as string;
  const window = (body.window as "7d" | "30d" | "alltime") ?? "30d";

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
          message: "Dimension correlation analysis requires a Pro subscription",
        },
        { status: 403 }
      );
    }

    // --- Fetch scored interactions ---
    type InteractionRow = {
      timestamp: string;
      dimensions_json: Record<string, number> | null;
    };

    // Fetch a generous history for alltime; for windowed requests we still fetch
    // 2x the window so we have data for the "previous period" change detection.
    const limit = window === "alltime" ? MAX_PROMPTS : MAX_PROMPTS;

    const { data: rawRows, error: rowsErr } = await supabase
      .from("interactions")
      .select("timestamp, dimensions_json")
      .eq("user_id", user.id)
      .not("dimensions_json", "is", null)
      .order("timestamp", { ascending: true })
      .limit(limit);

    if (rowsErr) throw rowsErr;

    const rows: InteractionRow[] = (rawRows ?? []) as InteractionRow[];

    const prompts: UserPromptEntry[] = rows
      .filter((r) => r.dimensions_json && typeof r.dimensions_json === "object")
      .map((r) => ({
        timestamp: r.timestamp,
        dimensions: r.dimensions_json as Record<DimensionKey, number>,
      }));

    // --- Compute heatmap and change report ---
    const heatmap = computeHeatmap(prompts, window);
    const changeReport = detectCorrelationChanges(prompts, window);

    return NextResponse.json(
      {
        heatmap,
        changeReport,
        meta: {
          promptsAnalyzed: heatmap.promptsAnalyzed,
          window,
          generatedAt: new Date().toISOString(),
        },
      },
      { status: 200 }
    );
  } catch (err) {
    console.error("[dimension-correlations] Error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
