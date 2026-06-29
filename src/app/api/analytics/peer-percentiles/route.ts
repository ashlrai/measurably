import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";
import type { SubscriptionTier } from "@/lib/stripe/config";
import {
  getPeerPercentileData,
} from "@/lib/supabase/queries";

/**
 * POST /api/analytics/peer-percentiles
 *
 * Returns a user's peer percentile ranking, cohort size, trend arrow,
 * and optional role-based rank. Powers the Pro "You're in the Nth percentile"
 * conversion trigger on the dashboard.
 *
 * Body:
 *   {
 *     token:      string          // Supabase access token (required)
 *     userId:     string          // Target user ID (required)
 *     dimension?: string          // Specific scoring dimension or "overall" (default: "overall")
 *     period?:    "7d"|"30d"|"alltime"  (default: "30d")
 *     role?:      string          // Role label for role-scoped rank (optional)
 *   }
 *
 * Response:
 *   {
 *     score:          number          // User's current average score (0-100)
 *     percentile:     number          // Global percentile rank 0-100
 *     cohortSize:     number          // Number of users in comparison pool
 *     trend:          "improving"|"stable"|"declining"   // vs prior period
 *     roleRank?:      {               // Present only when role provided + ≥2 role peers
 *       rank:         number
 *       cohortSize:   number
 *       role:         string
 *     }
 *     meta: {
 *       dimension:    string
 *       period:       string
 *       cachedAt:     string          // ISO timestamp
 *     }
 *   }
 *
 * Requires Pro subscription (analytics gate).
 * Rate limit: 30 req / 60 s per IP.
 * Response cached 1 h (Cache-Control + surrogate headers).
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const RATE_LIMIT = { window: 60, max: 30 };
const CACHE_TTL_SECONDS = 3600; // 1 hour

const VALID_PERIODS = ["7d", "30d", "alltime"] as const;
type Period = (typeof VALID_PERIODS)[number];

const VALID_DIMENSIONS = [
  "overall",
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
] as const;

type Dimension = (typeof VALID_DIMENSIONS)[number];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface RoleRank {
  rank: number;
  cohortSize: number;
  role: string;
}

export interface PeerPercentileResponse {
  score: number;
  percentile: number;
  cohortSize: number;
  trend: "improving" | "stable" | "declining";
  roleRank?: RoleRank;
  meta: {
    dimension: string;
    period: string;
    cachedAt: string;
  };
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

  // --- Validate token ---
  const token = body.token;
  if (!token || typeof token !== "string" || token.trim() === "") {
    return NextResponse.json({ error: "token is required" }, { status: 401 });
  }

  // --- Validate userId ---
  const userId = body.userId;
  if (!userId || typeof userId !== "string" || userId.trim() === "") {
    return NextResponse.json({ error: "userId is required" }, { status: 400 });
  }

  // --- Validate dimension ---
  const rawDimension = body.dimension ?? "overall";
  if (typeof rawDimension !== "string" || !VALID_DIMENSIONS.includes(rawDimension as Dimension)) {
    return NextResponse.json(
      {
        error: `dimension must be one of: ${VALID_DIMENSIONS.join(", ")}`,
      },
      { status: 400 }
    );
  }
  const dimension = rawDimension as Dimension;

  // --- Validate period ---
  const rawPeriod = body.period ?? "30d";
  if (typeof rawPeriod !== "string" || !VALID_PERIODS.includes(rawPeriod as Period)) {
    return NextResponse.json(
      { error: `period must be one of: ${VALID_PERIODS.join(", ")}` },
      { status: 400 }
    );
  }
  const period = rawPeriod as Period;

  // --- Optional role ---
  const role =
    body.role !== undefined
      ? typeof body.role === "string" && body.role.trim() !== ""
        ? body.role.trim()
        : null
      : null;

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
      return NextResponse.json(
        { error: "Invalid or expired token" },
        { status: 401 }
      );
    }

    // --- IDOR guard: a user may only read their own percentile data ---
    // userId comes from the request body; assert it matches the authenticated
    // identity so a Pro user cannot read another user's scores.
    if (userId !== user.id) {
      return NextResponse.json(
        { error: "Forbidden: userId does not match authenticated user" },
        { status: 403 }
      );
    }

    // --- Tier gate (Pro required) ---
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
          message: "Peer percentile ranking requires a Pro subscription",
        },
        { status: 403 }
      );
    }

    // --- Compute percentile data ---
    const result = await getPeerPercentileData(supabase, userId, dimension, period, role);

    const response: PeerPercentileResponse = {
      score: result.score,
      percentile: result.percentile,
      cohortSize: result.cohortSize,
      trend: result.trend,
      meta: {
        dimension,
        period,
        cachedAt: new Date().toISOString(),
      },
    };

    if (result.roleRank) {
      response.roleRank = result.roleRank;
    }

    return NextResponse.json(response, {
      status: 200,
      headers: {
        "Cache-Control": `public, s-maxage=${CACHE_TTL_SECONDS}, stale-while-revalidate=60`,
        "Surrogate-Control": `max-age=${CACHE_TTL_SECONDS}`,
        "CDN-Cache-Control": `max-age=${CACHE_TTL_SECONDS}`,
      },
    });
  } catch (err) {
    console.error("Peer percentiles API error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
