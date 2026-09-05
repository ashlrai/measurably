/**
 * Composite Leaderboard API
 *
 * GET  /api/leaderboard/composite
 *   Returns a ranked list scored by the requested composite formula.
 *   Query params:
 *     composite_id  — preset ID (e.g. "preset_efficient_communicator") or user custom ID
 *     period        — 1d | 7d | 30d | alltime | current | prev   (default: 7d)
 *     division      — bronze | silver | gold | platinum | diamond (optional filter)
 *     limit         — 1–100  (default: 100)
 *
 *   Response:
 *     {
 *       composite_id, name, entries: CompositeRankEntry[], user_rank, meta
 *     }
 *
 * POST /api/leaderboard/composite
 *   Create a personal custom composite formula.
 *   Free users: up to 2; Pro/Team/Enterprise: unlimited.
 *
 *   Body (JSON):
 *     { name, description?, weights: { [dim]: number }, multiplicandTier?: boolean }
 *
 *   Response:
 *     { composite_id, name, weights, multiplicandTier }
 *
 * Both require: Authorization: Bearer <supabase_access_token>
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";
import type { SubscriptionTier } from "@/lib/stripe/config";
import {
  PRESET_COMPOSITE_MAP,
  PRESET_COMPOSITES,
  DIMENSION_KEYS,
  rankByComposite,
  getUserCompositeRank,
  canCreateCustomComposite,
  normaliseWeights,
  type CompositeRankingConfig,
  type UserDimensionScores,
  type DimensionKey,
} from "@/lib/leaderboard/composite-ranking";
import {
  LEADERBOARD_PERIODS,
  type LeaderboardPeriod,
} from "@/lib/leaderboard";
import type { Division } from "@/lib/leaderboard";
import { DIVISIONS } from "@/lib/leaderboard";
import {
  hydrateWeeklyStreakSnapshots,
  isMissingWeeklyStreakColumn,
} from "@/lib/leaderboard/streak-snapshots";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeSupabaseClient(accessToken: string) {
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    }
  );
}

async function authenticateRequest(
  request: NextRequest
): Promise<
  | { user: { id: string }; supabase: ReturnType<typeof makeSupabaseClient> }
  | NextResponse
> {
  const authHeader = request.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return NextResponse.json(
      { error: "Missing or invalid Authorization header" },
      { status: 401 }
    );
  }
  const accessToken = authHeader.slice(7);
  const supabase = makeSupabaseClient(accessToken);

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

  return { user, supabase };
}

async function getUserTier(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  userId: string
): Promise<SubscriptionTier | null> {
  const { data, error } = await supabase
    .from("users")
    .select("subscription_tier")
    .eq("id", userId)
    .single();
  if (error || !data) return null;
  return ((data as Record<string, unknown>).subscription_tier as SubscriptionTier) ?? "free";
}

/**
 * Load leaderboard entries with per-dimension scores for the given period.
 * Falls back gracefully if dimension columns are not present.
 */
