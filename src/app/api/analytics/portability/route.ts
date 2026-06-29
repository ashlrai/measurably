import { NextRequest, NextResponse } from "next/server";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { createServerClient } from "@/lib/supabase/server";
import {
  analyzePortability,
  hashPrompt,
  PORTABILITY_CONSTANTS,
} from "@/lib/scoring/portability-engine";
import type { ToolScoreInput } from "@/lib/scoring/portability-engine";

// ---------------------------------------------------------------------------
// POST /api/analytics/portability
//
// Ingests one or more {tool_name, score} pairs for the same raw_prompt, then:
//   1. Hashes the raw prompt (SHA-256) for deduplication
//   2. Runs portability analysis (variance-based score + tool strength matrix)
//   3. Upserts results into prompt_portability table
//   4. Returns portability_score, tool_scores map, tool_strength_matrix,
//      patterns_found, and a human-readable summary
//
// Body:
//   {
//     raw_prompt:  string               // required
//     tool_scores: [                    // required, 1–10 entries
//       { tool_name: string, score: number, dimension_scores?: {...} }
//     ]
//     user_id?:    string               // optional
//   }
//
// Rate limit: 10 requests / 60 s per IP/user
// ---------------------------------------------------------------------------

const {
  MAX_TOOLS,
  MIN_SCORE,
  MAX_SCORE,
  MAX_PROMPT_LENGTH,
  TOOL_NAME_MAX_LENGTH,
  RATE_LIMIT_WINDOW,
  RATE_LIMIT_MAX,
} = PORTABILITY_CONSTANTS;

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest): Promise<NextResponse> {
  // --- Rate limit ---
  const { success: rateLimitOk } = await rateLimitDb(request, {
    window: RATE_LIMIT_WINDOW,
    max: RATE_LIMIT_MAX,
  });
  if (!rateLimitOk) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  // --- Parse body ---
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  // --- Validate raw_prompt ---
  const rawPrompt = body.raw_prompt;
  if (typeof rawPrompt !== "string") {
    return NextResponse.json(
      { error: "raw_prompt must be a string" },
      { status: 400 }
    );
  }
  if (rawPrompt.trim().length === 0) {
    return NextResponse.json(
      { error: "raw_prompt must not be empty" },
      { status: 400 }
    );
  }
  if (rawPrompt.length > MAX_PROMPT_LENGTH) {
    return NextResponse.json(
      { error: `raw_prompt exceeds maximum length of ${MAX_PROMPT_LENGTH} characters` },
      { status: 400 }
    );
  }

  // --- Validate tool_scores array ---
  const toolScoresRaw = body.tool_scores;
  if (!Array.isArray(toolScoresRaw)) {
    return NextResponse.json(
      { error: "tool_scores must be an array" },
      { status: 400 }
    );
  }
  if (toolScoresRaw.length === 0) {
    return NextResponse.json(
      { error: "tool_scores must not be empty" },
      { status: 400 }
    );
  }
  if (toolScoresRaw.length > MAX_TOOLS) {
    return NextResponse.json(
      { error: `Maximum ${MAX_TOOLS} tool scores allowed` },
      { status: 400 }
    );
  }

  // Validate each entry
  const seenTools = new Set<string>();
  const toolInputs: ToolScoreInput[] = [];

  for (let i = 0; i < toolScoresRaw.length; i++) {
    const entry = toolScoresRaw[i];

    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return NextResponse.json(
        { error: `tool_scores[${i}] must be an object` },
        { status: 400 }
      );
    }

    const e = entry as Record<string, unknown>;

    // tool_name
    if (typeof e.tool_name !== "string" || e.tool_name.trim().length === 0) {
      return NextResponse.json(
        { error: `tool_scores[${i}].tool_name must be a non-empty string` },
        { status: 400 }
      );
    }
    if (e.tool_name.length > TOOL_NAME_MAX_LENGTH) {
      return NextResponse.json(
        { error: `tool_scores[${i}].tool_name exceeds ${TOOL_NAME_MAX_LENGTH} characters` },
        { status: 400 }
      );
    }
    const toolName = e.tool_name.trim();
    if (seenTools.has(toolName.toLowerCase())) {
      return NextResponse.json(
        { error: `Duplicate tool_name "${toolName}" at index ${i}` },
        { status: 400 }
      );
    }
    seenTools.add(toolName.toLowerCase());

    // score
    if (typeof e.score !== "number" || !isFinite(e.score)) {
      return NextResponse.json(
        { error: `tool_scores[${i}].score must be a finite number` },
        { status: 400 }
      );
    }
    if (e.score < MIN_SCORE || e.score > MAX_SCORE) {
      return NextResponse.json(
        { error: `tool_scores[${i}].score must be between ${MIN_SCORE} and ${MAX_SCORE}` },
        { status: 400 }
      );
    }

    // dimension_scores (optional)
    let dimensionScores: ToolScoreInput["dimension_scores"] | undefined;
    if (e.dimension_scores !== undefined) {
      if (typeof e.dimension_scores !== "object" || e.dimension_scores === null || Array.isArray(e.dimension_scores)) {
        return NextResponse.json(
          { error: `tool_scores[${i}].dimension_scores must be an object if provided` },
          { status: 400 }
        );
      }
      const ds = e.dimension_scores as Record<string, unknown>;
      dimensionScores = {};
      const VALID_DIMS = new Set([
        "specificity", "contextEngineering", "taskDecomposition",
        "iterationQuality", "tokenEfficiency", "outputSpecification",
      ]);
      for (const [dim, val] of Object.entries(ds)) {
        if (!VALID_DIMS.has(dim)) {
          return NextResponse.json(
            { error: `tool_scores[${i}].dimension_scores has unknown dimension "${dim}"` },
            { status: 400 }
          );
        }
        if (typeof val !== "number" || !isFinite(val as number) || (val as number) < 0 || (val as number) > 100) {
          return NextResponse.json(
            { error: `tool_scores[${i}].dimension_scores.${dim} must be a number 0–100` },
            { status: 400 }
          );
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (dimensionScores as any)[dim] = val as number;
      }
    }

    toolInputs.push({
      tool_name: toolName,
      score: e.score as number,
      dimension_scores: dimensionScores,
    });
  }

  // --- Validate optional user_id ---
  const userId = body.user_id;
  if (userId !== undefined && typeof userId !== "string") {
    return NextResponse.json(
      { error: "user_id must be a string if provided" },
      { status: 400 }
    );
  }

  // --- Run portability analysis ---
  const result = analyzePortability(rawPrompt, toolInputs);

  // --- Upsert to prompt_portability table (best-effort) ---
  try {
    const supabase = createServerClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;

    await db.from("prompt_portability").upsert(
      {
        raw_prompt_hash: result.raw_prompt_hash,
        tools_tested: result.tools_tested,
        tool_scores: result.tool_scores,
        portability_score: result.portability_score,
        patterns_found: result.patterns_found,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "raw_prompt_hash" }
    );
  } catch {
    // Non-critical — don't fail the request if DB write fails
  }

  // --- Return analysis result ---
  return NextResponse.json(
    {
      raw_prompt_hash: result.raw_prompt_hash,
      tool_scores: result.tool_scores,
      portability_score: result.portability_score,
      tool_strength_matrix: result.tool_strength_matrix,
      patterns_found: result.patterns_found,
      tools_tested: result.tools_tested,
      summary: result.summary,
    },
    { status: 200 }
  );
}

// ---------------------------------------------------------------------------
// GET /api/analytics/portability?hash=<sha256>
//
// Retrieves a previously stored portability record by prompt hash.
// Returns 404 if not found.
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest): Promise<NextResponse> {
  const hash = request.nextUrl.searchParams.get("hash");

  if (!hash || typeof hash !== "string" || hash.trim().length === 0) {
    return NextResponse.json(
      { error: "hash query parameter is required" },
      { status: 400 }
    );
  }

  // Basic SHA-256 format check (64 lowercase hex chars)
  if (!/^[0-9a-f]{64}$/.test(hash)) {
    return NextResponse.json(
      { error: "hash must be a valid SHA-256 hex string (64 lowercase hex characters)" },
      { status: 400 }
    );
  }

  try {
    const supabase = createServerClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;

    const { data, error } = await db
      .from("prompt_portability")
      .select("*")
      .eq("raw_prompt_hash", hash)
      .single();

    if (error || !data) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }

    return NextResponse.json(data, { status: 200 });
  } catch {
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// Utility: expose hashPrompt for client-side pre-hashing (re-export via API)
// ---------------------------------------------------------------------------
export { hashPrompt };
