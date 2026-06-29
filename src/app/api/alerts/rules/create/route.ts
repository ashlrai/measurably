/**
 * POST /api/alerts/rules/create
 *
 * Create a new custom alert rule for a Pro+ user.
 *
 * Request body: CreateRuleInput
 * {
 *   name?:                 string           (max 200 chars, default "")
 *   rule_logic?:           "AND" | "OR"     (default "AND")
 *   conditions:            RuleCondition[]  (1–10 conditions required)
 *   notification_channel?: "email" | "in-app" | "both"  (default "in-app")
 *   enabled?:              boolean          (default true)
 *   template_id?:          string | null    (optional provenance)
 * }
 *
 * Response 201: { rule: CustomAlertRule }
 * Response 400: { error: "validation_error", details: string[] }
 * Response 400: { error: "impossible_rule", reason: string }
 * Response 401: not authenticated
 * Response 403: not Pro+
 * Response 429: rate limited
 * Response 500: db_error
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateProUser } from "@/lib/ai/auth";
import {
  validateCreateRuleInput,
  detectImpossibleRule,
  type CreateRuleInput,
  type RuleLogic,
  type NotificationChannel,
} from "@/lib/alerts/rule-engine";

// ---------------------------------------------------------------------------
// Supabase client (user-scoped via Bearer token)
// ---------------------------------------------------------------------------

function makeSupabase(accessToken: string) {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );
}

// ---------------------------------------------------------------------------
// POST /api/alerts/rules/create
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest): Promise<NextResponse> {
  // Rate limit: 20 rule creations per minute per IP
  const { success } = await rateLimitDb(request, { window: 60, max: 20 });
  if (!success) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  // Authenticate — Pro+ only
  const auth = await authenticateProUser(request.headers.get("authorization"));
  if (!auth.ok) return auth.response;

  // Parse body
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // Validate input shape
  const validation = validateCreateRuleInput(body);
  if (!validation.valid) {
    return NextResponse.json(
      { error: "validation_error", details: validation.errors },
      { status: 400 }
    );
  }

  const input = body as unknown as CreateRuleInput;

  // Check for impossible rule logic (AND with contradictory thresholds)
  const impossibility = detectImpossibleRule(
    input.conditions,
    (input.rule_logic as RuleLogic) ?? "AND"
  );
  if (impossibility.impossible) {
    return NextResponse.json(
      { error: "impossible_rule", reason: impossibility.reason },
      { status: 400 }
    );
  }

  // Build the DB payload
  const payload = {
    user_id: auth.userId,
    name: typeof input.name === "string" ? input.name.trim() : "",
    rule_logic: (input.rule_logic as RuleLogic) ?? "AND",
    conditions: input.conditions,
    notification_channel:
      (input.notification_channel as NotificationChannel) ?? "in-app",
    enabled: typeof input.enabled === "boolean" ? input.enabled : true,
    template_id: input.template_id ?? null,
    updated_at: new Date().toISOString(),
  };

  const supabase = makeSupabase(auth.accessToken);

  const { data: rule, error: insertError } = await supabase
    .from("alerts_custom_rules")
    .insert(payload)
    .select()
    .single();

  if (insertError) {
    console.error("[alerts/rules/create POST] Insert error:", insertError);
    return NextResponse.json(
      { error: "db_error", message: insertError.message },
      { status: 500 }
    );
  }

  return NextResponse.json({ rule }, { status: 201 });
}
