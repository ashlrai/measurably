/**
 * POST /api/analytics/score-explanation
 *
 * Returns a fully transparent, per-rule breakdown of why a prompt received
 * its AES + dimension scores, along with actionable improvements ranked by
 * impact and comparison to the user's historical averages.
 *
 * Body:
 *   {
 *     prompt:            string           // Required — the prompt to explain
 *     user_id?:          string           // Optional — enables historical comparison
 *     historical_averages?: {             // Optional — supply directly (useful for CLI)
 *       specificity?:          number
 *       contextEngineering?:   number
 *       taskDecomposition?:    number
 *       iterationQuality?:     number
 *       tokenEfficiency?:      number
 *       outputSpecification?:  number
 *     }
 *     cohort_percentiles?: {              // Optional — supply directly
 *       [dimension: string]:  number      // 0-100 percentile rank
 *     }
 *   }
 *
 * Response (200):
 *   {
 *     overall:                 number     // AES (0-100)
 *     dimensionScores:         object     // per-dimension score map
 *     dimensionExplanations:   array      // full rule breakdown per dimension
 *     topImprovements:         array      // top 3 improvements ranked by gain
 *     historicalComparison:    array      // delta vs user history + cohort percentile
 *     explanationLog:          object     // id + stored_at (best-effort DB storage)
 *     generatedAt:             string     // ISO timestamp
 *   }
 *
 * Rate limit: 20 req / 60 s per IP.
 * No auth gate — explanation is computed client-side from heuristics (no LLM cost).
 */

import { NextRequest, NextResponse } from 'next/server';
import { rateLimitDb } from '@/lib/rate-limit-db';
import { scorePrompt } from '@/lib/scoring/engine';
import {
  analyzeSpecificityWithRules,
  analyzeContextEngineeringWithRules,
  analyzeTaskDecompositionWithRules,
  analyzeIterationQualityWithRules,
  analyzeTokenEfficiencyWithRules,
  analyzeOutputSpecificationWithRules,
} from '@/lib/scoring/analyzers-with-rules';
import {
  buildExplanation,
  type HistoricalAverages,
  type CohortPercentiles,
} from '@/lib/scoring/explainability-engine';
import { createServerClient } from '@/lib/supabase/server';
import type { DimensionKey } from '@/lib/scoring/types';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MAX_PROMPT_LENGTH = 10_000;
const RATE_LIMIT = { window: 60, max: 20 };

const VALID_DIMENSION_KEYS: DimensionKey[] = [
  'specificity',
  'contextEngineering',
  'taskDecomposition',
  'iterationQuality',
  'tokenEfficiency',
  'outputSpecification',
];

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest): Promise<NextResponse> {
  // --- Rate limit ---
  const { success: rateLimitOk } = await rateLimitDb(request, RATE_LIMIT);
  if (!rateLimitOk) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }

  // --- Parse body ---
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }

  // --- Validate prompt ---
  const prompt = body.prompt;
  if (typeof prompt !== 'string') {
    return NextResponse.json({ error: 'prompt must be a string' }, { status: 400 });
  }
  if (prompt.trim().length === 0) {
    return NextResponse.json({ error: 'prompt must not be empty' }, { status: 400 });
  }
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return NextResponse.json(
      { error: `prompt exceeds maximum length of ${MAX_PROMPT_LENGTH} characters` },
      { status: 400 },
    );
  }

  // --- Validate optional user_id ---
  const userId = body.user_id;
  if (userId !== undefined && typeof userId !== 'string') {
    return NextResponse.json({ error: 'user_id must be a string if provided' }, { status: 400 });
  }

  // --- Validate optional historical_averages ---
  let historicalAverages: HistoricalAverages | undefined;
  if (body.historical_averages !== undefined) {
    if (typeof body.historical_averages !== 'object' || body.historical_averages === null || Array.isArray(body.historical_averages)) {
      return NextResponse.json({ error: 'historical_averages must be an object' }, { status: 400 });
    }
    const ha = body.historical_averages as Record<string, unknown>;
    const parsed: HistoricalAverages = {};
    for (const key of VALID_DIMENSION_KEYS) {
      if (ha[key] !== undefined) {
        const val = ha[key];
        if (typeof val !== 'number' || val < 0 || val > 100) {
          return NextResponse.json(
            { error: `historical_averages.${key} must be a number between 0 and 100` },
            { status: 400 },
          );
        }
        parsed[key] = val;
      }
    }
    historicalAverages = parsed;
  }

  // --- Validate optional cohort_percentiles ---
  let cohortPercentiles: CohortPercentiles | undefined;
  if (body.cohort_percentiles !== undefined) {
    if (typeof body.cohort_percentiles !== 'object' || body.cohort_percentiles === null || Array.isArray(body.cohort_percentiles)) {
      return NextResponse.json({ error: 'cohort_percentiles must be an object' }, { status: 400 });
    }
    const cp = body.cohort_percentiles as Record<string, unknown>;
    const parsed: CohortPercentiles = {};
    for (const key of VALID_DIMENSION_KEYS) {
      if (cp[key] !== undefined) {
        const val = cp[key];
        if (typeof val !== 'number' || val < 0 || val > 100) {
          return NextResponse.json(
            { error: `cohort_percentiles.${key} must be a number between 0 and 100` },
            { status: 400 },
          );
        }
        parsed[key] = val;
      }
    }
    cohortPercentiles = parsed;
  }

  // --- Score the prompt (reuses existing engine) ---
  const promptScore = scorePrompt(prompt);

  // --- Run enhanced analyzers to get rule results ---
  const ruleResults = {
    specificity: analyzeSpecificityWithRules(prompt).rules,
    contextEngineering: analyzeContextEngineeringWithRules(prompt).rules,
    taskDecomposition: analyzeTaskDecompositionWithRules(prompt).rules,
    iterationQuality: analyzeIterationQualityWithRules(prompt).rules,
    tokenEfficiency: analyzeTokenEfficiencyWithRules(prompt).rules,
    outputSpecification: analyzeOutputSpecificationWithRules(prompt).rules,
  };

  // --- Build explanation ---
  const explanation = buildExplanation({
    promptScore,
    ruleResults,
    historicalAverages,
    cohortPercentiles,
  });

  // --- Store explanation log (best-effort, non-blocking) ---
  let explanationLog: { id: string | null; stored_at: string | null } = {
    id: null,
    stored_at: null,
  };

  try {
    const supabase = createServerClient();
    const ip =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
      request.headers.get('x-real-ip') ??
      null;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;

    const insertPayload = {
      event_type: 'score_explanation',
      prompt_length: prompt.length,
      overall_score: explanation.overall,
      dimension_scores: explanation.dimensionScores,
      top_improvement_count: explanation.topImprovements.length,
      user_id: userId ?? null,
      request_ip: ip,
    };

    const { data } = await db.from('analytics_logs').insert(insertPayload).select('id, created_at').single();

    if (data) {
      explanationLog = {
        id: data.id ?? null,
        stored_at: data.created_at ?? null,
      };
    }
  } catch {
    // Non-critical — don't fail the request
  }

  return NextResponse.json(
    {
      ...explanation,
      explanationLog,
    },
    { status: 200 },
  );
}
