import { NextRequest, NextResponse } from "next/server";
import { verifyApiUser } from "@/lib/supabase/api-auth";
import {
  buildEfficacyReport,
  type PromptVersion,
} from "@/lib/prompts/version-control";

// ---------------------------------------------------------------------------
// GET /api/prompts/{prompt_id}/efficacy-report
//
// Returns the full efficacy report for a prompt version chain.
// prompt_id in the URL is the prompt_chain_id.
//
// Response:
//   {
//     prompt_chain_id:          string
//     total_versions:           number
//     root_score:               number | null
//     latest_score:             number | null
//     total_improvement:        number | null
//     versions:                 EfficacyVersionSummary[]
//     pareto_frontier:          ParetoEntry[]
//     avg_improvement_velocity: number
//     most_improved_dimension:  string | null
//     weakest_dimension:        string | null
//   }
// ---------------------------------------------------------------------------

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ prompt_id: string }> }
): Promise<NextResponse> {
  // --- Resolve route params ---
  const { prompt_id: promptChainId } = await context.params;
  if (!promptChainId || promptChainId.trim().length === 0) {
    return NextResponse.json({ error: "prompt_id is required" }, { status: 400 });
  }

  const auth = await verifyApiUser(request.headers.get("authorization"));
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.error === "unauthorized" ? 401 : 503 }
    );
  }

  // --- Load chain from DB ---
  let chain: PromptVersion[] = [];
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = auth.value.db as any;
    const { data, error } = await db
      .from("prompt_versions")
      .select("*")
      .match({ prompt_chain_id: promptChainId, user_id: auth.value.user.id })
      .order("version_number", { ascending: true });

    if (error) {
      return NextResponse.json({ error: "db_error" }, { status: 500 });
    }
    if (!data || data.length === 0) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    chain = data as PromptVersion[];
  } catch {
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  // --- Build and return efficacy report ---
  const report = buildEfficacyReport(chain);
  return NextResponse.json(report, { status: 200 });
}
