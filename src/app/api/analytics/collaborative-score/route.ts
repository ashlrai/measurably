/**
 * POST /api/analytics/collaborative-score
 *
 * Real-Time Collaborative Scoring API — Multi-User Dimension Voting & Refinement
 *
 * Enables multiple users to collaboratively refine dimension scores by:
 * - Voting on the correctness of individual dimension scores
 * - Suggesting score adjustments with reasoning
 * - Leaving calibration feedback
 *
 * Body (JSON):
 *   {
 *     prompt: string;           // The prompt text being scored
 *     base_score?: {            // Optional pre-computed scores per dimension
 *       specificity?: number;
 *       contextEngineering?: number;
 *       taskDecomposition?: number;
 *       iterationQuality?: number;
 *       tokenEfficiency?: number;
 *       outputSpecification?: number;
 *     };
 *     votes?: {                 // Vote(s) submitted by the caller on dimension(s)
 *       dimension: DimensionKey;
 *       score: number;          // 0–100
 *       comment?: string;
 *     }[];
 *     suggestions?: string[];   // Free-text calibration feedback
 *     adjustments?: {           // Propose score adjustments for another user
 *       to_user: string;
 *       dimension: string;
 *       old_score: number;
 *       new_score: number;
 *       reasoning: string;
 *     }[];
 *     stream?: boolean;         // If true, return SSE stream of live vote updates
 *   }
 *
 * Response:
 *   {
 *     prompt_id: string;
 *     dimension_votes: Record<DimensionKey, DimensionVoteAggregate>;
 *     confidence_by_dimension: Record<DimensionKey, number>;
 *     adjustments_applied: ResolvedAdjustment[];
 *     aggregate_base_score: number;
 *     contributor_count: number;
 *   }
 *
 * Auth: Required. Uses Supabase session token.
 * Tier:
 *   - free: read-only access to public votes (no write)
 *   - pro/team/enterprise: full read + write access
 *
 * Rate limit: 10 requests per minute per user (via IP).
 *
 * SSE (?stream=true):
 *   Streams vote aggregate updates as new collaborative_scores rows arrive,
 *   polling every 2 s for up to 30 s, then closes.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createHmac, randomUUID } from 'node:crypto';
import { rateLimitDb } from '@/lib/rate-limit-db';
import { createServerClient } from '@/lib/supabase/server';
import { scorePrompt } from '@/lib/scoring/engine';
import {
  aggregateDimensionVotes,
  resolveUserTierWeight,
  upsertCollaborativeScore,
  getCollaborativeScoresForPrompt,
  insertScoreAdjustment,
  getPendingAdjustments,
  markAdjustmentApplied,
} from '@/lib/supabase/queries';
import type { ResolvedAdjustment } from '@/lib/supabase/queries';
import type { DimensionVote } from '@/lib/supabase/types';

// The six canonical dimension keys
const DIMENSION_KEYS = [
  'specificity',
  'contextEngineering',
  'taskDecomposition',
  'iterationQuality',
  'tokenEfficiency',
  'outputSpecification',
] as const;

type DimensionKey = (typeof DIMENSION_KEYS)[number];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Tenant-scoped opaque ID; never a portable, dictionary-testable prompt hash. */
function derivePromptId(text: string, userId: string): string {
  const secret =
    process.env.PROMPT_ID_HMAC_SECRET ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return randomUUID().replaceAll('-', '').slice(0, 32);
  return createHmac('sha256', secret)
    .update(userId)
    .update('\0')
    .update(text.trim().toLowerCase())
    .digest('hex')
    .slice(0, 32);
}

