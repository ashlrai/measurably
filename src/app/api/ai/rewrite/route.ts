import { NextRequest, NextResponse } from "next/server";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateAiUser } from "@/lib/ai/auth";
import { rollbackFreeAiUse } from "@/lib/ai/free-uses";
import { chatCompletion, extractContent } from "@/lib/ai/client";
import {
  getRewriterPrompt,
  SCORER_SYSTEM_PROMPT,
  MODEL,
  REWRITER_TEMPERATURE,
  SCORER_TEMPERATURE,
  toolContext,
} from "@/lib/ai/prompts";

// Reasoning models need more time — two sequential LLM calls (rewrite + score)
export const maxDuration = 60;

/**
 * POST /api/ai/rewrite
 *
 * AI-powered prompt rewriting (Pro/Team/Enterprise only).
 * Rewrites the prompt via Grok, then scores the rewritten version.
 *
 * Body: { prompt: string, tool?: string }
 * Returns: { rewritten, aiScore: { overall, dimensions, feedback } }
 */
export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 60 });
  if (!success) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  // Auth outside try so rollback is accessible in catch
  const auth = await authenticateAiUser(
    request.headers.get("authorization")
  );
  if (!auth.ok) return auth.response;

  if (!process.env.XAI_API_KEY) {
    console.error("[AI Rewrite] XAI_API_KEY not configured");
    return NextResponse.json({ error: "service_unavailable" }, { status: 503 });
  }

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

    const tool =
      typeof body.tool === "string" ? body.tool.slice(0, 50) : undefined;

    const scoreBefore =
      typeof body.scoreBefore === "number" &&
      body.scoreBefore >= 0 &&
      body.scoreBefore <= 100
        ? body.scoreBefore
        : undefined;

    // Build tool-aware user message
    const toolHint = tool ? toolContext(tool) : "";
    const rewriteUserMsg = toolHint
      ? `${toolHint}\n\n${prompt}`
      : prompt;

    // Select prompt tier based on score, inject today's date so the model
    // doesn't default to training-data time for time-sensitive prompts
    const currentDate = new Date().toLocaleDateString("en-US", {
      month: "long", day: "numeric", year: "numeric",
    });
    const rewriterPrompt = getRewriterPrompt(scoreBefore, currentDate);

    // Rewrite
    const rewriteResponse = await chatCompletion({
      model: MODEL,
      messages: [
        { role: "system", content: rewriterPrompt },
        { role: "user", content: rewriteUserMsg },
      ],
      temperature: REWRITER_TEMPERATURE,
      max_tokens: 2048,
    });

    const rewritten = extractContent(rewriteResponse);
    if (!rewritten) {
      if (auth.isFreeUse) await rollbackFreeAiUse(auth.accessToken, auth.userId, "enhance").catch(() => {});
      return NextResponse.json(
        { error: "api_error", message: "Empty rewrite response" },
        { status: 502 }
      );
    }

    // Score the rewritten prompt — pass original for diff-aware feedback
    const scorerUserMessage = `Original prompt:\n${prompt}\n\nImproved prompt (score this):\n${rewritten}`;
    const scoreResponse = await chatCompletion({
      model: MODEL,
      messages: [
        { role: "system", content: SCORER_SYSTEM_PROMPT },
        { role: "user", content: scorerUserMessage },
      ],
      temperature: SCORER_TEMPERATURE,
      max_tokens: 512,
    });

    const scoreText = extractContent(scoreResponse);
    let aiScore: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(scoreText);
      // Validate AI score has required shape
      if (parsed && typeof parsed.overall === "number") {
        const DIMS = ["specificity", "contextEngineering", "taskDecomposition", "iterationQuality", "tokenEfficiency", "outputSpecification"] as const;
        const valid = DIMS.every(d => typeof parsed[d] === "number" && parsed[d] >= 0 && parsed[d] <= 100);
        if (valid && parsed.overall >= 0 && parsed.overall <= 100) {
          aiScore = parsed;
        }
      }
    } catch {
      // JSON parse failed — return rewrite without score
    }

    console.log("[AI Rewrite]", { userId: auth.userId, promptLength: (prompt as string).length, rewriteTokens: rewriteResponse?.usage, scoreTokens: scoreResponse?.usage, isFreeUse: auth.isFreeUse });

    return NextResponse.json({ rewritten, aiScore });
  } catch (err: unknown) {
    // Roll back the claimed free use on failure so the user isn't charged
    if (auth.isFreeUse) {
      await rollbackFreeAiUse(auth.accessToken, auth.userId, "enhance").catch(() => {});
    }
    if (err instanceof Error && err.name === "AbortError") {
      return NextResponse.json({ error: "timeout" }, { status: 504 });
    }
    console.error("[AI Rewrite] Error:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "api_error", message: "Internal server error" },
      { status: 500 }
    );
  }
}
