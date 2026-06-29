import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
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
import type { DimensionRegression } from "@/lib/insights/regression-engine";

export const maxDuration = 45;

/**
 * POST /api/ai/coaching-cascade
 *
 * Pro-only. For each detected regression, generate 3–5 contextual micro-lessons
 * and persist them to coaching_history.
 *
 * Body:
 *   {
 *     regressions: DimensionRegression[],
 *     samplePrompt?: string,  // optional: a recent prompt to personalise lessons
 *     useAi?: boolean,        // default true — set false to use heuristics only
 *   }
 *
 * Response:
 *   {
 *     lessons: CoachingLesson[],         // all generated lessons (3-5 per regression)
 *     regressionId: string,              // shared UUID for this cascade run
 *     persisted: number,                 // how many rows were saved
 *   }
 *
 * Rate limit: 10 req / 60 s (heavier workload).
 */

const RATE_LIMIT = { window: 60, max: 10 };
const MAX_REGRESSIONS = 6; // cap to avoid runaway LLM calls
const LESSONS_PER_REGRESSION = 4; // target count

const VALID_DIMENSIONS: DimensionKey[] = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
];

export async function POST(request: NextRequest) {
  // --- Rate limit ---
  const { success: rateLimitOk } = await rateLimitDb(request, RATE_LIMIT);
  if (!rateLimitOk) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  // --- Auth (Pro required) ---
  const auth = await authenticateProUser(request.headers.get("authorization"));
  if (!auth.ok) return auth.response;

  // --- Parse body ---
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // --- Validate regressions ---
  const { regressions: rawRegressions, samplePrompt, useAi = true } = body;

  if (!Array.isArray(rawRegressions) || rawRegressions.length === 0) {
    return NextResponse.json(
      { error: "regressions must be a non-empty array" },
      { status: 400 }
    );
  }

  // Validate and coerce each regression entry
  const regressions: DimensionRegression[] = [];
  for (const r of rawRegressions.slice(0, MAX_REGRESSIONS)) {
    if (
      typeof r !== "object" ||
      r === null ||
      !VALID_DIMENSIONS.includes((r as Record<string, unknown>).dimension as DimensionKey)
    ) {
      return NextResponse.json(
        { error: "Each regression must have a valid dimension" },
        { status: 400 }
      );
    }
    regressions.push(r as DimensionRegression);
  }

  const promptText =
    typeof samplePrompt === "string" && samplePrompt.length > 0
      ? samplePrompt.slice(0, 2000)
      : "Improve my code and make it better and stuff."; // fallback for heuristic

  const regressionId = crypto.randomUUID();

  // --- Generate lessons ---
  const allLessons: (CoachingLesson & {
    regressionDrop: number;
    baselineScore: number;
    currentScore: number;
  })[] = [];

  for (const regression of regressions) {
    const dim = regression.dimension;

    // Score the sample prompt so we have a DimensionScore object
    const scored = scorePrompt(promptText);
    const dimensionScore = scored.dimensions[dim];

    // Override the score with the regression's actual current score
    const effectiveScore = {
      ...dimensionScore,
      score: Math.round(regression.recentScore),
    };

    // Heuristic lesson (always generated — fast fallback)
    const heuristicLesson = generateDimensionCoaching(dim, effectiveScore, promptText);

    let finalLesson: CoachingLesson;

    if (useAi) {
      try {
        const def = COACHING_DEFS[dim];
        const systemPrompt = buildCascadeSystemPrompt(dim, regression);
        const userMessage = buildCascadeUserMessage(dim, regression, promptText, def);

        const response = await chatCompletion({
          model: MODEL,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userMessage },
          ],
          temperature: 0.5,
          max_tokens: 500,
          timeoutMs: 20_000,
        });

        const rawText = extractContent(response);
        let aiData: {
          lesson?: string;
          actionItems?: string[];
          example?: string;
        };

        try {
          aiData = JSON.parse(rawText);
        } catch {
          console.warn("[coaching-cascade] LLM non-JSON, using heuristic for", dim);
          finalLesson = heuristicLesson;
          aiData = {};
        }

        if (
          typeof aiData.lesson === "string" &&
          Array.isArray(aiData.actionItems) &&
          aiData.actionItems.length >= 2
        ) {
          finalLesson = {
            ...heuristicLesson,
            lesson: aiData.lesson,
            actionItems: aiData.actionItems.slice(0, LESSONS_PER_REGRESSION),
            example: typeof aiData.example === "string" ? aiData.example : heuristicLesson.example,
            isAiGenerated: true,
          };
        } else {
          finalLesson = heuristicLesson;
        }
      } catch (err) {
        console.error("[coaching-cascade] LLM error for", dim, "— falling back:", err);
        finalLesson = heuristicLesson;
      }
    } else {
      finalLesson = heuristicLesson;
    }

    allLessons.push({
      ...finalLesson,
      regressionDrop: regression.drop,
      baselineScore: regression.baselineScore,
      currentScore: regression.recentScore,
    });
  }

  // --- Persist to coaching_history ---
  let persisted = 0;
  try {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        global: {
          headers: { Authorization: `Bearer ${auth.accessToken}` },
        },
      }
    );

    const rows = allLessons.map((lesson) => ({
      user_id: auth.userId,
      regression_id: regressionId,
      dimension: lesson.dimension,
      lesson: lesson.lesson,
      action_items: lesson.actionItems,
      example: lesson.example,
      estimated_impact: lesson.estimatedImpact,
      is_ai_generated: lesson.isAiGenerated,
      regression_drop: lesson.regressionDrop,
      baseline_score: lesson.baselineScore,
      current_score: lesson.currentScore,
    }));

    const { error: insertErr, count } = await supabase
      .from("coaching_history")
      .insert(rows)
      .select("id");

    if (insertErr) {
      console.error("[coaching-cascade] Insert error:", insertErr);
      // Non-fatal — still return the lessons
    } else {
      persisted = count ?? rows.length;
    }
  } catch (err) {
    console.error("[coaching-cascade] DB error:", err);
    // Non-fatal
  }

  // Return all lessons (strip internal tracking fields from response)
  const responseLessons: CoachingLesson[] = allLessons.map(
    ({ regressionDrop: _rd, baselineScore: _bs, currentScore: _cs, ...lesson }) => lesson
  );

  return NextResponse.json(
    { lessons: responseLessons, regressionId, persisted },
    { status: 200 }
  );
}

