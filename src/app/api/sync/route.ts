import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { insertInteraction, upsertDailyMetrics } from "@/lib/supabase/queries";
import { rateLimit } from "@/lib/rate-limit";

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
  const { success } = rateLimit(request, { window: 60, max: 60 });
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

    if (!sessionId || typeof promptScore !== "number" || !dimensionsJson) {
      return NextResponse.json(
        { error: "Missing required fields: sessionId, promptScore, dimensionsJson" },
        { status: 400 }
      );
    }

    // ---------- Insert interaction ----------
    const interaction = await insertInteraction(supabase, {
      session_id: sessionId,
      user_id: user.id,
      tool: tool ?? "other",
      prompt_score: promptScore,
      token_count: tokenCount ?? 0,
      dimensions_json: dimensionsJson,
    });

    // ---------- Update session stats ----------
    // Fetch all interactions for this session to recompute averages
    const { data: rawSessionInteractions } = await supabase
      .from("interactions")
      .select("prompt_score")
      .eq("session_id", sessionId);

    const sessionInteractions = (rawSessionInteractions ?? []) as { prompt_score: number }[];
    const count = sessionInteractions.length || 1;
    const avgPes =
      count > 0
        ? Math.round(
            sessionInteractions.reduce(
              (sum, i) => sum + i.prompt_score,
              0
            ) / count
          )
        : promptScore;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from("sessions") as any)
      .update({ prompt_count: count, avg_pes: avgPes })
      .eq("id", sessionId);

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
    });
  } catch (err) {
    console.error("Sync API error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Internal server error" },
      { status: 500 }
    );
  }
}
