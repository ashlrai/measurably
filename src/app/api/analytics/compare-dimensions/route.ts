import { NextRequest, NextResponse } from "next/server";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { scorePrompt } from "@/lib/scoring/engine";
import {
  DimensionKey,
  DimensionComparison,
  DimensionComparisonRow,
  KeywordDiff,
  PatternHeuristic,
  ClusterResult,
  AntiPatternFlag,
} from "@/lib/scoring/types";
import { createServerClient } from "@/lib/supabase/server";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MIN_PROMPTS = 2;
const MAX_PROMPTS = 50;  // expanded from 10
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
// Jaccard similarity clustering
// ---------------------------------------------------------------------------

/**
 * Tokenise a prompt into a set of character-level trigrams (3-grams) over
 * word tokens.  Using trigrams over words gives better recall for prompts
 * with shared vocabulary but different sentence structure.
 *
 * Example: "write unit tests" → tokens ["write","unit","tests"]
 *   → bigrams ["write_unit","unit_tests"]  (we use word bigrams for clarity)
 */
function tokenBigrams(prompt: string): Set<string> {
  // Normalise: lowercase, collapse whitespace, strip punctuation except hyphens
  const normalised = prompt
    .toLowerCase()
    .replace(/[^\w\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const tokens = normalised.split(" ").filter((t) => t.length > 1);

  const bigrams = new Set<string>();
  // unigrams
  for (const t of tokens) bigrams.add(t);
  // bigrams
  for (let i = 0; i < tokens.length - 1; i++) {
    bigrams.add(`${tokens[i]}_${tokens[i + 1]}`);
  }
  // trigrams
  for (let i = 0; i < tokens.length - 2; i++) {
    bigrams.add(`${tokens[i]}_${tokens[i + 1]}_${tokens[i + 2]}`);
  }
  return bigrams;
}

/**
 * Jaccard index between two sets: |A ∩ B| / |A ∪ B|
 * Returns a value in [0, 1] where 1 = identical.
 */
function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Greedy single-linkage clustering.
 *
 * Algorithm:
 *   1. Compute pairwise Jaccard similarities.
 *   2. Each prompt starts as its own cluster.
 *   3. Iterate over pairs in descending similarity order.
 *      Merge two clusters when their maximum member-to-member Jaccard ≥ threshold.
 *   4. Stop when no mergeable pairs remain.
 *
 * threshold = 0.25 chosen empirically: low enough to group "the same task
 * phrased differently", high enough to separate unrelated domains.
 */
const CLUSTER_THRESHOLD = 0.20;

function clusterPrompts(prompts: string[], overallScores: number[]): ClusterResult[] {
  const n = prompts.length;
  const ngramSets = prompts.map(tokenBigrams);

  // clusterOf[i] = cluster id for prompt i
  const clusterOf: number[] = Array.from({ length: n }, (_, i) => i);

  // members[clusterId] = set of prompt indices in that cluster
  const members: Map<number, Set<number>> = new Map(
    Array.from({ length: n }, (_, i) => [i, new Set([i])])
  );

  // Precompute all pairwise Jaccard values
  const pairs: Array<{ i: number; j: number; sim: number }> = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const sim = jaccardSimilarity(ngramSets[i], ngramSets[j]);
      if (sim >= CLUSTER_THRESHOLD) {
        pairs.push({ i, j, sim });
      }
    }
  }
  // Sort descending — merge closest pairs first
  pairs.sort((a, b) => b.sim - a.sim);

  for (const { i, j } of pairs) {
    const ci = clusterOf[i];
    const cj = clusterOf[j];
    if (ci === cj) continue; // already in same cluster

    // Merge smaller cluster into larger
    const membersI = members.get(ci)!;
    const membersJ = members.get(cj)!;
    const [keep, dissolve] = membersI.size >= membersJ.size ? [ci, cj] : [cj, ci];
    const keepSet = members.get(keep)!;
    const dissolveSet = members.get(dissolve)!;

    for (const m of dissolveSet) {
      keepSet.add(m);
      clusterOf[m] = keep;
    }
    members.delete(dissolve);
  }

  // Build ClusterResult[] — one entry per surviving cluster, sorted by size desc
  const results: ClusterResult[] = [];

  for (const [, memberSet] of members) {
    const indices = Array.from(memberSet).sort((a, b) => a - b);
    const scores = indices.map((idx) => overallScores[idx]);

    const avgScore = scores.reduce((s, v) => s + v, 0) / scores.length;

    // Sample variance (population)
    const variance =
      scores.length < 2
        ? 0
        : scores.reduce((s, v) => s + (v - avgScore) ** 2, 0) / scores.length;

    // Representative = index whose score is closest to the mean
    let repLocal = 0;
    let minDist = Math.abs(scores[0] - avgScore);
    for (let k = 1; k < scores.length; k++) {
      const d = Math.abs(scores[k] - avgScore);
      if (d < minDist) {
        minDist = d;
        repLocal = k;
      }
    }
    const representativePrompt = indices[repLocal];

    // Derive a cluster label from the top shared n-grams in this cluster
    const clusterLabel = deriveClusterLabel(indices, ngramSets);

    results.push({
      clusterLabel,
      prompts: indices,
      avgScore: Math.round(avgScore * 100) / 100,
      variance: Math.round(variance * 100) / 100,
      representativePrompt,
    });
  }

  // Sort by cluster size (desc), then by avgScore (desc)
  results.sort((a, b) => b.prompts.length - a.prompts.length || b.avgScore - a.avgScore);

  return results;
}

