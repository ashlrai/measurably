import { NextRequest, NextResponse } from "next/server";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { scorePrompt } from "@/lib/scoring/engine";
import {
  DimensionKey,
  DimensionComparison,
  DimensionComparisonRow,
  KeywordDiff,
  PatternHeuristic,
} from "@/lib/scoring/types";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MIN_PROMPTS = 2;
const MAX_PROMPTS = 10;
const MAX_PROMPT_LENGTH = 10_000;

const DIMENSION_KEYS: DimensionKey[] = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
];

// ---------------------------------------------------------------------------
// Keyword extraction helpers
// ---------------------------------------------------------------------------

// Patterns that indicate strong specificity signals
const SPECIFICITY_SIGNAL_PATTERNS: RegExp[] = [
  /\b(\d+[\d,.]*%?)\b/g,                                               // numbers / quantities
  /\b(api|sdk|json|yaml|sql|typescript|javascript|python|react|next\.?js|postgres|redis|docker|kubernetes|graphql|oauth|jwt|rest|http|aws|gcp|azure)\b/gi, // tech terms
  /\b[\w-]+\.(ts|tsx|js|jsx|py|rs|go|sql|json|yaml|md|env)\b/gi,      // file references
  /\b(create|build|implement|generate|parse|validate|transform|fetch|render|serialize|authenticate|encrypt|deploy|migrate|refactor|optimize|cache|sort|filter|extract|emit|stream|batch|retry)\b/gi, // concrete verbs
];

function extractSpecificitySignals(prompt: string): Set<string> {
  const signals = new Set<string>();
  for (const pattern of SPECIFICITY_SIGNAL_PATTERNS) {
    // Reset lastIndex for global patterns
    pattern.lastIndex = 0;
    const matches = prompt.match(pattern) ?? [];
    for (const m of matches) {
      signals.add(m.toLowerCase());
    }
  }
  return signals;
}

function computeKeywordDiffs(prompts: string[]): KeywordDiff[] {
  const signalSets = prompts.map(extractSpecificitySignals);

  return signalSets.map((signals, i) => {
    const uniqueSignals: string[] = [];
    for (const signal of signals) {
      const presentInOthers = signalSets.some((otherSet, j) => j !== i && otherSet.has(signal));
      if (!presentInOthers) {
        uniqueSignals.push(signal);
      }
    }
    return { promptIndex: i, uniqueSignals };
  });
}

// ---------------------------------------------------------------------------
// Pattern heuristics
// ---------------------------------------------------------------------------

const HEURISTIC_CHECKS: Array<{
  pattern: string;
  description: string;
  test: (prompt: string) => boolean;
}> = [
  {
    pattern: "uses_numbered_steps",
    description: "Uses numbered list to structure sub-tasks",
    test: (p) => /^\s*\d+[.)]\s+/m.test(p),
  },
  {
    pattern: "has_role_assignment",
    description: "Assigns a role to the model (e.g. 'You are a senior engineer')",
    test: (p) => /\b(you\s+are\s+a|act\s+as\s+a|as\s+a\s+senior|as\s+an?\s+expert)\b/i.test(p),
  },
  {
    pattern: "specifies_output_format",
    description: "Explicitly requests a format (JSON, markdown, table, etc.)",
    test: (p) => /\b(in\s+json|as\s+json|json\s+format|in\s+markdown|as\s+a\s+list|as\s+a\s+table|return\s+as|respond\s+with)\b/i.test(p),
  },
  {
    pattern: "includes_code_block",
    description: "Contains a code fence (```...```) for grounding context",
    test: (p) => /```[\s\S]*?```/.test(p),
  },
  {
    pattern: "states_constraints",
    description: "Includes explicit constraints (must not, avoid, do not, only use)",
    test: (p) => /\b(must\s+not|do\s+not|don'?t|avoid|only\s+use|ensure\s+that|make\s+sure)\b/i.test(p),
  },
  {
    pattern: "has_examples",
    description: "Provides examples of expected input/output",
    test: (p) => /\b(for\s+example|e\.g\.|such\s+as|example\s+output|expected\s+output|should\s+look\s+like)\b/i.test(p),
  },
  {
    pattern: "has_length_constraint",
    description: "Specifies output length (e.g. 'under 200 words', 'in 3 bullet points')",
    test: (p) => /\b(in\s+\d+\s+(sentences?|words?|lines?|bullet)|under\s+\d+\s+words?|at\s+most\s+\d+|keep\s+it\s+(short|brief|concise))\b/i.test(p),
  },
  {
    pattern: "references_prior_output",
    description: "References a previous model output for iterative refinement",
    test: (p) => /\b(in\s+your\s+(previous|last|earlier)\s+(response|answer|output|code)|the\s+(code|output|result)\s+(you|above|earlier))\b/i.test(p),
  },
];

