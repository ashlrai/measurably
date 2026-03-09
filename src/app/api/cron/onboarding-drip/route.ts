import { NextRequest, NextResponse } from "next/server";

/**
 * GET /api/cron/onboarding-drip
 *
 * Called by Vercel Cron daily at 9:00 AM UTC.
 * Invokes the Supabase onboarding-drip edge function to send
 * welcome (day 0), day 3, and day 7 onboarding emails.
 */
export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

  const response = await fetch(
    `${supabaseUrl}/functions/v1/onboarding-drip`,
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
    console.error("onboarding-drip edge function failed:", response.status, body);
    return NextResponse.json(
      { error: "Edge function failed", status: response.status },
      { status: 502 }
    );
  }

  const result = await response.json();
  return NextResponse.json({ success: true, result });
}
