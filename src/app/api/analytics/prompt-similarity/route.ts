/**
 * POST /api/analytics/prompt-similarity
 *
 * Detects duplicate / plagiarised prompts in leaderboard and duel contexts
 * using cosine similarity over token-frequency vectors.
 *
 * Request body:
 *   {
 *     prompts:  string[],                       // 1–50 prompts to analyse
 *     user_id:  string,                         // caller's user id (for logging)
 *     context:  "duel" | "leaderboard"          // scoring context
 *   }
 *
 * Response:
 *   {
 *     similarity_matrix: number[][],            // n×n pairwise cosine scores
 *     duplicates: [{
 *       indices:    [number, number],           // pair indices (i < j)
 *       similarity: number,                     // 0–1
 *       suggestion: string                      // remediation hint
 *     }],
 *     integrity_score: number                   // 0–1 (1 = all unique)
 *   }
 *
 * HTTP errors:
 *   400  – invalid / missing body fields
 *   429  – rate limited
 *   500  – unexpected server error
 */

import { NextRequest, NextResponse } from "next/server";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateAiUser } from "@/lib/ai/auth";
import { computeSimilarity } from "@/lib/analytics/similarity-engine";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const VALID_CONTEXTS = ["duel", "leaderboard"] as const;
type SimilarityContext = (typeof VALID_CONTEXTS)[number];

/** Max prompts per request — keeps compute bounded (n² pairs). */
const MAX_PROMPTS = 50;

/** Threshold above which a pair is flagged as a duplicate. */
const DUPLICATE_THRESHOLD = 0.85;

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

interface ParsedBody {
  prompts: string[];
  user_id: string;
  context: SimilarityContext;
}

function parseBody(raw: unknown): { ok: true; data: ParsedBody } | { ok: false; error: string } {
  if (typeof raw !== "object" || raw === null) {
    return { ok: false, error: "Request body must be a JSON object" };
  }

  const body = raw as Record<string, unknown>;

  // prompts
  if (!Array.isArray(body.prompts)) {
    return { ok: false, error: '"prompts" must be an array of strings' };
  }
  if (body.prompts.length === 0) {
    return { ok: false, error: '"prompts" must contain at least one entry' };
  }
  if (body.prompts.length > MAX_PROMPTS) {
    return { ok: false, error: `"prompts" may contain at most ${MAX_PROMPTS} entries` };
  }
  for (let i = 0; i < body.prompts.length; i++) {
    if (typeof body.prompts[i] !== "string") {
      return { ok: false, error: `"prompts[${i}]" must be a string` };
    }
    if ((body.prompts[i] as string).trim().length === 0) {
      return { ok: false, error: `"prompts[${i}]" must not be empty` };
    }
  }

  // user_id
  if (typeof body.user_id !== "string" || body.user_id.trim().length === 0) {
    return { ok: false, error: '"user_id" must be a non-empty string' };
  }

  // context
  if (!VALID_CONTEXTS.includes(body.context as SimilarityContext)) {
    return {
      ok: false,
      error: `"context" must be one of: ${VALID_CONTEXTS.join(", ")}`,
    };
  }

  return {
    ok: true,
    data: {
      prompts: body.prompts as string[],
      user_id: body.user_id as string,
      context: body.context as SimilarityContext,
    },
  };
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  // Rate-limit: 20 requests per minute per IP (similarity is CPU-bound)
  const { success } = await rateLimitDb(request, { window: 60, max: 20 });
  if (!success) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  // --- Auth: require a valid Bearer token BEFORE the CPU-bound compute.
  // Use the verified token's user id for logging, never the body value.
  const auth = await authenticateAiUser(
    request.headers.get("authorization"),
    "score"
  );
  if (!auth.ok) return auth.response;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = parseBody(raw);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const { prompts, context } = parsed.data;

  try {
    const result = computeSimilarity(prompts, DUPLICATE_THRESHOLD);

    // Log summary at debug level (non-blocking; no await to keep latency low).
    // Use the verified token's user id, not the untrusted body value.
    if (result.duplicates.length > 0) {
      console.warn(
        `[prompt-similarity] user=${auth.userId} context=${context} ` +
          `duplicates=${result.duplicates.length} integrity=${result.integrity_score}`
      );
    }

    return NextResponse.json(result);
  } catch (err) {
    console.error("[POST /api/analytics/prompt-similarity] error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
