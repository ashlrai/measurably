import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";
import type { SubscriptionTier } from "@/lib/stripe/config";

/**
 * GET /api/export?format=csv|json&days=7|30|90
 *
 * Generates a downloadable report of AI effectiveness data.
 * Requires Authorization: Bearer <supabase_access_token>
 */
export async function GET(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 10 });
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

    const supabase = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        global: {
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      }
    );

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

    // ---------- Tier gate ----------
    const { data: userData, error: userError } = await supabase
      .from("users")
      .select("subscription_tier")
      .eq("id", user.id)
      .single();

    if (userError || !userData) {
      return NextResponse.json({ error: "User not found" }, { status: 400 });
    }

    const tier = ((userData as Record<string, unknown>).subscription_tier as SubscriptionTier) ?? "free";
    if (!hasAccess(tier, "export")) {
      return NextResponse.json(
        { error: "upgrade_required", message: "Export requires a Pro subscription" },
        { status: 403 }
      );
    }

    // ---------- Parse params ----------
    const { searchParams } = new URL(request.url);
    const format = searchParams.get("format") ?? "json";
    const daysParam = parseInt(searchParams.get("days") ?? "30", 10);
    const days = [7, 30, 90].includes(daysParam) ? daysParam : 30;

    if (!["csv", "json"].includes(format)) {
      return NextResponse.json(
        { error: "Invalid format. Use csv or json." },
        { status: 400 }
      );
    }

    // ---------- Fetch data ----------
    const since = daysAgoISO(days);

    // Daily metrics
    const { data: rawMetrics, error: metricsErr } = await supabase
      .from("daily_metrics")
      .select("*")
      .eq("user_id", user.id)
      .gte("date", since)
      .order("date", { ascending: true });

    if (metricsErr) throw metricsErr;

    type MetricRow = Database["public"]["Tables"]["daily_metrics"]["Row"];
    const metrics = (rawMetrics ?? []) as MetricRow[];

    // Interactions for the date range
    const sinceTimestamp = `${since}T00:00:00.000Z`;
    const { data: rawInteractions, error: interactionsErr } = await supabase
      .from("interactions")
      .select("*")
      .eq("user_id", user.id)
      .gte("timestamp", sinceTimestamp)
      .order("timestamp", { ascending: true });

    if (interactionsErr) throw interactionsErr;

    type InteractionRow = Database["public"]["Tables"]["interactions"]["Row"];
    const interactions = (rawInteractions ?? []) as InteractionRow[];

    // ---------- Compute summary ----------
    const totalPrompts = metrics.reduce((s, m) => s + m.total_prompts, 0);
    const totalTokens = metrics.reduce((s, m) => s + m.total_tokens, 0);
    const avgAES =
      metrics.length > 0
        ? Math.round(
            metrics.reduce((s, m) => s + m.avg_pes, 0) / metrics.length
          )
        : 0;

    // Aggregate dimension averages
    const dimSums: Record<string, number> = {};
    const dimCounts: Record<string, number> = {};
    for (const m of metrics) {
      const dims = m.dimension_averages as Record<string, number> | null;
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

    // ---------- Format response ----------
    if (format === "csv") {
      const header =
        "date,tool,score,specificity,context_engineering,task_decomposition,iteration_quality,token_efficiency,output_specification,tokens";
      const rows = interactions.map((int) => {
        const dims = int.dimensions_json as Record<string, number> | null;
        return [
          csvEscape(new Date(int.timestamp).toISOString().split("T")[0]),
          csvEscape(String(int.tool ?? "")),
          int.prompt_score,
          dims?.specificity ?? "",
          dims?.contextEngineering ?? "",
          dims?.taskDecomposition ?? "",
          dims?.iterationQuality ?? "",
          dims?.tokenEfficiency ?? "",
          dims?.outputSpecification ?? "",
          int.token_count,
        ].join(",");
      });

      const csv = [header, ...rows].join("\n");
      const filename = `measurably-report-${days}d-${new Date().toISOString().split("T")[0]}.csv`;

      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
        },
      });
    }

    // JSON format
    const report = {
      generated_at: new Date().toISOString(),
      period_days: days,
      summary: {
        avg_aes: avgAES,
        total_prompts: totalPrompts,
        total_tokens: totalTokens,
        dimension_averages: dimensionAverages,
      },
      daily_metrics: metrics.map((m) => ({
        date: m.date,
        avg_pes: m.avg_pes,
        total_prompts: m.total_prompts,
        total_tokens: m.total_tokens,
        tool_breakdown: m.tool_breakdown,
        dimension_averages: m.dimension_averages,
      })),
      interactions: interactions.map((int) => ({
        timestamp: int.timestamp,
        tool: int.tool,
        score: int.prompt_score,
        tokens: int.token_count,
        dimensions: int.dimensions_json,
      })),
    };

    const filename = `measurably-report-${days}d-${new Date().toISOString().split("T")[0]}.json`;

    return NextResponse.json(report, {
      headers: {
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    console.error("Export API error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Escape a value for safe inclusion in a CSV cell.
 * Wraps in double-quotes and escapes internal quotes if the value contains
 * commas, double-quotes, newlines, or leading/trailing whitespace.
 */
function csvEscape(value: string): string {
  if (/[",\r\n]/.test(value) || value !== value.trim()) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function daysAgoISO(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().split("T")[0];
}
