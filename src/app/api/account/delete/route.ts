import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimit } from "@/lib/rate-limit";
import { getStripe } from "@/lib/stripe/client";

export async function POST(request: NextRequest) {
  try {
    const { success } = rateLimit(request, { window: 60, max: 3 });
    if (!success) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const accessToken = authHeader.slice(7).trim();
    if (!accessToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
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
    const { data: profile } = await adminSupabase.from('users')
      .select('stripe_customer_id, stripe_subscription_id')
      .eq('id', user.id)
      .maybeSingle();

    if (profile?.stripe_subscription_id && process.env.STRIPE_SECRET_KEY) {
      try {
        const stripe = getStripe();
        await stripe.subscriptions.cancel(profile.stripe_subscription_id);
      } catch (stripeErr) {
        console.error("Failed to cancel Stripe subscription:", stripeErr);
      }
    }

    // Delete user data from all tables using service role (avoids silent RLS failures).
    // Raw prompt versions go first so an account cannot be removed while its
    // private prompt content remains orphaned by the SET NULL foreign key.
    const tables = ['prompt_versions', 'personal_records', 'leaderboard_boosts', 'interactions', 'sessions', 'daily_metrics', 'improvement_trends', 'email_logs', 'notification_preferences', 'achievements'];
    for (const table of tables) {
      const { error: delErr } = await adminSupabase.from(table).delete().eq('user_id', user.id);
      if (delErr) {
        console.error(`Delete failed for ${table}`);
        return NextResponse.json({ error: "account_deletion_failed" }, { status: 500 });
      }
    }
    // Duels use challenger_id / opponent_id — not user_id, so need two deletes
    const { error: challengerDeleteError } = await adminSupabase.from('duels').delete().eq('challenger_id', user.id);
    const { error: opponentDeleteError } = await adminSupabase.from('duels').delete().eq('opponent_id', user.id);
    if (challengerDeleteError || opponentDeleteError) {
      console.error("Delete failed for duels");
      return NextResponse.json({ error: "account_deletion_failed" }, { status: 500 });
    }

    // Delete from users table
    const { error: userDeleteError } = await adminSupabase.from('users').delete().eq('id', user.id);
    if (userDeleteError) {
      console.error("Delete failed for users");
      return NextResponse.json({ error: "account_deletion_failed" }, { status: 500 });
    }

    // Delete the auth user
    const { error: authDeleteError } = await adminSupabase.auth.admin.deleteUser(user.id);
    if (authDeleteError) {
      console.error("Delete failed for auth user");
      return NextResponse.json({ error: "account_deletion_failed" }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Delete account error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
