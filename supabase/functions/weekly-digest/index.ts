/**
 * PromptTrackr — Weekly Digest Edge Function
 *
 * Generates rich weekly insight summaries for each active user by analysing
 * the last 7 days of daily_metrics against the previous week. Produces
 * smart, pattern-aware insight text and upserts results into
 * improvement_trends. Future: sends digest emails via Resend API.
 *
 * Invoked weekly via cron or manual HTTP call.
 */

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface DailyRow {
  date: string;
  avg_pes: number;
  total_prompts: number;
  total_tokens: number;
  tool_breakdown: Record<string, number>;
  dimension_averages: Record<string, number>;
  dim_specificity: number;
  dim_context_engineering: number;
  dim_task_decomposition: number;
  dim_iteration_quality: number;
  dim_token_efficiency: number;
  dim_output_specification: number;
}

interface DimensionDelta {
  key: string;
  label: string;
  thisWeek: number;
  lastWeek: number;
  delta: number;
  percentChange: number;
}

const DIMENSION_MAP: Record<string, string> = {
  dim_specificity: "Specificity",
  dim_context_engineering: "Context Engineering",
  dim_task_decomposition: "Task Decomposition",
  dim_iteration_quality: "Iteration Quality",
  dim_token_efficiency: "Token Efficiency",
  dim_output_specification: "Output Specification",
};

const DIMENSION_KEYS = Object.keys(DIMENSION_MAP);

// ---------------------------------------------------------------------------
// Insight generation helpers
// ---------------------------------------------------------------------------

function avg(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}

function getDimensionDeltas(
  thisWeek: DailyRow[],
  lastWeek: DailyRow[]
): DimensionDelta[] {
  return DIMENSION_KEYS.map((key) => {
    const twValues = thisWeek.map(
      (d) => (d as unknown as Record<string, number>)[key] || 0
    );
    const lwValues = lastWeek.map(
      (d) => (d as unknown as Record<string, number>)[key] || 0
    );
    const twAvg = avg(twValues);
    const lwAvg = avg(lwValues);
    const delta = twAvg - lwAvg;
    const percentChange = lwAvg > 0 ? (delta / lwAvg) * 100 : 0;

    return {
      key,
      label: DIMENSION_MAP[key],
      thisWeek: Math.round(twAvg),
      lastWeek: Math.round(lwAvg),
      delta: Math.round(delta),
      percentChange: Math.round(percentChange),
    };
  });
}

function getToolBreakdownSummary(
  thisWeek: DailyRow[]
): Record<string, { count: number; avgPes: number }> {
  const toolData: Record<string, { totalPrompts: number; pesSum: number; days: number }> = {};

  for (const day of thisWeek) {
    const breakdown = day.tool_breakdown || {};
    for (const [tool, count] of Object.entries(breakdown)) {
      if (!toolData[tool]) {
        toolData[tool] = { totalPrompts: 0, pesSum: 0, days: 0 };
      }
      toolData[tool].totalPrompts += count as number;
      toolData[tool].pesSum += day.avg_pes;
      toolData[tool].days += 1;
    }
  }

  const result: Record<string, { count: number; avgPes: number }> = {};
  for (const [tool, data] of Object.entries(toolData)) {
    result[tool] = {
      count: data.totalPrompts,
      avgPes: data.days > 0 ? Math.round(data.pesSum / data.days) : 0,
    };
  }
  return result;
}

