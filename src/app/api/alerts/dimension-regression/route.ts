/**
 * POST /api/alerts/dimension-regression/config
 *   Set per-dimension regression thresholds and/or the global on/off toggle.
 *
 * GET  /api/alerts/dimension-regression/status
 *   Fetch the current regression state per dimension:
 *   yesterday's score vs 7-day rolling average, trend arrow, and whether
 *   an alert has fired.
 *
 * Both endpoints require Pro+ subscription (alerts are a Pro+ feature).
 * Auth via Bearer token (same pattern as /api/alerts/config).
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateProUser } from "@/lib/ai/auth";
import {
  validateDimensionRegressionConfigInput,
  type DimensionRegressionRuleInput,
  type DimensionRegressionSeverity,
  DIMENSION_METRICS,
} from "@/lib/alerts/rule-engine";
import {
  DimensionRegressionDetector,
  DIMENSION_KEYS,
  DEFAULT_PERCENT_DROP_THRESHOLD,
  type DailyDimensionScore,
  type DimensionThresholdRule,
  type DimensionKey,
} from "@/lib/insights/regression-engine";

// ---------------------------------------------------------------------------
// Supabase client factory (user-scoped via Bearer token)
// ---------------------------------------------------------------------------

function makeSupabase(accessToken: string) {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );
}

// ---------------------------------------------------------------------------
// POST /api/alerts/dimension-regression/config
//
// Body: {
//   global_enabled?:        boolean
//   default_percent_drop?:  number (1–100)
//   rules?: Array<{
//     dimension:                 RuleMetric (one of the 6 dimension keys)
//     window_days?:              7 | 30
//     percent_drop_threshold?:   number (1–100)
//     absolute_threshold?:       number | null
//     severity?:                 "critical" | "severe" | "moderate"
//     enabled?:                  boolean
//   }>
// }
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest): Promise<NextResponse> {
  const { success } = await rateLimitDb(request, { window: 60, max: 30 });
  if (!success) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const auth = await authenticateProUser(request.headers.get("authorization"));
  if (!auth.ok) return auth.response;

  // Parse body
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // Validate
  const validation = validateDimensionRegressionConfigInput(body);
  if (!validation.valid) {
    return NextResponse.json(
      { error: "validation_error", details: validation.errors },
      { status: 400 }
    );
  }

  const supabase = makeSupabase(auth.accessToken);
  const now = new Date().toISOString();

  // --- Upsert global config ---
  let globalConfig: Record<string, unknown> | null = null;
  if (
    body.global_enabled !== undefined ||
    body.default_percent_drop !== undefined
  ) {
    const globalPayload: Record<string, unknown> = {
      user_id: auth.userId,
      updated_at: now,
    };
    if (body.global_enabled !== undefined) {
      globalPayload.global_enabled = body.global_enabled;
    }
    if (body.default_percent_drop !== undefined) {
      globalPayload.default_percent_drop = Number(body.default_percent_drop);
    }

    const { data, error } = await supabase
      .from("dimension_regression_global_config")
      .upsert(globalPayload, { onConflict: "user_id" })
      .select()
      .single();

    if (error) {
      console.error("[dimension-regression/config POST] Global upsert error:", error);
      return NextResponse.json(
        { error: "db_error", message: error.message },
        { status: 500 }
      );
    }
    globalConfig = data;
  }

  // --- Upsert per-dimension rules ---
  const upsertedRules: unknown[] = [];
  if (Array.isArray(body.rules) && body.rules.length > 0) {
    const rules = body.rules as DimensionRegressionRuleInput[];

    for (const rule of rules) {
      const rulePayload: Record<string, unknown> = {
        user_id: auth.userId,
        dimension: rule.dimension,
        window_days: rule.window_days ?? 7,
        percent_drop_threshold:
          rule.percent_drop_threshold ?? DEFAULT_PERCENT_DROP_THRESHOLD,
        absolute_threshold: rule.absolute_threshold ?? null,
        severity: rule.severity ?? "moderate",
        enabled: rule.enabled ?? true,
        updated_at: now,
      };

      const { data, error } = await supabase
        .from("dimension_regression_rules")
        .upsert(rulePayload, { onConflict: "user_id,dimension" })
        .select()
        .single();

      if (error) {
        console.error(
          `[dimension-regression/config POST] Rule upsert error for ${rule.dimension}:`,
          error
        );
        return NextResponse.json(
          { error: "db_error", message: error.message },
          { status: 500 }
        );
      }
      upsertedRules.push(data);
    }
  }

  return NextResponse.json(
    {
      globalConfig,
      rules: upsertedRules,
      updatedAt: now,
    },
    { status: 200 }
  );
}

// ---------------------------------------------------------------------------
// GET /api/alerts/dimension-regression/status
//
// Returns per-dimension regression state:
//   - todayScore / rollingAvg / pointDrop / percentDrop
//   - trend: "up" | "down" | "stable"
//   - alertFired: boolean
//   - severity
//
// Query params:
//   window_days?  7 | 30  (default 7)
//   date?         ISO date "YYYY-MM-DD" (defaults to yesterday in UTC)
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest): Promise<NextResponse> {
  const { success } = await rateLimitDb(request, { window: 60, max: 60 });
  if (!success) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const auth = await authenticateProUser(request.headers.get("authorization"));
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);

  // Parse window_days query param
  const windowParam = searchParams.get("window_days");
  const windowDays: 7 | 30 =
    windowParam === "30" ? 30 : 7;

  // Parse date param — defaults to yesterday UTC
  const dateParam = searchParams.get("date");
  let evaluationDate: string;
  if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
    evaluationDate = dateParam;
  } else {
    const yesterday = new Date();
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    evaluationDate = yesterday.toISOString().slice(0, 10);
  }

  const supabase = makeSupabase(auth.accessToken);

  // Compute the start date: evaluation date minus windowDays for rolling avg
  const startDate = new Date(evaluationDate);
  startDate.setUTCDate(startDate.getUTCDate() - windowDays);
  const startDateStr = startDate.toISOString().slice(0, 10);

  // Fetch daily dimension scores from DB (aggregate table)
  const { data: rows, error: rowsError } = await supabase
    .from("daily_dimension_scores")
    .select("date, dimension, avg_score")
    .eq("user_id", auth.userId)
    .gte("date", startDateStr)
    .lte("date", evaluationDate)
    .order("date", { ascending: true });

  if (rowsError) {
    console.error("[dimension-regression/status GET] DB error:", rowsError);
    return NextResponse.json(
      { error: "db_error", message: rowsError.message },
      { status: 500 }
    );
  }

  // Fetch user's per-dimension rules
  const { data: ruleRows, error: rulesError } = await supabase
    .from("dimension_regression_rules")
    .select("*")
    .eq("user_id", auth.userId);

  if (rulesError) {
    console.error(
      "[dimension-regression/status GET] Rules fetch error:",
      rulesError
    );
    // Non-fatal — fall back to defaults
  }

  // Fetch global config
  const { data: globalRow } = await supabase
    .from("dimension_regression_global_config")
    .select("global_enabled, default_percent_drop")
    .eq("user_id", auth.userId)
    .single();

  const globalEnabled: boolean = globalRow?.global_enabled ?? true;
  const defaultPercentDrop: number =
    globalRow?.default_percent_drop ?? DEFAULT_PERCENT_DROP_THRESHOLD;

  // Group daily scores by dimension
  const scoresByDimension: Partial<Record<DimensionKey, DailyDimensionScore[]>> = {};
  for (const row of rows ?? []) {
    const dim = row.dimension as DimensionKey;
    if (!DIMENSION_KEYS.includes(dim)) continue;
    if (!scoresByDimension[dim]) scoresByDimension[dim] = [];
    scoresByDimension[dim]!.push({ date: row.date, score: Number(row.avg_score) });
  }

  // Build threshold rules from DB rows
  const thresholdRules: DimensionThresholdRule[] = (ruleRows ?? [])
    .filter((r) => DIMENSION_KEYS.includes(r.dimension as DimensionKey))
    .map((r) => ({
      dimension: r.dimension as DimensionKey,
      windowDays: ([7, 30].includes(Number(r.window_days))
        ? Number(r.window_days)
        : 7) as 7 | 30,
      percentDropThreshold: Number(r.percent_drop_threshold),
      absoluteThreshold:
        r.absolute_threshold != null ? Number(r.absolute_threshold) : undefined,
      severity: (r.severity ?? "moderate") as import("@/lib/insights/regression-engine").RegressionSeverity,
      enabled: Boolean(r.enabled),
    }));

  // Run detector
  const detector = new DimensionRegressionDetector({
    rules: thresholdRules,
    globalEnabled,
    defaultPercentDrop,
  });

  const report = detector.evaluate(scoresByDimension, evaluationDate);

  return NextResponse.json({
    evaluationDate,
    windowDays,
    globalEnabled,
    defaultPercentDrop,
    dimensions: report.results,
    firedAlerts: report.firedAlerts,
    meta: report.meta,
  });
}
