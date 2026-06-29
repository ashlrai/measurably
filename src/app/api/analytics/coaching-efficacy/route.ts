/**
 * POST /api/analytics/coaching-efficacy
 *
 * Returns per-dimension coaching acceptance rates and the average AES delta
 * before vs. after tips were applied, for the authenticated user.
 *
 * Body (all optional):
 *   {
 *     days?: number      — look-back window in days (default 30, max 365)
 *     dimension?: string — filter to a single dimension
 *   }
 *
 * Response 200:
 *   {
 *     user_id: string
 *     period_days: number
 *     overall: {
 *       total: number
 *       accepted: number
 *       dismissed: number
 *       applied: number
 *       acceptanceRatePct: number | null
 *       applyRatePct: number | null
 *     }
 *     byDimension: Record<string, {
 *       total: number
 *       accepted: number
 *       dismissed: number
 *       applied: number
 *       acceptanceRatePct: number | null
 *       avgAesDeltaPrePost: number | null   // avg AES delta for rows with applied prompt
 *     }>
 *     computed_at: string
 *   }
 *
 * Auth: any authenticated user (free or pro).
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { scorePrompt } from "@/lib/scoring/engine";
import { getCoachingAcceptanceRate } from "@/lib/supabase/queries";

// ---------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------

function serviceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

// ---------------------------------------------------------------------------
// Auth helper: extract + verify Bearer token (all authenticated users allowed)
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
// AES delta computation
//
// For each 'applied' feedback row that has an applied_prompt_snapshot, we
// compare the snapshot's score against the user's baseline AES (avg of their
// prompt_score over the look-back window via interactions table).
// ---------------------------------------------------------------------------

async function computeAesDelta(
  userId: string,
  days: number,
  dimension: string | undefined
): Promise<{
  byDimensionDelta: Record<string, number | null>;
  overallDelta: number | null;
}> {
  const supabase = serviceClient();
  const since = new Date();
  since.setDate(since.getDate() - days);
  const sinceISO = since.toISOString();

  // Fetch applied feedback rows with snapshots
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let feedbackQuery = (supabase.from("coaching_feedback") as any)
    .select("tip_id, applied_prompt_snapshot")
    .eq("user_id", userId)
    .eq("action", "applied")
    .gte("created_at", sinceISO)
    .not("applied_prompt_snapshot", "is", null);

  if (dimension) {
    feedbackQuery = feedbackQuery.like("tip_id", `${dimension}%`);
  }

  const { data: appliedRows, error: feedbackErr } = await feedbackQuery;
  if (feedbackErr) throw feedbackErr;

  const applied = (appliedRows ?? []) as {
    tip_id: string;
    applied_prompt_snapshot: string;
  }[];

  if (applied.length === 0) {
    return { byDimensionDelta: {}, overallDelta: null };
  }

  // Compute baseline AES for this user over the window
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: interactionRows, error: intErr } = await (supabase.from("interactions") as any)
    .select("prompt_score")
    .eq("user_id", userId)
    .gte("timestamp", sinceISO);

  if (intErr) throw intErr;

  const interactions = (interactionRows ?? []) as { prompt_score: number }[];
  const baselineAES =
    interactions.length > 0
      ? interactions.reduce((s, r) => s + (r.prompt_score ?? 0), 0) / interactions.length
      : null;

  // For each applied row: score the snapshot, compute delta vs baseline
  const dimDeltas: Record<string, number[]> = {};
  const allDeltas: number[] = [];

  for (const row of applied) {
    const snapshot = row.applied_prompt_snapshot;
    if (!snapshot || snapshot.trim().length < 5) continue;

    let snapshotScore: number;
    try {
      snapshotScore = scorePrompt(snapshot).overall;
    } catch {
      continue; // skip unparseable snapshots
    }

    const baseline = baselineAES ?? snapshotScore; // fallback: delta = 0
    const delta = snapshotScore - baseline;

    // Extract dimension prefix
    const dim = row.tip_id.includes(":") ? row.tip_id.split(":")[0] : row.tip_id;
    if (!dimDeltas[dim]) dimDeltas[dim] = [];
    dimDeltas[dim].push(delta);
    allDeltas.push(delta);
  }

  // Average per dimension
  const byDimensionDelta: Record<string, number | null> = {};
  for (const [dim, deltas] of Object.entries(dimDeltas)) {
    byDimensionDelta[dim] =
      deltas.length > 0
        ? Math.round((deltas.reduce((s, v) => s + v, 0) / deltas.length) * 10) / 10
        : null;
  }

  const overallDelta =
    allDeltas.length > 0
      ? Math.round((allDeltas.reduce((s, v) => s + v, 0) / allDeltas.length) * 10) / 10
      : null;

  return { byDimensionDelta, overallDelta };
}

// ---------------------------------------------------------------------------
// POST handler
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 30 });
  if (!success) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const auth = await authenticateUser(request.headers.get("authorization"));
  if (!auth.ok) return auth.response;

  // Parse optional body
  let body: Record<string, unknown> = {};
  try {
    const text = await request.text();
    if (text.trim().length > 0) {
      body = JSON.parse(text);
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const rawDays = body.days;
  const rawDimension = body.dimension;

  // Validate days
  let days = 30;
  if (rawDays !== undefined) {
    if (typeof rawDays !== "number" || !Number.isInteger(rawDays) || rawDays < 1 || rawDays > 365) {
      return NextResponse.json(
        { error: "days must be an integer between 1 and 365" },
        { status: 400 }
      );
    }
    days = rawDays;
  }

  // Validate dimension
  let dimension: string | undefined;
  if (rawDimension !== undefined) {
    if (typeof rawDimension !== "string" || rawDimension.trim().length === 0) {
      return NextResponse.json(
        { error: "dimension must be a non-empty string" },
        { status: 400 }
      );
    }
    dimension = rawDimension.trim();
  }

  try {
    const supabase = serviceClient();

    // Acceptance rates
    const rates = await getCoachingAcceptanceRate(supabase, auth.userId, dimension, days);

    // AES deltas
    const { byDimensionDelta, overallDelta } = await computeAesDelta(
      auth.userId,
      days,
      dimension
    );

    // Merge delta into byDimension output
    const byDimension: Record<
      string,
      {
        total: number;
        accepted: number;
        dismissed: number;
        applied: number;
        acceptanceRatePct: number | null;
        avgAesDeltaPrePost: number | null;
      }
    > = {};

    for (const [dim, stats] of Object.entries(rates.byDimension)) {
      byDimension[dim] = {
        ...stats,
        avgAesDeltaPrePost: byDimensionDelta[dim] ?? null,
      };
    }

    // Add any dimension that has delta data but no feedback rows (edge case)
    for (const [dim, delta] of Object.entries(byDimensionDelta)) {
      if (!byDimension[dim]) {
        byDimension[dim] = {
          total: 0,
          accepted: 0,
          dismissed: 0,
          applied: 0,
          acceptanceRatePct: null,
          avgAesDeltaPrePost: delta,
        };
      }
    }

    return NextResponse.json(
      {
        user_id: auth.userId,
        period_days: days,
        overall: {
          total: rates.total,
          accepted: rates.accepted,
          dismissed: rates.dismissed,
          applied: rates.applied,
          acceptanceRatePct: rates.acceptanceRatePct,
          applyRatePct: rates.applyRatePct,
          avgAesDeltaPrePost: overallDelta,
        },
        byDimension,
        computed_at: new Date().toISOString(),
      },
      { status: 200 }
    );
  } catch (err) {
    console.error("[coaching-efficacy] unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
