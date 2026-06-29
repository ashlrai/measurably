/**
 * GET /api/analytics/template-efficacy?template_id=<id>
 *
 * Returns the Pearson correlation + delta analysis for a template:
 * how much does using this template as a prompt prefix correlate with
 * improved scores over the subsequent 5 prompts?
 *
 * Response 200:
 * {
 *   template_id: string
 *   sample_size: number
 *   is_low_sample: boolean          // true when < 10 data points
 *   correlation_to_dimension: {     // null when is_low_sample
 *     overall: number | null
 *     specificity: number | null
 *     contextEngineering: number | null
 *     taskDecomposition: number | null
 *     iterationQuality: number | null
 *     tokenEfficiency: number | null
 *     outputSpecification: number | null
 *   }
 *   delta_to_dimension: {           // avg score delta vs baseline, null when low-sample
 *     overall: number | null
 *     specificity: number | null
 *     ...
 *   }
 *   computed_at: string | null
 * }
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { computeEfficacy } from "@/lib/templates/marketplace-engine";

// ---------------------------------------------------------------------------
// Service client
// ---------------------------------------------------------------------------

function serviceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

// ---------------------------------------------------------------------------
// POST /api/analytics/template-efficacy
//   Trigger a re-computation for a template (service/internal use).
//   Body: { template_id: string, prompt_window: PromptWindowRow[] }
// ---------------------------------------------------------------------------

export interface PromptWindowRow {
  used_template: boolean;
  overall: number;
  specificity: number;
  contextEngineering: number;
  taskDecomposition: number;
  iterationQuality: number;
  tokenEfficiency: number;
  outputSpecification: number;
}

export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 30 });
  if (!success) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const templateId = typeof body.template_id === "string" ? body.template_id.trim() : "";
  if (!templateId) {
    return NextResponse.json({ error: "template_id is required" }, { status: 400 });
  }

  const promptWindow = body.prompt_window as PromptWindowRow[] | undefined;
  if (!Array.isArray(promptWindow)) {
    return NextResponse.json({ error: "prompt_window must be an array" }, { status: 400 });
  }

  // Build efficacy input from prompt_window rows
  const efficacyInput = {
    used_template: promptWindow.map((r) => Boolean(r.used_template)),
    overall_scores: promptWindow.map((r) => Number(r.overall ?? 0)),
    dimension_scores: {
      specificity: promptWindow.map((r) => Number(r.specificity ?? 0)),
      contextEngineering: promptWindow.map((r) => Number(r.contextEngineering ?? 0)),
      taskDecomposition: promptWindow.map((r) => Number(r.taskDecomposition ?? 0)),
      iterationQuality: promptWindow.map((r) => Number(r.iterationQuality ?? 0)),
      tokenEfficiency: promptWindow.map((r) => Number(r.tokenEfficiency ?? 0)),
      outputSpecification: promptWindow.map((r) => Number(r.outputSpecification ?? 0)),
    },
  };

  const result = computeEfficacy(efficacyInput);

  // Upsert into template_efficacy table
  const supabase = serviceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: upsertError } = await (supabase.from("template_efficacy") as any)
    .upsert(
      {
        template_id: templateId,
        computed_at: new Date().toISOString(),
        sample_size: result.sample_size,
        correlation_overall: result.correlation_overall,
        correlation_specificity: result.correlation_specificity,
        correlation_context_engineering: result.correlation_context_engineering,
        correlation_task_decomposition: result.correlation_task_decomposition,
        correlation_iteration_quality: result.correlation_iteration_quality,
        correlation_token_efficiency: result.correlation_token_efficiency,
        correlation_output_specification: result.correlation_output_specification,
        delta_overall: result.delta_overall,
        delta_specificity: result.delta_specificity,
        delta_context_engineering: result.delta_context_engineering,
        delta_task_decomposition: result.delta_task_decomposition,
        delta_iteration_quality: result.delta_iteration_quality,
        delta_token_efficiency: result.delta_token_efficiency,
        delta_output_specification: result.delta_output_specification,
        is_low_sample: result.is_low_sample,
      },
      { onConflict: "template_id" }
    );

  if (upsertError) {
    console.error("template-efficacy POST upsert error:", upsertError);
    return NextResponse.json({ error: "Failed to store efficacy data" }, { status: 500 });
  }

  return NextResponse.json(
    {
      template_id: templateId,
      ...result,
      correlation_to_dimension: {
        overall: result.correlation_overall,
        specificity: result.correlation_specificity,
        contextEngineering: result.correlation_context_engineering,
        taskDecomposition: result.correlation_task_decomposition,
        iterationQuality: result.correlation_iteration_quality,
        tokenEfficiency: result.correlation_token_efficiency,
        outputSpecification: result.correlation_output_specification,
      },
      delta_to_dimension: {
        overall: result.delta_overall,
        specificity: result.delta_specificity,
        contextEngineering: result.delta_context_engineering,
        taskDecomposition: result.delta_task_decomposition,
        iterationQuality: result.delta_iteration_quality,
        tokenEfficiency: result.delta_token_efficiency,
        outputSpecification: result.delta_output_specification,
      },
    },
    { status: 200 }
  );
}

// ---------------------------------------------------------------------------
// GET /api/analytics/template-efficacy?template_id=<id>
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 60 });
  if (!success) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const url = new URL(request.url);
  const templateId = url.searchParams.get("template_id")?.trim();
  if (!templateId) {
    return NextResponse.json({ error: "template_id query param is required" }, { status: 400 });
  }

  try {
    const supabase = serviceClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase.from("template_efficacy") as any)
      .select("*")
      .eq("template_id", templateId)
      .single();

    if (error || !data) {
      // No data yet — return low-sample placeholder
      return NextResponse.json({
        template_id: templateId,
        sample_size: 0,
        is_low_sample: true,
        computed_at: null,
        correlation_to_dimension: {
          overall: null,
          specificity: null,
          contextEngineering: null,
          taskDecomposition: null,
          iterationQuality: null,
          tokenEfficiency: null,
          outputSpecification: null,
        },
        delta_to_dimension: {
          overall: null,
          specificity: null,
          contextEngineering: null,
          taskDecomposition: null,
          iterationQuality: null,
          tokenEfficiency: null,
          outputSpecification: null,
        },
      });
    }

    return NextResponse.json({
      template_id: templateId,
      sample_size: data.sample_size,
      is_low_sample: data.is_low_sample,
      computed_at: data.computed_at,
      correlation_to_dimension: {
        overall: data.correlation_overall ?? null,
        specificity: data.correlation_specificity ?? null,
        contextEngineering: data.correlation_context_engineering ?? null,
        taskDecomposition: data.correlation_task_decomposition ?? null,
        iterationQuality: data.correlation_iteration_quality ?? null,
        tokenEfficiency: data.correlation_token_efficiency ?? null,
        outputSpecification: data.correlation_output_specification ?? null,
      },
      delta_to_dimension: {
        overall: data.delta_overall ?? null,
        specificity: data.delta_specificity ?? null,
        contextEngineering: data.delta_context_engineering ?? null,
        taskDecomposition: data.delta_task_decomposition ?? null,
        iterationQuality: data.delta_iteration_quality ?? null,
        tokenEfficiency: data.delta_token_efficiency ?? null,
        outputSpecification: data.delta_output_specification ?? null,
      },
    });
  } catch (err) {
    console.error("template-efficacy GET unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
