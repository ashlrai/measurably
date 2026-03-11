import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { insertInteraction, upsertDailyMetrics, upsertPersonalRecord } from "@/lib/supabase/queries";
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
    const rawPrompt = body.rawPrompt as string | undefined;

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
    const REQUIRED_DIMS = [
      "specificity", "contextEngineering", "taskDecomposition",
      "iterationQuality", "tokenEfficiency", "outputSpecification",
    ];
    for (const dim of REQUIRED_DIMS) {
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
              // Parse JSON response from LLM
              const jsonMatch = content.match(/\{[\s\S]*\}/);
              if (jsonMatch) {
                const parsed = JSON.parse(jsonMatch[0]);
                if (parsed.overall && typeof parsed.overall === 'number') {
                  finalPromptScore = Math.max(0, Math.min(100, Math.round(parsed.overall)));
                  scoringMethod = 'llm';
                }
                if (parsed.dimensions) {
                  const llmDims = parsed.dimensions;
                  finalDimensionsJson = {
                    specificity: Math.max(0, Math.min(100, Math.round(llmDims.specificity ?? dimensionsJson.specificity))),
                    contextEngineering: Math.max(0, Math.min(100, Math.round(llmDims.contextEngineering ?? dimensionsJson.contextEngineering))),
                    taskDecomposition: Math.max(0, Math.min(100, Math.round(llmDims.taskDecomposition ?? dimensionsJson.taskDecomposition))),
                    iterationQuality: Math.max(0, Math.min(100, Math.round(llmDims.iterationQuality ?? dimensionsJson.iterationQuality))),
                    tokenEfficiency: Math.max(0, Math.min(100, Math.round(llmDims.tokenEfficiency ?? dimensionsJson.tokenEfficiency))),
                    outputSpecification: Math.max(0, Math.min(100, Math.round(llmDims.outputSpecification ?? dimensionsJson.outputSpecification))),
                  };
                } else {
                  // LLM returns dimensions at top level (not nested under .dimensions)
                  const dimKeys = ['specificity', 'contextEngineering', 'taskDecomposition', 'iterationQuality', 'tokenEfficiency', 'outputSpecification'];
                  const hasTopLevelDims = dimKeys.some(k => typeof parsed[k] === 'number');
                  if (hasTopLevelDims) {
                    finalDimensionsJson = {
                      specificity: Math.max(0, Math.min(100, Math.round(parsed.specificity ?? dimensionsJson.specificity))),
                      contextEngineering: Math.max(0, Math.min(100, Math.round(parsed.contextEngineering ?? dimensionsJson.contextEngineering))),
                      taskDecomposition: Math.max(0, Math.min(100, Math.round(parsed.taskDecomposition ?? dimensionsJson.taskDecomposition))),
                      iterationQuality: Math.max(0, Math.min(100, Math.round(parsed.iterationQuality ?? dimensionsJson.iterationQuality))),
                      tokenEfficiency: Math.max(0, Math.min(100, Math.round(parsed.tokenEfficiency ?? dimensionsJson.tokenEfficiency))),
                      outputSpecification: Math.max(0, Math.min(100, Math.round(parsed.outputSpecification ?? dimensionsJson.outputSpecification))),
                    };
                  }
                }
              }
            }
          } catch (llmErr) {
            console.error("[Sync] LLM scoring failed, falling back to heuristic:", llmErr);
            // Keep heuristic scores (finalPromptScore/finalDimensionsJson unchanged)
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
      await (supabase.from('interactions') as any)
        .update({ scoring_method: 'llm' })
        .eq('id', interaction.id);
    }

    // Write suggestion telemetry columns if provided
    if (suggestionShown !== undefined) {
      // Validate suggestionDimension against allowed keys
      const ALLOWED_SUGGESTION_DIMS = [
        "specificity", "contextEngineering", "taskDecomposition",
        "iterationQuality", "tokenEfficiency", "outputSpecification",
      ];
      const validSuggestionDimension =
        suggestionDimension && ALLOWED_SUGGESTION_DIMS.includes(suggestionDimension)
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

    // ---------- Check personal records ----------
    const newRecords: { dimension: string; score: number; previousRecord: number | null }[] = [];
    const dimensionEntries = Object.entries(finalDimensionsJson) as [string, number][];

    // Check each dimension + overall score
    const prChecks = [
      ...dimensionEntries.map(([dim, score]) => ({ dimension: dim, score })),
      { dimension: "overall", score: finalPromptScore },
    ];

    for (const { dimension, score } of prChecks) {
      try {
        const result = await upsertPersonalRecord(supabase, user.id, dimension, score, validTool);
        if (result.isNew) {
          newRecords.push({
            dimension,
            score,
            previousRecord: result.previousRecord ?? null,
          });
        }
      } catch (prErr) {
        console.error("[Sync] Personal record check failed:", dimension, prErr);
      }
    }

    // ---------- Update session stats ----------
    // Fetch all interactions for this session to recompute averages
    const { data: rawSessionInteractions } = await supabase
      .from("interactions")
      .select("prompt_score")
      .eq("session_id", sessionId);

    const sessionInteractions = (rawSessionInteractions ?? []) as { prompt_score: number }[];
    const count = sessionInteractions.length || 1;
    const avgPes = Math.round(
      sessionInteractions.reduce((sum, i) => sum + i.prompt_score, 0) / count
    );

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from("sessions") as any)
      .update({ prompt_count: count, avg_pes: avgPes })
      .eq("id", sessionId)
      .eq("user_id", user.id);

    // ---------- Upsert daily_metrics for today ----------
    const todayStr = new Date().toISOString().split("T")[0];

    // Fetch all of today's interactions for this user to aggregate
    const todayStart = `${todayStr}T00:00:00.000Z`;
    const todayEnd = `${todayStr}T23:59:59.999Z`;
    const { data: rawTodayInteractions } = await supabase
      .from("interactions")
      .select("prompt_score, token_count, tool, dimensions_json")
      .eq("user_id", user.id)
      .gte("timestamp", todayStart)
      .lte("timestamp", todayEnd);

    type TodayInt = {
      prompt_score: number;
      token_count: number;
      tool: string;
      dimensions_json: Record<string, number> | null;
    };
    const allInts = (rawTodayInteractions ?? []) as TodayInt[];
    const totalPrompts = allInts.length;
    const totalTokens = allInts.reduce((s, i) => s + (i.token_count ?? 0), 0);
    const dailyAvgPes =
      totalPrompts > 0
        ? Math.round(allInts.reduce((s, i) => s + i.prompt_score, 0) / totalPrompts)
        : promptScore;

    // Build tool breakdown
    const toolBreakdown: Record<string, { count: number; avg_pes: number }> = {};
    for (const int of allInts) {
      const t = int.tool ?? "other";
      if (!toolBreakdown[t]) toolBreakdown[t] = { count: 0, avg_pes: 0 };
      toolBreakdown[t].count += 1;
      toolBreakdown[t].avg_pes += int.prompt_score;
    }
    for (const t of Object.keys(toolBreakdown)) {
      toolBreakdown[t].avg_pes = Math.round(
        toolBreakdown[t].avg_pes / toolBreakdown[t].count
      );
    }

    // Build dimension averages
    const dimSums: Record<string, number> = {};
    const dimCounts: Record<string, number> = {};
    for (const int of allInts) {
      const dims = int.dimensions_json as Record<string, number> | null;
      if (!dims) continue;
      for (const [k, v] of Object.entries(dims)) {
        dimSums[k] = (dimSums[k] ?? 0) + v;
        dimCounts[k] = (dimCounts[k] ?? 0) + 1;
      }
    }
    const dimensionAverages: Record<string, number> = {};
    for (const [k, sum] of Object.entries(dimSums)) {
      dimensionAverages[k] = Math.round(sum / (dimCounts[k] ?? 1));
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
