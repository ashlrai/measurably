import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getStripe } from "@/lib/stripe/client";
import { rateLimitDb } from "@/lib/rate-limit-db";

/**
 * POST /api/stripe/portal
 *
 * Creates a Stripe Customer Portal session for billing management.
 * Body: { customerId: string }
 */
export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 10 });
  if (!success) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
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

    // Look up the authenticated user's Stripe customer ID from the database
    // instead of trusting client-supplied values.
    const { data: userData, error: userError } = await supabase
      .from("users")
      .select("stripe_customer_id")
      .eq("id", user.id)
      .single();

    if (userError || !userData) {
      return NextResponse.json({ error: "User not found" }, { status: 400 });
    }

    const customerId = (userData as Record<string, unknown>).stripe_customer_id as string | null;
    if (!customerId) {
      return NextResponse.json(
        { error: "No Stripe customer ID associated with this account" },
        { status: 400 }
      );
    }

    const stripe = getStripe();
    const RAW_ORIGIN = request.headers.get("origin") ?? "";
    const ALLOWED_ORIGINS = ["https://measurably.dev", "http://localhost:3000"];
    const origin = ALLOWED_ORIGINS.includes(RAW_ORIGIN) ? RAW_ORIGIN : "https://measurably.dev";

    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: `${origin}/dashboard/settings`,
    });

    return NextResponse.json({ url: session.url });
  } catch (err) {
    console.error("Stripe portal error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
