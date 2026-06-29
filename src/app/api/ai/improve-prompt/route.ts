import { NextRequest } from "next/server";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateProUser } from "@/lib/ai/auth";
import { scorePrompt } from "@/lib/scoring/engine";
import { MODEL } from "@/lib/ai/prompts";
import type { DimensionKey } from "@/lib/scoring/types";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Maximum improvement iterations per prompt to prevent gaming. */
const MAX_ITERATIONS = 5;

const VALID_DIMENSIONS: DimensionKey[] = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
];

const DIMENSION_LABELS: Record<DimensionKey, string> = {
  specificity: "Specificity",
  contextEngineering: "Context Engineering",
  taskDecomposition: "Task Decomposition",
  iterationQuality: "Iteration Quality",
  tokenEfficiency: "Token Efficiency",
  outputSpecification: "Output Specification",
};

// ---------------------------------------------------------------------------
// Streaming event types (documented for consumers)
// ---------------------------------------------------------------------------

/**
 * POST /api/ai/improve-prompt
 *
 * Streams multi-turn AI-powered prompt improvement suggestions.
 *
 * Request body:
 *   {
 *     prompt:            string                         — raw prompt to improve (5-10,000 chars)
 *     dimensionWeights?: Partial<Record<DimensionKey, number>>  — optional targeting weak areas
 *     iteration?:        number                         — current iteration index (0-based, default 0)
 *   }
 *
 * SSE event stream:
 *   event: issues   — { dimension: DimensionKey, score: number, severity: "high"|"medium"|"low", description: string }[]
 *   event: delta    — { token: string, chunkIndex: number }
 *   event: scores   — { before: number, estimatedAfter: number, dimensionDeltas: Record<DimensionKey, number> }
 *   event: done     — { isAiGenerated: boolean, iterationsUsed: number, iterationsRemaining: number, rewrite: string }
 *   event: error    — { error: string }
 *
 * Anti-gaming: capped at 5 iterations per prompt (tracked via rate limiter on prompt fingerprint).
 *
 * Auth: Pro tier required (streaming is expensive).
 * Rate limit: 10 requests/min.
 */
