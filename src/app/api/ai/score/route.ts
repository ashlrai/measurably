import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateAiUser } from "@/lib/ai/auth";
import { rollbackFreeAiUse } from "@/lib/ai/free-uses";
import { chatCompletion, extractContent } from "@/lib/ai/client";
import { SCORER_SYSTEM_PROMPT, MODEL, SCORER_TEMPERATURE } from "@/lib/ai/prompts";
import { reweightScore, type ScoringProfile } from "@/lib/scoring/profile-engine";
import { DimensionKey } from "@/lib/scoring/types";
import { checkAchievementUnlocks, type UserStatsV2, type UserAchievementRow } from "@/lib/gamification/achievements-v2";

// Reasoning models need more time for scoring
export const maxDuration = 30;

const DIMS = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
] as const;

type Dim = (typeof DIMS)[number];

/**
 * POST /api/ai/score
 *
 * AI-powered prompt scoring (available to all authenticated users).
 *
 * Body: { prompt: string, profile_id?: string }
 * Returns: { overall, specificity, contextEngineering, ..., feedback }
 *
 * When profile_id is provided, the 6 raw dimension scores are re-weighted
 * using the profile's custom dimension weights (normalized to sum=1.0).
 * A profile_usage_log row is also inserted (best-effort).
 */
export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 30 });
  if (!success) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  // Auth outside try so rollback is accessible in catch — use "score" budget
  const auth = await authenticateAiUser(
    request.headers.get("authorization"),
    "score"
  );
  if (!auth.ok) return auth.response;

  try {

    // Validate body
    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const prompt = body.prompt;
    if (
      typeof prompt !== "string" ||
      prompt.length < 5 ||
      prompt.length > 10_000
    ) {
      return NextResponse.json(
        { error: "Prompt must be between 5 and 10,000 characters" },
        { status: 400 }
      );
    }

    // Optional profile_id for custom dimension weighting
    const profileId = typeof body.profile_id === "string" ? body.profile_id.trim() : null;

    // Optional team auto-detection: team_id + role triggers lookup of the
    // default team profile for that role (only when no explicit profile_id given)
    const teamId = typeof body.team_id === "string" ? body.team_id.trim() : null;
    const teamRole = typeof body.team_role === "string" ? body.team_role.trim() : null;

    // Score
    const response = await chatCompletion({
      model: MODEL,
      messages: [
        { role: "system", content: SCORER_SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ],
      temperature: SCORER_TEMPERATURE,
      max_tokens: 512,
    });

    const scoreText = extractContent(response);
    let aiScore: Record<string, unknown>;
    try {
      aiScore = JSON.parse(scoreText);
    } catch {
      if (auth.isFreeUse) await rollbackFreeAiUse(auth.accessToken, auth.userId, "score").catch(() => {});
      return NextResponse.json(
        { error: "api_error", message: "Failed to parse scoring response" },
        { status: 502 }
      );
    }

    // Validate AI score has required shape
    const dimsValid = DIMS.every(d => typeof aiScore[d] === "number" && (aiScore[d] as number) >= 0 && (aiScore[d] as number) <= 100);
    if (typeof aiScore.overall !== "number" || (aiScore.overall as number) < 0 || (aiScore.overall as number) > 100 || !dimsValid) {
      if (auth.isFreeUse) await rollbackFreeAiUse(auth.accessToken, auth.userId, "score").catch(() => {});
      return NextResponse.json(
        { error: "api_error", message: "Invalid score structure from AI" },
        { status: 502 }
      );
    }

    // ---------------------------------------------------------------------------
    // Apply custom profile weights if profile_id was provided, or auto-detect
    // team default profile via team_id + team_role
    // ---------------------------------------------------------------------------
    let profileApplied: { profile_id: string; profile_name: string; normalizedWeights: Record<DimensionKey, number> } | null = null;

    // Resolve the effective profile: explicit profile_id takes priority, then
    // auto-detect default team profile when team_id + team_role are supplied.
    let resolvedProfileId: string | null = profileId;
    let resolvedProfileSource: "personal" | "team_default" = "personal";

    if (!resolvedProfileId && teamId && teamRole) {
      const supabase = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        { global: { headers: { Authorization: `Bearer ${auth.accessToken}` } } }
      );

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: defaultProfile } = await (supabase.from("team_scoring_profiles") as any)
        .select("id")
        .eq("team_id", teamId)
        .eq("role", teamRole)
        .eq("is_default", true)
        .maybeSingle();

      if (defaultProfile) {
        resolvedProfileId = (defaultProfile as { id: string }).id;
        resolvedProfileSource = "team_default";
      }
    }

    if (resolvedProfileId) {
      const supabase = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        { global: { headers: { Authorization: `Bearer ${auth.accessToken}` } } }
      );

      // For personal profiles: look in prompt_scoring_profiles scoped by user_id
      // For team default profiles: look in team_scoring_profiles scoped by team_id
      let profileRow: Record<string, unknown> | null = null;
      let fetchError: unknown = null;

      if (resolvedProfileSource === "team_default" && teamId) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const result = await (supabase.from("team_scoring_profiles") as any)
          .select("id, label, dimension_weights, team_id")
          .eq("id", resolvedProfileId)
          .eq("team_id", teamId)
          .maybeSingle();
        profileRow = result.data
          ? { ...result.data, name: (result.data as Record<string, unknown>).label }
          : null;
        fetchError = result.error;
      } else {
        const result = await supabase
          .from("prompt_scoring_profiles")
          .select("id, name, dimension_weights, user_id")
          .eq("id", resolvedProfileId)
          .eq("user_id", auth.userId)
          .maybeSingle();
        profileRow = result.data as Record<string, unknown> | null;
        fetchError = result.error;
      }

      if (fetchError || !profileRow) {
        return NextResponse.json(
          { error: "profile_not_found", message: "Scoring profile not found or does not belong to you" },
          { status: 404 }
        );
      }

      const profile = profileRow as unknown as ScoringProfile;

      // Build per-dimension score map from AI result
      const dimScores = {} as Record<DimensionKey, number>;
      for (const d of DIMS as readonly Dim[]) {
        dimScores[d as DimensionKey] = aiScore[d] as number;
      }

      // Re-weight the overall score
      const reweighted = reweightScore(dimScores, profile);
      aiScore = { ...aiScore, overall: reweighted.overall };
      profileApplied = {
        profile_id: reweighted.profile_id,
        profile_name: reweighted.profile_name,
        normalizedWeights: reweighted.normalizedWeights,
      };

      // Log profile usage (best-effort — don't fail the response on DB error)
      if (resolvedProfileSource === "personal") {
        supabase
          .from("profile_usage_log")
          .insert({
            profile_id: resolvedProfileId,
            user_id: auth.userId,
            prompt_count: 1,
            avg_score: reweighted.overall,
          })
          .then(({ error: logError }) => {
            if (logError) {
              console.error("[AI Score] Failed to log profile usage:", logError);
            }
          });
      }
    }

    console.log("[AI Score]", {
      userId: auth.userId,
      promptLength: (prompt as string).length,
      tokens: response?.usage,
      isFreeUse: auth.isFreeUse,
      profileId: profileApplied?.profile_id ?? null,
    });

    // -------------------------------------------------------------------------
    // Achievement unlock check — fire-and-forget after scoring (best-effort)
    // -------------------------------------------------------------------------
    triggerAchievementUnlocks(auth.accessToken, auth.userId, aiScore.overall as number).catch(
      (err) => console.error("[AI Score] Achievement unlock error:", err)
    );

    const responseBody = profileApplied
      ? { ...aiScore, applied_profile: profileApplied }
      : aiScore;

    return NextResponse.json(responseBody);
  } catch (err: unknown) {
    // Roll back the claimed free use on failure so the user isn't charged
    if (auth.isFreeUse) {
      await rollbackFreeAiUse(auth.accessToken, auth.userId, "score").catch(() => {});
    }
    if (err instanceof Error && err.name === "AbortError") {
      return NextResponse.json({ error: "timeout" }, { status: 504 });
    }
    console.error("[AI Score] request failed");
    return NextResponse.json(
      { error: "api_error", message: "Internal server error" },
      { status: 500 }
    );
  }
}