// ---------------------------------------------------------------------------
// POST handler
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest): Promise<NextResponse> {
  // --- Check for SSE stream mode (delegated below) ---
  const url = new URL(request.url);
  const wantsStream = url.searchParams.get('stream') === 'true';

  // --- Rate limit: 10 req/min per IP ---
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

  // --- Validate prompt ---
  const prompt = body.prompt;
  if (typeof prompt !== 'string' || prompt.trim().length === 0) {
    return NextResponse.json(
      { error: 'prompt must be a non-empty string.' },
      { status: 400 }
    );
  }
  if (prompt.length > 10_000) {
    return NextResponse.json(
      { error: 'prompt must be 10000 characters or fewer.' },
      { status: 400 }
    );
  }

  // --- Validate votes ---
  interface VoteInput {
    dimension: DimensionKey;
    score: number;
    comment?: string;
  }
  const rawVotes = body.votes;
  const parsedVotes: VoteInput[] = [];

  if (rawVotes !== undefined) {
    if (!Array.isArray(rawVotes)) {
      return NextResponse.json(
        { error: 'votes must be an array.' },
        { status: 400 }
      );
    }
    for (let i = 0; i < rawVotes.length; i++) {
      const v = rawVotes[i] as Record<string, unknown>;
      if (!DIMENSION_KEYS.includes(v.dimension as DimensionKey)) {
        return NextResponse.json(
          {
            error: `votes[${i}].dimension must be one of: ${DIMENSION_KEYS.join(', ')}.`,
          },
          { status: 400 }
        );
      }
      if (typeof v.score !== 'number' || v.score < 0 || v.score > 100) {
        return NextResponse.json(
          { error: `votes[${i}].score must be a number between 0 and 100.` },
          { status: 400 }
        );
      }
      parsedVotes.push({
        dimension: v.dimension as DimensionKey,
        score: v.score as number,
        comment: typeof v.comment === 'string' ? v.comment : undefined,
      });
    }
  }

  // --- Validate suggestions ---
  const rawSuggestions = body.suggestions;
  const suggestions: string[] = [];
  if (rawSuggestions !== undefined) {
    if (!Array.isArray(rawSuggestions)) {
      return NextResponse.json(
        { error: 'suggestions must be an array of strings.' },
        { status: 400 }
      );
    }
    for (let i = 0; i < rawSuggestions.length; i++) {
      if (typeof rawSuggestions[i] !== 'string') {
        return NextResponse.json(
          { error: `suggestions[${i}] must be a string.` },
          { status: 400 }
        );
      }
      suggestions.push(rawSuggestions[i] as string);
    }
  }

  // --- Auth: require a valid session ---
  const supabase = createServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      { error: 'authentication_required' },
      { status: 401 }
    );
  }

  const userId = user.id;

  // --- Check tier: free users are read-only ---
  const { data: userRow } = await supabase
    .from('users')
    .select('subscription_tier')
    .eq('id', userId)
    .maybeSingle();

  const tier =
    (userRow as { subscription_tier: string } | null)?.subscription_tier ??
    'free';
  const isReadOnly = tier === 'free';

  // --- Compute or accept base scores ---
  const baseScoreInput = body.base_score as Record<string, number> | undefined;
  let baseScores: Record<DimensionKey, number>;

  if (baseScoreInput && typeof baseScoreInput === 'object') {
    // Validate provided base scores
    baseScores = {} as Record<DimensionKey, number>;
    for (const dim of DIMENSION_KEYS) {
      const val = baseScoreInput[dim];
      if (typeof val !== 'number' || val < 0 || val > 100) {
        // Fall back to scoring engine for this dimension
        baseScores[dim] = 0;
      } else {
        baseScores[dim] = val;
      }
    }
    // Fill any missing dimensions with engine scores
    const scored = scorePrompt(prompt.trim());
    for (const dim of DIMENSION_KEYS) {
      if (baseScores[dim] === 0 && baseScoreInput[dim] === undefined) {
        baseScores[dim] = scored.dimensions[dim].score;
      }
    }
  } else {
    // Score from scratch
    const scored = scorePrompt(prompt.trim());
    baseScores = {} as Record<DimensionKey, number>;
    for (const dim of DIMENSION_KEYS) {
      baseScores[dim] = scored.dimensions[dim].score;
    }
  }

  const overallBase =
    DIMENSION_KEYS.reduce((s, d) => s + baseScores[d], 0) / DIMENSION_KEYS.length;

  // --- Derive a tenant-scoped opaque prompt ID ---
  const promptId = derivePromptId(prompt, userId);

  // --- If free tier: skip writes, only return aggregated public votes ---
  if (isReadOnly) {
    const existingRows = await getCollaborativeScoresForPrompt(supabase, promptId).catch(
      () => []
    );

    const allVotesByDim = buildVoteMap(existingRows);
    const dimensionVotes = buildAggregates(allVotesByDim, baseScores);
    const confidenceByDimension = buildConfidenceMap(dimensionVotes);

    return NextResponse.json({
      prompt_id: promptId,
      dimension_votes: dimensionVotes,
      confidence_by_dimension: confidenceByDimension,
      adjustments_applied: [],
      aggregate_base_score: Math.round(overallBase * 10) / 10,
      contributor_count: existingRows.length,
      read_only: true,
    });
  }

  // --- Resolve this user's tier weight for vote weighting ---
  const voterWeight = await resolveUserTierWeight(supabase, userId);

  // --- Write votes to collaborative_scores ---
  if (parsedVotes.length > 0 || suggestions.length > 0) {
    // Build dimension_votes map: each dim gets an array of DimensionVote
    const dimVotes: Record<string, DimensionVote[]> = {};
    const now = new Date().toISOString();
    for (const v of parsedVotes) {
      if (!dimVotes[v.dimension]) dimVotes[v.dimension] = [];
      dimVotes[v.dimension].push({
        voter_id: userId,
        score: v.score,
        comment: v.comment,
        weight: voterWeight,
        voted_at: now,
      });
    }

    const overallVoteScore =
      parsedVotes.length > 0
        ? parsedVotes.reduce((s, v) => s + v.score, 0) / parsedVotes.length
        : overallBase;

    await upsertCollaborativeScore(supabase, {
      prompt_id: promptId,
      user_id: userId,
      base_score: Math.round(overallVoteScore),
      dimension_votes: dimVotes,
      suggestions,
      confidence: 0.5 + Math.min(parsedVotes.length / 20, 0.5),
    }).catch(() => {
      /* non-critical — continue */
    });
  }

  // --- Write proposed adjustments ---
  interface AdjustmentInput {
    to_user: string;
    dimension: string;
    old_score: number;
    new_score: number;
    reasoning: string;
  }
  const rawAdjustments = body.adjustments;
  if (rawAdjustments !== undefined && Array.isArray(rawAdjustments)) {
    for (const adj of rawAdjustments as AdjustmentInput[]) {
      if (
        typeof adj.to_user === 'string' &&
        typeof adj.dimension === 'string' &&
        typeof adj.old_score === 'number' &&
        typeof adj.new_score === 'number' &&
        typeof adj.reasoning === 'string'
      ) {
        await insertScoreAdjustment(supabase, {
          from_user: userId,
          to_user: adj.to_user,
          dimension: adj.dimension,
          old_score: adj.old_score,
          new_score: adj.new_score,
          reasoning: adj.reasoning,
        }).catch(() => {
          /* non-critical */
        });
      }
    }
  }

  // --- Fetch all collaborative scores for aggregation ---
  const allRows = await getCollaborativeScoresForPrompt(supabase, promptId).catch(
    () => []
  );

  // --- Aggregate votes per dimension ---
  const allVotesByDim = buildVoteMap(allRows);
  const dimensionVotes = buildAggregates(allVotesByDim, baseScores);
  const confidenceByDimension = buildConfidenceMap(dimensionVotes);

  // --- Fetch and apply pending adjustments for this user ---
  const pendingAdjs = await getPendingAdjustments(supabase, userId).catch(
    (): ResolvedAdjustment[] => []
  );
  const adjustmentsApplied: typeof pendingAdjs = [];

  for (const adj of pendingAdjs) {
    // Auto-apply adjustments with >= 2 validations
    if (adj.validation_count >= 2) {
      await markAdjustmentApplied(supabase, adj.id).catch(() => {});
      adjustmentsApplied.push(adj);
    }
  }

  // --- SSE stream mode: poll for live updates ---
  if (wantsStream) {
    const encoder = new TextEncoder();
    const POLL_INTERVAL_MS = 2_000;
    const STREAM_DURATION_MS = 30_000;

    const stream = new ReadableStream({
      async start(controller) {
        const startTime = Date.now();
        let lastContributorCount = allRows.length;

        // Send initial snapshot
        const initialPayload = JSON.stringify({
          prompt_id: promptId,
          dimension_votes: dimensionVotes,
          confidence_by_dimension: confidenceByDimension,
          adjustments_applied: adjustmentsApplied,
          aggregate_base_score: Math.round(overallBase * 10) / 10,
          contributor_count: allRows.length,
        });
        controller.enqueue(
          encoder.encode(`event: snapshot\ndata: ${initialPayload}\n\n`)
        );

        while (Date.now() - startTime < STREAM_DURATION_MS) {
          await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));

          const freshRows = await getCollaborativeScoresForPrompt(
            supabase,
            promptId
          ).catch(() => allRows);

          if (freshRows.length !== lastContributorCount) {
            lastContributorCount = freshRows.length;
            const freshVotesByDim = buildVoteMap(freshRows);
            const freshDimVotes = buildAggregates(freshVotesByDim, baseScores);
            const freshConf = buildConfidenceMap(freshDimVotes);

            const updatePayload = JSON.stringify({
              prompt_id: promptId,
              dimension_votes: freshDimVotes,
              confidence_by_dimension: freshConf,
              adjustments_applied: adjustmentsApplied,
              aggregate_base_score: Math.round(overallBase * 10) / 10,
              contributor_count: freshRows.length,
            });
            controller.enqueue(
              encoder.encode(`event: update\ndata: ${updatePayload}\n\n`)
            );
          }
        }

        controller.enqueue(
          encoder.encode(`event: done\ndata: ${JSON.stringify({ closed: true })}\n\n`)
        );
        controller.close();
      },
    });

    return new NextResponse(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  }

  // --- Standard JSON response ---
  return NextResponse.json({
    prompt_id: promptId,
    dimension_votes: dimensionVotes,
    confidence_by_dimension: confidenceByDimension,
    adjustments_applied: adjustmentsApplied,
    aggregate_base_score: Math.round(overallBase * 10) / 10,
    contributor_count: allRows.length,
  });
}

