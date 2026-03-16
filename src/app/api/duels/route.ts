import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { rateLimitDb } from "@/lib/rate-limit-db";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const VALID_DIMENSIONS = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
  "overall",
];

function generateInviteCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  // Rejection sampling to avoid modulo bias (256 % 56 = 32, first 32 chars would be ~33% more likely)
  const limit = Math.floor(256 / chars.length) * chars.length;
  const result: string[] = [];
  while (result.length < 8) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    for (const b of bytes) {
      if (b < limit) result.push(chars[b % chars.length]);
      if (result.length === 8) break;
    }
  }
  return result.join("");
}

function authenticatedClient(accessToken: string) {
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );
}

// ---------------------------------------------------------------------------
// GET /api/duels — list user's duels
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 30 });
  if (!success) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Missing or invalid Authorization header" }, { status: 401 });
    }

    const accessToken = authHeader.slice(7);
    const supabase = authenticatedClient(accessToken);

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(accessToken);

    if (authError || !user) {
      return NextResponse.json({ error: "Invalid or expired token" }, { status: 401 });
    }

    // Fetch duels where user is challenger or opponent
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: duels, error } = await (supabase.from("duels") as any)
      .select("*")
      .or(`challenger_id.eq.${user.id},opponent_id.eq.${user.id}`)
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Duels fetch error:", error);
      return NextResponse.json({ error: "Failed to fetch duels" }, { status: 500 });
    }

    // Add computed fields
    const now = Date.now();
    const enriched = (duels ?? []).map((d: Record<string, unknown>) => ({
      ...d,
      time_remaining_ms: Math.max(0, new Date(d.ends_at as string).getTime() - now),
      is_challenger: d.challenger_id === user.id,
    }));

    return NextResponse.json({ duels: enriched });
  } catch (err) {
    console.error("Duels API error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

// ---------------------------------------------------------------------------
// POST /api/duels — create a new duel
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 10 });
  if (!success) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Missing or invalid Authorization header" }, { status: 401 });
    }

    const accessToken = authHeader.slice(7);
    const supabase = authenticatedClient(accessToken);

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(accessToken);

    if (authError || !user) {
      return NextResponse.json({ error: "Invalid or expired token" }, { status: 401 });
    }

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const dimension = body.dimension as string;
    if (!dimension || !VALID_DIMENSIONS.includes(dimension)) {
      return NextResponse.json(
        { error: `Invalid dimension. Must be one of: ${VALID_DIMENSIONS.join(", ")}` },
        { status: 400 }
      );
    }

    const now = new Date();
    const endsAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const inviteCode = generateInviteCode();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: duel, error: insertError } = await (supabase.from("duels") as any)
      .insert({
        challenger_id: user.id,
        opponent_id: null,
        dimension,
        status: "pending",
        invite_code: inviteCode,
        challenger_score: 0,
        opponent_score: 0,
        challenger_prompts: 0,
        opponent_prompts: 0,
        winner_id: null,
        starts_at: now.toISOString(),
        ends_at: endsAt.toISOString(),
        created_at: now.toISOString(),
      })
      .select("*")
      .single();

    if (insertError) {
      console.error("Duel creation error:", insertError);
      return NextResponse.json({ error: "Failed to create duel" }, { status: 500 });
    }

    return NextResponse.json({
      duel,
      invite_link: `${process.env.NEXT_PUBLIC_APP_URL ?? "https://measurably.dev"}/dashboard/duels?join=${inviteCode}`,
    });
  } catch (err) {
    console.error("Duels API error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
