import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateAiUser } from "@/lib/ai/auth";
import { chatCompletion, extractContent } from "@/lib/ai/client";
import { SCORER_SYSTEM_PROMPT, MODEL, SCORER_TEMPERATURE } from "@/lib/ai/prompts";

// Reasoning models need extra time; 50 sequential calls at ~600ms each = ~30s
export const maxDuration = 60;

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MAX_PROMPTS = 50;
const MIN_PROMPT_LEN = 5;
const MAX_PROMPT_LEN = 10_000;

const DIMS = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
] as const;

type Dim = (typeof DIMS)[number];

// Rate limits per tier (requests / minute)
const RATE_LIMIT_FREE = 5;
const RATE_LIMIT_PAID = 30;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface AiScore {
  overall: number;
  specificity: number;
  contextEngineering: number;
  taskDecomposition: number;
  iterationQuality: number;
  tokenEfficiency: number;
  outputSpecification: number;
  feedback: string;
  estimatedTokens: number;
}

interface PromptResult {
  index: number;
  prompt: string;
  scores: AiScore;
  error?: string;
}

interface AntiPattern {
  pattern: string;
  count: number;
  affectedIndices: number[];
  description: string;
}

interface DimStats {
  avg: number;
  median: number;
  stddev: number;
}

interface AggregateAnalytics {
  overall: DimStats;
  dimensions: Record<Dim, DimStats>;
  correlationMatrix: Record<string, Record<string, number>>;
  scoreDistribution: { bucket: string; count: number }[];
}

interface CohortPercentile {
  batchAvg: number;
  userHistoricalAvg: number | null;
  percentileRank: number | null;
  historicalBatchCount: number;
}

interface BatchScoreResponse {
  batchId: string;
  promptCount: number;
  results: {
    index: number;
    prompt: string;
    overall: number;
    dimensions: Record<Dim, number>;
    estimatedTokens: number;
    feedback: string;
    error?: string;
  }[];
  aggregates: AggregateAnalytics;
  antiPatterns: AntiPattern[];
  cohortPercentile: CohortPercentile;
}

function makeSupabase(accessToken: string) {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );
}

// ---------------------------------------------------------------------------
// Math helpers
// ---------------------------------------------------------------------------

