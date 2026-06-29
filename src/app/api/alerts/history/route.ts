/**
 * GET /api/alerts/history
 *
 * Paginated list of past alerts for the authenticated user.
 * Max 100 per page. Supports filtering by alert_type and dismissed status.
 *
 * Query params:
 *   page?         number  (1-based, default 1)
 *   limit?        number  (1-100, default 20)
 *   alert_type?   string  (filter to one alert type)
 *   dismissed?    "true" | "false"  (filter by dismissal)
 *
 * PATCH /api/alerts/history
 * Dismiss (or un-dismiss) an alert, or mark it as actioned.
 *
 * Body: {
 *   id:           string  (alert log UUID)
 *   dismissed?:   boolean
 *   was_actioned?: boolean
 * }
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateProUser } from "@/lib/ai/auth";
import { computeAlertAccuracy, VALID_ALERT_TYPES, type AlertType } from "@/lib/alerts/detector";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 20;

// ---------------------------------------------------------------------------
// Supabase client factory
// ---------------------------------------------------------------------------

function makeSupabase(accessToken: string) {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );
}

// ---------------------------------------------------------------------------
// GET /api/alerts/history
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest): Promise<NextResponse> {
  const { success } = await rateLimitDb(request, { window: 60, max: 60 });
  if (!success) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const auth = await authenticateProUser(request.headers.get("authorization"));
  if (!auth.ok) return auth.response;

  // Parse query params
  const { searchParams } = new URL(request.url);

  const pageParam = parseInt(searchParams.get("page") ?? "1", 10);
  const limitParam = parseInt(searchParams.get("limit") ?? String(DEFAULT_LIMIT), 10);
  const alertTypeParam = searchParams.get("alert_type");
  const dismissedParam = searchParams.get("dismissed");

  // Validate page
  if (isNaN(pageParam) || pageParam < 1) {
    return NextResponse.json(
      { error: "page must be a positive integer" },
      { status: 400 }
    );
  }

  // Validate limit
  if (isNaN(limitParam) || limitParam < 1 || limitParam > MAX_LIMIT) {
    return NextResponse.json(
      { error: `limit must be between 1 and ${MAX_LIMIT}` },
      { status: 400 }
    );
  }

  // Validate alert_type if provided
  if (alertTypeParam && !VALID_ALERT_TYPES.includes(alertTypeParam as AlertType)) {
    return NextResponse.json(
      { error: `alert_type must be one of: ${VALID_ALERT_TYPES.join(", ")}` },
      { status: 400 }
    );
  }

  const offset = (pageParam - 1) * limitParam;
  const supabase = makeSupabase(auth.accessToken);

  // Build query
  let query = supabase
    .from("alerts_log")
    .select("id, alert_type, triggered_at, metadata, dismissed_at, was_actioned", {
      count: "exact",
    })
    .eq("user_id", auth.userId)
    .order("triggered_at", { ascending: false })
    .range(offset, offset + limitParam - 1);

  if (alertTypeParam) {
    query = query.eq("alert_type", alertTypeParam);
  }

  if (dismissedParam === "true") {
    query = query.not("dismissed_at", "is", null);
  } else if (dismissedParam === "false") {
    query = query.is("dismissed_at", null);
  }

  const { data, error, count } = await query;

  if (error) {
    console.error("[alerts/history GET] DB error:", error);
    return NextResponse.json(
      { error: "db_error", message: error.message },
      { status: 500 }
    );
  }

  const totalCount = count ?? 0;
  const totalPages = Math.ceil(totalCount / limitParam);

  return NextResponse.json({
    alerts: data ?? [],
    pagination: {
      page: pageParam,
      limit: limitParam,
      total: totalCount,
      total_pages: totalPages,
      has_next: pageParam < totalPages,
      has_prev: pageParam > 1,
    },
  });
}

// ---------------------------------------------------------------------------
// PATCH /api/alerts/history
// Dismiss an alert or mark it as actioned (for accuracy tracking).
// ---------------------------------------------------------------------------

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  const { success } = await rateLimitDb(request, { window: 60, max: 60 });
  if (!success) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const auth = await authenticateProUser(request.headers.get("authorization"));
  if (!auth.ok) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body.id || typeof body.id !== "string") {
    return NextResponse.json(
      { error: "id (alert log UUID) is required" },
      { status: 400 }
    );
  }

  const updates: Record<string, unknown> = {};

  if (body.dismissed === true) {
    updates.dismissed_at = new Date().toISOString();
  } else if (body.dismissed === false) {
    updates.dismissed_at = null;
  }

  if (body.was_actioned !== undefined) {
    if (typeof body.was_actioned !== "boolean") {
      return NextResponse.json(
        { error: "was_actioned must be a boolean" },
        { status: 400 }
      );
    }
    updates.was_actioned = body.was_actioned;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json(
      { error: "No updatable fields provided (dismissed, was_actioned)" },
      { status: 400 }
    );
  }

  const supabase = makeSupabase(auth.accessToken);

  const { data: updated, error: updateError } = await supabase
    .from("alerts_log")
    .update(updates)
    .eq("id", body.id)
    .eq("user_id", auth.userId)
    .select()
    .single();

  if (updateError) {
    console.error("[alerts/history PATCH] Update error:", updateError);
    return NextResponse.json(
      { error: "db_error", message: updateError.message },
      { status: 500 }
    );
  }

  if (!updated) {
    return NextResponse.json(
      { error: "Alert not found or access denied" },
      { status: 404 }
    );
  }

  return NextResponse.json({ alert: updated });
}

// ---------------------------------------------------------------------------
// GET /api/alerts/history/accuracy  (exported for use by sub-path)
// Compute accuracy stats from the user's alerts_log.
// This is called by the accuracy sub-route but logic lives here.
// ---------------------------------------------------------------------------

export async function getAccuracyStats(
  auth: { userId: string; accessToken: string }
): Promise<NextResponse> {
  const supabase = makeSupabase(auth.accessToken);

  const { data, error } = await supabase
    .from("alerts_log")
    .select("alert_type, was_actioned, dismissed_at")
    .eq("user_id", auth.userId);

  if (error) {
    console.error("[alerts/history accuracy] DB error:", error);
    return NextResponse.json(
      { error: "db_error", message: error.message },
      { status: 500 }
    );
  }

  const stats = computeAlertAccuracy(
    (data ?? []).map((r) => ({
      alert_type: r.alert_type as AlertType,
      was_actioned: r.was_actioned,
      dismissed_at: r.dismissed_at,
    }))
  );

  return NextResponse.json({ accuracy: stats });
}
