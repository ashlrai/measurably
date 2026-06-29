import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";
import type { SubscriptionTier } from "@/lib/stripe/config";

/**
 * GET /api/batch-score-history
 *
 * Paginated retrieval of PromptScoreRecord[] for the authenticated user.
 *
 * Query params:
 *   limit       number of records per page (1–200, default 50)
 *   offset      zero-based record offset   (default 0)
 *   dateRange   ISO start,ISO end          e.g. 2025-01-01,2025-06-29
 *   aggregate   daily | weekly             rollup stats instead of raw rows
 *
 * Response shape (raw):
 *   { total: number, limit: number, offset: number, records: PromptScoreRecord[] }
 *
 * Response shape (aggregated):
 *   { total_buckets: number, aggregate: "daily"|"weekly", buckets: AggregateBucket[] }
 *
 * Requires Authorization: Bearer <supabase_access_token>
 * Requires Pro subscription (export gate).
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface DimensionsBreakdown {
  specificity: number;
  contextEngineering: number;
  taskDecomposition: number;
  iterationQuality: number;
  tokenEfficiency: number;
  outputSpecification: number;
}

export interface PromptScoreRecord {
  id: string;
  session_id: string;
  timestamp: string;
  tool: string;
  promptText: string | null;
  score: number;
  dimensions: DimensionsBreakdown | null;
  tags: string[];
  categories: string[];
  token_count: number;
  scoring_method: string | null;
  metadata: Record<string, unknown> | null;
}

export interface AggregateBucket {
  bucket: string;          // ISO date (daily) or ISO week start (weekly)
  record_count: number;
  avg_score: number;
  min_score: number;
  max_score: number;
  p25_score: number;
  p50_score: number;
  p75_score: number;
  avg_dimensions: DimensionsBreakdown | null;
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 30 });
  if (!success) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    // ---------- Auth ----------
    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json(
        { error: "Missing or invalid Authorization header" },
        { status: 401 }
      );
    }

    const accessToken = authHeader.slice(7);

    const supabase = createClient<Database>(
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
      return NextResponse.json({ error: "Invalid or expired token" }, { status: 401 });
    }

    // ---------- Tier gate ----------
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
    if (!hasAccess(tier, "export")) {
      return NextResponse.json(
        { error: "upgrade_required", message: "Batch history requires a Pro subscription" },
        { status: 403 }
      );
    }

    // ---------- Parse params ----------
    const { searchParams } = new URL(request.url);

    const rawLimit = parseInt(searchParams.get("limit") ?? "50", 10);
    const limit = isNaN(rawLimit) || rawLimit < 1 ? 50 : Math.min(rawLimit, 200);

    const rawOffset = parseInt(searchParams.get("offset") ?? "0", 10);
    const offset = isNaN(rawOffset) || rawOffset < 0 ? 0 : rawOffset;

    const aggregateParam = searchParams.get("aggregate");
    if (aggregateParam && !["daily", "weekly"].includes(aggregateParam)) {
      return NextResponse.json(
        { error: "Invalid aggregate. Use daily or weekly." },
        { status: 400 }
      );
    }
    const aggregate = aggregateParam as "daily" | "weekly" | null;

    // Date range
    let sinceTimestamp: string | null = null;
    let untilTimestamp: string | null = null;

    const dateRangeParam = searchParams.get("dateRange");
    if (dateRangeParam) {
      const parts = dateRangeParam.split(",");
      if (parts.length !== 2 || !isValidDate(parts[0]) || !isValidDate(parts[1])) {
        return NextResponse.json(
          { error: "Invalid dateRange. Use ISO format: YYYY-MM-DD,YYYY-MM-DD" },
          { status: 400 }
        );
      }
      sinceTimestamp = `${parts[0]}T00:00:00.000Z`;
      untilTimestamp = `${parts[1]}T23:59:59.999Z`;
    }

    // ---------- Fetch interactions ----------
    // Build base query — user_id filter enforces ownership (RLS also covers this)
    type InteractionRow = Database["public"]["Tables"]["interactions"]["Row"];

    let query = supabase
      .from("interactions")
      .select("*", { count: "exact" })
      .eq("user_id", user.id)
      .order("timestamp", { ascending: false });

    if (sinceTimestamp) query = query.gte("timestamp", sinceTimestamp);
    if (untilTimestamp) query = query.lte("timestamp", untilTimestamp);

    if (!aggregate) {
      // Paginated raw fetch
      query = query.range(offset, offset + limit - 1);
    }
    // For aggregate we fetch all matching rows (within date range) then group
    // client-side. A production system would push this to a DB function, but
    // this keeps the implementation dependency-free.

    const { data: rawRows, error: rowsErr, count } = await query;
    if (rowsErr) throw rowsErr;

    const rows = (rawRows ?? []) as InteractionRow[];

    // ---------- Build PromptScoreRecord[] ----------
    const records: PromptScoreRecord[] = rows.map((r) => {
      const dims = r.dimensions_json as Record<string, number> | null;
      return {
        id: r.id,
        session_id: r.session_id,
        timestamp: r.timestamp,
        tool: r.tool,
        promptText: r.raw_prompt ?? null,
        score: r.prompt_score,
        dimensions: dims
          ? {
              specificity: dims.specificity ?? 0,
              contextEngineering: dims.contextEngineering ?? 0,
              taskDecomposition: dims.taskDecomposition ?? 0,
              iterationQuality: dims.iterationQuality ?? 0,
              tokenEfficiency: dims.tokenEfficiency ?? 0,
              outputSpecification: dims.outputSpecification ?? 0,
            }
          : null,
        // tags / categories are stored in metadata if present
        tags: extractStringArray(r.metadata, "tags"),
        categories: extractStringArray(r.metadata, "categories"),
        token_count: r.token_count,
        scoring_method: r.scoring_method ?? null,
        metadata: r.metadata ?? null,
      };
    });

    // ---------- Aggregation ----------
    if (aggregate) {
      const buckets = buildAggregateBuckets(records, aggregate);
      return NextResponse.json({
        total_buckets: buckets.length,
        aggregate,
        date_range: dateRangeParam
          ? { since: dateRangeParam.split(",")[0], until: dateRangeParam.split(",")[1] }
          : null,
        buckets,
      });
    }

    // ---------- Paginated raw response ----------
    return NextResponse.json({
      total: count ?? 0,
      limit,
      offset,
      date_range: dateRangeParam
        ? { since: dateRangeParam.split(",")[0], until: dateRangeParam.split(",")[1] }
        : null,
      records,
    });
  } catch (err) {
    console.error("Batch score history API error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isValidDate(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s).getTime());
}

function extractStringArray(
  metadata: Record<string, unknown> | null,
  key: string
): string[] {
  if (!metadata) return [];
  const val = metadata[key];
  if (!Array.isArray(val)) return [];
  return val.filter((v): v is string => typeof v === "string");
}

/**
 * Groups PromptScoreRecord[] into daily or weekly buckets and computes
 * rollup statistics: avg, min, max, p25, p50 (median), p75 per bucket.
 * Also averages each dimension across the bucket.
 */
