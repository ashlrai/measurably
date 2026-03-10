/**
 * Shared auth + tier gate helper for AI API routes.
 *
 * Extracts Bearer token, verifies via Supabase, checks subscription tier.
 * Returns either a success result with the user + supabase client,
 * or an error NextResponse to return immediately.
 */

import { NextResponse } from "next/server";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

type AuthSuccess = {
  ok: true;
  userId: string;
  tier: string;
  supabase: SupabaseClient;
};

type AuthFailure = {
  ok: false;
  response: NextResponse;
};

export async function authenticateProUser(
  authHeader: string | null
): Promise<AuthSuccess | AuthFailure> {
  if (!authHeader?.startsWith("Bearer ")) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "not_authenticated" },
        { status: 401 }
      ),
    };
  }

  const accessToken = authHeader.slice(7);

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    }
  );

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser(accessToken);

  if (authError || !user) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "session_expired" },
        { status: 401 }
      ),
    };
  }

  // Lookup subscription tier
  const { data: userData } = await supabase
    .from("users")
    .select("subscription_tier")
    .eq("id", user.id)
    .single();

  const tier =
    (userData as Record<string, unknown>)?.subscription_tier ?? "free";

  if (tier === "free") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "upgrade_required" },
        { status: 403 }
      ),
    };
  }

  return { ok: true, userId: user.id, tier: tier as string, supabase };
}
