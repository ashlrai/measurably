/**
 * POST /api/ai/coaching-feedback
 *
 * Records a user's action on a coaching tip — whether they accepted, dismissed,
 * or applied it to a prompt. Stored in the coaching_feedback table for downstream
 * conversion-funnel and coaching-efficacy analytics.
 *
 * Body:
 *   {
 *     tip_id:           string   — the coaching tip identifier
 *     action:           'accepted' | 'dismissed' | 'applied'
 *     applied_to_prompt?: string — the rewritten prompt (only when action==='applied')
 *   }
 *
 * Response 200:
 *   { id: string, tip_id: string, action: string, created_at: string }
 *
 * Auth: any authenticated user (free or pro). Recording feedback is always free.
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const VALID_ACTIONS = ["accepted", "dismissed", "applied"] as const;
type FeedbackAction = (typeof VALID_ACTIONS)[number];

// ---------------------------------------------------------------------------
// Supabase service client (bypasses RLS for inserts — the route enforces its
// own auth so only the authenticated user's data is written)
// ---------------------------------------------------------------------------

function serviceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

// ---------------------------------------------------------------------------
// Auth helper: extract + verify Bearer token (free + pro users allowed)
// ---------------------------------------------------------------------------

async function authenticateUser(
  authHeader: string | null
): Promise<{ ok: true; userId: string } | { ok: false; response: NextResponse }> {
  if (!authHeader?.startsWith("Bearer ")) {
    return {
      ok: false,
      response: NextResponse.json({ error: "not_authenticated" }, { status: 401 }),
    };
  }

  const accessToken = authHeader.slice(7);
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser(accessToken);

  if (error || !user) {
    return {
      ok: false,
      response: NextResponse.json({ error: "session_expired" }, { status: 401 }),
    };
  }

  return { ok: true, userId: user.id };
}

// ---------------------------------------------------------------------------
// POST handler
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  // Rate-limit: 60 feedback events per minute per IP
  const { success } = await rateLimitDb(request, { window: 60, max: 60 });
  if (!success) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  // Auth
  const auth = await authenticateUser(request.headers.get("authorization"));
  if (!auth.ok) return auth.response;

  // Parse body
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { tip_id, action, applied_to_prompt } = body;

  // Validate tip_id
  if (typeof tip_id !== "string" || tip_id.trim().length === 0) {
    return NextResponse.json(
      { error: "tip_id must be a non-empty string" },
      { status: 400 }
    );
  }

  // Validate action
  if (!VALID_ACTIONS.includes(action as FeedbackAction)) {
    return NextResponse.json(
      { error: `action must be one of: ${VALID_ACTIONS.join(", ")}` },
      { status: 400 }
    );
  }

  // applied_to_prompt is only valid when action === 'applied'
  if (action !== "applied" && applied_to_prompt !== undefined) {
    return NextResponse.json(
      { error: "applied_to_prompt may only be set when action is 'applied'" },
      { status: 400 }
    );
  }

  if (action === "applied") {
    if (
      applied_to_prompt !== undefined &&
      (typeof applied_to_prompt !== "string" || applied_to_prompt.length > 20_000)
    ) {
      return NextResponse.json(
        { error: "applied_to_prompt must be a string under 20,000 characters" },
        { status: 400 }
      );
    }
  }

  // Insert into coaching_feedback
  const supabase = serviceClient();
  const payload = {
    tip_id: tip_id.trim(),
    user_id: auth.userId,
    action: action as FeedbackAction,
    created_at: new Date().toISOString(),
    // The prompt is accepted for backward-compatible clients but processed
    // transiently. Feedback analytics store only the action metadata.
    applied_prompt_snapshot: null,
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error: insertError } = await (supabase.from("coaching_feedback") as any)
    .insert(payload)
    .select("id, tip_id, action, created_at")
    .single();

  if (insertError) {
    console.error("[coaching-feedback] insert error:", insertError);
    return NextResponse.json({ error: "Failed to record feedback" }, { status: 500 });
  }

  console.log("[coaching-feedback]", {
    userId: auth.userId,
    tipId: tip_id,
    action,
  });

  return NextResponse.json(data, { status: 200 });
}
