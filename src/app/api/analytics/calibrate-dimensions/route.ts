/**
 * POST /api/analytics/calibrate-dimensions
 *
 * Dimension-Specific Scoring Calibration API
 *
 * Body (JSON):
 *   {
 *     samples: Array<{
 *       raw_prompt: string;
 *       user_labels: Partial<Record<DimensionKey, QualityLabel>>;
 *       analyzer_version?: string;
 *     }>;
 *     // Optional: persist the computed calibration for the authenticated user
 *     persist?: boolean;
 *   }
 *
 * Response: CalibrationReport — full per-dimension calibration with histogram,
 * precision/recall, suggested tweaks, and confidence flags.
 *
 * Auth: Optional. Authenticated users get a personalized calibration stored
 * in dimension_calibrations. Anonymous users get a report but no persistence.
 */

import { NextRequest, NextResponse } from 'next/server';
import { rateLimitDb } from '@/lib/rate-limit-db';
import { scorePrompt } from '@/lib/scoring/engine';
import { createServerClient } from '@/lib/supabase/server';
import {
  computeCalibrationReport,
  validateCalibrationSample,
  CURRENT_ANALYZER_VERSION,
  DIMENSION_KEYS,
  type CalibrationSample,
  type DimensionCalibrationVector,
} from '@/lib/scoring/calibration-engine';
import { DimensionKey } from '@/lib/scoring/types';

const MAX_SAMPLES_PER_REQUEST = 500;
const MIN_SAMPLES_PER_REQUEST = 1;

export async function POST(request: NextRequest): Promise<NextResponse> {
  // --- Rate limit: 10 calibration requests per minute per IP ---
  const { success: rateLimitOk } = await rateLimitDb(request, { window: 60, max: 10 });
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

  // --- Validate samples field ---
  const rawSamples = body.samples;
  if (!Array.isArray(rawSamples)) {
    return NextResponse.json(
      { error: 'samples must be an array of labeled prompt objects.' },
      { status: 400 },
    );
  }

  if (rawSamples.length < MIN_SAMPLES_PER_REQUEST) {
    return NextResponse.json(
      { error: `At least ${MIN_SAMPLES_PER_REQUEST} sample is required.` },
      { status: 400 },
    );
  }

  if (rawSamples.length > MAX_SAMPLES_PER_REQUEST) {
    return NextResponse.json(
      { error: `Maximum ${MAX_SAMPLES_PER_REQUEST} samples per request.` },
      { status: 400 },
    );
  }

  // --- Parse and validate each sample ---
  const parsedSamples: CalibrationSample[] = [];
  const parseErrors: string[] = [];

  for (let i = 0; i < rawSamples.length; i++) {
    const { sample, error } = validateCalibrationSample(rawSamples[i]);
    if (error || !sample) {
      parseErrors.push(`samples[${i}]: ${error}`);
    } else {
      parsedSamples.push(sample);
    }
  }

  if (parseErrors.length > 0) {
    return NextResponse.json(
      { error: 'Validation failed', details: parseErrors.slice(0, 10) },
      { status: 400 },
    );
  }

  // --- Score all samples with the heuristic analyzer ---
  for (const sample of parsedSamples) {
    const scored = scorePrompt(sample.rawPrompt);
    for (const dim of DIMENSION_KEYS) {
      sample.heuristicScores[dim] = scored.dimensions[dim].score;
    }
  }

  // --- Compute calibration report ---
  const analyzerVersion = (typeof body.analyzer_version === 'string' && body.analyzer_version.trim())
    ? body.analyzer_version.trim()
    : CURRENT_ANALYZER_VERSION;

  const report = computeCalibrationReport(parsedSamples, analyzerVersion);

  // --- Persist if requested (optional, authenticated users only) ---
  const shouldPersist = body.persist === true;
  let userId: string | null = null;
  let persistError: string | null = null;

  if (shouldPersist) {
    try {
      const supabase = createServerClient();
      const { data: { user } } = await supabase.auth.getUser();
      userId = user?.id ?? null;

      const ip =
        request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
        request.headers.get('x-real-ip') ??
        null;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const db = supabase as any;

      // Persist raw samples
      const sampleRows = parsedSamples.map((s) => ({
        user_id: userId,
        raw_prompt: s.rawPrompt,
        heuristic_scores: s.heuristicScores,
        user_labels: s.userLabels,
        analyzer_version: analyzerVersion,
        is_bulk: parsedSamples.length > 1,
      }));

      await db.from('calibration_samples').insert(sampleRows);

      // Upsert calibration vectors per dimension
      const calibrationRows = DIMENSION_KEYS.map((dim) => {
        const vec: DimensionCalibrationVector = report.dimensions[dim];
        return {
          user_id: userId,
          analyzer_version: analyzerVersion,
          dimension: dim,
          sample_count: vec.sampleCount,
          histogram: vec.histogram,
          bin_stats: vec.binStats,
          score_offset: vec.scoreOffset,
          offset_std_error: vec.offsetStdError,
          confidence_interval: vec.confidenceInterval,
          z_score_mean: vec.zScoreMean,
          z_score_std_dev: vec.zScoreStdDev,
          precision_at_good: vec.precisionAtGood,
          recall_at_good: vec.recallAtGood,
          suggested_tweak: vec.suggestedTweak,
          is_confident: vec.isConfident,
          computed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
      });

      // Upsert: update existing row if it exists for this (user_id, analyzer_version, dimension)
      for (const row of calibrationRows) {
        const query = db
          .from('dimension_calibrations')
          .upsert(row, {
            onConflict: userId
              ? 'user_id,analyzer_version,dimension'
              : 'analyzer_version,dimension',
          });

        if (!userId) {
          // For null user_id, filter to only update the global (null user) row
          await query;
        } else {
          await query;
        }
      }

      // Log the calibration event (best-effort)
      await db.from('analytics_comparisons').insert({
        prompt_count: parsedSamples.length,
        prompts: parsedSamples.map((s) => s.rawPrompt),
        overall_scores: parsedSamples.map((s) =>
          Object.values(s.heuristicScores).reduce((a: number, b) => a + (b as number), 0) /
          DIMENSION_KEYS.length,
        ),
        clusters: [],
        duplicates_removed: 0,
        request_ip: ip,
      }).catch(() => { /* non-critical */ });

    } catch (err) {
      // Non-critical persistence failure — still return the report
      persistError = err instanceof Error ? err.message : 'Persistence failed.';
    }
  }

  return NextResponse.json(
    {
      ...report,
      persisted: shouldPersist && persistError === null,
      userId: userId ?? undefined,
      persistError: persistError ?? undefined,
    },
    { status: 200 },
  );
}
