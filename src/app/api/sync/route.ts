import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { insertInteraction, upsertDailyMetrics, batchCheckPersonalRecords } from "@/lib/supabase/queries";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { chatCompletion, extractContent } from "@/lib/ai/client";
import { SCORER_SYSTEM_PROMPT, MODEL, SCORER_TEMPERATURE, toolContext } from "@/lib/ai/prompts";

/**
 * POST /api/sync
 *
 * Receives scored interaction data from the Chrome extension.
 * Expects an Authorization header with a valid Supabase access token.
 *
 * Body: {
 *   sessionId: string;
 *   tool: string;
 *   promptScore: number;
 *   tokenCount: number;
 *   dimensionsJson: { specificity, contextEngineering, taskDecomposition, iterationQuality, tokenEfficiency, outputSpecification };
 * }
 */
export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 60 });
  if (!success) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    // ---------- Auth ----------
    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json(
        { error: "Missing or invalid Authorization header" },
        { status: 401 }
      );
    }

    const accessToken = authHeader.slice(7);

    // Create a Supabase client authenticated as the user
    const supabase = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        global: {
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      }
    );

    // Verify the token and get the user
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(accessToken);

    if (authError || !user) {
      return NextResponse.json(
        { error: "Invalid or expired token" },
        { status: 401 }
      );
    }

    // ---------- Validate body ----------
    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body" },
        { status: 400 }
      );
    }
    const sessionId = body.sessionId as string | undefined;
    const tool = body.tool as string | undefined;
    const promptScore = body.promptScore as number | undefined;
    const tokenCount = body.tokenCount as number | undefined;
    const dimensionsJson = body.dimensionsJson as {
      specificity: number;
      contextEngineering: number;
      taskDecomposition: number;
      iterationQuality: number;
      tokenEfficiency: number;
      outputSpecification: number;
    } | undefined;

    // Optional suggestion telemetry fields
    const suggestionShown = body.suggestionShown as boolean | undefined;
    const suggestionAccepted = body.suggestionAccepted as boolean | undefined;
    const suggestionDimension = body.suggestionDimension as string | undefined;
    const scoreBeforeSuggestion = body.scoreBeforeSuggestion as number | undefined;
    const scoreAfterSuggestion = body.scoreAfterSuggestion as number | undefined;
    const rawPrompt = typeof body.rawPrompt === "string" && body.rawPrompt.length <= 10_000
      ? body.rawPrompt
      : undefined;

    if (!sessionId || typeof promptScore !== "number" || !dimensionsJson) {
      return NextResponse.json(
        { error: "Missing required fields: sessionId, promptScore, dimensionsJson" },
        { status: 400 }
      );
    }

    // Validate numeric bounds
    const ALLOWED_TOOLS = [
      "chatgpt", "claude", "gemini", "grok", "deepseek",
      "perplexity", "github-copilot", "microsoft-copilot", "openai-codex", "other",
    ];
    const validTool = ALLOWED_TOOLS.includes(tool ?? "other") ? (tool ?? "other") : "other";

    if (promptScore < 0 || promptScore > 100 || !Number.isFinite(promptScore)) {
      return NextResponse.json(
        { error: "promptScore must be a finite number between 0 and 100" },
        { status: 400 }
      );
    }

    if (tokenCount !== undefined && (tokenCount < 0 || !Number.isFinite(tokenCount))) {
      return NextResponse.json(
        { error: "tokenCount must be a non-negative finite number" },
        { status: 400 }
      );
    }

    // Validate dimensionsJson has all 6 required fields with valid scores
    const DIMENSION_KEYS = [
      "specificity", "contextEngineering", "taskDecomposition",
      "iterationQuality", "tokenEfficiency", "outputSpecification",
    ] as const;
    for (const dim of DIMENSION_KEYS) {
      const val = (dimensionsJson as Record<string, unknown>)[dim];
      if (typeof val !== "number" || val < 0 || val > 100 || !Number.isFinite(val)) {
        return NextResponse.json(
          { error: `dimensionsJson.${dim} must be a finite number between 0 and 100` },
          { status: 400 }
        );
      }
    }

    // ---------- LLM Scoring (Pro/Team users with rawPrompt) ----------
    let finalPromptScore = promptScore;
    let finalDimensionsJson = dimensionsJson;
    let scoringMethod: 'heuristic' | 'llm' = 'heuristic';

    /** Clamp a score to 0-100, falling back to the heuristic value */
    function clampDim(llmVal: unknown, fallback: number): number {
      return Math.max(0, Math.min(100, Math.round(typeof llmVal === 'number' ? llmVal : fallback)));
    }

    /** Build a clamped dimensions object from LLM output, falling back to heuristic per-dimension */
    function buildClampedDimensions(
      source: Record<string, unknown>,
      fallback: NonNullable<typeof dimensionsJson>
    ): NonNullable<typeof dimensionsJson> {
      return Object.fromEntries(
        DIMENSION_KEYS.map(k => [k, clampDim(source[k], fallback[k])])
      ) as NonNullable<typeof dimensionsJson>;
    }

    if (rawPrompt && rawPrompt.length >= 10) {
      // Check if user is Pro/Team
      const { data: userProfile } = await (supabase.from('users') as any)
        .select('subscription_tier')
        .eq('id', user.id)
        .maybeSingle();

      const tier = (userProfile?.subscription_tier as string) ?? 'free';
      if (tier !== 'free') {
        // Check daily LLM limit
        const todayStr = new Date().toISOString().split("T")[0];
        const { count: llmCount } = await (supabase.from('interactions') as any)
          .select('id', { count: 'exact', head: true })
          .eq('user_id', user.id)
          .eq('scoring_method', 'llm')
          .gte('timestamp', `${todayStr}T00:00:00.000Z`);

        const dailyLimit = tier === 'team' ? 300 : 100;
        if ((llmCount ?? 0) < dailyLimit) {
          try {
            const toolHint = toolContext(validTool);
            const userMessage = `Tool: ${validTool}\n${toolHint ? `Context: ${toolHint}\n` : ''}Prompt to evaluate:\n${rawPrompt}`;

            const response = await chatCompletion({
              model: MODEL,
              messages: [
                { role: 'system', content: SCORER_SYSTEM_PROMPT },
                { role: 'user', content: userMessage },
              ],
              temperature: SCORER_TEMPERATURE,
              max_tokens: 500,
            });

            const content = extractContent(response);
            if (content) {
              const jsonMatch = content.match(/\{[\s\S]*\}/);
              if (jsonMatch) {
                const parsed = JSON.parse(jsonMatch[0]);
                if (typeof parsed.overall === 'number' && parsed.overall >= 0 && parsed.overall <= 100) {
                  finalPromptScore = Math.max(0, Math.min(100, Math.round(parsed.overall)));
                  scoringMethod = 'llm';
                  // Only use LLM dimensions when overall is also valid (keep scores in sync)
                  const dimSource = parsed.dimensions ?? parsed;
                  const hasAnyDim = DIMENSION_KEYS.some(k => typeof dimSource[k] === 'number');
                  if (hasAnyDim) {
                    finalDimensionsJson = buildClampedDimensions(dimSource, dimensionsJson!);
                  }
                }
              }
            }
          } catch (llmErr) {
            console.error("[Sync] LLM scoring failed, falling back to heuristic:", llmErr);
          }
        }
      }
    }

    // ---------- Insert interaction ----------
    const interaction = await insertInteraction(supabase, {
      session_id: sessionId,
      user_id: user.id,
      tool: validTool,
      prompt_score: finalPromptScore,
      token_count: tokenCount ?? 0,
      dimensions_json: finalDimensionsJson,
    });

    // Set scoring method
    if (scoringMethod === 'llm') {
      const { error: smErr } = await (supabase.from('interactions') as any)
        .update({ scoring_method: 'llm' })
        .eq('id', interaction.id);
      if (smErr) console.error("[Sync] Failed to set scoring_method:", smErr);
    }

    // Write suggestion telemetry columns if provided
    if (suggestionShown !== undefined) {
      const validSuggestionDimension =
        suggestionDimension && (DIMENSION_KEYS as readonly string[]).includes(suggestionDimension)
          ? suggestionDimension
          : null;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from("interactions") as any)
        .update({
          suggestion_shown: suggestionShown ?? false,
          suggestion_accepted: suggestionAccepted ?? false,
          suggestion_dimension: validSuggestionDimension,
          score_before_suggestion: scoreBeforeSuggestion ?? null,
          score_after_suggestion: scoreAfterSuggestion ?? null,
        })
        .eq("id", interaction.id);
    }

    // ---------- Check personal records (batched: 1 read + 0-2 writes) ----------
    let newRecords: { dimension: string; score: number; previousRecord: number | null }[] = [];
    const dimensionEntries = Object.entries(finalDimensionsJson) as [string, number][];

    const prScores = [
      ...dimensionEntries.map(([dim, score]) => ({ dimension: dim, score })),
      { dimension: "overall", score: finalPromptScore },
    ];

    try {
      newRecords = await batchCheckPersonalRecords(supabase, user.id, prScores, validTool);
    } catch (prErr) {
      console.error("[Sync] Personal records batch check failed:", prErr);
    }

    // ---------- Update session stats (incremental) ----------
    // NOTE: Read-modify-write pattern — concurrent sync calls for the same user
    // could lose an increment. The extension syncs every 5 min so this is rare.
    // A future improvement would use a Postgres RPC with FOR UPDATE locking.
    // Read current session row instead of fetching all interactions
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: rawSession } = await (supabase.from("sessions") as any)
      .select("prompt_count, avg_pes")
      .eq("id", sessionId)
      .eq("user_id", user.id)
      .maybeSingle();

    const sessionRow = rawSession as { prompt_count: number; avg_pes: number } | null;
    const oldCount = sessionRow?.prompt_count ?? 0;
    const oldAvg = sessionRow?.avg_pes ?? 0;
    const newCount = oldCount + 1;
    // Incremental average: new_avg = ((old_avg * old_count) + new_score) / new_count
    const newAvgPes = Math.round(((oldAvg * oldCount) + finalPromptScore) / newCount);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from("sessions") as any)
      .upsert(
        { id: sessionId, user_id: user.id, tool: validTool, prompt_count: newCount, avg_pes: newAvgPes },
        { onConflict: "id" }
      );

    // ---------- Upsert daily_metrics for today (incremental) ----------
    const todayStr = new Date().toISOString().split("T")[0];

    // Fetch current daily_metrics row (single read, not all interactions)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: rawDailyRow } = await (supabase.from("daily_metrics") as any)
      .select("total_prompts, avg_pes, total_tokens, tool_breakdown, dimension_averages")
      .eq("user_id", user.id)
      .eq("date", todayStr)
      .maybeSingle();

    type DailyRow = {
      total_prompts: number;
      avg_pes: number;
      total_tokens: number;
      tool_breakdown: Record<string, { count: number; avg_pes: number }> | null;
      dimension_averages: Record<string, number> | null;
    };
    const dailyRow = rawDailyRow as DailyRow | null;

    const oldPrompts = dailyRow?.total_prompts ?? 0;
    const oldAvgPes = dailyRow?.avg_pes ?? 0;
    const oldTokens = dailyRow?.total_tokens ?? 0;
    const totalPrompts = oldPrompts + 1;

    // Incremental average: new_avg = ((old_avg * old_count) + new_score) / new_count
    const dailyAvgPes = Math.round(((oldAvgPes * oldPrompts) + finalPromptScore) / totalPrompts);
    const totalTokens = oldTokens + (tokenCount ?? 0);

    // Incremental tool breakdown
    const toolBreakdown: Record<string, { count: number; avg_pes: number }> = dailyRow?.tool_breakdown
      ? { ...dailyRow.tool_breakdown }
      : {};

    if (!toolBreakdown[validTool]) {
      // First interaction for this tool today
      toolBreakdown[validTool] = { count: 1, avg_pes: finalPromptScore };
    } else {
      const tb = toolBreakdown[validTool];
      const newTbCount = tb.count + 1;
      // Reverse the avg to get the sum, add new score, recompute avg
      toolBreakdown[validTool] = {
        count: newTbCount,
        avg_pes: Math.round(((tb.avg_pes * tb.count) + finalPromptScore) / newTbCount),
      };
    }

    // Incremental dimension averages
    const dimensionAverages: Record<string, number> = dailyRow?.dimension_averages
      ? { ...dailyRow.dimension_averages }
      : {};

    for (const [dim, val] of Object.entries(finalDimensionsJson)) {
      // If dimension key is missing from existing averages, treat as first entry for that dimension.
      // Note: All 6 dimensions are required by validation above, so `hasDim` should be consistent
      // across all keys after the first interaction. The fallback handles the edge case where
      // dimension_averages was partially written (e.g., schema migration or manual edit).
      const hasDim = dimensionAverages[dim] !== undefined;
      const oldDimAvg = hasDim ? dimensionAverages[dim] : val;
      const dimCount = hasDim ? oldPrompts : 0;
      dimensionAverages[dim] = Math.round(((oldDimAvg * dimCount) + val) / (dimCount + 1));
    }

    await upsertDailyMetrics(supabase, user.id, todayStr, {
      total_prompts: totalPrompts,
      avg_pes: dailyAvgPes,
      total_tokens: totalTokens,
      tool_breakdown: toolBreakdown,
      dimension_averages: dimensionAverages,
    });

    return NextResponse.json({
      success: true,
      interaction: { id: interaction.id },
      dailyMetrics: {
        totalPrompts,
        avgPes: dailyAvgPes,
      },
      newRecords: newRecords.length > 0 ? newRecords : undefined,
      scoringMethod,
    });
  } catch (err) {
    console.error("Sync API error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
