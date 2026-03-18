import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";

export async function GET(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 10 });
  if (!success) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  const token = request.nextUrl.searchParams.get("token");
  if (!token || token.length < 10) {
    return NextResponse.json({ error: "invalid_token" }, { status: 400 });
  }

  const adminClient = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  const { data } = await (adminClient.from("extension_auth_tokens") as any)
    .select("access_token, refresh_token, user_email, expires_at")
    .eq("linking_token", token)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();

  if (!data) {
    return NextResponse.json({ pending: true }, { status: 202 });
  }

  // Delete immediately (one-time use)
  await (adminClient.from("extension_auth_tokens") as any)
    .delete()
    .eq("linking_token", token);

  return NextResponse.json({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    email: data.user_email,
  });
}
