/**
 * POST /api/gamification/achievements
 *
 * Returns a user's full achievement graph (unlocked, in-progress, locked-but-closeable).
 *
 * Body (JSON):
 *   includeLocked  — boolean (default false); include fully locked achievements
 *
 * Response:
 *   totalUnlocked         — count of unlocked achievements
 *   totalAvailable        — total defined achievements
 *   nextMilestones        — top-5 closest-to-completion locked achievements
 *   recentUnlocks         — up to 10 most recently unlocked achievements
 *   allAchievements       — full list (only when includeLocked=true)
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import {
  checkAchievementsV2,
  buildAchievementGraph,
  type UserStatsV2,
  type UserAchievementRow,
  type PromptPatternType,
  type LeaderboardDivision,
  ALL_PROMPT_PATTERNS,
} from "@/lib/gamification/achievements-v2";

export const maxDuration = 15;

export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 30 });
  if (!success) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  // --- Auth ---
  const authHeader = request.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return NextResponse.json(
      { error: "Missing or invalid Authorization header" },
      { status: 401 }
    );
  }
  const accessToken = authHeader.slice(7);

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const userId = user.id;

  // --- Parse body ---
  let body: Record<string, unknown> = {};
  try {
    body = await request.json();
  } catch {
    // empty body is fine — all fields are optional
  }
  const includeLocked = body.includeLocked === true;

  try {
    // -------------------------------------------------------------------------
    // Fetch persisted achievement rows
    // -------------------------------------------------------------------------
    const { data: achievementRows, error: achError } = await supabase
      .from("user_achievements")
      .select("id, user_id, achievement_id, unlocked_at, visibility, progress_percent")
      .eq("user_id", userId)
      .order("unlocked_at", { ascending: false });

    if (achError) {
      console.error("[Achievements] fetch error:", achError);
      return NextResponse.json(
        { error: "db_error", message: "Failed to fetch achievements" },
        { status: 500 }
      );
    }

    const persistedRows = (achievementRows ?? []) as UserAchievementRow[];

    // -------------------------------------------------------------------------
    // Build UserStatsV2 from DB data
    // -------------------------------------------------------------------------
    const stats = await buildUserStatsV2(supabase, userId);

    // -------------------------------------------------------------------------
    // Evaluate achievements
    // -------------------------------------------------------------------------
    const evaluated = checkAchievementsV2(stats, persistedRows);

    // -------------------------------------------------------------------------
    // Persist any newly unlocked achievements (best-effort, don't fail response)
    // -------------------------------------------------------------------------
    const persistedIds = new Set(persistedRows.map((r) => r.achievement_id));
    const newUnlocks = evaluated.filter(
      (a) => a.isUnlocked && !persistedIds.has(a.id)
    );

    if (newUnlocks.length > 0) {
      const now = new Date().toISOString();
      supabase
        .from("user_achievements")
        .upsert(
          newUnlocks.map((a) => ({
            user_id: userId,
            achievement_id: a.id,
            unlocked_at: now,
            visibility: "public",
            progress_percent: 100,
          })),
          { onConflict: "user_id,achievement_id", ignoreDuplicates: true }
        )
        .then(({ error: upsertErr }) => {
          if (upsertErr) {
            console.error("[Achievements] upsert error:", upsertErr);
          }
        });
    }

    // -------------------------------------------------------------------------
    // Build and return the achievement graph
    // -------------------------------------------------------------------------
    const baseUrl =
      process.env.NEXT_PUBLIC_APP_URL ?? "https://measurably.dev";
    const graph = buildAchievementGraph(
      includeLocked ? evaluated : evaluated.filter((a) => a.isUnlocked || a.progress > 0),
      `${baseUrl}/achievements`,
      includeLocked
    );

    return NextResponse.json(graph);
  } catch (err: unknown) {
    console.error("[Achievements] Error:", err);
    return NextResponse.json(
      { error: "api_error", message: "Internal server error" },
      { status: 500 }
    );
  }
}

// ---------------------------------------------------------------------------
// Helper: assemble UserStatsV2 from Supabase queries
// ---------------------------------------------------------------------------

async function buildUserStatsV2(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  userId: string
): Promise<UserStatsV2> {
  // Run all DB queries in parallel
  const [
    metricsResult,
    streakResult,
    leaderboardResult,
    templateResult,
    experimentResult,
    exportResult,
    analyticsResult,
    patternResult,
  ] = await Promise.allSettled([
    // Latest dimension averages from daily_metrics (most recent 7 days)
    supabase
      .from("daily_metrics")
      .select(
        "avg_aes, avg_specificity, avg_context_engineering, avg_task_decomposition, avg_iteration_quality, avg_token_efficiency, avg_output_specification, created_at"
      )
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(7),

    // Streak data
    supabase
      .from("streaks")
      .select("current_streak_days, max_streak_days, last_activity_date")
      .eq("user_id", userId)
      .maybeSingle(),

    // Leaderboard division
    supabase
      .from("leaderboard_divisions")
      .select("division")
      .eq("user_id", userId)
      .maybeSingle(),

    // Shared template contributions
    supabase
      .from("templates")
      .select("id", { count: "exact", head: true })
      .eq("created_by", userId)
      .eq("is_shared", true),

    // A/B test count
    supabase
      .from("experiment_runs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId),

    // Export count (analytics events table — best effort)
    supabase
      .from("analytics_events")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("event_type", "export"),

    // Analytics API call count (distinct endpoints used)
    supabase
      .from("analytics_events")
      .select("event_type", { count: "exact", head: true })
      .eq("user_id", userId)
      .like("event_type", "analytics_%"),

    // Pattern types used (prompt_patterns table — best effort)
    supabase
      .from("prompt_patterns")
      .select("pattern_type")
      .eq("user_id", userId),
  ]);

  // ---------------------------------------------------------------------------
  // Extract values with safe fallbacks
  // ---------------------------------------------------------------------------

  // Dimension averages
  const metricsRows =
    metricsResult.status === "fulfilled" && !metricsResult.value.error
      ? (metricsResult.value.data ?? [])
      : [];

  const latest = metricsRows[0] ?? {};
  const currentAes = (latest.avg_aes as number) ?? 0;

  // 7-day velocity: compare oldest to newest row
  let aesImprovement7d = 0;
  if (metricsRows.length >= 2) {
    const oldest = metricsRows[metricsRows.length - 1] as { avg_aes?: number };
    const newest = metricsRows[0] as { avg_aes?: number };
    aesImprovement7d = (newest.avg_aes ?? 0) - (oldest.avg_aes ?? 0);
  }

  const dimensionAvgScores = {
    specificity: (latest.avg_specificity as number) ?? 0,
    contextEngineering: (latest.avg_context_engineering as number) ?? 0,
    taskDecomposition: (latest.avg_task_decomposition as number) ?? 0,
    iterationQuality: (latest.avg_iteration_quality as number) ?? 0,
    tokenEfficiency: (latest.avg_token_efficiency as number) ?? 0,
    outputSpecification: (latest.avg_output_specification as number) ?? 0,
  };

  // Streak-based consistency: approximate from streak length + avg AES
  const streakData =
    streakResult.status === "fulfilled" && !streakResult.value.error
      ? streakResult.value.data
      : null;
  const currentStreak = (streakData?.current_streak_days as number) ?? 0;

  // Consistency streaks use the streak length as a proxy (the streak table
  // should track daily average — use currentStreak as the indicator)
  const consistencyStreak7d = currentStreak >= 7 && currentAes >= 75;
  const consistencyStreak30d = currentStreak >= 30 && currentAes >= 75;
  const consistencyStreak90d = currentStreak >= 90 && currentAes >= 75;

  // Leaderboard division
  const divisionRow =
    leaderboardResult.status === "fulfilled" && !leaderboardResult.value.error
      ? leaderboardResult.value.data
      : null;
  const currentDivision = (divisionRow?.division as LeaderboardDivision) ?? null;

  // Collaboration
  const templateCount =
    templateResult.status === "fulfilled" && !templateResult.value.error
      ? (templateResult.value.count as number) ?? 0
      : 0;

  // Team score: approximate as templateCount * 10 (placeholder — real impl
  // would join team_members + aggregate prompt scores)
  const collectiveTeamScore = templateCount * 10;

  // A/B test count
  const abTestCount =
    experimentResult.status === "fulfilled" && !experimentResult.value.error
      ? (experimentResult.value.count as number) ?? 0
      : 0;

  // Export count
  const exportCount =
    exportResult.status === "fulfilled" && !exportResult.value.error
      ? (exportResult.value.count as number) ?? 0
      : 0;

  // Analytics API call count
  const analyticsApiCallCount =
    analyticsResult.status === "fulfilled" && !analyticsResult.value.error
      ? (analyticsResult.value.count as number) ?? 0
      : 0;

  // Pattern types
  const patternRows: Array<{ pattern_type?: string }> =
    patternResult.status === "fulfilled" && !patternResult.value.error
      ? ((patternResult.value.data ?? []) as Array<{ pattern_type?: string }>)
      : [];
  const patternTypeValues: PromptPatternType[] = patternRows
    .map((r) => r.pattern_type)
    .filter((t): t is PromptPatternType =>
      ALL_PROMPT_PATTERNS.includes(t as PromptPatternType)
    );
  const unlockedPatternTypes: PromptPatternType[] = [
    ...new Set<PromptPatternType>(patternTypeValues),
  ];

  return {
    currentAes,
    highestAes: currentAes, // daily_metrics tracks avg; highestAes approximated
    averageAes: currentAes,
    dimensionAvgScores,
    aesImprovement7d,
    consistencyStreak7d,
    consistencyStreak30d,
    consistencyStreak90d,
    unlockedPatternTypes,
    currentDivision,
    collectiveTeamScore,
    sharedTemplateContributions: templateCount,
    // Extreme outliers — not derivable from aggregates; default false
    // (set to true when the scoring route detects the condition)
    hasScored95Plus: currentAes >= 95,
    hasExactly50: false,
    analyticsApiCallCount,
    exportCount,
    abTestCount,
    totalPrompts: 0,
    totalSuggestionsAccepted: 0,
  };
}