function avg(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function stddev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = avg(values);
  const variance =
    values.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / values.length;
  return Math.sqrt(variance);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function dimStats(values: number[]): DimStats {
  return {
    avg: round2(avg(values)),
    median: round2(median(values)),
    stddev: round2(stddev(values)),
  };
}

/**
 * Pearson correlation coefficient between two equal-length arrays.
 * Returns 0 if stddev of either series is 0 (constant series).
 */
function pearson(xs: number[], ys: number[]): number {
  if (xs.length !== ys.length || xs.length < 2) return 0;
  const mx = avg(xs);
  const my = avg(ys);
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const den = Math.sqrt(dx2 * dy2);
  return den === 0 ? 0 : round2(num / den);
}

/**
 * Build a score distribution histogram with 10-point buckets (0-9, 10-19, …, 90-100).
 */
function scoreDistribution(
  scores: number[]
): { bucket: string; count: number }[] {
  const buckets: Record<string, number> = {};
  for (let b = 0; b <= 90; b += 10) {
    buckets[`${b}-${b + 9}`] = 0;
  }
  // Last bucket is inclusive of 100
  buckets["90-100"] = 0;
  for (const s of scores) {
    const clamped = Math.max(0, Math.min(100, s));
    const b = Math.min(90, Math.floor(clamped / 10) * 10);
    const key = b === 90 ? "90-100" : `${b}-${b + 9}`;
    buckets[key] = (buckets[key] ?? 0) + 1;
  }
  return Object.entries(buckets).map(([bucket, count]) => ({ bucket, count }));
}

// ---------------------------------------------------------------------------
// Anti-pattern detection
// ---------------------------------------------------------------------------

interface AntiPatternDef {
  id: string;
  description: string;
  check: (score: AiScore, prompt: string) => boolean;
}

const ANTI_PATTERN_DEFS: AntiPatternDef[] = [
  {
    id: "low_specificity",
    description: "Prompt lacks specific, unambiguous language",
    check: (s) => s.specificity < 35,
  },
  {
    id: "missing_context",
    description: "Prompt provides no background, role, or constraints",
    check: (s) => s.contextEngineering < 25,
  },
  {
    id: "no_output_spec",
    description: "Prompt does not specify the desired output format or structure",
    check: (s) => s.outputSpecification < 25,
  },
  {
    id: "no_task_decomposition",
    description: "Complex request is not broken into clear steps",
    check: (s, p) => s.taskDecomposition < 30 && p.length > 100,
  },
  {
    id: "token_inefficient",
    description: "Prompt contains excessive filler or redundant phrasing",
    check: (s) => s.tokenEfficiency < 30,
  },
  {
    id: "very_short_prompt",
    description: "Prompt is too short to be actionable (likely a fragment)",
    check: (_s, p) => p.trim().length < 20,
  },
  {
    id: "low_overall",
    description: "Overall score below 30 — prompt needs significant restructuring",
    check: (s) => s.overall < 30,
  },
];

function detectAntiPatterns(results: PromptResult[]): AntiPattern[] {
  const patterns: Map<
    string,
    { def: AntiPatternDef; indices: number[] }
  > = new Map();

  for (const def of ANTI_PATTERN_DEFS) {
    patterns.set(def.id, { def, indices: [] });
  }

  for (const r of results) {
    if (r.error) continue;
    for (const def of ANTI_PATTERN_DEFS) {
      if (def.check(r.scores, r.prompt)) {
        patterns.get(def.id)!.indices.push(r.index);
      }
    }
  }

  return Array.from(patterns.values())
    .filter(({ indices }) => indices.length > 0)
    .map(({ def, indices }) => ({
      pattern: def.id,
      count: indices.length,
      affectedIndices: indices,
      description: def.description,
    }))
    .sort((a, b) => b.count - a.count);
}

// ---------------------------------------------------------------------------
// Aggregate analytics
// ---------------------------------------------------------------------------

function buildAggregates(results: PromptResult[]): AggregateAnalytics {
  const successful = results.filter((r) => !r.error);

  const overallScores = successful.map((r) => r.scores.overall);

  // Per-dimension arrays
  const dimArrays: Record<Dim, number[]> = {} as Record<Dim, number[]>;
  for (const d of DIMS) {
    dimArrays[d] = successful.map((r) => r.scores[d]);
  }

  // Correlation matrix across all 6 dimensions
  const allDims = [...DIMS] as string[];
  const correlationMatrix: Record<string, Record<string, number>> = {};
  for (const da of allDims) {
    correlationMatrix[da] = {};
    for (const db of allDims) {
      correlationMatrix[da][db] = pearson(
        dimArrays[da as Dim],
        dimArrays[db as Dim]
      );
    }
  }

  const dimensions = {} as Record<Dim, DimStats>;
  for (const d of DIMS) {
    dimensions[d] = dimStats(dimArrays[d]);
  }

  return {
    overall: dimStats(overallScores),
    dimensions,
    correlationMatrix,
    scoreDistribution: scoreDistribution(overallScores),
  };
}

// ---------------------------------------------------------------------------
// Cohort percentile
// ---------------------------------------------------------------------------

async function computeCohortPercentile(
  userId: string,
  batchAvg: number,
  supabase: ReturnType<typeof makeSupabase>
): Promise<CohortPercentile> {
  try {
    const { data, error } = await supabase
      .from("batch_score_metadata")
      .select("avg_score")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(200);

    if (error || !data || data.length === 0) {
      return {
        batchAvg: round2(batchAvg),
        userHistoricalAvg: null,
        percentileRank: null,
        historicalBatchCount: 0,
      };
    }

    const historicalAvgs = (data as { avg_score: number }[]).map(
      (r) => r.avg_score
    );
    const userHistoricalAvg = round2(avg(historicalAvgs));

    // Percentile rank: what fraction of historical batches scored below this one
    const below = historicalAvgs.filter((s) => s < batchAvg).length;
    const percentileRank = round2((below / historicalAvgs.length) * 100);

    return {
      batchAvg: round2(batchAvg),
      userHistoricalAvg,
      percentileRank,
      historicalBatchCount: historicalAvgs.length,
    };
  } catch {
    return {
      batchAvg: round2(batchAvg),
      userHistoricalAvg: null,
      percentileRank: null,
      historicalBatchCount: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// Estimate token count from prompt length (rough heuristic: ~4 chars/token)
// ---------------------------------------------------------------------------

function estimateTokens(prompt: string): number {
  return Math.ceil(prompt.length / 4);
}

// ---------------------------------------------------------------------------
// Score a single prompt via AI
// ---------------------------------------------------------------------------

async function scorePrompt(prompt: string): Promise<AiScore> {
  const response = await chatCompletion({
    model: MODEL,
    messages: [
      { role: "system", content: SCORER_SYSTEM_PROMPT },
      { role: "user", content: prompt },
    ],
    temperature: SCORER_TEMPERATURE,
    max_tokens: 512,
  });

  const scoreText = extractContent(response);
  const parsed = JSON.parse(scoreText) as Record<string, unknown>;

  const dimsValid = DIMS.every(
    (d) =>
      typeof parsed[d] === "number" &&
      (parsed[d] as number) >= 0 &&
      (parsed[d] as number) <= 100
  );

  if (
    typeof parsed.overall !== "number" ||
    (parsed.overall as number) < 0 ||
    (parsed.overall as number) > 100 ||
    !dimsValid
  ) {
    throw new Error("Invalid score structure from AI");
  }

  return {
    overall: parsed.overall as number,
    specificity: parsed.specificity as number,
    contextEngineering: parsed.contextEngineering as number,
    taskDecomposition: parsed.taskDecomposition as number,
    iterationQuality: parsed.iterationQuality as number,
    tokenEfficiency: parsed.tokenEfficiency as number,
    outputSpecification: parsed.outputSpecification as number,
    feedback: typeof parsed.feedback === "string" ? parsed.feedback : "",
    estimatedTokens: estimateTokens(prompt),
  };
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

/**
 * POST /api/ai/batch-score
 *
 * Accept up to 50 prompts, score each, and return individual + aggregated analytics.
 *
 * Body: { prompts: string[] }
 * Rate limits: 30 req/min for paid, 5 req/min for free tier
 */
export async function POST(request: NextRequest) {
  // ---------------------------------------------------------------------------
  // Auth (must happen before rate-limit tier check so we know the tier)
  // ---------------------------------------------------------------------------
  const auth = await authenticateAiUser(
    request.headers.get("authorization"),
    "score"
  );
  if (!auth.ok) return auth.response;

  // ---------------------------------------------------------------------------
  // Tier-aware rate limiting
  // ---------------------------------------------------------------------------
  const rateMax = auth.tier === "free" ? RATE_LIMIT_FREE : RATE_LIMIT_PAID;
  const { success: rlOk } = await rateLimitDb(request, {
    window: 60,
    max: rateMax,
  });
  if (!rlOk) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  // ---------------------------------------------------------------------------
  // Parse + validate body
  // ---------------------------------------------------------------------------
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!Array.isArray(body.prompts)) {
    return NextResponse.json(
      { error: "prompts must be an array of strings" },
      { status: 400 }
    );
  }

  const rawPrompts = body.prompts as unknown[];

  if (rawPrompts.length === 0) {
    return NextResponse.json(
      { error: "prompts array must not be empty" },
      { status: 400 }
    );
  }

  if (rawPrompts.length > MAX_PROMPTS) {
    return NextResponse.json(
      { error: `Maximum ${MAX_PROMPTS} prompts per request` },
      { status: 400 }
    );
  }

  // Validate each prompt entry
  const validationErrors: string[] = [];
  for (let i = 0; i < rawPrompts.length; i++) {
    const p = rawPrompts[i];
    if (typeof p !== "string") {
      validationErrors.push(`prompts[${i}] must be a string`);
    } else if (p.length > MAX_PROMPT_LEN) {
      validationErrors.push(
        `prompts[${i}] exceeds ${MAX_PROMPT_LEN} characters`
      );
    }
    // Empty/short prompts are allowed through — they'll get a low score
  }

  if (validationErrors.length > 0) {
    return NextResponse.json(
      { error: "Invalid prompts", details: validationErrors },
      { status: 400 }
    );
  }

  const prompts = rawPrompts as string[];

  // ---------------------------------------------------------------------------
  // Score prompts (sequential to avoid hammering the AI API)
  // ---------------------------------------------------------------------------
  const results: PromptResult[] = [];

  for (let i = 0; i < prompts.length; i++) {
    const prompt = prompts[i].trim();

    // Very short prompts get a synthetic low score without calling AI
    if (prompt.length < MIN_PROMPT_LEN) {
      results.push({
        index: i,
        prompt: prompts[i],
        scores: {
          overall: 2,
          specificity: 2,
          contextEngineering: 0,
          taskDecomposition: 0,
          iterationQuality: 5,
          tokenEfficiency: 5,
          outputSpecification: 0,
          feedback: "Prompt is too short to be actionable.",
          estimatedTokens: estimateTokens(prompts[i]),
        },
      });
      continue;
    }

    try {
      const scores = await scorePrompt(prompt);
      results.push({ index: i, prompt: prompts[i], scores });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to score prompt";
      results.push({
        index: i,
        prompt: prompts[i],
        scores: {
          overall: 0,
          specificity: 0,
          contextEngineering: 0,
          taskDecomposition: 0,
          iterationQuality: 0,
          tokenEfficiency: 0,
          outputSpecification: 0,
          feedback: "",
          estimatedTokens: estimateTokens(prompts[i]),
        },
        error: message,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Build aggregates + anti-patterns
  // ---------------------------------------------------------------------------
  const aggregates = buildAggregates(results);
  const antiPatterns = detectAntiPatterns(results);

  const successfulOveralls = results
    .filter((r) => !r.error)
    .map((r) => r.scores.overall);
  const batchAvg = avg(successfulOveralls);

  // ---------------------------------------------------------------------------
  // Persist batch metadata + compute cohort percentile
  // ---------------------------------------------------------------------------
  const batchId = crypto.randomUUID();

  const supabase = makeSupabase(auth.accessToken);

  // Store metadata (best-effort — don't fail the response on DB error)
  supabase
    .from("batch_score_metadata")
    .insert({
      batch_id: batchId,
      user_id: auth.userId,
      prompt_count: prompts.length,
      avg_score: round2(batchAvg),
    })
    .then(({ error }) => {
      if (error) {
        console.error("[batch-score] Failed to persist metadata:", error);
      }
    });

  const cohortPercentile = await computeCohortPercentile(
    auth.userId,
    batchAvg,
    supabase
  );

  // ---------------------------------------------------------------------------
  // Shape response
  // ---------------------------------------------------------------------------
  const response: BatchScoreResponse = {
    batchId,
    promptCount: prompts.length,
    results: results.map((r) => ({
      index: r.index,
      prompt: r.prompt,
      overall: r.scores.overall,
      dimensions: {
        specificity: r.scores.specificity,
        contextEngineering: r.scores.contextEngineering,
        taskDecomposition: r.scores.taskDecomposition,
        iterationQuality: r.scores.iterationQuality,
        tokenEfficiency: r.scores.tokenEfficiency,
        outputSpecification: r.scores.outputSpecification,
      },
      estimatedTokens: r.scores.estimatedTokens,
      feedback: r.scores.feedback,
      ...(r.error ? { error: r.error } : {}),
    })),
    aggregates,
    antiPatterns,
    cohortPercentile,
  };

  console.log("[AI Batch Score]", {
    userId: auth.userId,
    batchId,
    promptCount: prompts.length,
    batchAvg: round2(batchAvg),
    tier: auth.tier,
  });

  return NextResponse.json(response);
}