function computePatternHeuristics(prompts: string[]): PatternHeuristic[] {
  const result: PatternHeuristic[] = [];
  for (let i = 0; i < prompts.length; i++) {
    for (const heuristic of HEURISTIC_CHECKS) {
      if (heuristic.test(prompts[i])) {
        result.push({
          promptIndex: i,
          pattern: heuristic.pattern,
          description: heuristic.description,
        });
      }
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Percentile rank helper
// ---------------------------------------------------------------------------

/**
 * Given a value and an array of all values, return a percentile rank 0-100.
 * Uses the standard "proportion of values strictly below" definition.
 */
function percentileRank(value: number, allValues: number[]): number {
  if (allValues.length === 1) return 100;
  const below = allValues.filter((v) => v < value).length;
  return Math.round((below / (allValues.length - 1)) * 100);
}

// ---------------------------------------------------------------------------
// Core comparison engine
// ---------------------------------------------------------------------------

function buildComparisonMatrix(
  prompts: string[],
  overallScores: number[],
  dimScores: Record<DimensionKey, number[]>
): DimensionComparisonRow[] {
  return DIMENSION_KEYS.map((dim) => {
    const scores = dimScores[dim];
    const baseline = scores[0];
    const deltas = scores.map((s) => s - baseline);
    const percentileRanks = scores.map((s) => percentileRank(s, scores));

    let bestIdx = 0;
    let worstIdx = 0;
    for (let i = 1; i < scores.length; i++) {
      if (scores[i] > scores[bestIdx]) bestIdx = i;
      if (scores[i] < scores[worstIdx]) worstIdx = i;
    }

    const spread = Math.max(...scores) - Math.min(...scores);

    return {
      dimension: dim,
      scores,
      deltas,
      percentileRanks,
      best: bestIdx,
      worst: worstIdx,
      spread,
    };
  });
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

/**
 * POST /api/analytics/compare-dimensions
 *
 * Body: { prompts: string[] }   — 2–10 prompts
 *
 * Returns a rich DimensionComparison matrix:
 *   - per-dimension score deltas (relative to prompt 0 as baseline)
 *   - percentile ranks within the submitted set
 *   - keyword extraction diff (specificity signals unique to each prompt)
 *   - pattern heuristics (structural patterns detected per prompt)
 *   - duplicate filtering (exact-match de-duplication before scoring)
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  // --- Rate limit: 30 comparisons per minute per IP ---
  const { success: rateLimitOk } = await rateLimitDb(request, { window: 60, max: 30 });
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

  // --- Validate prompts field ---
  const raw = body.prompts;
  if (!Array.isArray(raw)) {
    return NextResponse.json(
      { error: "prompts must be an array of strings" },
      { status: 400 }
    );
  }

  if (raw.length === 0) {
    return NextResponse.json(
      { error: `prompts array must not be empty` },
      { status: 400 }
    );
  }

  // Validate each element is a non-empty string within length bounds
  for (let i = 0; i < raw.length; i++) {
    if (typeof raw[i] !== "string") {
      return NextResponse.json(
        { error: `prompts[${i}] must be a string` },
        { status: 400 }
      );
    }
    const p = raw[i] as string;
    if (p.trim().length === 0) {
      return NextResponse.json(
        { error: `prompts[${i}] must not be empty` },
        { status: 400 }
      );
    }
    if (p.length > MAX_PROMPT_LENGTH) {
      return NextResponse.json(
        { error: `prompts[${i}] exceeds maximum length of ${MAX_PROMPT_LENGTH} characters` },
        { status: 400 }
      );
    }
  }

  // --- De-duplicate (exact match after trimming) ---
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const p of raw as string[]) {
    const key = p.trim();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(p);
    }
  }
  const duplicatesRemoved = (raw as string[]).length - deduped.length;

  // --- Check minimum / maximum after de-dup ---
  if (deduped.length < MIN_PROMPTS) {
    return NextResponse.json(
      {
        error: `At least ${MIN_PROMPTS} distinct prompts are required (${duplicatesRemoved} duplicate(s) removed)`,
      },
      { status: 400 }
    );
  }

  if (deduped.length > MAX_PROMPTS) {
    return NextResponse.json(
      { error: `Maximum ${MAX_PROMPTS} prompts allowed` },
      { status: 400 }
    );
  }

  // --- Score all prompts ---
  const scores = deduped.map((p) => scorePrompt(p));

  const overallScores = scores.map((s) => s.overall);

  // Build per-dimension score arrays (index-aligned)
  const dimScores: Record<DimensionKey, number[]> = {
    specificity: [],
    contextEngineering: [],
    taskDecomposition: [],
    iterationQuality: [],
    tokenEfficiency: [],
    outputSpecification: [],
  };
  for (const score of scores) {
    for (const dim of DIMENSION_KEYS) {
      dimScores[dim].push(score.dimensions[dim].score);
    }
  }

  // --- Build comparison matrix ---
  const dimensionMatrix = buildComparisonMatrix(deduped, overallScores, dimScores);

  // --- Keyword diffs ---
  const keywordDiffs = computeKeywordDiffs(deduped);

  // --- Pattern heuristics ---
  const patternHeuristics = computePatternHeuristics(deduped);

  // --- Best overall ---
  let bestOverallIndex = 0;
  for (let i = 1; i < overallScores.length; i++) {
    if (overallScores[i] > overallScores[bestOverallIndex]) {
      bestOverallIndex = i;
    }
  }

  const result: DimensionComparison = {
    prompts: deduped,
    overallScores,
    dimensionMatrix,
    keywordDiffs,
    patternHeuristics,
    bestOverallIndex,
    duplicatesRemoved,
  };

  return NextResponse.json(result, { status: 200 });
}
