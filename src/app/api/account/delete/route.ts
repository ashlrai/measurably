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

    // Service-role client for all admin writes (bypasses RLS)
    const adminSupabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );

    // Cancel Stripe subscription if exists
    const { data: profile } = await (adminSupabase.from('users') as any)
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

    // Delete user data from all tables using service role (avoids silent RLS failures)
    const tables = ['personal_records', 'leaderboard_boosts', 'interactions', 'sessions', 'daily_metrics', 'improvement_trends', 'email_logs', 'notification_preferences', 'achievements'];
    for (const table of tables) {
      const { error: delErr } = await (adminSupabase.from(table) as any).delete().eq('user_id', user.id);
      if (delErr) console.error(`Delete failed for ${table}:`, delErr);
    }
    // Duels use challenger_id / opponent_id — not user_id, so need two deletes
    await (adminSupabase.from('duels') as any).delete().eq('challenger_id', user.id);
    await (adminSupabase.from('duels') as any).delete().eq('opponent_id', user.id);

    // Delete from users table
    await (adminSupabase.from('users') as any).delete().eq('id', user.id);

    // Delete the auth user
    await adminSupabase.auth.admin.deleteUser(user.id);

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Delete account error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
