import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { checkFreeAiUses } from "@/lib/ai/free-uses";

/**
 * GET /api/ai/usage
 * Returns free AI uses status for the authenticated user.
 */
export async function GET(request: NextRequest) {
  try {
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

    const usage = await checkFreeAiUses(accessToken, user.id);
    return NextResponse.json({
      used: usage.total - usage.remaining,
      remaining: usage.remaining,
      total: usage.total,
      resetsAt: usage.resetsAt,
      tier: "free",
    });
  } catch (err) {
    console.error("[AI Usage] Error:", err);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