/**
 * Derive a short human-readable label from the most frequent non-stopword
 * unigrams shared across all prompts in the cluster.
 */
const STOP_WORDS = new Set([
  "a","an","the","and","or","but","in","on","at","to","for","of","with",
  "by","from","is","it","its","be","as","this","that","are","was","were",
  "do","does","did","will","would","could","should","may","might","have",
  "has","had","not","no","so","if","then","than","when","which","what",
  "how","your","you","my","we","our","they","their","them","me","us","he",
  "she","him","her","i","up","out","get","make","use","using","used",
  "just","please","help","want","need","can","also","very","more","some",
  "any","all","one","two","each","per","via","new","into","about","like",
]);

function deriveClusterLabel(indices: number[], ngramSets: Set<string>[]): string {
  if (indices.length === 1) {
    // Single-member cluster — use first few meaningful words from the prompt's unigrams
    const unigrams = [...ngramSets[indices[0]]].filter(
      (t) => !t.includes("_") && !STOP_WORDS.has(t) && t.length > 2
    );
    const top = unigrams.slice(0, 3).join(" ");
    return top || "prompt";
  }

  // Count unigram frequency across all member prompts
  const freq = new Map<string, number>();
  for (const idx of indices) {
    for (const token of ngramSets[idx]) {
      if (!token.includes("_") && !STOP_WORDS.has(token) && token.length > 2) {
        freq.set(token, (freq.get(token) ?? 0) + 1);
      }
    }
  }

  // Pick tokens that appear in at least half the cluster members
  const threshold = Math.max(1, Math.floor(indices.length / 2));
  const shared = [...freq.entries()]
    .filter(([, count]) => count >= threshold)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([token]) => token);

  return shared.length > 0 ? shared.join(" ") : "mixed";
}

// ---------------------------------------------------------------------------
// Anti-pattern detection
// ---------------------------------------------------------------------------

/**
 * Anti-patterns are heuristic signals that a prompt is likely to produce
 * poor or unpredictable results from an LLM.
 */
