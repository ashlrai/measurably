import { NextRequest, NextResponse } from "next/server";

/**
 * GET /api/cron/aggregate-daily
 *
 * Called by Vercel Cron daily at 2:00 AM UTC.
 * Invokes the Supabase aggregate-daily edge function.
 */
export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("[aggregate-daily] Missing required env vars");
    return NextResponse.json({ error: "config_error" }, { status: 500 });
  }

  try {
    const response = await fetch(
      `${supabaseUrl}/functions/v1/aggregate-daily`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${serviceRoleKey}`,
          "Content-Type": "application/json",
        },
      }
    );

    if (!response.ok) {
      const body = await response.text();
      console.error("aggregate-daily edge function failed:", response.status, body);
      return NextResponse.json(
        { error: "Edge function failed", status: response.status },
        { status: 502 }
      );
    }

    const result = await response.json();
    return NextResponse.json({ success: true, result });
  } catch (err) {
    console.error("[aggregate-daily] Unexpected error:", err);
    return NextResponse.json(
      { error: "Internal error", details: String(err) },
      { status: 500 }
    );
  }
}