// ---------------------------------------------------------------------------
// Private aggregation helpers
// ---------------------------------------------------------------------------

type CollaborativeRow = {
  user_id: string;
  base_score: number;
  dimension_votes: Record<string, DimensionVote[]>;
  suggestions: string[];
  confidence: number;
  created_at: string;
};

function buildVoteMap(
  rows: CollaborativeRow[]
): Record<DimensionKey, DimensionVote[]> {
  const map = {} as Record<DimensionKey, DimensionVote[]>;
  for (const dim of DIMENSION_KEYS) {
    map[dim] = [];
  }
  for (const row of rows) {
    for (const dim of DIMENSION_KEYS) {
      const rowVotes = row.dimension_votes?.[dim];
      if (Array.isArray(rowVotes)) {
        map[dim].push(...rowVotes);
      }
    }
  }
  return map;
}

function buildAggregates(
  votesByDim: Record<DimensionKey, DimensionVote[]>,
  baseScores: Record<DimensionKey, number>
): Record<
  DimensionKey,
  ReturnType<typeof aggregateDimensionVotes> & { base_score: number }
> {
  const result = {} as Record<
    DimensionKey,
    ReturnType<typeof aggregateDimensionVotes> & { base_score: number }
  >;
  for (const dim of DIMENSION_KEYS) {
    const agg = aggregateDimensionVotes(votesByDim[dim]);
    result[dim] = { ...agg, base_score: baseScores[dim] };
  }
  return result;
}

function buildConfidenceMap(
  aggregates: Record<DimensionKey, ReturnType<typeof aggregateDimensionVotes>>
): Record<DimensionKey, number> {
  const map = {} as Record<DimensionKey, number>;
  for (const dim of DIMENSION_KEYS) {
    map[dim] = aggregates[dim].confidence;
  }
  return map;
}