const ANTI_PATTERN_CHECKS: Array<{
  pattern: string;
  description: string;
  suggestion: string;
  test: (prompt: string) => boolean;
}> = [
  {
    pattern: "vague_action_verb",
    description: "Uses vague action verbs (help, do, make, fix, handle) without specifying what exactly",
    suggestion: "Replace vague verbs with specific ones: 'implement', 'generate', 'validate', 'refactor', 'migrate'.",
    test: (p) => {
      // Fires when the prompt has a vague verb AND lacks any concrete specificity signal
      const hasVague = /\b(help|do|make|fix|handle|deal\s+with|work\s+on|sort\s+out|look\s+at|check|try|attempt)\b/i.test(p);
      const hasConcrete = /\b(implement|generate|parse|validate|transform|fetch|render|serialize|authenticate|encrypt|deploy|migrate|refactor|optimize|filter|extract|create|build)\b/i.test(p);
      return hasVague && !hasConcrete;
    },
  },
  {
    pattern: "missing_constraints",
    description: "No constraints specified — the model has unconstrained solution space",
    suggestion: "Add constraints: performance requirements, library versions, what to avoid, language/framework specifics.",
    test: (p) => !/\b(must\s+not|do\s+not|don'?t|avoid|only\s+use|ensure\s+that|make\s+sure|constraint|limit|restrict|no\s+external|without\s+using|must\s+be|should\s+be\s+under)\b/i.test(p),
  },
  {
    pattern: "no_success_criteria",
    description: "No success criteria or expected output defined",
    suggestion: "Define what 'done' looks like: expected output format, test conditions, acceptance criteria, or an example.",
    test: (p) =>
      !/\b(should\s+(return|output|produce|result|look\s+like|work\s+as)|must\s+(return|output|produce)|expected\s+(output|result|behavior|behaviour)|return\s+type|returns?\s+(a|the|\d+|json|true|false|bool|string|number|object|array|list)|returns?\s+\d+|test(s)?\s+(must|should)|passes?\s+all|success\s+(when|if|criteria)|done\s+when|acceptance\s+criteria|example\s+output|output\s+example|attach(es)?\s+the|attach\s+(decoded|payload|user)|on\s+(failure|success)|status\s+(code|\d+))\b/i.test(p),
  },
  {
    pattern: "excessive_filler",
    description: "Prompt contains excessive filler words / politeness padding that dilutes instruction density",
    suggestion: "Remove filler phrases: 'I was wondering if', 'could you please', 'it would be great if'. Be direct.",
    test: (p) => {
      const words = p.split(/\s+/).length;
      if (words < 10) return false; // short prompts exempt
      const fillerMatches = (p.match(
        /\b(i\s+(was\s+)?wonder(ing)?|could\s+you\s+(please|kindly)|it\s+would\s+be\s+(great|awesome|nice|helpful|wonderful)|if\s+you\s+(could|would|might)|i\s+basically|kind\s+of|sort\s+of|maybe|perhaps|possibly|just\s+want(ed)?|would\s+love\s+to|really\s+appreciate)\b/gi
      ) ?? []).length;
      // More than 2 filler phrases in the prompt
      return fillerMatches > 2;
    },
  },
  {
    pattern: "ambiguous_subject",
    description: "Uses ambiguous pronouns ('it', 'this', 'that', 'thing') as the main subject without clear referent",
    suggestion: "Replace ambiguous references with the specific subject: instead of 'make it work', write 'make the authentication middleware return 401 on invalid tokens'.",
    test: (p) => {
      const words = p.split(/\s+/).length;
      if (words < 5) return false;
      // Count leading-position ambiguous subjects
      const ambiguousMatches = (p.match(
        /\b(make\s+it|fix\s+it|do\s+it|do\s+this|do\s+that|make\s+this|make\s+that|make\s+the\s+thing|handle\s+it|handle\s+this)\b/gi
      ) ?? []).length;
      return ambiguousMatches > 0;
    },
  },
  {
    pattern: "no_output_format",
    description: "No output format specified — response structure is entirely up to the model",
    suggestion: "Specify output format: 'Return JSON with fields {id, name}', 'Respond in markdown', 'Format as a numbered list'.",
    test: (p) =>
      !/\b(in\s+json|as\s+json|json\s+format|in\s+markdown|as\s+a\s+(list|table|bullet|numbered)|return\s+as|respond\s+with|output\s+(as|in|format)|format\s*(:|=|as|in)|plain\s+text|structured\s+as|return\s+(production[\w-]*\s+)?(typescript|javascript|python|code|a\s+function|the\s+function|an?\s+(interface|class|type|enum)|sql|html|css)|write\s+(the\s+)?(typescript|javascript|python|code)|in\s+(typescript|javascript|python|go|rust)|as\s+(typescript|javascript|python|a\s+class|an?\s+interface))\b/i.test(p) &&
      !/```/.test(p),
  },
];

function computeAntiPatterns(prompts: string[]): AntiPatternFlag[] {
  const result: AntiPatternFlag[] = [];
  for (let i = 0; i < prompts.length; i++) {
    for (const check of ANTI_PATTERN_CHECKS) {
      if (check.test(prompts[i])) {
        result.push({
          promptIndex: i,
          pattern: check.pattern,
          description: check.description,
          suggestion: check.suggestion,
        });
      }
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

/**
 * POST /api/analytics/compare-dimensions
 *
 * Body: { prompts: string[] }   — 2–50 prompts
 *
 * Returns a rich DimensionComparison matrix:
 *   - per-dimension score deltas (relative to prompt 0 as baseline)
 *   - percentile ranks within the submitted set
 *   - keyword extraction diff (specificity signals unique to each prompt)
 *   - pattern heuristics (structural patterns detected per prompt)
 *   - duplicate filtering (exact-match de-duplication before scoring)
 *   - semantic similarity clusters (Jaccard index on token n-grams)
 *   - anti-pattern flags (vague verbs, missing constraints, no success criteria, etc.)
 *
 * Results are persisted to analytics_comparisons for audit/replay and
 * "Prompt of the Week" feature queries.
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

  // --- Semantic similarity clusters (Jaccard n-gram) ---
  const clusters = clusterPrompts(deduped, overallScores);

  // --- Anti-pattern detection ---
  const antiPatterns = computeAntiPatterns(deduped);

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
    clusters,
    antiPatterns,
  };

  // --- Persist clustering results to analytics_comparisons (best-effort, non-blocking) ---
  try {
    const supabase = createServerClient();
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      request.headers.get("x-real-ip") ??
      null;

    // Cast through unknown to bypass strict Supabase generic — analytics_comparisons
    // is a new table added in migration 015 and not yet reflected in the generated
    // Database type at design time (it will be once supabase gen types runs).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;
    await db.from("analytics_comparisons").insert({
      prompt_count: deduped.length,
      prompts: deduped,
      overall_scores: overallScores,
      clusters: clusters,
      duplicates_removed: duplicatesRemoved,
      request_ip: ip,
    });
  } catch {
    // Non-critical — don't fail the request if DB write fails
  }

  return NextResponse.json(result, { status: 200 });
}
