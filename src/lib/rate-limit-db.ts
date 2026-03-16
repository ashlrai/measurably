import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";

/**
 * Supabase-backed rate limiter (works across serverless instances).
 * Same interface as the in-memory rateLimit().
 */
export async function rateLimitDb(
  request: NextRequest,
  options: { window?: number; max?: number } = {}
): Promise<{ success: boolean; remaining: number }> {
  const { window = 60, max = 60 } = options;

  const ip = getClientIP(request);
  const key = `${ip}:${window}:${max}`;

  // Create client per-call per project convention (avoids stale singleton on cold start)
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  try {
    const { data, error } = await supabase.rpc("check_rate_limit", {
      p_key: key,
      p_window_seconds: window,
      p_max_requests: max,
    });

    if (error) {
      console.error("Rate limit DB error:", error);
      // Fail closed on DB errors
      return { success: false, remaining: 0 };
    }

    const result = data?.[0] ?? { allowed: true, remaining: max };
    return {
      success: result.allowed,
      remaining: result.remaining,
    };
  } catch (err) {
    console.error("Rate limit error:", err);
    // Fail closed
    return { success: false, remaining: 0 };
  }
}

function getClientIP(request: NextRequest): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown"
  );
}
