import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";
import type { SubscriptionTier } from "@/lib/stripe/config";

/**
 * GET /api/export
 *
 * Query params:
 *   format      csv | json | xlsx  (default: json)
 *   days        7 | 30 | 90        (legacy; ignored when dateRange is set)
 *   dateRange   ISO start,ISO end  e.g. 2025-01-01,2025-06-29
 *   include     comma-separated subset of: scores,dimensions,coaching,metadata
 *               (default: all)
 *
 * Generates a downloadable report of AI effectiveness data.
 * Requires Authorization: Bearer <supabase_access_token>
 *
 * Note: xlsx format returns JSON with an `xlsx_note` field because the
 * server has no native Excel library; callers should convert the JSON
 * payload with a client-side library.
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

    if (!["csv", "json", "xlsx"].includes(format)) {
      return NextResponse.json(
        { error: "Invalid format. Use csv, json, or xlsx." },
        { status: 400 }
      );
    }

    // Resolve date window: prefer explicit dateRange, fall back to days
    let sinceISO: string;
    let untilISO: string;
    let days = 30;

    const dateRangeParam = searchParams.get("dateRange");
    if (dateRangeParam) {
      const parts = dateRangeParam.split(",");
      if (parts.length !== 2 || !isValidDate(parts[0]) || !isValidDate(parts[1])) {
        return NextResponse.json(
          { error: "Invalid dateRange. Use ISO format: YYYY-MM-DD,YYYY-MM-DD" },
          { status: 400 }
        );
      }
      sinceISO = parts[0];
      untilISO = parts[1];
      const msPerDay = 86_400_000;
      days = Math.max(
        1,
        Math.ceil(
          (new Date(untilISO).getTime() - new Date(sinceISO).getTime()) / msPerDay
        ) + 1
      );
    } else {
      const daysParam = parseInt(searchParams.get("days") ?? "30", 10);
      days = [7, 30, 90].includes(daysParam) ? daysParam : 30;
      sinceISO = daysAgoISO(days);
      untilISO = new Date().toISOString().split("T")[0];
    }

    // include flags — default all on
    const includeParam = searchParams.get("include");
    const includeAll = !includeParam;
    const includeSet = new Set(includeParam?.split(",").map((s) => s.trim()) ?? []);
    const inc = {
      scores: includeAll || includeSet.has("scores"),
      dimensions: includeAll || includeSet.has("dimensions"),
      coaching: includeAll || includeSet.has("coaching"),
      metadata: includeAll || includeSet.has("metadata"),
    };

    // ---------- Fetch data ----------
    const sinceTimestamp = `${sinceISO}T00:00:00.000Z`;
    const untilTimestamp = `${untilISO}T23:59:59.999Z`;

    // Daily metrics
    const { data: rawMetrics, error: metricsErr } = await supabase
      .from("daily_metrics")
      .select("*")
      .eq("user_id", user.id)
      .gte("date", sinceISO)
      .lte("date", untilISO)
      .order("date", { ascending: true });

    if (metricsErr) throw metricsErr;

    type MetricRow = Database["public"]["Tables"]["daily_metrics"]["Row"];
    const metrics = (rawMetrics ?? []) as MetricRow[];

    // Interactions for the date range
    const { data: rawInteractions, error: interactionsErr } = await supabase
      .from("interactions")
      .select("*")
      .eq("user_id", user.id)
      .gte("timestamp", sinceTimestamp)
      .lte("timestamp", untilTimestamp)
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

    // ---------- Build interaction records ----------
    const interactionRecords = interactions.map((int) => {
      const dims = int.dimensions_json as Record<string, number> | null;
      const record: Record<string, unknown> = {
        timestamp: int.timestamp,
        session_id: int.session_id,
        tool: int.tool,
      };
      if (inc.scores) {
        record.score = int.prompt_score;
        record.tokens = int.token_count;
      }
      if (inc.dimensions) {
        record.dimensions = dims ?? null;
      }
      if (inc.metadata) {
        record.metadata = int.metadata ?? null;
        record.scoring_method = int.scoring_method ?? null;
      }
      return record;
    });

    // ---------- Format response ----------
    if (format === "csv") {
      const headerCols = [
        "date",
        "session_id",
        "tool",
        ...(inc.scores ? ["score", "tokens"] : []),
        ...(inc.dimensions
          ? [
              "specificity",
              "context_engineering",
              "task_decomposition",
              "iteration_quality",
              "token_efficiency",
              "output_specification",
            ]
          : []),
        ...(inc.metadata ? ["scoring_method"] : []),
      ];

      const rows = interactions.map((int) => {
        const dims = int.dimensions_json as Record<string, number> | null;
        const cols: (string | number)[] = [
          csvEscape(new Date(int.timestamp).toISOString().split("T")[0]),
          csvEscape(String(int.session_id ?? "")),
          csvEscape(String(int.tool ?? "")),
        ];
        if (inc.scores) {
          cols.push(int.prompt_score, int.token_count);
        }
        if (inc.dimensions) {
          cols.push(
            dims?.specificity ?? "",
            dims?.contextEngineering ?? "",
            dims?.taskDecomposition ?? "",
            dims?.iterationQuality ?? "",
            dims?.tokenEfficiency ?? "",
            dims?.outputSpecification ?? ""
          );
        }
        if (inc.metadata) {
          cols.push(csvEscape(String(int.scoring_method ?? "")));
        }
        return cols.join(",");
      });

      const csv = [headerCols.join(","), ...rows].join("\n");
      const filename = `measurably-export-${sinceISO}-${untilISO}.csv`;

      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
        },
      });
    }

    // JSON / xlsx format (xlsx: return JSON with note — client converts)
    const report: Record<string, unknown> = {
      generated_at: new Date().toISOString(),
      period_days: days,
      date_range: { since: sinceISO, until: untilISO },
      include: inc,
      summary: {
        avg_aes: avgAES,
        total_prompts: totalPrompts,
        total_tokens: totalTokens,
        ...(inc.dimensions ? { dimension_averages: dimensionAverages } : {}),
      },
      daily_metrics: metrics.map((m) => ({
        date: m.date,
        avg_pes: m.avg_pes,
        total_prompts: m.total_prompts,
        total_tokens: m.total_tokens,
        tool_breakdown: m.tool_breakdown,
        ...(inc.dimensions ? { dimension_averages: m.dimension_averages } : {}),
      })),
      interactions: interactionRecords,
    };

    if (format === "xlsx") {
      report.xlsx_note =
        "Convert this JSON payload to .xlsx client-side using a library such as SheetJS (xlsx npm package).";
    }

    const ext = format === "xlsx" ? "json" : format;
    const filename = `measurably-export-${sinceISO}-${untilISO}.${ext}`;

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

/** Returns true if the string is a plausible YYYY-MM-DD date. */
function isValidDate(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s).getTime());
}
