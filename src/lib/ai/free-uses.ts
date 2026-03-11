/**
 * Free AI uses helper — 3 AI rewrites/scores per week for free users.
 *
 * Resets automatically when 7 days have passed since last reset.
 */

import { createClient } from "@supabase/supabase-js";

const FREE_AI_USES_PER_WEEK = 3;
const RESET_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

interface FreeUsesResult {
  allowed: boolean;
  remaining: number;
  total: number;
  resetsAt: string;
}

/**
 * Check whether a free user still has AI uses remaining.
 * If the reset window has elapsed, resets the counter.
 */
export async function checkFreeAiUses(
  accessToken: string,
  userId: string
): Promise<FreeUsesResult> {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );

  const { data: user } = await supabase
    .from("users")
    .select("ai_free_uses_count, ai_free_uses_reset_at")
    .eq("id", userId)
    .single();

  const row = user as Record<string, unknown> | null;
  let usesCount = (row?.ai_free_uses_count as number) ?? 0;
  let resetAt = row?.ai_free_uses_reset_at
    ? new Date(row.ai_free_uses_reset_at as string)
    : new Date();

  // Reset if 7 days have passed
  const now = new Date();
  if (now.getTime() - resetAt.getTime() >= RESET_INTERVAL_MS) {
    usesCount = 0;
    resetAt = now;
    await supabase
      .from("users")
      .update({
        ai_free_uses_count: 0,
        ai_free_uses_reset_at: now.toISOString(),
      } as Record<string, unknown>)
      .eq("id", userId);
  }

  const remaining = Math.max(0, FREE_AI_USES_PER_WEEK - usesCount);
  const resetsAtDate = new Date(resetAt.getTime() + RESET_INTERVAL_MS);

  return {
    allowed: remaining > 0,
    remaining,
    total: FREE_AI_USES_PER_WEEK,
    resetsAt: resetsAtDate.toISOString(),
  };
}

/**
 * Increment the free uses counter after a successful AI call.
 */
export async function incrementFreeAiUses(
  accessToken: string,
  userId: string
): Promise<void> {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );

  // Try atomic increment via RPC, fall back to read-modify-write
  const { error: rpcError } = await supabase.rpc("increment_ai_free_uses" as never, {
    user_id_param: userId,
  } as never);

  if (rpcError) {
    // RPC doesn't exist — fall back to read-modify-write
    const { data } = await supabase
      .from("users")
      .select("ai_free_uses_count")
      .eq("id", userId)
      .single();

    const current = (data as Record<string, unknown>)?.ai_free_uses_count as number ?? 0;
    await supabase
      .from("users")
      .update({ ai_free_uses_count: current + 1 } as Record<string, unknown>)
      .eq("id", userId);
  }
}

export { FREE_AI_USES_PER_WEEK };