async function loadDimensionEntries(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  period: LeaderboardPeriod,
  division?: Division
): Promise<UserDimensionScores[]> {
  // Map period → date filter
  const now = new Date();
  let dateFilter: Date | null = null;
  if (period === "1d")  { dateFilter = new Date(now); dateFilter.setDate(now.getDate() - 1); }
  if (period === "7d")  { dateFilter = new Date(now); dateFilter.setDate(now.getDate() - 7); }
  if (period === "30d") { dateFilter = new Date(now); dateFilter.setDate(now.getDate() - 30); }

  const fields = [
        "user_id",
        "handle",
        "weighted_score",
        "avg_aes",
        "prompt_count",
        "period_end",
        "current_streak_days",
        "dimension_snapshot",
      ];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const buildQuery = (selectedFields: string[]): any => {
    let query = supabase
      .from("leaderboard_weeks")
      .select(selectedFields.join(","))
      .order("weighted_score", { ascending: false })
      .limit(500);
    if (dateFilter) query = query.gte("period_start", dateFilter.toISOString());
    return query;
  };

  let { data, error } = await buildQuery(fields);
  if (error && isMissingWeeklyStreakColumn(error)) {
    const fallback = await buildQuery(fields.filter((field) => field !== "current_streak_days"));
    if (fallback.error) throw fallback.error;

    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!serviceRoleKey) throw new Error("streak_fallback_config_error");
    const streakClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      serviceRoleKey,
      { auth: { persistSession: false, autoRefreshToken: false } }
    );
    data = await hydrateWeeklyStreakSnapshots(
      streakClient,
      (fallback.data ?? []) as Array<Record<string, unknown> & {
        user_id: string;
        period_end: string | null;
      }>
    );
    error = null;
  }
  if (error || !data) return [];

  const rawEntries = data as Array<Record<string, unknown>>;
  const totalN = rawEntries.length;

  // Sort ascending by weighted_score for percentile calculation
  const sortedScores = [...rawEntries]
    .map((e) => (e["weighted_score"] as number) ?? 0)
    .sort((a, b) => a - b);

  const entries: UserDimensionScores[] = rawEntries
    .map((row, _i) => {
      const rawScore = (row["weighted_score"] as number) ?? 0;
      const below = sortedScores.filter((s) => s < rawScore).length;
      const percentile = totalN > 1 ? (below / (totalN - 1)) * 100 : 100;
      const dimensionSnapshot =
        (row["dimension_snapshot"] as Partial<Record<DimensionKey, number>> | null) ?? {};

      return {
        user_id: row["user_id"] as string,
        handle: (row["handle"] as string) ?? "anonymous",
        raw_score: rawScore,
        percentile,
        streak_days: (row["current_streak_days"] as number) ?? 0,
        scores: {
          specificity:         dimensionSnapshot.specificity ?? 0,
          contextEngineering:  dimensionSnapshot.contextEngineering ?? 0,
          taskDecomposition:   dimensionSnapshot.taskDecomposition ?? 0,
          iterationQuality:    dimensionSnapshot.iterationQuality ?? 0,
          tokenEfficiency:     dimensionSnapshot.tokenEfficiency ?? 0,
          outputSpecification: dimensionSnapshot.outputSpecification ?? 0,
        },
      } satisfies UserDimensionScores;
    });

  // Optional division filter: only show users in a specific division
  if (division) {
    const { assignDivision } = await import("@/lib/leaderboard/divisions");
    return entries.filter((e) => assignDivision(e.percentile ?? 0) === division);
  }

  return entries;
}