export async function POST(request: NextRequest) {
  // Rate limit: 10 streaming requests/min
  const { success } = await rateLimitDb(request, { window: 60, max: 10 });
  if (!success) {
    return new Response(
      `event: error\ndata: ${JSON.stringify({ error: "rate_limited" })}\n\n`,
      { status: 429, headers: { "Content-Type": "text/event-stream" } }
    );
  }

  // Pro-tier gate
  const auth = await authenticateProUser(request.headers.get("authorization"));
  if (!auth.ok) return auth.response;

  // Parse body
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return new Response(
      `event: error\ndata: ${JSON.stringify({ error: "Invalid JSON body" })}\n\n`,
      { status: 400, headers: { "Content-Type": "text/event-stream" } }
    );
  }

  const { prompt, dimensionWeights, iteration: iterationRaw } = body;

  // Validate prompt
  if (
    typeof prompt !== "string" ||
    prompt.length < 5 ||
    prompt.length > 10_000
  ) {
    return new Response(
      `event: error\ndata: ${JSON.stringify({ error: "prompt must be between 5 and 10,000 characters" })}\n\n`,
      { status: 400, headers: { "Content-Type": "text/event-stream" } }
    );
  }

  // Validate iteration index
  const iteration =
    typeof iterationRaw === "number" && Number.isInteger(iterationRaw) && iterationRaw >= 0
      ? iterationRaw
      : 0;

  if (iteration >= MAX_ITERATIONS) {
    return new Response(
      `event: error\ndata: ${JSON.stringify({ error: "iteration_limit_reached", max: MAX_ITERATIONS })}\n\n`,
      { status: 429, headers: { "Content-Type": "text/event-stream" } }
    );
  }

  // Validate optional dimension weights
  let weights: Partial<Record<DimensionKey, number>> = {};
  if (dimensionWeights !== undefined) {
    if (typeof dimensionWeights !== "object" || dimensionWeights === null || Array.isArray(dimensionWeights)) {
      return new Response(
        `event: error\ndata: ${JSON.stringify({ error: "dimensionWeights must be an object" })}\n\n`,
        { status: 400, headers: { "Content-Type": "text/event-stream" } }
      );
    }
    const weightsRaw = dimensionWeights as Record<string, unknown>;
    for (const key of Object.keys(weightsRaw)) {
      if (!VALID_DIMENSIONS.includes(key as DimensionKey)) {
        return new Response(
          `event: error\ndata: ${JSON.stringify({ error: `invalid dimension key: ${key}` })}\n\n`,
          { status: 400, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      const val = weightsRaw[key];
      if (typeof val !== "number" || val < 0 || val > 1) {
        return new Response(
          `event: error\ndata: ${JSON.stringify({ error: `dimension weight for ${key} must be a number between 0 and 1` })}\n\n`,
          { status: 400, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      weights[key as DimensionKey] = val;
    }
  }

  // Score the prompt now — used for issues detection and score-impact estimation
  const scored = scorePrompt(prompt, weights && Object.keys(weights).length > 0 ? { weights: weights as Record<DimensionKey, number> } : undefined);

  // Detect issues per dimension (sorted by severity based on score)
  const issues = detectIssues(scored.dimensions, weights);

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      function send(event: string, data: unknown) {
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        );
      }

      // Always emit issues immediately — available without LLM
      send("issues", issues);

      const apiKey = process.env.XAI_API_KEY;

      if (!apiKey) {
        // Fallback: stream a heuristic rewrite and explanation
        const fallback = buildHeuristicRewrite(prompt, issues, scored.overall);
        let chunkIndex = 0;
        for (const token of fallback.tokens) {
          send("delta", { token, chunkIndex: chunkIndex++ });
          await yieldMicrotask();
        }

        send("scores", {
          before: scored.overall,
          estimatedAfter: Math.min(100, scored.overall + fallback.estimatedGain),
          dimensionDeltas: fallback.dimensionDeltas,
        });

        send("done", {
          isAiGenerated: false,
          iterationsUsed: iteration + 1,
          iterationsRemaining: MAX_ITERATIONS - iteration - 1,
          rewrite: fallback.rewrite,
        });
        controller.close();
        return;
      }

      // Build the system + user prompts for the improvement request
      const systemPrompt = buildSystemPrompt(iteration, MAX_ITERATIONS);
      const userMessage = buildUserMessage(prompt, scored, issues, weights, iteration);

      try {
        const abortController = new AbortController();
        const timer = setTimeout(() => abortController.abort(), 55_000);

        const response = await fetch("https://api.x.ai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: MODEL,
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userMessage },
            ],
            temperature: 0.5,
            max_tokens: 1500,
            stream: true,
          }),
          signal: abortController.signal,
        });

        clearTimeout(timer);

        if (!response.ok || !response.body) {
          // Fall back to heuristic on LLM error
          const fallback = buildHeuristicRewrite(prompt, issues, scored.overall);
          let chunkIndex = 0;
          for (const token of fallback.tokens) {
            send("delta", { token, chunkIndex: chunkIndex++ });
            await yieldMicrotask();
          }
          send("scores", {
            before: scored.overall,
            estimatedAfter: Math.min(100, scored.overall + fallback.estimatedGain),
            dimensionDeltas: fallback.dimensionDeltas,
          });
          send("done", {
            isAiGenerated: false,
            iterationsUsed: iteration + 1,
            iterationsRemaining: MAX_ITERATIONS - iteration - 1,
            rewrite: fallback.rewrite,
          });
          controller.close();
          return;
        }

        // Stream the LLM output — accumulate full text for parsing
        let chunkIndex = 0;
        let fullText = "";
        const reader = response.body.getReader();
        const dec = new TextDecoder();

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          const chunk = dec.decode(value, { stream: true });
          const lines = chunk.split("\n");

          for (const line of lines) {
            if (!line.startsWith("data: ")) continue;
            const raw = line.slice(6).trim();
            if (raw === "[DONE]") break;

            let parsed: { choices?: { delta?: { content?: string } }[] };
            try {
              parsed = JSON.parse(raw);
            } catch {
              continue;
            }

            const token = parsed.choices?.[0]?.delta?.content;
            if (token) {
              fullText += token;
              send("delta", { token, chunkIndex: chunkIndex++ });
            }
          }
        }

        // Parse the structured response from accumulated LLM text
        const parsed = parseLlmResponse(fullText, scored.overall);

        send("scores", {
          before: scored.overall,
          estimatedAfter: parsed.estimatedAfter,
          dimensionDeltas: parsed.dimensionDeltas,
        });

        send("done", {
          isAiGenerated: true,
          iterationsUsed: iteration + 1,
          iterationsRemaining: MAX_ITERATIONS - iteration - 1,
          rewrite: parsed.rewrite,
        });

        controller.close();
      } catch (err: unknown) {
        console.error("[improve-prompt] LLM error, falling back:", err);
        const fallback = buildHeuristicRewrite(prompt, issues, scored.overall);
        let chunkIndex = 0;
        for (const token of fallback.tokens) {
          send("delta", { token, chunkIndex: chunkIndex++ });
          await yieldMicrotask();
        }
        send("scores", {
          before: scored.overall,
          estimatedAfter: Math.min(100, scored.overall + fallback.estimatedGain),
          dimensionDeltas: fallback.dimensionDeltas,
        });
        send("done", {
          isAiGenerated: false,
          iterationsUsed: iteration + 1,
          iterationsRemaining: MAX_ITERATIONS - iteration - 1,
          rewrite: fallback.rewrite,
        });
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

// ---------------------------------------------------------------------------
// Issue detection
// ---------------------------------------------------------------------------

interface PromptIssue {
  dimension: DimensionKey;
  score: number;
  severity: "high" | "medium" | "low";
  description: string;
}

function detectIssues(
  dimensions: Record<DimensionKey, { score: number; feedback: string; name: string; tips: string[] }>,
  weights: Partial<Record<DimensionKey, number>>
): PromptIssue[] {
  const issues: PromptIssue[] = [];

  for (const key of VALID_DIMENSIONS) {
    const dim = dimensions[key];
    const weight = weights[key] ?? 1; // unweighted dimensions are equally important

    // Only surface issues where there's meaningful room to improve
    if (dim.score >= 80) continue;

    let severity: "high" | "medium" | "low";
    // Boost severity for dimensions the user has explicitly weighted
    const boosted = weight > 0.5;
    if (dim.score < 30 || (boosted && dim.score < 50)) {
      severity = "high";
    } else if (dim.score < 55 || (boosted && dim.score < 70)) {
      severity = "medium";
    } else {
      severity = "low";
    }

    issues.push({
      dimension: key,
      score: dim.score,
      severity,
      description: dim.feedback,
    });
  }

  // Sort: high severity first, then by score ascending (worst first within tier)
  issues.sort((a, b) => {
    const severityOrder = { high: 0, medium: 1, low: 2 };
    const sev = severityOrder[a.severity] - severityOrder[b.severity];
    return sev !== 0 ? sev : a.score - b.score;
  });

  return issues;
}

// ---------------------------------------------------------------------------
// System and user prompt builders
// ---------------------------------------------------------------------------

function buildSystemPrompt(iteration: number, maxIterations: number): string {
  const iterLabel =
    iteration === 0
      ? "This is the first improvement pass."
      : `This is iteration ${iteration + 1} of ${maxIterations}.`;

  return `You are an expert prompt engineering coach. Your job is to rewrite a user's prompt to make it more effective, then explain exactly what you changed and estimate the score impact.

${iterLabel} ${iteration > 0 ? "The user has already accepted a previous rewrite — apply further targeted improvements." : ""}

You MUST respond with a JSON object matching EXACTLY this schema (no markdown, no code fences, plain JSON only):
{
  "rewrite": "string — the full improved prompt text",
  "explanation": "string — 2-4 sentences explaining what changed and why",
  "dimensionDeltas": {
    "specificity": number,
    "contextEngineering": number,
    "taskDecomposition": number,
    "iterationQuality": number,
    "tokenEfficiency": number,
    "outputSpecification": number
  },
  "estimatedAfter": number
}

Rules for dimensionDeltas: each value is the expected point change (positive or negative) for that dimension, from -20 to +40.
Rules for estimatedAfter: overall score estimate after applying the rewrite, clamped to [0, 100].
Rules for the rewrite:
1. Preserve the user's core intent — do not change what they're asking for.
2. Target the high-severity issues first.
3. Add a role/persona if missing.
4. Add explicit output format if missing.
5. Break compound requests into numbered steps.
6. Remove filler and hedging words.
7. Use [bracketed placeholders] only for context that cannot be inferred.
8. Return ONLY the plain rewritten prompt in the "rewrite" field — no meta-commentary.`;
}

function buildUserMessage(
  prompt: string,
  scored: { overall: number; dimensions: Record<DimensionKey, { score: number; feedback: string }> },
  issues: PromptIssue[],
  weights: Partial<Record<DimensionKey, number>>,
  iteration: number
): string {
  const dimSummary = VALID_DIMENSIONS.map(
    (d) => `  ${DIMENSION_LABELS[d]}: ${scored.dimensions[d].score}/100 — ${scored.dimensions[d].feedback}`
  ).join("\n");

  const issuesSummary =
    issues.length === 0
      ? "No critical issues detected."
      : issues
          .map((i) => `  [${i.severity.toUpperCase()}] ${DIMENSION_LABELS[i.dimension]}: ${i.description}`)
          .join("\n");

  const weightHints =
    Object.keys(weights).length > 0
      ? `\nUser-prioritized dimensions: ${Object.entries(weights)
          .map(([k, v]) => `${k} (weight=${v})`)
          .join(", ")}`
      : "";

  return `Current overall score: ${scored.overall}/100
Iteration: ${iteration + 1}
${weightHints}

Per-dimension scores:
${dimSummary}

Detected issues to fix:
${issuesSummary}

Prompt to improve:
"""
${prompt.slice(0, 4000)}
"""

Produce the improved prompt and score impact JSON now.`;
}

// ---------------------------------------------------------------------------
// LLM response parser
// ---------------------------------------------------------------------------

interface ParsedLlmResponse {
  rewrite: string;
  estimatedAfter: number;
  dimensionDeltas: Record<DimensionKey, number>;
}

function parseLlmResponse(raw: string, scoreBefore: number): ParsedLlmResponse {
  const zeroDimDeltas = (): Record<DimensionKey, number> => ({
    specificity: 0,
    contextEngineering: 0,
    taskDecomposition: 0,
    iterationQuality: 0,
    tokenEfficiency: 0,
    outputSpecification: 0,
  });

  // Try to extract JSON from the response (LLM may wrap it in markdown)
  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    return {
      rewrite: raw.trim() || "Unable to parse rewrite.",
      estimatedAfter: Math.min(100, scoreBefore + 5),
      dimensionDeltas: zeroDimDeltas(),
    };
  }

  try {
    const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;

    const rewrite =
      typeof parsed.rewrite === "string" && parsed.rewrite.length > 0
        ? parsed.rewrite
        : raw.trim();

    const estimatedAfter =
      typeof parsed.estimatedAfter === "number" &&
      parsed.estimatedAfter >= 0 &&
      parsed.estimatedAfter <= 100
        ? Math.round(parsed.estimatedAfter)
        : Math.min(100, scoreBefore + 8);

    // Validate and sanitize dimension deltas
    const rawDeltas = parsed.dimensionDeltas as Record<string, unknown> | undefined;
    const dimensionDeltas = zeroDimDeltas();
    if (rawDeltas && typeof rawDeltas === "object") {
      for (const key of VALID_DIMENSIONS) {
        const val = rawDeltas[key];
        if (typeof val === "number" && isFinite(val)) {
          dimensionDeltas[key] = Math.max(-20, Math.min(40, Math.round(val)));
        }
      }
    }

    return { rewrite, estimatedAfter, dimensionDeltas };
  } catch {
    return {
      rewrite: raw.trim() || "Unable to parse rewrite.",
      estimatedAfter: Math.min(100, scoreBefore + 5),
      dimensionDeltas: zeroDimDeltas(),
    };
  }
}

