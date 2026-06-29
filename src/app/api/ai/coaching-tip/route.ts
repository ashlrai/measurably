import { NextRequest, NextResponse } from "next/server";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateProUser } from "@/lib/ai/auth";
import { chatCompletion, extractContent } from "@/lib/ai/client";
import { MODEL } from "@/lib/ai/prompts";
import {
  generateDimensionCoaching,
  COACHING_DEFS,
} from "@/lib/scoring/analyzers";
import { scorePrompt } from "@/lib/scoring/engine";
import type { DimensionKey, CoachingLesson } from "@/lib/scoring/types";

export const maxDuration = 30;

const VALID_DIMENSIONS: DimensionKey[] = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
];

/**
 * POST /api/ai/coaching-tip
 *
 * Generate a dimension-specific coaching lesson for a given prompt.
 * Gated behind Pro tier. Falls back to heuristic if LLM call fails or
 * if the request opts out of AI generation.
 *
 * Body:
 *   { prompt: string, dimension: DimensionKey, useAi?: boolean }
 *
 * Response:
 *   { dimension, score, lesson, actionItems: string[], example: string,
 *     estimatedImpact: number (0-15), isAiGenerated: boolean }
 */
export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 20 });
  if (!success) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  // Pro-tier gate — coaching is a Pro feature
  const auth = await authenticateProUser(request.headers.get("authorization"));
  if (!auth.ok) return auth.response;

  // Parse body
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { prompt, dimension, useAi = true } = body;

  if (typeof prompt !== "string" || prompt.length < 1 || prompt.length > 10_000) {
    return NextResponse.json(
      { error: "prompt must be a non-empty string under 10,000 characters" },
      { status: 400 }
    );
  }

  if (!VALID_DIMENSIONS.includes(dimension as DimensionKey)) {
    return NextResponse.json(
      {
        error: `dimension must be one of: ${VALID_DIMENSIONS.join(", ")}`,
      },
      { status: 400 }
    );
  }

  const dim = dimension as DimensionKey;

  // Score the prompt so we have the dimension score
  const scored = scorePrompt(prompt);
  const dimensionScore = scored.dimensions[dim];

  // Always produce the heuristic lesson first (fast, no cost)
  const heuristicLesson = generateDimensionCoaching(dim, dimensionScore, prompt);

  // If useAi is false or this is a budget-constrained path, return the heuristic
  if (!useAi) {
    return NextResponse.json(heuristicLesson);
  }

  // Attempt LLM-personalised lesson
  try {
    const def = COACHING_DEFS[dim];
    const systemPrompt = `You are an expert prompt engineering coach. Your job is to give a developer a short, personalised micro-lesson on how to improve the "${dim}" dimension of their AI prompt.

The lesson must:
1. Be 2-4 sentences maximum.
2. Reference specific words, patterns, or structural problems visible in the ACTUAL prompt.
3. Be actionable and concrete — no generic advice.
4. Focus ONLY on the ${dim} dimension.

Respond with a single JSON object matching this exact schema:
{
  "lesson": "string (2-4 sentence personalised lesson)",
  "actionItems": ["string", "string", "string"] // 3 items, each under 15 words
}

Do NOT include any text outside the JSON object.`;

    const userMessage = `Dimension: ${dim}
Current score: ${dimensionScore.score}/100
Heuristic feedback: ${dimensionScore.feedback}

Prompt to coach:
"""
${prompt.slice(0, 2000)}
"""

Context for this dimension:
- Background: ${def.lowLesson}
- Example fix: ${def.example}`;

    const response = await chatCompletion({
      model: MODEL,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userMessage },
      ],
      temperature: 0.4,
      max_tokens: 300,
    });

    const rawText = extractContent(response);
    let aiData: { lesson?: string; actionItems?: string[] };
    try {
      aiData = JSON.parse(rawText);
    } catch {
      // LLM response wasn't valid JSON — fall back to heuristic
      console.warn("[coaching-tip] LLM returned non-JSON, using heuristic");
      return NextResponse.json(heuristicLesson);
    }

    if (
      typeof aiData.lesson !== "string" ||
      !Array.isArray(aiData.actionItems) ||
      aiData.actionItems.length === 0
    ) {
      console.warn("[coaching-tip] LLM response missing required fields, using heuristic");
      return NextResponse.json(heuristicLesson);
    }

    const aiLesson: CoachingLesson = {
      ...heuristicLesson,
      lesson: aiData.lesson,
      actionItems: aiData.actionItems.slice(0, 4),
      isAiGenerated: true,
    };

    console.log("[coaching-tip]", {
      userId: auth.userId,
      dimension: dim,
      score: dimensionScore.score,
      tokens: response?.usage,
    });

    return NextResponse.json(aiLesson);
  } catch (err: unknown) {
    // Any LLM error falls back gracefully to the heuristic
    console.error("[coaching-tip] LLM error, falling back to heuristic:", err);
    return NextResponse.json(heuristicLesson);
  }
}
