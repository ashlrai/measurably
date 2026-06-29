import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";
import type { SubscriptionTier } from "@/lib/stripe/config";
import {
  computeDimensionBenchmarks,
  VALID_PERIODS,
  type BenchmarkPeriod,
  type CohortFilter,
  type DimensionBenchmarks,
} from "@/lib/leaderboard/dimension-benchmarks";

/**
 * GET /api/analytics/dimension-benchmarks
 *
 * Returns per-dimension percentile rankings for the authenticated user,
 * segmented by time period and optional cohort filters. This is the
 * Team tier's "benchmark hunger" conversion trigger.
 *
 * Query params:
 *   period?       "7d" | "30d" | "alltime"  (default: "30d")
 *   tool?         string  — filter cohort to users of the same tool
 *   role?         string  — filter cohort to users with the same role
 *   companyId?    string  — filter cohort to the same company (Team tier only)
 *
 * Auth: Bearer token in Authorization header.
 *
 * Response:
 * {
 *   specificity: {
 *     userScore: number,        // 0-100
 *     percentile: number,       // 0-100 (higher = better)
 *     cohortAvg: number,
 *     cohortMedian: number,
 *     cohortSize: number,
 *     nearestBetter: [{ handle: string, score: number }, ...],
 *     nearestWorse:  [{ handle: string, score: number }, ...],
 *   },
 *   contextEngineering: { ... },
 *   taskDecomposition:  { ... },
 *   iterationQuality:   { ... },
 *   tokenEfficiency:    { ... },
 *   outputSpecification:{ ... },
 *   meta: {
 *     period: string,
 *     filter: object,
 *     cachedAt: string,
 *   }
 * }
 *
 * Tier access:
 *   - pro/team/enterprise: full access (analytics gate)
 *   - team/enterprise:     companyId cohort filter enabled
 *   - free: 403 upgrade_required
 *
 * Rate limit: 30 req / 60 s per IP.
 * Cache TTL: 1 hour (Cache-Control s-maxage).
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const RATE_LIMIT = { window: 60, max: 30 };
const CACHE_TTL_SECONDS = 3600;

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest) {
  // --- Rate limit ---
  const { success: rateLimitOk } = await rateLimitDb(request, RATE_LIMIT);
  if (!rateLimitOk) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  // --- Auth ---
  const authHeader = request.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return NextResponse.json(
      { error: "Missing or invalid Authorization header" },
      { status: 401 }
    );
  }
  const accessToken = authHeader.slice(7).trim();
  if (!accessToken) {
    return NextResponse.json(
      { error: "Missing or invalid Authorization header" },
      { status: 401 }
    );
  }

  // --- Parse query params ---
  const url = new URL(request.url);
  const rawPeriod = url.searchParams.get("period") ?? "30d";

  if (!VALID_PERIODS.includes(rawPeriod as BenchmarkPeriod)) {
    return NextResponse.json(
      { error: `period must be one of: ${VALID_PERIODS.join(", ")}` },
      { status: 400 }
    );
  }
  const period = rawPeriod as BenchmarkPeriod;

  const rawTool = url.searchParams.get("tool");
  const rawRole = url.searchParams.get("role");
  const rawCompanyId = url.searchParams.get("companyId");

  const filter: CohortFilter = {};
  if (rawTool) filter.tool = rawTool;
  if (rawRole) filter.role = rawRole;
  if (rawCompanyId) filter.companyId = rawCompanyId;

  try {
    // --- Build Supabase client ---
    const supabase = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        global: {
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      }
    );

    // --- Validate token + get user ---
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(accessToken);

    if (authError || !user) {
      return NextResponse.json(
        { error: "Invalid or expired token" },
        { status: 401 }
      );
    }

    // --- Fetch subscription tier ---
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

    // --- Tier gate: requires Pro or above ---
    if (!hasAccess(tier, "analytics")) {
      return NextResponse.json(
        {
          error: "upgrade_required",
          message: "Dimension benchmarking requires a Pro subscription",
        },
        { status: 403 }
      );
    }

    // --- companyId cohort filter requires Team tier or above ---
    if (filter.companyId && tier !== "team" && tier !== "enterprise") {
      return NextResponse.json(
        {
          error: "upgrade_required",
          message: "Company cohort filtering requires a Team subscription",
        },
        { status: 403 }
      );
    }

    // --- Compute benchmarks ---
    const benchmarks: DimensionBenchmarks = await computeDimensionBenchmarks(
      supabase,
      user.id,
      period,
      filter
    );

    const responseBody = {
      ...benchmarks,
      meta: {
        period,
        filter,
        cachedAt: new Date().toISOString(),
      },
    };

    return NextResponse.json(responseBody, {
      status: 200,
      headers: {
        "Cache-Control": `public, s-maxage=${CACHE_TTL_SECONDS}, stale-while-revalidate=60`,
        "Surrogate-Control": `max-age=${CACHE_TTL_SECONDS}`,
        "CDN-Cache-Control": `max-age=${CACHE_TTL_SECONDS}`,
      },
    });
  } catch (err) {
    console.error("Dimension benchmarks API error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
