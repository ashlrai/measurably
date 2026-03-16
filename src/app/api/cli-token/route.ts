import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { randomBytes, createHash } from "crypto";
import { rateLimitDb } from "@/lib/rate-limit-db";

/**
 * POST /api/cli-token — Generate a CLI auth token
 *
 * Requires Bearer auth with a valid Supabase session token.
 * Returns a long-lived CLI token stored hashed in the users table.
 */
export async function POST(request: NextRequest) {
  try {
    const { success } = await rateLimitDb(request, { window: 60, max: 5 });
    if (!success) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const accessToken = authHeader.slice(7);
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
    );

    const { data: { user }, error: authError } = await supabase.auth.getUser(accessToken);
    if (authError || !user) {
      return NextResponse.json({ error: "Invalid token" }, { status: 401 });
    }

    // Generate a random CLI token
    const rawToken = `msr_${randomBytes(32).toString("hex")}`;
    const hashedToken = createHash("sha256").update(rawToken).digest("hex");

    // Store hashed token in users table
    const adminSupabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );

    const { error: updateErr } = await (adminSupabase.from("users") as any)
      .update({ cli_token_hash: hashedToken })
      .eq("id", user.id);

    if (updateErr) {
      console.error("CLI token store error:", updateErr);
      return NextResponse.json({ error: "Failed to store token" }, { status: 500 });
    }

    return NextResponse.json({
      token: rawToken,
      message: "Token generated. Store it securely — it won't be shown again.",
    });
  } catch (err) {
    console.error("CLI token error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * DELETE /api/cli-token — Revoke CLI token
 */
export async function DELETE(request: NextRequest) {
  try {
    const { success } = await rateLimitDb(request, { window: 60, max: 5 });
    if (!success) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const accessToken = authHeader.slice(7);
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
    );

    const { data: { user }, error: authError } = await supabase.auth.getUser(accessToken);
    if (authError || !user) {
      return NextResponse.json({ error: "Invalid token" }, { status: 401 });
    }

    const adminSupabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );

    const { error: revokeErr } = await (adminSupabase.from("users") as any)
      .update({ cli_token_hash: null })
      .eq("id", user.id);

    if (revokeErr) {
      console.error("CLI token revoke error:", revokeErr);
      return NextResponse.json({ error: "Failed to revoke token" }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("CLI token revoke error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
