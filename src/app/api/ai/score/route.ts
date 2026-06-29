import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateAiUser } from "@/lib/ai/auth";
import { rollbackFreeAiUse } from "@/lib/ai/free-uses";
import { chatCompletion, extractContent } from "@/lib/ai/client";
import { SCORER_SYSTEM_PROMPT, MODEL, SCORER_TEMPERATURE } from "@/lib/ai/prompts";
import { reweightScore, type ScoringProfile } from "@/lib/scoring/profile-engine";
import { DimensionKey } from "@/lib/scoring/types";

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
    // Apply custom profile weights if profile_id was provided
    // ---------------------------------------------------------------------------
    let profileApplied: { profile_id: string; profile_name: string; normalizedWeights: Record<DimensionKey, number> } | null = null;

    if (profileId) {
      const supabase = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        { global: { headers: { Authorization: `Bearer ${auth.accessToken}` } } }
      );

      const { data: profileRow, error: profileError } = await supabase
        .from("prompt_scoring_profiles")
        .select("id, name, dimension_weights, user_id")
        .eq("id", profileId)
        .eq("user_id", auth.userId)
        .maybeSingle();

      if (profileError || !profileRow) {
        return NextResponse.json(
          { error: "profile_not_found", message: "Scoring profile not found or does not belong to you" },
          { status: 404 }
        );
      }

      const profile = profileRow as ScoringProfile;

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
      supabase
        .from("profile_usage_log")
        .insert({
          profile_id: profileId,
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

    console.log("[AI Score]", {
      userId: auth.userId,
      promptLength: (prompt as string).length,
      tokens: response?.usage,
      isFreeUse: auth.isFreeUse,
      profileId: profileApplied?.profile_id ?? null,
    });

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
    console.error("[AI Score] Error:", err);
    return NextResponse.json(
      { error: "api_error", message: "Internal server error" },
      { status: 500 }
    );
  }
}
