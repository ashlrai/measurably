import { NextRequest, NextResponse } from "next/server";
import { rateLimitDb } from "@/lib/rate-limit-db";
import {
  validateCausalityInput,
  analyzePatternCausality,
  type ScoredPrompt,
} from "@/lib/analytics/pattern-causality-engine";
import { DIMENSION_KEYS } from "@/lib/analytics/correlation-engine";
import type { DimensionKey } from "@/lib/analytics/correlation-engine";

/**
 * POST /api/analytics/explain-pattern-causality
 *
 * Analyses SETS of prompts (high-scoring vs low-scoring) and returns:
 *   - correlationMatrix  : 6×6 dimension interaction heatmap
 *   - causalityRules     : dimension combinations that predict high scores
 *   - keywordDiffs       : N-grams unique to each set, ranked by lift
 *   - improvementPathway : which 2-dimension combo yields fastest AES gain
 *   - skillRoadmap       : ordered micro-targets for the user to follow
 *
 * Body:
 *   {
 *     prompts: Array<{
 *       text?: string               // optional raw text (used for keyword diff)
 *       scores: DimensionScores     // per-dimension scores 0–100
 *       overallScore?: number       // if omitted, computed as weighted average
 *     }>,
 *     highScoringSet: number[]      // indices into prompts (3–10)
 *     lowScoringSet:  number[]      // indices into prompts (3–10), no overlap with high
 *     userId?: string               // optional, used for analytics logging
 *   }
 *
 * Rate limit: 10 req / 60 s per IP.
 */

const RATE_LIMIT = { window: 60, max: 10 };

/** Default dimension weights (mirrors scoring engine). */
const DIM_WEIGHTS: Record<DimensionKey, number> = {
  specificity: 0.25,
  contextEngineering: 0.20,
  taskDecomposition: 0.15,
  iterationQuality: 0.05,
  tokenEfficiency: 0.15,
  outputSpecification: 0.20,
};

/**
 * Compute a weighted overall score from dimension scores.
 */
function computeWeightedOverall(scores: Record<DimensionKey, number>): number {
  let total = 0;
  for (const dim of DIMENSION_KEYS) {
    total += (scores[dim] ?? 0) * DIM_WEIGHTS[dim];
  }
  return Math.round(total * 100) / 100;
}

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

  // --- Validate ---
  const validation = validateCausalityInput(body);
  if (!validation.valid) {
    return NextResponse.json(
      { error: "validation_error", details: validation.errors },
      { status: 400 }
    );
  }

  const rawPrompts = body.prompts as Array<{
    text?: string;
    scores: Record<string, unknown>;
    overallScore?: number;
  }>;
  const highIndices = body.highScoringSet as number[];
  const lowIndices = body.lowScoringSet as number[];

  // --- Bounds check indices ---
  const maxIdx = rawPrompts.length - 1;
  for (const idx of [...highIndices, ...lowIndices]) {
    if (idx > maxIdx) {
      return NextResponse.json(
        {
          error: "validation_error",
          details: [`Index ${idx} is out of bounds (prompts has ${rawPrompts.length} entries)`],
        },
        { status: 400 }
      );
    }
  }

  // --- Build ScoredPrompt objects ---
  function toScoredPrompt(idx: number): ScoredPrompt {
    const raw = rawPrompts[idx];
    const scores: Record<DimensionKey, number> = {} as Record<DimensionKey, number>;
    for (const dim of DIMENSION_KEYS) {
      scores[dim] = typeof raw.scores[dim] === "number"
        ? Math.min(100, Math.max(0, raw.scores[dim] as number))
        : 0;
    }
    const overallScore =
      typeof raw.overallScore === "number"
        ? Math.min(100, Math.max(0, raw.overallScore))
        : computeWeightedOverall(scores);
    return {
      text: raw.text,
      scores,
      overallScore,
    };
  }

  const highPrompts: ScoredPrompt[] = highIndices.map(toScoredPrompt);
  const lowPrompts: ScoredPrompt[] = lowIndices.map(toScoredPrompt);

  // --- Run analysis ---
  try {
    const result = analyzePatternCausality(highPrompts, lowPrompts);

    return NextResponse.json(
      {
        correlationMatrix: result.correlationMatrix,
        causalityRules: result.causalityRules,
        keywordDiffs: result.keywordDiffs,
        improvementPathway: result.improvementPathway,
        skillRoadmap: result.skillRoadmap,
        meta: {
          ...result.meta,
          generatedAt: new Date().toISOString(),
        },
      },
      { status: 200 }
    );
  } catch (err) {
    console.error("[explain-pattern-causality] Error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
