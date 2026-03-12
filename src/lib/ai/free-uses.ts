/**
 * Free AI uses helper — 5 AI rewrites/scores per day for free users.
 *
 * Resets automatically when 24 hours have passed since last reset.
 */

import { createClient } from "@supabase/supabase-js";

const FREE_AI_USES_PER_DAY = 5;
const RESET_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours

interface FreeUsesResult {
  allowed: boolean;
  remaining: number;
  total: number;
  resetsAt: string;
}

function makeClient(accessToken: string) {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );
}

async function getAndMaybeReset(
  accessToken: string,
  userId: string
): Promise<{ usesCount: number; resetAt: Date }> {
  const supabase = makeClient(accessToken);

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

  // Reset if 24 hours have passed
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

  return { usesCount, resetAt };
}

/**
 * Check whether a free user still has AI uses remaining (read-only).
 * Use this for display/status endpoints that don't consume a use.
 */
export async function checkFreeAiUses(
  accessToken: string,
  userId: string
): Promise<FreeUsesResult> {
  const { usesCount, resetAt } = await getAndMaybeReset(accessToken, userId);
  const remaining = Math.max(0, FREE_AI_USES_PER_DAY - usesCount);
  const resetsAtDate = new Date(resetAt.getTime() + RESET_INTERVAL_MS);

  return {
    allowed: remaining > 0,
    remaining,
    total: FREE_AI_USES_PER_DAY,
    resetsAt: resetsAtDate.toISOString(),
  };
}

/**
 * Atomically claim a free AI use: checks remaining AND increments in one step.
 * Returns allowed: false if no uses remain (does not increment in that case).
 * This prevents the race condition where concurrent requests both read remaining=1.
 */
export async function claimFreeAiUse(
  accessToken: string,
  userId: string
): Promise<FreeUsesResult> {
  const { usesCount, resetAt } = await getAndMaybeReset(accessToken, userId);
  const remaining = Math.max(0, FREE_AI_USES_PER_DAY - usesCount);

  if (remaining <= 0) {
    return {
      allowed: false,
      remaining: 0,
      total: FREE_AI_USES_PER_DAY,
      resetsAt: new Date(resetAt.getTime() + RESET_INTERVAL_MS).toISOString(),
    };
  }

  // Atomically increment only if count matches what we read (optimistic lock)
  const supabase = makeClient(accessToken);
  const { data: updated, error } = await (supabase
    .from("users")
    .update({ ai_free_uses_count: usesCount + 1 } as Record<string, unknown>)
    .eq("id", userId)
    .eq("ai_free_uses_count", usesCount) // optimistic lock
    .select("ai_free_uses_count") as any);

  if (error || !updated || updated.length === 0) {
    // Another request beat us — re-check
    return checkFreeAiUses(accessToken, userId);
  }

  const newRemaining = Math.max(0, FREE_AI_USES_PER_DAY - (usesCount + 1));
  return {
    allowed: true,
    remaining: newRemaining,
    total: FREE_AI_USES_PER_DAY,
    resetsAt: new Date(resetAt.getTime() + RESET_INTERVAL_MS).toISOString(),
  };
}

/**
 * Roll back a claimed use if the AI call fails.
 */
export async function rollbackFreeAiUse(
  accessToken: string,
  userId: string
): Promise<void> {
  const supabase = makeClient(accessToken);
  const { data } = await supabase
    .from("users")
    .select("ai_free_uses_count")
    .eq("id", userId)
    .single();

  const current = (data as Record<string, unknown>)?.ai_free_uses_count as number ?? 0;
  if (current > 0) {
    await supabase
      .from("users")
      .update({ ai_free_uses_count: current - 1 } as Record<string, unknown>)
      .eq("id", userId)
      .eq("ai_free_uses_count", current); // optimistic lock — prevents double-decrement
  }
}

export { FREE_AI_USES_PER_DAY };