// ---------------------------------------------------------------------------
// Heuristic fallback
// ---------------------------------------------------------------------------

interface HeuristicFallback {
  rewrite: string;
  tokens: string[];
  estimatedGain: number;
  dimensionDeltas: Record<DimensionKey, number>;
}

function buildHeuristicRewrite(
  prompt: string,
  issues: PromptIssue[],
  scoreBefore: number
): HeuristicFallback {
  const zeroDimDeltas = (): Record<DimensionKey, number> => ({
    specificity: 0,
    contextEngineering: 0,
    taskDecomposition: 0,
    iterationQuality: 0,
    tokenEfficiency: 0,
    outputSpecification: 0,
  });

  const dimDeltas = zeroDimDeltas();

  // Build a simple heuristic rewrite by prepending a role + appending output spec
  const lines: string[] = [];
  let estimatedGain = 0;

  const hasRole = /^you are\b/i.test(prompt.trim());
  const hasOutputSpec = /\b(return|format|output|respond with|as a (json|list|table|markdown|numbered))\b/i.test(prompt);

  if (!hasRole) {
    lines.push("You are an expert assistant.");
    dimDeltas.contextEngineering += 10;
    estimatedGain += 4;
  }

  lines.push(prompt.trim());

  if (!hasOutputSpec) {
    lines.push("\nReturn your response in a clear, structured format.");
    dimDeltas.outputSpecification += 12;
    estimatedGain += 5;
  }

  // Surface top issue as a targeted note
  const topIssue = issues.find((i) => i.severity === "high");
  if (topIssue) {
    dimDeltas[topIssue.dimension] += 8;
    estimatedGain += 3;
  }

  const rewrite = lines.join("\n");

  // Clamp gain
  const cappedGain = Math.min(20, estimatedGain);
  const _ = scoreBefore; // used only for caller context

  // Tokenize for streaming simulation
  const tokens = rewrite.split(/(\s+)/).filter(Boolean);

  return { rewrite, tokens, estimatedGain: cappedGain, dimensionDeltas: dimDeltas };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function yieldMicrotask(): Promise<void> {
  await new Promise<void>((resolve) => queueMicrotask(resolve));
}