// ---------------------------------------------------------------------------
// Achievement unlock trigger — called fire-and-forget after each score
// ---------------------------------------------------------------------------

async function triggerAchievementUnlocks(
  accessToken: string,
  userId: string,
  newScore: number
): Promise<void> {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );

  // Fetch existing persisted achievement rows
  const { data: achievementRows } = await supabase
    .from("user_achievements")
    .select("id, user_id, achievement_id, unlocked_at, visibility, progress_percent")
    .eq("user_id", userId);

  const persistedRows = (achievementRows ?? []) as UserAchievementRow[];

  // Fetch lightweight stats snapshot needed by the achievement checks
  const { data: metricsRows } = await supabase
    .from("daily_metrics")
    .select(
      "avg_aes, avg_specificity, avg_context_engineering, avg_task_decomposition, avg_iteration_quality, avg_token_efficiency, avg_output_specification, created_at"
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(7);

  const latest = (metricsRows ?? [])[0] ?? {};
  const currentAes = Math.max(newScore, (latest.avg_aes as number) ?? 0);

  const stats: UserStatsV2 = {
    currentAes,
    highestAes: currentAes,
    averageAes: currentAes,
    dimensionAvgScores: {
      specificity: (latest.avg_specificity as number) ?? 0,
      contextEngineering: (latest.avg_context_engineering as number) ?? 0,
      taskDecomposition: (latest.avg_task_decomposition as number) ?? 0,
      iterationQuality: (latest.avg_iteration_quality as number) ?? 0,
      tokenEfficiency: (latest.avg_token_efficiency as number) ?? 0,
      outputSpecification: (latest.avg_output_specification as number) ?? 0,
    },
    aesImprovement7d:
      (metricsRows ?? []).length >= 2
        ? currentAes - ((metricsRows![(metricsRows!.length - 1)] as { avg_aes?: number }).avg_aes ?? 0)
        : 0,
    consistencyStreak7d: false,
    consistencyStreak30d: false,
    consistencyStreak90d: false,
    unlockedPatternTypes: [],
    currentDivision: null,
    collectiveTeamScore: 0,
    sharedTemplateContributions: 0,
    hasScored95Plus: newScore >= 95,
    hasExactly50: newScore === 50,
    analyticsApiCallCount: 0,
    exportCount: 0,
    abTestCount: 0,
    totalPrompts: 0,
    totalSuggestionsAccepted: 0,
  };

  const newUnlocks = checkAchievementUnlocks(stats, persistedRows);

  if (newUnlocks.length > 0) {
    const now = new Date().toISOString();
    await supabase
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
      );
  }
}
