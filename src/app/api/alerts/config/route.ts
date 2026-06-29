/**
 * GET  /api/alerts/config  — retrieve user's alert configurations
 * POST /api/alerts/config  — upsert a single alert type's configuration
 *
 * Both endpoints require Pro+ subscription (alerts are a Pro+ feature).
 * Auth via Bearer token (same pattern as scoring/profiles).
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateProUser } from "@/lib/ai/auth";
import {
  validateAlertConfigInput,
  VALID_ALERT_TYPES,
  DEFAULT_THRESHOLDS,
  DEFAULT_CHANNELS,
  type AlertType,
  type NotificationChannel,
} from "@/lib/alerts/detector";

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
// GET /api/alerts/config
// Returns all alert config rows for the authenticated user.
// If a type has no row, returns its default values.
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest): Promise<NextResponse> {
  const { success } = await rateLimitDb(request, { window: 60, max: 60 });
  if (!success) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const auth = await authenticateProUser(request.headers.get("authorization"));
  if (!auth.ok) return auth.response;

  const supabase = makeSupabase(auth.accessToken);

  const { data, error } = await supabase
    .from("alerts_config")
    .select("id, alert_type, enabled, threshold, channel, created_at, updated_at")
    .eq("user_id", auth.userId)
    .order("alert_type", { ascending: true });

  if (error) {
    console.error("[alerts/config GET] DB error:", error);
    return NextResponse.json(
      { error: "db_error", message: error.message },
      { status: 500 }
    );
  }

  // Merge stored rows with defaults so every alert type is represented
  const storedByType = new Map((data ?? []).map((r) => [r.alert_type, r]));

  const configs = VALID_ALERT_TYPES.map((alertType) => {
    const stored = storedByType.get(alertType);
    if (stored) return stored;
    // Return default shape when no row exists
    return {
      id: null,
      alert_type: alertType,
      enabled: true,
      threshold: DEFAULT_THRESHOLDS[alertType as AlertType],
      channel: DEFAULT_CHANNELS[alertType as AlertType],
      created_at: null,
      updated_at: null,
    };
  });

  return NextResponse.json({ configs });
}

// ---------------------------------------------------------------------------
// POST /api/alerts/config
// Upsert a single alert type's configuration for the authenticated user.
//
// Body: {
//   alert_type: "score_drop" | "dimension_regression" | "tool_mismatch" | "token_efficiency"
//   enabled?:   boolean        (default: true)
//   threshold?: number         (default: per-type default)
//   channel?:   "email" | "in-app" | "both"  (default: "in-app")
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
  const validation = validateAlertConfigInput(body);
  if (!validation.valid) {
    return NextResponse.json(
      { error: "validation_error", details: validation.errors },
      { status: 400 }
    );
  }

  const alertType = body.alert_type as AlertType;
  const enabled = typeof body.enabled === "boolean" ? body.enabled : true;
  const threshold =
    typeof body.threshold === "number"
      ? body.threshold
      : DEFAULT_THRESHOLDS[alertType];
  const channel =
    typeof body.channel === "string"
      ? (body.channel as NotificationChannel)
      : DEFAULT_CHANNELS[alertType];

  const supabase = makeSupabase(auth.accessToken);

  // Service role needed for upsert when row doesn't yet exist (user may not
  // have the row but anon-key with Bearer still works for their own rows via RLS).
  const payload = {
    user_id: auth.userId,
    alert_type: alertType,
    enabled,
    threshold,
    channel,
    updated_at: new Date().toISOString(),
  };

  const { data: upserted, error: upsertError } = await supabase
    .from("alerts_config")
    .upsert(payload, { onConflict: "user_id,alert_type" })
    .select()
    .single();

  if (upsertError) {
    console.error("[alerts/config POST] Upsert error:", upsertError);
    return NextResponse.json(
      { error: "db_error", message: upsertError.message },
      { status: 500 }
    );
  }

  return NextResponse.json({ config: upserted }, { status: 200 });
}