function buildAggregateBuckets(
  records: PromptScoreRecord[],
  mode: "daily" | "weekly"
): AggregateBucket[] {
  const bucketMap = new Map<string, PromptScoreRecord[]>();

  for (const r of records) {
    const key = getBucketKey(r.timestamp, mode);
    const existing = bucketMap.get(key);
    if (existing) {
      existing.push(r);
    } else {
      bucketMap.set(key, [r]);
    }
  }

  const buckets: AggregateBucket[] = [];

  for (const [bucket, recs] of bucketMap) {
    const scores = recs.map((r) => r.score).sort((a, b) => a - b);
    const n = scores.length;

    buckets.push({
      bucket,
      record_count: n,
      avg_score: roundTo2(scores.reduce((s, v) => s + v, 0) / n),
      min_score: scores[0],
      max_score: scores[n - 1],
      p25_score: percentile(scores, 25),
      p50_score: percentile(scores, 50),
      p75_score: percentile(scores, 75),
      avg_dimensions: averageDimensions(recs),
    });
  }

  // Sort chronologically
  buckets.sort((a, b) => a.bucket.localeCompare(b.bucket));
  return buckets;
}

/**
 * Returns the ISO date string for the start of the bucket.
 * Daily → YYYY-MM-DD
 * Weekly → YYYY-MM-DD of the Monday of the week
 */
function getBucketKey(timestamp: string, mode: "daily" | "weekly"): string {
  const d = new Date(timestamp);
  if (mode === "daily") {
    return d.toISOString().split("T")[0];
  }
  // ISO week: find Monday
  const day = d.getUTCDay(); // 0=Sun
  const daysToMonday = (day === 0 ? -6 : 1 - day);
  const monday = new Date(d);
  monday.setUTCDate(d.getUTCDate() + daysToMonday);
  return monday.toISOString().split("T")[0];
}

/**
 * Interpolated percentile over a sorted array.
 */
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const frac = idx - lo;
  return roundTo2(sorted[lo] * (1 - frac) + sorted[hi] * frac);
}

function roundTo2(n: number): number {
  return Math.round(n * 100) / 100;
}

const DIMENSION_KEYS: (keyof DimensionsBreakdown)[] = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
];

function averageDimensions(records: PromptScoreRecord[]): DimensionsBreakdown | null {
  const withDims = records.filter((r) => r.dimensions !== null);
  if (withDims.length === 0) return null;

  const result = {} as DimensionsBreakdown;
  for (const k of DIMENSION_KEYS) {
    const sum = withDims.reduce((s, r) => s + (r.dimensions![k] ?? 0), 0);
    result[k] = roundTo2(sum / withDims.length);
  }
  return result;
}
