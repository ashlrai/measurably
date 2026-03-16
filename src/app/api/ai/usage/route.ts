import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { checkFreeAiUses } from "@/lib/ai/free-uses";
import { rateLimitDb } from "@/lib/rate-limit-db";

/**
 * GET /api/ai/usage
 * Returns free AI uses status for the authenticated user.
 */
export async function GET(request: NextRequest) {
  try {
    const { success } = await rateLimitDb(request, { window: 60, max: 30 });
    if (!success) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "not_authenticated" }, { status: 401 });
    }

    const accessToken = authHeader.slice(7);
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
    );

    const { data: { user }, error } = await supabase.auth.getUser(accessToken);
    if (error || !user) {
      return NextResponse.json({ error: "session_expired" }, { status: 401 });
    }

    // Check tier
    const { data: userData } = await supabase
      .from("users")
      .select("subscription_tier")
      .eq("id", user.id)
      .single();

    const tier = (userData as Record<string, unknown>)?.subscription_tier ?? "free";

    if (tier !== "free") {
      // Pro/Team/Enterprise get unlimited
      return NextResponse.json({
        used: 0,
        remaining: -1, // -1 = unlimited
        total: -1,
        resetsAt: null,
        tier,
      });
    }

    const [enhanceUsage, scoreUsage] = await Promise.all([
      checkFreeAiUses(accessToken, user.id, "enhance"),
      checkFreeAiUses(accessToken, user.id, "score"),
    ]);
    return NextResponse.json({
      // Legacy fields (enhance budget) for backward compat
      used: enhanceUsage.total - enhanceUsage.remaining,
      remaining: enhanceUsage.remaining,
      total: enhanceUsage.total,
      resetsAt: enhanceUsage.resetsAt,
      tier: "free",
      // New: separate budgets
      enhance: {
        used: enhanceUsage.total - enhanceUsage.remaining,
        remaining: enhanceUsage.remaining,
        total: enhanceUsage.total,
        resetsAt: enhanceUsage.resetsAt,
      },
      score: {
        used: scoreUsage.total - scoreUsage.remaining,
        remaining: scoreUsage.remaining,
        total: scoreUsage.total,
        resetsAt: scoreUsage.resetsAt,
      },
    });
  } catch (err) {
    console.error("[AI Usage] Error:", err);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
