/**
 * PromptTrackr — Aggregate Daily Metrics Edge Function
 *
 * Runs daily via cron (or manual invocation). For each user with
 * prompt_scores recorded on the target date, aggregates:
 *   - Total prompt count
 *   - Average PES and best PES
 *   - Total tokens used
 *   - Tool breakdown: { chatgpt: { count: 5, avg_pes: 67 }, claude: { count: 3, avg_pes: 72 } }
 *   - Dimension averages across all 6 scoring dimensions
 *
 * Upserts the result into daily_metrics.
 */

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

interface InteractionRow {
  id: string;
  user_id: string;
  tool: string;
  prompt_score: number;
  dimensions_json: Record<string, number>;
  token_count: number;
  timestamp: string;
}

interface ToolStats {
  count: number;
  totalPes: number;
  avgPes: number;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceRoleKey);

    // Allow overriding the target date via query param (useful for backfills)
    const url = new URL(req.url);
    const dateParam = url.searchParams.get("date");
    const targetDate = dateParam || new Date().toISOString().slice(0, 10);

    const dayStart = `${targetDate}T00:00:00.000Z`;
    const dayEnd = `${targetDate}T23:59:59.999Z`;

    console.log(
      `[PromptTrackr][AggregateDaily] Aggregating for date: ${targetDate}`
    );

    // -------------------------------------------------------------------
    // 1. Get all interactions for the target date
    // -------------------------------------------------------------------
    const { data: scores, error: scoresError } = await supabase
      .from("interactions")
      .select("*")
      .gte("timestamp", dayStart)
      .lte("timestamp", dayEnd);

    if (scoresError) throw scoresError;

    if (!scores || scores.length === 0) {
      return new Response(
        JSON.stringify({
          success: true,
          message: "No scores found for this date",
          processed: 0,
        }),
        {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
          status: 200,
        }
      );
    }

    // -------------------------------------------------------------------
    // 2. Group scores by user
    // -------------------------------------------------------------------
    const userScores = new Map<string, InteractionRow[]>();
    for (const score of scores) {
      const list = userScores.get(score.user_id) || [];
      list.push(score as InteractionRow);
      userScores.set(score.user_id, list);
    }

    console.log(
      `[PromptTrackr][AggregateDaily] ${userScores.size} users with data`
    );

    const results: Array<{ user_id: string; status: string }> = [];

    for (const [userId, userEntries] of userScores) {
      try {
        // -----------------------------------------------------------------
        // 3. Count total prompts
        // -----------------------------------------------------------------
        const promptCount = userEntries.length;

        // -----------------------------------------------------------------
        // 4. Calculate average PES and best PES
        // -----------------------------------------------------------------
        const totalScore = userEntries.reduce(
          (sum, e) => sum + (e.prompt_score || 0),
          0
        );
        const avgPes = Math.round(totalScore / promptCount);
        const bestScore = Math.max(...userEntries.map((e) => e.prompt_score || 0));

        // -----------------------------------------------------------------
        // 5. Sum tokens
        // -----------------------------------------------------------------
        const totalTokens = userEntries.reduce(
          (sum, e) => sum + (e.token_count || 0),
          0
        );

        // -----------------------------------------------------------------
        // 6. Build rich tool breakdown
        //    { chatgpt: { count: 5, avg_pes: 67 }, claude: { count: 3, avg_pes: 72 } }
        // -----------------------------------------------------------------
        const toolMap = new Map<string, ToolStats>();
        for (const entry of userEntries) {
          const tool = entry.tool || "unknown";
          const existing = toolMap.get(tool) || {
            count: 0,
            totalPes: 0,
            avgPes: 0,
          };
          existing.count += 1;
          existing.totalPes += entry.prompt_score || 0;
          toolMap.set(tool, existing);
        }

        const toolBreakdown: Record<
          string,
          { count: number; avg_pes: number }
        > = {};
        for (const [tool, stats] of toolMap) {
          toolBreakdown[tool] = {
            count: stats.count,
            avg_pes:
              stats.count > 0 ? Math.round(stats.totalPes / stats.count) : 0,
          };
        }

        // -----------------------------------------------------------------
        // 7. Build dimension averages
        // -----------------------------------------------------------------
        const dimensionKeys = [
          "specificity",
          "contextEngineering",
          "taskDecomposition",
          "iterationQuality",
          "tokenEfficiency",
          "outputSpecification",
        ];

        const dimKeyMap: Record<string, string> = {
          specificity: "specificity",
          contextEngineering: "context_engineering",
          taskDecomposition: "task_decomposition",
          iterationQuality: "iteration_quality",
          tokenEfficiency: "token_efficiency",
          outputSpecification: "output_specification",
        };

        const dimensionAverages: Record<string, number> = {};
        for (const dimKey of dimensionKeys) {
          let total = 0;
          let count = 0;
          for (const entry of userEntries) {
            if (entry.dimensions_json && typeof entry.dimensions_json === "object") {
              const val = entry.dimensions_json[dimKey];
              if (typeof val === "number") {
                total += val;
                count += 1;
              }
            }
          }
          const dbKey = dimKeyMap[dimKey] || dimKey;
          dimensionAverages[dbKey] = count > 0 ? Math.round(total / count) : 0;
        }

        // -----------------------------------------------------------------
        // 8. Upsert into daily_metrics
        // -----------------------------------------------------------------
        const { error: upsertError } = await supabase
          .from("daily_metrics")
          .upsert(
            {
              user_id: userId,
              date: targetDate,
              total_prompts: promptCount,
              avg_pes: avgPes,
              best_pes: bestScore,
              total_tokens: totalTokens,
              tool_breakdown: toolBreakdown,
              dimension_averages: dimensionAverages,
              dim_specificity: dimensionAverages.specificity || 0,
              dim_context_engineering:
                dimensionAverages.context_engineering || 0,
              dim_task_decomposition:
                dimensionAverages.task_decomposition || 0,
              dim_iteration_quality: dimensionAverages.iteration_quality || 0,
              dim_token_efficiency: dimensionAverages.token_efficiency || 0,
              dim_output_specification:
                dimensionAverages.output_specification || 0,
              computed_at: new Date().toISOString(),
            },
            { onConflict: "user_id,date" }
          );

        if (upsertError) throw upsertError;

        results.push({ user_id: userId, status: "ok" });
      } catch (userErr) {
        console.error(
          `[PromptTrackr][AggregateDaily] Error for user ${userId}:`,
          userErr
        );
        results.push({
          user_id: userId,
          status: `error: ${(userErr as Error).message}`,
        });
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        date: targetDate,
        processed: results.length,
        results,
      }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 200,
      }
    );
  } catch (err) {
    console.error("[PromptTrackr][AggregateDaily] Fatal error:", err);
    return new Response(
      JSON.stringify({ success: false, error: (err as Error).message }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 500,
      }
    );
  }
});