// ---------------------------------------------------------------------------
// Prompt builders
// ---------------------------------------------------------------------------

function buildCascadeSystemPrompt(
  dim: DimensionKey,
  regression: DimensionRegression
): string {
  const severityLabel =
    regression.severity === "critical"
      ? "critically regressed"
      : regression.severity === "severe"
      ? "severely regressed"
      : "regressed";

  return `You are a prompt-engineering coach helping a user recover from a quality regression.

The user's "${dim}" dimension has ${severityLabel} — it dropped ${regression.drop.toFixed(1)} points below their personal best of ${regression.baselineScore.toFixed(0)}/100. Their recent average is ${regression.recentScore.toFixed(0)}/100.

Generate a recovery coaching lesson with EXACTLY this JSON structure:
{
  "lesson": "string (3-5 sentences, specific and actionable, references the exact drop amount and dimension)",
  "actionItems": ["string", "string", "string", "string"],  // 3-5 items, each under 20 words, concrete steps
  "example": "string (before/after example showing the regression pattern and the fix)"
}

Rules:
1. Reference the specific regression: name the dimension and the drop amount.
2. Each action item must be immediately executable — no generic advice.
3. The example must show a CONCRETE before/after demonstrating the ${dim} failure and fix.
4. Do NOT include any text outside the JSON.`;
}

function buildCascadeUserMessage(
  dim: DimensionKey,
  regression: DimensionRegression,
  samplePrompt: string,
  def: { lowLesson: string; example: string }
): string {
  return `Dimension: ${dim}
Baseline (best-ever): ${regression.baselineScore.toFixed(0)}/100
Recent average: ${regression.recentScore.toFixed(0)}/100
Drop: ${regression.drop.toFixed(1)} points
Severity: ${regression.severity}
Baseline achieved: ${regression.baselineAchievedAt ?? "unknown"}

Sample recent prompt:
"""
${samplePrompt}
"""

Background on this dimension:
${def.lowLesson}

Reference example for inspiration (adapt, do not copy):
${def.example}

Generate the recovery coaching lesson JSON now.`;
}