function generateSmartInsight(
  thisWeek: DailyRow[],
  lastWeek: DailyRow[],
  dimDeltas: DimensionDelta[],
  totalPrompts: number,
  thisWeekAvgPes: number,
  lastWeekAvgPes: number | null,
  pesDelta: number | null,
  bestDay: DailyRow,
  toolSummary: Record<string, { count: number; avgPes: number }>
): string {
  const lines: string[] = [];

  // -- Headline based on trend --
  if (pesDelta !== null && lastWeekAvgPes !== null) {
    const absDelta = Math.abs(pesDelta);
    const percentChange = Math.round(
      (absDelta / Math.max(lastWeekAvgPes, 1)) * 100
    );

    if (pesDelta > 5) {
      lines.push(
        `Great week! Your average PES climbed ${absDelta} points to ${Math.round(thisWeekAvgPes)} — that's a ${percentChange}% improvement.`
      );
    } else if (pesDelta > 0) {
      lines.push(
        `Solid progress — your average PES nudged up ${absDelta} points to ${Math.round(thisWeekAvgPes)}.`
      );
    } else if (pesDelta > -3) {
      lines.push(
        `Your average PES held steady at ${Math.round(thisWeekAvgPes)} this week. Consistency is underrated!`
      );
    } else {
      lines.push(
        `Your average PES dipped ${absDelta} points to ${Math.round(thisWeekAvgPes)} this week. Let's get it back up.`
      );
    }
  } else {
    lines.push(
      `Welcome to your first weekly digest! You averaged a PES of ${Math.round(thisWeekAvgPes)} across ${totalPrompts} prompts.`
    );
  }

  // -- Most improved dimension --
  const sorted = [...dimDeltas].sort((a, b) => b.delta - a.delta);
  const mostImproved = sorted[0];
  const weakest = sorted[sorted.length - 1];

  if (mostImproved && mostImproved.delta > 0) {
    if (mostImproved.percentChange >= 15) {
      lines.push(
        `Your ${mostImproved.label} score jumped ${mostImproved.percentChange}% this week — you're leveling up in this area.`
      );
    } else if (mostImproved.percentChange >= 5) {
      lines.push(
        `${mostImproved.label} improved by ${mostImproved.delta} points — nice incremental growth.`
      );
    }
  }

  // -- Weakest dimension tip --
  if (weakest && weakest.thisWeek < 60) {
    const tips: Record<string, string> = {
      dim_specificity:
        "Try adding precise technical language and exact requirements to your prompts.",
      dim_context_engineering:
        "Include more background context — project goals, constraints, and what you've tried.",
      dim_task_decomposition:
        "Break complex requests into numbered steps or sub-tasks.",
      dim_iteration_quality:
        "Reference previous responses and build on them rather than starting fresh.",
      dim_token_efficiency:
        "Trim filler words — every token should earn its place in the prompt.",
      dim_output_specification:
        "Specify the exact output format: JSON, bullet points, table, code block, etc.",
    };
    const tip = tips[weakest.key] || "Focus on strengthening your weakest dimension.";
    lines.push(`${weakest.label} is your growth area (avg ${weakest.thisWeek}). ${tip}`);
  }

  // -- Prompt volume insight --
  if (lastWeek.length > 0) {
    const lastWeekPrompts = lastWeek.reduce(
      (s, d) => s + (d.total_prompts || 0),
      0
    );
    if (lastWeekPrompts > 0) {
      const volumeChange = Math.round(
        ((totalPrompts - lastWeekPrompts) / lastWeekPrompts) * 100
      );
      if (volumeChange < -30 && pesDelta !== null && pesDelta > 0) {
        lines.push(
          `You wrote ${Math.abs(volumeChange)}% fewer prompts but your average PES was higher — quality over quantity!`
        );
      } else if (volumeChange > 30) {
        lines.push(
          `You ramped up with ${volumeChange}% more prompts this week. Make sure quality keeps pace.`
        );
      }
    }
  }

  // -- Token efficiency --
  const totalTokens = thisWeek.reduce((s, d) => s + (d.total_tokens || 0), 0);
  if (totalPrompts > 0 && totalTokens > 0) {
    const avgTokensPerPrompt = Math.round(totalTokens / totalPrompts);
    if (avgTokensPerPrompt < 200) {
      lines.push(
        `Efficient prompting — you averaged only ${avgTokensPerPrompt} tokens per prompt.`
      );
    } else if (avgTokensPerPrompt > 500) {
      lines.push(
        `Your prompts averaged ${avgTokensPerPrompt} tokens each. Consider whether all that context is necessary.`
      );
    }
  }

  // -- Best day callout --
  lines.push(
    `Best day: ${bestDay.date} with an average PES of ${Math.round(bestDay.avg_pes)}.`
  );

  // -- Tool usage --
  const toolNames = Object.keys(toolSummary);
  if (toolNames.length > 1) {
    const toolParts = toolNames.map(
      (t) => `${t} (${toolSummary[t].count} prompts, avg PES ${toolSummary[t].avgPes})`
    );
    lines.push(`Tool usage: ${toolParts.join(" | ")}.`);
  }

  return lines.join(" ");
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceRoleKey);

    // -------------------------------------------------------------------
    // 1. Find all users active in the last 7 days
    // -------------------------------------------------------------------
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);

    const { data: users, error: usersError } = await supabase
      .from("daily_metrics")
      .select("user_id")
      .gte("date", sevenDaysAgo);

    if (usersError) throw usersError;

    const uniqueUserIds = [
      ...new Set((users || []).map((r: { user_id: string }) => r.user_id)),
    ];
    console.log(
      `[PromptTrackr][WeeklyDigest] Processing ${uniqueUserIds.length} users`
    );

    const results: Array<{
      user_id: string;
      status: string;
      pesDelta?: number | null;
    }> = [];

    for (const userId of uniqueUserIds) {
      try {
        // ---------------------------------------------------------------
        // 2. Fetch this week + last week daily_metrics
        // ---------------------------------------------------------------
        const { data: thisWeek, error: twError } = await supabase
          .from("daily_metrics")
          .select("*")
          .eq("user_id", userId)
          .gte("date", sevenDaysAgo)
          .order("date", { ascending: true });

        if (twError) throw twError;

        const { data: lastWeek, error: lwError } = await supabase
          .from("daily_metrics")
          .select("*")
          .eq("user_id", userId)
          .gte("date", fourteenDaysAgo)
          .lt("date", sevenDaysAgo)
          .order("date", { ascending: true });

        if (lwError) throw lwError;

        if (!thisWeek || thisWeek.length === 0) {
          results.push({ user_id: userId, status: "skipped_no_data" });
          continue;
        }

        // ---------------------------------------------------------------
        // 3. Core calculations
        // ---------------------------------------------------------------
        const thisWeekAvgPes = avg(thisWeek.map((d: DailyRow) => d.avg_pes || 0));
        const lastWeekAvgPes =
          lastWeek && lastWeek.length > 0
            ? avg(lastWeek.map((d: DailyRow) => d.avg_pes || 0))
            : null;

        const pesDelta =
          lastWeekAvgPes !== null
            ? Math.round(thisWeekAvgPes - lastWeekAvgPes)
            : null;

        const totalPrompts = thisWeek.reduce(
          (s: number, d: DailyRow) => s + (d.total_prompts || 0),
          0
        );

        const bestDay = thisWeek.reduce(
          (best: DailyRow, d: DailyRow) =>
            (d.avg_pes || 0) > (best.avg_pes || 0) ? d : best,
          thisWeek[0] as DailyRow
        );

        // ---------------------------------------------------------------
        // 4. Dimension analysis
        // ---------------------------------------------------------------
        const dimDeltas = getDimensionDeltas(
          thisWeek as DailyRow[],
          (lastWeek || []) as DailyRow[]
        );

        const mostImproved = [...dimDeltas].sort(
          (a, b) => b.delta - a.delta
        )[0];
        const weakest = [...dimDeltas].sort(
          (a, b) => a.thisWeek - b.thisWeek
        )[0];

        // ---------------------------------------------------------------
        // 5. Tool usage breakdown
        // ---------------------------------------------------------------
        const toolSummary = getToolBreakdownSummary(thisWeek as DailyRow[]);

        // ---------------------------------------------------------------
        // 6. Token efficiency trend
        // ---------------------------------------------------------------
        const totalTokens = thisWeek.reduce(
          (s: number, d: DailyRow) => s + (d.total_tokens || 0),
          0
        );
        const avgTokensPerPrompt =
          totalPrompts > 0 ? Math.round(totalTokens / totalPrompts) : 0;

        // ---------------------------------------------------------------
        // 7. Generate rich insight text
        // ---------------------------------------------------------------
        const insightText = generateSmartInsight(
          thisWeek as DailyRow[],
          (lastWeek || []) as DailyRow[],
          dimDeltas,
          totalPrompts,
          thisWeekAvgPes,
          lastWeekAvgPes,
          pesDelta,
          bestDay as DailyRow,
          toolSummary
        );

        // ---------------------------------------------------------------
        // 8. Build metadata JSON for richer client-side rendering
        // ---------------------------------------------------------------
        const digestMetadata = {
          thisWeekAvgPes: Math.round(thisWeekAvgPes),
          lastWeekAvgPes:
            lastWeekAvgPes !== null ? Math.round(lastWeekAvgPes) : null,
          pesDelta,
          totalPrompts,
          totalTokens,
          avgTokensPerPrompt,
          bestDay: {
            date: bestDay.date,
            avgPes: Math.round((bestDay as DailyRow).avg_pes),
          },
          mostImprovedDimension: mostImproved
            ? {
                label: mostImproved.label,
                delta: mostImproved.delta,
                percentChange: mostImproved.percentChange,
              }
            : null,
          weakestDimension: weakest
            ? {
                label: weakest.label,
                score: weakest.thisWeek,
              }
            : null,
          toolBreakdown: toolSummary,
          dimensionDeltas: dimDeltas.map((d) => ({
            label: d.label,
            thisWeek: d.thisWeek,
            lastWeek: d.lastWeek,
            delta: d.delta,
          })),
          activeDays: thisWeek.length,
          generatedAt: new Date().toISOString(),
        };

        // ---------------------------------------------------------------
        // 9. Upsert into improvement_trends
        // ---------------------------------------------------------------
        const weekKey = sevenDaysAgo;
        const { error: upsertError } = await supabase
          .from("improvement_trends")
          .upsert(
            {
              user_id: userId,
              week_start: weekKey,
              avg_pes: Math.round(thisWeekAvgPes),
              pes_delta: pesDelta ?? 0,
              top_dimension: mostImproved?.label || "Specificity",
              prompt_count: totalPrompts,
              insight_text: insightText,
              metadata: digestMetadata,
              computed_at: new Date().toISOString(),
            },
            { onConflict: "user_id,week_start" }
          );

        if (upsertError) throw upsertError;

        // TODO: Send email via Resend API
        // await sendDigestEmail(userId, insightText, digestMetadata);

        results.push({ user_id: userId, status: "ok", pesDelta });
      } catch (userErr) {
        console.error(
          `[PromptTrackr][WeeklyDigest] Error for user ${userId}:`,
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
        processed: results.length,
        results,
      }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 200,
      }
    );
  } catch (err) {
    console.error("[PromptTrackr][WeeklyDigest] Fatal error:", err);
    return new Response(
      JSON.stringify({ success: false, error: (err as Error).message }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 500,
      }
    );
  }
});
