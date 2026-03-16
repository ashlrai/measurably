import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";

export async function POST(request: NextRequest) {
  try {
    const { success } = await rateLimitDb(request, { window: 300, max: 3 });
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

    // Cancel Stripe subscription if exists
    const { data: profile } = await (supabase.from('users') as any)
      .select('stripe_customer_id, stripe_subscription_id')
      .eq('id', user.id)
      .maybeSingle();

    if (profile?.stripe_subscription_id && process.env.STRIPE_SECRET_KEY) {
      try {
        const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
        await stripe.subscriptions.cancel(profile.stripe_subscription_id);
      } catch (stripeErr) {
        console.error("Failed to cancel Stripe subscription:", stripeErr);
      }
    }

    // Delete user data from all tables (RLS cascades handle most)
    const tables = ['personal_records', 'leaderboard_boosts', 'interactions', 'sessions', 'daily_metrics', 'improvement_trends', 'email_logs', 'notification_preferences', 'achievements'];
    for (const table of tables) {
      await (supabase.from(table) as any).delete().eq('user_id', user.id);
    }

    // Delete from users table
    await (supabase.from('users') as any).delete().eq('id', user.id);

    // Delete the auth user using admin client
    const adminSupabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );
    await adminSupabase.auth.admin.deleteUser(user.id);

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Delete account error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
