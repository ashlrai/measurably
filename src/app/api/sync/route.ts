import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { insertInteraction, batchCheckPersonalRecords } from "@/lib/supabase/queries";
import { rateLimitDb } from "@/lib/rate-limit-db";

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
    const userTimezone = typeof body.userTimezone === "string" ? body.userTimezone : undefined;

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

    // Sync persists only the already-derived measurement. It never consumes,
    // re-scores, logs, or stores a prompt body.
    const finalPromptScore = promptScore;
    const finalDimensionsJson = dimensionsJson;
    const scoringMethod = "heuristic" as const;
    let todayStr: string;
    if (userTimezone) {
      try {
        todayStr = new Intl.DateTimeFormat('en-CA', {
          year: 'numeric', month: '2-digit', day: '2-digit',
          timeZone: userTimezone
        }).format(new Date());
      } catch {
        todayStr = new Date().toISOString().split("T")[0];
      }
    } else {
      todayStr = new Date().toISOString().split("T")[0];
    }

    // ---------- Insert interaction ----------
    const interaction = await insertInteraction(supabase, {
      session_id: sessionId,
      user_id: user.id,
      tool: validTool,
      prompt_score: finalPromptScore,
      token_count: tokenCount ?? 0,
      dimensions_json: finalDimensionsJson,
      raw_prompt: null,
      scoring_method: scoringMethod,
    });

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

    // ---------- Update session stats (atomic RPC) ----------
    // Uses Postgres RPC with ON CONFLICT for race-free incremental updates
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: sessionRpcErr } = await (supabase.rpc as any)("increment_session_stats", {
      p_session_id: sessionId,
      p_user_id: user.id,
      p_tool: validTool,
      p_score: finalPromptScore,
    });
    if (sessionRpcErr) console.error("[Sync] increment_session_stats RPC failed:", sessionRpcErr);

    // ---------- Upsert daily_metrics for today (atomic RPC) ----------
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: dailyRpcErr } = await (supabase.rpc as any)("increment_daily_metrics", {
      p_user_id: user.id,
      p_date: todayStr,
      p_score: finalPromptScore,
      p_tokens: tokenCount ?? 0,
      p_tool: validTool,
      p_dimensions: finalDimensionsJson,
    });
    if (dailyRpcErr) console.error("[Sync] increment_daily_metrics RPC failed:", dailyRpcErr);

    // Read back daily metrics for the response
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: rawDailyRow } = await (supabase.from("daily_metrics") as any)
      .select("total_prompts, avg_pes")
      .eq("user_id", user.id)
      .eq("date", todayStr)
      .maybeSingle();

    const dailyRow = rawDailyRow as { total_prompts: number; avg_pes: number } | null;
    const totalPrompts = dailyRow?.total_prompts ?? 1;
    const dailyAvgPes = dailyRow?.avg_pes ?? finalPromptScore;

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
