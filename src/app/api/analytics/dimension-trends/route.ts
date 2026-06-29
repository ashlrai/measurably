import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";
import type { SubscriptionTier } from "@/lib/stripe/config";

/**
 * POST /api/analytics/dimension-trends
 *
 * Returns per-dimension historical scores, rolling averages, trend lines,
 * volatility, and best/worst week — feeds the Pro "see which dimensions are
 * improving most" view and the leaderboard dimension-specific sorting.
 *
 * Body:
 *   {
 *     token:     string               // Supabase access token (required)
 *     startDate?: string              // YYYY-MM-DD (default: 90 days ago)
 *     endDate?:   string              // YYYY-MM-DD (default: today)
 *   }
 *
 * Response (one entry per dimension):
 *   Array<{
 *     dimension:      DimensionKey
 *     scores:         number[]
 *     timestamps:     string[]        // ISO timestamps aligned with scores
 *     weeklyAverage:  number[]        // 7-day rolling avg (null-padded leading)
 *     monthlyAverage: number[]        // 30-day rolling avg (null-padded leading)
 *     trendLine:      { slope: number; intercept: number; r2: number }
 *     volatility:     number          // population std-dev of scores
 *     bestWeek:       { weekStart: string; avg: number } | null
 *     worstWeek:      { weekStart: string; avg: number } | null
 *   }>
 *
 * Requires Pro subscription (analytics gate).
 * Rate limit: 20 req / 60 s per IP.
 * Max date range: 90 days.
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MAX_RANGE_DAYS = 90;
const RATE_LIMIT = { window: 60, max: 20 };

const DIMENSION_KEYS = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
] as const;

type DimensionKey = (typeof DIMENSION_KEYS)[number];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface TrendLine {
  slope: number;
  intercept: number;
  r2: number;
}

interface WeekStat {
  weekStart: string;
  avg: number;
}

export interface DimensionTrend {
  dimension: DimensionKey;
  scores: number[];
  timestamps: string[];
  weeklyAverage: (number | null)[];
  monthlyAverage: (number | null)[];
  trendLine: TrendLine;
  volatility: number;
  bestWeek: WeekStat | null;
  worstWeek: WeekStat | null;
}

// ---------------------------------------------------------------------------
// Math helpers
// ---------------------------------------------------------------------------

function roundTo2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Population standard deviation of an array.
 * Returns 0 for zero-length or single-element arrays.
 */
function stdDev(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  const mean = values.reduce((s, v) => s + v, 0) / n;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / n;
  return roundTo2(Math.sqrt(variance));
}

/**
 * Ordinary-least-squares linear regression.
 * x values are 0-based indices so the slope unit is "score per sample".
 * Returns { slope, intercept, r2 }.
 */
function linearRegression(values: number[]): TrendLine {
  const n = values.length;
  if (n === 0) return { slope: 0, intercept: 0, r2: 0 };
  if (n === 1) return { slope: 0, intercept: roundTo2(values[0]), r2: 1 };

  const xs = values.map((_, i) => i);
  const meanX = xs.reduce((s, v) => s + v, 0) / n;
  const meanY = values.reduce((s, v) => s + v, 0) / n;

  let ssXY = 0;
  let ssXX = 0;
  for (let i = 0; i < n; i++) {
    ssXY += (xs[i] - meanX) * (values[i] - meanY);
    ssXX += (xs[i] - meanX) ** 2;
  }

  const slope = ssXX === 0 ? 0 : ssXY / ssXX;
  const intercept = meanY - slope * meanX;

  // R² = 1 - SS_res / SS_tot
  const predicted = xs.map((x) => slope * x + intercept);
  const ssTot = values.reduce((s, v) => s + (v - meanY) ** 2, 0);
  const ssRes = values.reduce((s, v, i) => s + (v - predicted[i]) ** 2, 0);
  const r2 = ssTot === 0 ? 1 : roundTo2(1 - ssRes / ssTot);

  return { slope: roundTo2(slope), intercept: roundTo2(intercept), r2 };
}

/**
 * Rolling average over a window (trailing).
 * Positions with fewer than `window` preceding samples return null.
 */
function rollingAverage(values: number[], window: number): (number | null)[] {
  return values.map((_, i) => {
    if (i + 1 < window) return null;
    const slice = values.slice(i + 1 - window, i + 1);
    return roundTo2(slice.reduce((s, v) => s + v, 0) / slice.length);
  });
}

/**
 * ISO date string for the Monday of the week containing `date` (UTC).
 */
function isoWeekMonday(date: Date): string {
  const day = date.getUTCDay(); // 0 = Sunday
  const daysToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(date);
  monday.setUTCDate(date.getUTCDate() + daysToMonday);
  return monday.toISOString().split("T")[0];
}

/**
 * Group scores by ISO week (Monday) and compute averages.
 * Returns { bestWeek, worstWeek } or null if no data.
 */
function weekStats(
  scores: number[],
  timestamps: string[]
): { bestWeek: WeekStat | null; worstWeek: WeekStat | null } {
  if (scores.length === 0) return { bestWeek: null, worstWeek: null };

  const weekMap = new Map<string, number[]>();
  for (let i = 0; i < scores.length; i++) {
    const key = isoWeekMonday(new Date(timestamps[i]));
    const bucket = weekMap.get(key);
    if (bucket) bucket.push(scores[i]);
    else weekMap.set(key, [scores[i]]);
  }

  let best: WeekStat | null = null;
  let worst: WeekStat | null = null;

  for (const [weekStart, vals] of weekMap) {
    const avg = roundTo2(vals.reduce((s, v) => s + v, 0) / vals.length);
    if (!best || avg > best.avg) best = { weekStart, avg };
    if (!worst || avg < worst.avg) worst = { weekStart, avg };
  }

  return { bestWeek: best, worstWeek: worst };
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function isValidDate(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s).getTime());
}

