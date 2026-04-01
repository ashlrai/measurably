import { NextRequest, NextResponse } from "next/server";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateAiUser } from "@/lib/ai/auth";
import { rollbackFreeAiUse } from "@/lib/ai/free-uses";
import { chatCompletion, extractContent } from "@/lib/ai/client";
import { SCORER_SYSTEM_PROMPT, MODEL, SCORER_TEMPERATURE } from "@/lib/ai/prompts";

// Reasoning models need more time for scoring
export const maxDuration = 30;

/**
 * POST /api/ai/score
 *
 * AI-powered prompt scoring (available to all authenticated users).
 *
 * Body: { prompt: string }
 * Returns: { overall, specificity, contextEngineering, ..., feedback }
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
    const DIMS = ["specificity", "contextEngineering", "taskDecomposition", "iterationQuality", "tokenEfficiency", "outputSpecification"] as const;
    const dimsValid = DIMS.every(d => typeof aiScore[d] === "number" && (aiScore[d] as number) >= 0 && (aiScore[d] as number) <= 100);
    if (typeof aiScore.overall !== "number" || (aiScore.overall as number) < 0 || (aiScore.overall as number) > 100 || !dimsValid) {
      if (auth.isFreeUse) await rollbackFreeAiUse(auth.accessToken, auth.userId, "score").catch(() => {});
      return NextResponse.json(
        { error: "api_error", message: "Invalid score structure from AI" },
        { status: 502 }
      );
    }

    console.log("[AI Score]", { userId: auth.userId, promptLength: (prompt as string).length, tokens: response?.usage, isFreeUse: auth.isFreeUse });

    return NextResponse.json(aiScore);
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