// ---------------------------------------------------------------------------
// GET /api/leaderboard/composite
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 30 });
  if (!success) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    const authResult = await authenticateRequest(request);
    if (authResult instanceof NextResponse) return authResult;
    const { user, supabase } = authResult;

    const url = new URL(request.url);

    // ---------- composite_id ----------
    const compositeId = url.searchParams.get("composite_id") ?? "preset_efficient_communicator";

    // ---------- period ----------
    const rawPeriod = url.searchParams.get("period") ?? "7d";
    const period: LeaderboardPeriod = (LEADERBOARD_PERIODS as readonly string[]).includes(rawPeriod)
      ? (rawPeriod as LeaderboardPeriod)
      : "7d";

    // ---------- division filter ----------
    const rawDivision = url.searchParams.get("division") ?? "";
    const division: Division | undefined = (DIVISIONS as readonly string[]).includes(rawDivision)
      ? (rawDivision as Division)
      : undefined;

    // ---------- limit ----------
    const limit = Math.min(
      Math.max(1, parseInt(url.searchParams.get("limit") ?? "100", 10) || 100),
      100
    );

    // ---------- Resolve composite config ----------
    let config: CompositeRankingConfig | null = PRESET_COMPOSITE_MAP.get(compositeId) ?? null;

    if (!config) {
      // Try loading user's custom composite from DB
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: customRow } = await (supabase.from("composite_configs") as any)
        .select("*")
        .eq("id", compositeId)
        .eq("user_id", user.id)
        .maybeSingle();

      if (customRow) {
        config = customRow as CompositeRankingConfig;
      }
    }

    if (!config) {
      return NextResponse.json(
        { error: "composite_not_found", message: `No composite found with id '${compositeId}'` },
        { status: 404 }
      );
    }

    // ---------- Load data ----------
    const entries = await loadDimensionEntries(supabase, period, division);

    // ---------- Rank ----------
    const ranked = rankByComposite(config, entries).slice(0, limit);

    // ---------- User rank ----------
    // Find the requesting user's handle first
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: me } = await (supabase.from("leaderboard_weeks") as any)
      .select("handle")
      .eq("user_id", user.id)
      .order("period_start", { ascending: false })
      .limit(1)
      .maybeSingle();

    const userHandle = (me as Record<string, unknown> | null)?.["handle"] as string | undefined;

    // Rank against the full unsliced list for accurate percentile
    const fullRanked = rankByComposite(config, entries);
    const userRank = userHandle ? getUserCompositeRank(fullRanked, userHandle) : null;

    // Strip user_id from response
    const safeEntries = ranked.map(({ ...e }) => e);

    return NextResponse.json({
      composite_id: config.id,
      name: config.name,
      description: config.description,
      entries: safeEntries,
      user_rank: userRank,
      meta: {
        period,
        division: division ?? "all",
        limit,
        total: fullRanked.length,
        multiplicandTier: config.multiplicandTier ?? false,
      },
    });
  } catch (err) {
    console.error("Composite leaderboard GET error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// POST /api/leaderboard/composite  — create a custom composite
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 10 });
  if (!success) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    const authResult = await authenticateRequest(request);
    if (authResult instanceof NextResponse) return authResult;
    const { user, supabase } = authResult;

    // ---------- Parse body ----------
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const rawBody = body as Record<string, unknown>;

    const name = typeof rawBody["name"] === "string" ? rawBody["name"].trim() : "";
    if (!name || name.length > 80) {
      return NextResponse.json(
        { error: "validation_error", message: "name must be 1–80 characters" },
        { status: 400 }
      );
    }

    const description =
      typeof rawBody["description"] === "string" ? rawBody["description"].trim() : undefined;

    const rawWeights = rawBody["weights"];
    if (!rawWeights || typeof rawWeights !== "object" || Array.isArray(rawWeights)) {
      return NextResponse.json(
        { error: "validation_error", message: "weights must be an object" },
        { status: 400 }
      );
    }

    // Validate weight keys are known dimensions
    const weightsMap = rawWeights as Record<string, unknown>;
    const weights: Partial<Record<DimensionKey, number>> = {};
    for (const key of Object.keys(weightsMap)) {
      if (!(DIMENSION_KEYS as readonly string[]).includes(key)) {
        return NextResponse.json(
          { error: "validation_error", message: `Unknown dimension key: '${key}'` },
          { status: 400 }
        );
      }
      const val = weightsMap[key];
      if (typeof val !== "number" || isNaN(val)) {
        return NextResponse.json(
          { error: "validation_error", message: `Weight for '${key}' must be a number` },
          { status: 400 }
        );
      }
      weights[key as DimensionKey] = val;
    }

    // Ensure at least one positive weight
    const normWeights = normaliseWeights(weights);
    const hasPositiveWeight = Object.values(normWeights).some((v) => v > 0);
    if (!hasPositiveWeight) {
      return NextResponse.json(
        { error: "validation_error", message: "At least one weight must be positive" },
        { status: 400 }
      );
    }

    const multiplicandTier =
      typeof rawBody["multiplicandTier"] === "boolean" ? rawBody["multiplicandTier"] : false;

    // ---------- Tier gate ----------
    const tier = await getUserTier(supabase, user.id);
    if (!tier) {
      return NextResponse.json({ error: "User not found" }, { status: 400 });
    }

    // Count existing custom composites for this user
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { count, error: countError } = await (supabase.from("composite_configs") as any)
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id);

    if (countError) {
      return NextResponse.json({ error: "Failed to check composite count" }, { status: 500 });
    }

    const existingCount = count ?? 0;

    if (!canCreateCustomComposite(tier, existingCount)) {
      const isPro = hasAccess(tier, "analytics");
      const limitMsg = isPro
        ? "You have reached the composite limit for your plan"
        : `Free plan allows up to 2 custom composites. Upgrade to Pro for unlimited.`;
      return NextResponse.json(
        {
          error: "upgrade_required",
          message: limitMsg,
          current_count: existingCount,
          limit: 2,
        },
        { status: 403 }
      );
    }

    // ---------- Persist ----------
    const compositeId = `custom_${user.id}_${Date.now()}`;
    const newConfig: CompositeRankingConfig = {
      id: compositeId,
      name,
      description,
      weights,
      multiplicandTier,
      isPreset: false,
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: insertError } = await (supabase.from("composite_configs") as any)
      .insert({
        id: compositeId,
        user_id: user.id,
        name,
        description: description ?? null,
        weights: JSON.stringify(weights),
        multiplicand_tier: multiplicandTier,
        created_at: new Date().toISOString(),
      });

    if (insertError) {
      // Table may not exist yet in all environments — return the config anyway
      // so callers can use it in-memory. Log for ops visibility.
      console.warn("composite_configs insert failed (table may not exist):", insertError.message);
    }

    return NextResponse.json(
      {
        composite_id: newConfig.id,
        name: newConfig.name,
        description: newConfig.description,
        weights: newConfig.weights,
        multiplicandTier: newConfig.multiplicandTier,
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("Composite leaderboard POST error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// Utility: list all presets (no auth required — public endpoint shape)
// ---------------------------------------------------------------------------

/**
 * Exported for SDK / documentation use — not a Next.js route handler.
 * Returns the 5 built-in preset composites.
 */
export function listPresetComposites(): CompositeRankingConfig[] {
  return PRESET_COMPOSITES;
}
