/**
 * Shared auth + tier gate helper for AI API routes.
 *
 * Extracts Bearer token, verifies via Supabase, checks subscription tier.
 * Returns either a success result with the user + supabase client,
 * or an error NextResponse to return immediately.
 */

import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { claimFreeAiUse, type UseBudget } from "@/lib/ai/free-uses";

type AuthSuccess = {
  ok: true;
  userId: string;
  tier: string;
  accessToken: string;
};

type AuthFailure = {
  ok: false;
  response: NextResponse;
};

type AiAuthSuccess = AuthSuccess & { isFreeUse: boolean };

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

  return { ok: true, userId: user.id, tier: tier as string, accessToken };
}

/**
 * Authenticate user and allow if they are Pro+ OR have free AI uses remaining.
 * Returns additional info about whether a free use was consumed.
 */
export async function authenticateAiUser(
  authHeader: string | null,
  budget: UseBudget = "enhance"
): Promise<AiAuthSuccess | AuthFailure> {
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

  // Pro/Team/Enterprise — unlimited access
  if (tier !== "free") {
    return { ok: true, userId: user.id, tier: tier as string, accessToken, isFreeUse: false };
  }

  // AI scoring is unlimited for all authenticated users
  if (budget === "score") {
    return { ok: true, userId: user.id, tier: "free", accessToken, isFreeUse: false };
  }

  // Free tier — atomically claim a free use (check + increment in one step)
  const usage = await claimFreeAiUse(accessToken, user.id, budget);
  if (!usage.allowed) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "upgrade_required", free_uses_exhausted: true },
        { status: 403 }
      ),
    };
  }

  return { ok: true, userId: user.id, tier: "free", accessToken, isFreeUse: true };
}
