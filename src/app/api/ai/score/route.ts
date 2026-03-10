import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/rate-limit";
import { authenticateProUser } from "@/lib/ai/auth";
import { chatCompletion, extractContent } from "@/lib/ai/client";
import { SCORER_SYSTEM_PROMPT, MODEL, SCORER_TEMPERATURE } from "@/lib/ai/prompts";

/**
 * POST /api/ai/score
 *
 * AI-powered prompt scoring (Pro/Team/Enterprise only).
 *
 * Body: { prompt: string }
 * Returns: { overall, specificity, contextEngineering, ..., feedback }
 */
export async function POST(request: NextRequest) {
  const { success } = rateLimit(request, { window: 60, max: 30 });
  if (!success) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  try {
    // Auth + tier gate
    const auth = await authenticateProUser(
      request.headers.get("authorization")
    );
    if (!auth.ok) return auth.response;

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
      return NextResponse.json(
        { error: "api_error", message: "Failed to parse scoring response" },
        { status: 502 }
      );
    }

    return NextResponse.json(aiScore);
  } catch (err: unknown) {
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
