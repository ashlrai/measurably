/**
 * Free AI uses helper — separate budgets for enhance and scoring.
 *
 * Enhance: 5/day for free users (visible to user)
 * LLM Scoring: 10/day for free users (silent fallback to heuristic)
 *
 * Both reset automatically when 24 hours have passed since last reset.
 */

import { createClient } from "@supabase/supabase-js";

const FREE_ENHANCE_USES_PER_DAY = 5;
const FREE_LLM_SCORES_PER_DAY = 10;
const RESET_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours

// Legacy alias
const FREE_AI_USES_PER_DAY = FREE_ENHANCE_USES_PER_DAY;

interface FreeUsesResult {
  allowed: boolean;
  remaining: number;
  total: number;
  resetsAt: string;
}

type UseBudget = "enhance" | "score";

// Column mappings for each budget
const BUDGET_COLUMNS: Record<UseBudget, { count: string; reset: string }> = {
  enhance: { count: "ai_free_uses_count", reset: "ai_free_uses_reset_at" },
  score: { count: "ai_score_uses_count", reset: "ai_score_uses_reset_at" },
};

const BUDGET_LIMITS: Record<UseBudget, number> = {
  enhance: FREE_ENHANCE_USES_PER_DAY,
  score: FREE_LLM_SCORES_PER_DAY,
};

function makeClient(accessToken: string) {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );
}

async function getAndMaybeReset(
  accessToken: string,
  userId: string,
  budget: UseBudget = "enhance"
): Promise<{ usesCount: number; resetAt: Date }> {
  const cols = BUDGET_COLUMNS[budget];
  const supabase = makeClient(accessToken);

  const { data: user } = await supabase
    .from("users")
    .select(`${cols.count}, ${cols.reset}`)
    .eq("id", userId)
    .single();

  const row = user as Record<string, unknown> | null;
  let usesCount = (row?.[cols.count] as number) ?? 0;
  let resetAt = row?.[cols.reset]
    ? new Date(row[cols.reset] as string)
    : new Date();

  // Reset if 24 hours have passed
  const now = new Date();
  if (now.getTime() - resetAt.getTime() >= RESET_INTERVAL_MS) {
    usesCount = 0;
    resetAt = now;
    await supabase
      .from("users")
      .update({
        [cols.count]: 0,
        [cols.reset]: now.toISOString(),
      } as Record<string, unknown>)
      .eq("id", userId);
  }

  return { usesCount, resetAt };
}

/**
 * Check whether a free user still has AI uses remaining (read-only).
 */
export async function checkFreeAiUses(
  accessToken: string,
  userId: string,
  budget: UseBudget = "enhance"
): Promise<FreeUsesResult> {
  const limit = BUDGET_LIMITS[budget];
  const { usesCount, resetAt } = await getAndMaybeReset(accessToken, userId, budget);
  const remaining = Math.max(0, limit - usesCount);
  const resetsAtDate = new Date(resetAt.getTime() + RESET_INTERVAL_MS);

  return {
    allowed: remaining > 0,
    remaining,
    total: limit,
    resetsAt: resetsAtDate.toISOString(),
  };
}

/**
 * Atomically claim a free AI use with optimistic locking.
 */
export async function claimFreeAiUse(
  accessToken: string,
  userId: string,
  budget: UseBudget = "enhance"
): Promise<FreeUsesResult> {
  const cols = BUDGET_COLUMNS[budget];
  const limit = BUDGET_LIMITS[budget];
  const { usesCount, resetAt } = await getAndMaybeReset(accessToken, userId, budget);
  const remaining = Math.max(0, limit - usesCount);

  if (remaining <= 0) {
    return {
      allowed: false,
      remaining: 0,
      total: limit,
      resetsAt: new Date(resetAt.getTime() + RESET_INTERVAL_MS).toISOString(),
    };
  }

  // Atomically increment only if count matches what we read (optimistic lock)
  const supabase = makeClient(accessToken);
  const { data: updated, error } = await (supabase
    .from("users")
    .update({ [cols.count]: usesCount + 1 } as Record<string, unknown>)
    .eq("id", userId)
    .eq(cols.count, usesCount) // optimistic lock
    .select(cols.count) as any);

  if (error || !updated || updated.length === 0) {
    // Another request beat us — re-check
    return checkFreeAiUses(accessToken, userId, budget);
  }

  const newRemaining = Math.max(0, limit - (usesCount + 1));
  return {
    allowed: true,
    remaining: newRemaining,
    total: limit,
    resetsAt: new Date(resetAt.getTime() + RESET_INTERVAL_MS).toISOString(),
  };
}

/**
 * Roll back a claimed use if the AI call fails.
 */
export async function rollbackFreeAiUse(
  accessToken: string,
  userId: string,
  budget: UseBudget = "enhance"
): Promise<void> {
  const cols = BUDGET_COLUMNS[budget];
  const supabase = makeClient(accessToken);
  const { data } = await supabase
    .from("users")
    .select(cols.count)
    .eq("id", userId)
    .single();

  const current = ((data as unknown) as Record<string, unknown>)?.[cols.count] as number ?? 0;
  if (current > 0) {
    await supabase
      .from("users")
      .update({ [cols.count]: current - 1 } as Record<string, unknown>)
      .eq("id", userId)
      .eq(cols.count, current); // optimistic lock — prevents double-decrement
  }
}

export { FREE_AI_USES_PER_DAY, FREE_ENHANCE_USES_PER_DAY, FREE_LLM_SCORES_PER_DAY };
export type { UseBudget };