function daysBetween(a: Date, b: Date): number {
  return Math.round(Math.abs(b.getTime() - a.getTime()) / 86_400_000);
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  // --- Rate limit ---
  const { success: rateLimitOk } = await rateLimitDb(request, RATE_LIMIT);
  if (!rateLimitOk) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  // --- Parse body ---
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // --- Extract + validate token ---
  const token = body.token;
  if (!token || typeof token !== "string" || token.trim() === "") {
    return NextResponse.json(
      { error: "token is required" },
      { status: 401 }
    );
  }

  // --- Date range ---
  const today = new Date();
  today.setUTCHours(23, 59, 59, 999);

  const defaultStart = new Date(today);
  defaultStart.setUTCDate(today.getUTCDate() - MAX_RANGE_DAYS + 1);
  defaultStart.setUTCHours(0, 0, 0, 0);

  let startDate: Date;
  let endDate: Date;

  const rawStart = body.startDate;
  const rawEnd = body.endDate;

  if (rawStart !== undefined) {
    if (typeof rawStart !== "string" || !isValidDate(rawStart)) {
      return NextResponse.json(
        { error: "startDate must be a valid ISO date (YYYY-MM-DD)" },
        { status: 400 }
      );
    }
    startDate = new Date(`${rawStart}T00:00:00.000Z`);
  } else {
    startDate = defaultStart;
  }

  if (rawEnd !== undefined) {
    if (typeof rawEnd !== "string" || !isValidDate(rawEnd)) {
      return NextResponse.json(
        { error: "endDate must be a valid ISO date (YYYY-MM-DD)" },
        { status: 400 }
      );
    }
    endDate = new Date(`${rawEnd}T23:59:59.999Z`);
  } else {
    endDate = today;
  }

  if (startDate > endDate) {
    return NextResponse.json(
      { error: "startDate must not be after endDate" },
      { status: 400 }
    );
  }

  if (daysBetween(startDate, endDate) > MAX_RANGE_DAYS) {
    return NextResponse.json(
      { error: `Date range must not exceed ${MAX_RANGE_DAYS} days` },
      { status: 400 }
    );
  }

  try {
    // --- Auth ---
    const supabase = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        global: {
          headers: { Authorization: `Bearer ${token}` },
        },
      }
    );

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(token);

    if (authError || !user) {
      return NextResponse.json({ error: "Invalid or expired token" }, { status: 401 });
    }

    // --- Tier gate (Pro required for analytics) ---
    const { data: userData, error: userError } = await supabase
      .from("users")
      .select("subscription_tier")
      .eq("id", user.id)
      .single();

    if (userError || !userData) {
      return NextResponse.json({ error: "User not found" }, { status: 400 });
    }

    const tier =
      ((userData as Record<string, unknown>).subscription_tier as SubscriptionTier) ?? "free";

    if (!hasAccess(tier, "analytics")) {
      return NextResponse.json(
        {
          error: "upgrade_required",
          message: "Dimension trends requires a Pro subscription",
        },
        { status: 403 }
      );
    }

    // --- Fetch interactions within date range (user-scoped via RLS + explicit filter) ---
    type InteractionRow = Database["public"]["Tables"]["interactions"]["Row"];

    const { data: rawRows, error: rowsErr } = await supabase
      .from("interactions")
      .select("timestamp, dimensions_json, prompt_score")
      .eq("user_id", user.id)
      .gte("timestamp", startDate.toISOString())
      .lte("timestamp", endDate.toISOString())
      .order("timestamp", { ascending: true });

    if (rowsErr) throw rowsErr;

    const rows = (rawRows ?? []) as Pick<
      InteractionRow,
      "timestamp" | "dimensions_json" | "prompt_score"
    >[];

    // --- Build per-dimension time series ---
    const trends: DimensionTrend[] = DIMENSION_KEYS.map((dim) => {
      // Extract dimension scores for rows that have dimensions_json
      const points: { score: number; timestamp: string }[] = [];

      for (const row of rows) {
        const dims = row.dimensions_json as Record<string, number> | null;
        if (!dims) continue;
        const score = dims[dim];
        if (typeof score !== "number") continue;
        points.push({ score, timestamp: row.timestamp });
      }

      const scores = points.map((p) => p.score);
      const timestamps = points.map((p) => p.timestamp);

      const weekly = rollingAverage(scores, 7);
      const monthly = rollingAverage(scores, 30);
      const trend = linearRegression(scores);
      const volatility = stdDev(scores);
      const { bestWeek, worstWeek } = weekStats(scores, timestamps);

      return {
        dimension: dim,
        scores,
        timestamps,
        weeklyAverage: weekly,
        monthlyAverage: monthly,
        trendLine: trend,
        volatility,
        bestWeek,
        worstWeek,
      };
    });

    return NextResponse.json(
      {
        trends,
        meta: {
          startDate: startDate.toISOString().split("T")[0],
          endDate: endDate.toISOString().split("T")[0],
          totalInteractions: rows.length,
        },
      },
      { status: 200 }
    );
  } catch (err) {
    console.error("Dimension trends API error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
