import { NextRequest } from "next/server";

/**
 * Simple in-memory rate limiter.
 *
 * Uses a Map keyed by IP address to track request counts within a sliding
 * window. Expired entries are cleaned up automatically on each call.
 *
 * NOTE: This is per-process — it resets on deploy and doesn't share state
 * across serverless instances. For production at scale, swap in Redis.
 */

type Entry = {
  count: number;
  resetAt: number; // epoch ms
};

const store = new Map<string, Entry>();

// Clean up expired entries every 60 seconds to prevent memory leaks
let lastCleanup = Date.now();
const CLEANUP_INTERVAL_MS = 60_000;

function cleanup(now: number) {
  if (now - lastCleanup < CLEANUP_INTERVAL_MS) return;
  lastCleanup = now;
  for (const [key, entry] of store) {
    if (now >= entry.resetAt) {
      store.delete(key);
    }
  }
}

/**
 * Check whether a request should be allowed.
 *
 * @param request  The incoming NextRequest (used to extract the client IP)
 * @param options  `window` — time window in seconds; `max` — max requests per window
 * @returns        `{ success, remaining }` — whether the request is allowed
 */
export function rateLimit(
  request: NextRequest,
  options: { window: number; max: number }
): { success: boolean; remaining: number } {
  const now = Date.now();
  cleanup(now);

  // Extract IP from headers (works behind Vercel / proxies)
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    request.headers.get("x-real-ip") ??
    "unknown";

  const key = `${ip}:${options.window}:${options.max}`;
  const entry = store.get(key);

  if (!entry || now >= entry.resetAt) {
    // First request in a new window
    store.set(key, { count: 1, resetAt: now + options.window * 1000 });
    return { success: true, remaining: options.max - 1 };
  }

  entry.count += 1;

  if (entry.count > options.max) {
    return { success: false, remaining: 0 };
  }

  return { success: true, remaining: options.max - entry.count };
}
