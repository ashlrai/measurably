import { NextRequest } from "next/server";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateProUser } from "@/lib/ai/auth";
import { scorePrompt } from "@/lib/scoring/engine";
import { generateDimensionCoaching, COACHING_DEFS } from "@/lib/scoring/analyzers";
import { MODEL } from "@/lib/ai/prompts";
import type { DimensionKey } from "@/lib/scoring/types";

export const maxDuration = 30;
export const dynamic = "force-dynamic";

const VALID_DIMENSIONS: DimensionKey[] = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
];

/**
 * POST /api/ai/dimension-insights-stream
 *
 * Streams real-time dimension coaching and score deltas via SSE.
 * Accepts { prompt: string, dimension: DimensionKey }.
 *
 * SSE event stream:
 *   event: delta      — { token: string, chunkIndex: number }
 *   event: scores     — { dimensionScore: number, delta: number, overallDelta: number }
 *   event: tips       — { tips: string[], estimatedImpact: number }
 *   event: done       — { isAiGenerated: boolean, totalChunks: number }
 *   event: error      — { error: string }
 */
export async function POST(request: NextRequest) {
  // Rate limit: 10 streaming requests/min (SSE is expensive)
  const { success } = await rateLimitDb(request, { window: 60, max: 10 });
  if (!success) {
    return new Response(
      `data: ${JSON.stringify({ error: "rate_limited" })}\n\nevent: error\ndata: ${JSON.stringify({ error: "rate_limited" })}\n\n`,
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

  const { prompt, dimension } = body;

  if (typeof prompt !== "string" || prompt.length < 1 || prompt.length > 10_000) {
    return new Response(
      `event: error\ndata: ${JSON.stringify({ error: "prompt must be a non-empty string under 10,000 characters" })}\n\n`,
      { status: 400, headers: { "Content-Type": "text/event-stream" } }
    );
  }

  if (!VALID_DIMENSIONS.includes(dimension as DimensionKey)) {
    return new Response(
      `event: error\ndata: ${JSON.stringify({ error: `dimension must be one of: ${VALID_DIMENSIONS.join(", ")}` })}\n\n`,
      { status: 400, headers: { "Content-Type": "text/event-stream" } }
    );
  }

  const dim = dimension as DimensionKey;

  // Score the prompt for current dimension value
  const scored = scorePrompt(prompt);
  const dimScore = scored.dimensions[dim];
  const baseOverall = scored.overall;

  // Generate heuristic coaching (always available as fallback)
  const heuristic = generateDimensionCoaching(dim, dimScore, prompt);

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      function send(event: string, data: unknown) {
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        );
      }

      // Immediately emit current scores so UI can animate from current state
      send("scores", {
        dimensionScore: dimScore.score,
        // delta vs an empty prompt (0-score baseline) to show how the prompt has built up
        delta: dimScore.score,
        overallDelta: baseOverall,
      });

      // Try streaming from LLM; fall back to heuristic text if unavailable
      const apiKey = process.env.XAI_API_KEY;

      if (!apiKey) {
        // No API key — stream heuristic lesson as character chunks
        await streamText(heuristic.lesson, send, controller);
        send("tips", {
          tips: heuristic.actionItems,
          estimatedImpact: heuristic.estimatedImpact,
        });
        send("done", { isAiGenerated: false, totalChunks: heuristic.lesson.length });
        controller.close();
        return;
      }

      const def = COACHING_DEFS[dim];
      const systemPrompt = `You are a real-time prompt engineering coach providing live feedback as the user types.

Your task: Give a SHORT, laser-focused coaching insight (2-3 sentences max) on the "${dim}" dimension of their prompt.

Rules:
- Be extremely specific about what IS or IS NOT present in the actual prompt text
- Name concrete keywords, phrases, or structures the user added or is missing
- One sentence on what they did well (if anything), one sentence on the single most impactful next step
- Do not use markdown formatting — plain text only
- End with exactly ONE actionable tip starting with an action verb (e.g. "Add...", "Include...", "Replace...")

Context for ${dim}: ${def.lowLesson}`;

      const userMessage = `Dimension: ${dim} (current score: ${dimScore.score}/100)

Prompt being analyzed:
"""
${prompt.slice(0, 3000)}
"""

Current feedback: ${dimScore.feedback}`;

      try {
        const abortController = new AbortController();
        const timer = setTimeout(() => abortController.abort(), 25_000);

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
            temperature: 0.35,
            max_tokens: 180,
            stream: true,
          }),
          signal: abortController.signal,
        });

        clearTimeout(timer);

        if (!response.ok || !response.body) {
          // Fall back to heuristic on LLM error
          await streamText(heuristic.lesson, send, controller);
          send("tips", {
            tips: heuristic.actionItems,
            estimatedImpact: heuristic.estimatedImpact,
          });
          send("done", { isAiGenerated: false, totalChunks: heuristic.lesson.length });
          controller.close();
          return;
        }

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

        send("tips", {
          tips: heuristic.actionItems,
          estimatedImpact: heuristic.estimatedImpact,
        });
        send("done", {
          isAiGenerated: true,
          totalChunks: chunkIndex,
        });
        controller.close();
      } catch (err: unknown) {
        // Stream heuristic on any error
        console.error("[dimension-insights-stream] LLM error, streaming heuristic:", err);
        await streamText(heuristic.lesson, send, controller);
        send("tips", {
          tips: heuristic.actionItems,
          estimatedImpact: heuristic.estimatedImpact,
        });
        send("done", { isAiGenerated: false, totalChunks: heuristic.lesson.length });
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

/**
 * Stream a plain text string as character-level delta events,
 * simulating token streaming for the heuristic fallback.
 */
async function streamText(
  text: string,
  send: (event: string, data: unknown) => void,
  controller: ReadableStreamDefaultController
): Promise<void> {
  // Split into word-sized chunks for a natural feel
  const words = text.split(/(\s+)/);
  let chunkIndex = 0;
  for (const word of words) {
    if (word.length === 0) continue;
    send("delta", { token: word, chunkIndex: chunkIndex++ });
    // Yield to event loop so client can render progressively
    await new Promise<void>((resolve) => {
      // Use queueMicrotask for non-blocking yield without setTimeout overhead
      queueMicrotask(resolve);
    });
  }
  void controller; // suppress unused warning
}
