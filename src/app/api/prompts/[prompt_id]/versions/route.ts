import { NextRequest, NextResponse } from "next/server";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { verifyApiUser } from "@/lib/supabase/api-auth";
import {
  computeDiff,
  validateNewVersion,
  wouldCreateCycle,
  VERSION_CONTROL_CONSTANTS,
  type EditSource,
  type PromptVersion,
  type DimensionScores,
} from "@/lib/prompts/version-control";

// ---------------------------------------------------------------------------
// POST /api/prompts/{prompt_id}/versions
//
// Creates a new version in the prompt's version chain.
// prompt_id in the URL is the prompt_chain_id (logical prompt identity).
//
// Body:
//   {
//     raw_prompt:        string          // required
//     parent_version_id: string | null   // required (null only for the very first version)
//     edit_source?:      EditSource      // optional, default 'manual'
//     overall_score?:    number          // optional, 0–100
//     dimension_scores?: Partial<DimensionScores>  // optional
//   }
//
// Returns: the created PromptVersion object
// Rate limit: 20 requests / 60 s per IP
// ---------------------------------------------------------------------------

const VALID_EDIT_SOURCES: EditSource[] = [
  "manual",
  "ai_suggestion",
  "template",
  "import",
  "clone",
];

const VALID_DIMENSIONS = new Set<string>([
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
]);

function generateId(): string {
  // RFC 4122 UUID v4 — available in Node 14.17+
  return crypto.randomUUID();
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ prompt_id: string }> }
): Promise<NextResponse> {
  // --- Rate limit ---
  const { success: rateLimitOk } = await rateLimitDb(request, {
    window: VERSION_CONTROL_CONSTANTS.RATE_LIMIT_WINDOW,
    max: VERSION_CONTROL_CONSTANTS.RATE_LIMIT_MAX,
  });
  if (!rateLimitOk) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  // --- Resolve route params ---
  const { prompt_id: promptChainId } = await context.params;
  if (!promptChainId || promptChainId.trim().length === 0) {
    return NextResponse.json({ error: "prompt_id is required" }, { status: 400 });
  }

  // Raw prompts are private content. Authenticate before reading the body and
  // derive ownership only from the verified token, never from caller input.
  const auth = await verifyApiUser(request.headers.get("authorization"));
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.error === "unauthorized" ? 401 : 503 }
    );
  }
  const { db, user } = auth.value;

  // --- Parse body ---
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  // --- Validate raw_prompt ---
  const rawPrompt = body.raw_prompt;
  if (typeof rawPrompt !== "string") {
    return NextResponse.json(
      { error: "raw_prompt must be a string" },
      { status: 400 }
    );
  }
  if (rawPrompt.trim().length === 0) {
    return NextResponse.json(
      { error: "raw_prompt must not be empty" },
      { status: 400 }
    );
  }
  if (rawPrompt.length > VERSION_CONTROL_CONSTANTS.MAX_PROMPT_LENGTH) {
    return NextResponse.json(
      {
        error: `raw_prompt exceeds maximum length of ${VERSION_CONTROL_CONSTANTS.MAX_PROMPT_LENGTH} characters`,
      },
      { status: 400 }
    );
  }

  // --- Validate parent_version_id ---
  if (!("parent_version_id" in body)) {
    return NextResponse.json(
      { error: "parent_version_id is required (use null for the first version)" },
      { status: 400 }
    );
  }
  const parentVersionId = body.parent_version_id;
  if (parentVersionId !== null && typeof parentVersionId !== "string") {
    return NextResponse.json(
      { error: "parent_version_id must be a string or null" },
      { status: 400 }
    );
  }
  if (typeof parentVersionId === "string" && parentVersionId.trim().length === 0) {
    return NextResponse.json(
      { error: "parent_version_id must not be an empty string (use null for root)" },
      { status: 400 }
    );
  }

  // --- Validate edit_source ---
  const editSource: EditSource =
    body.edit_source === undefined
      ? "manual"
      : (body.edit_source as EditSource);
  if (!VALID_EDIT_SOURCES.includes(editSource)) {
    return NextResponse.json(
      {
        error: `edit_source must be one of: ${VALID_EDIT_SOURCES.join(", ")}`,
      },
      { status: 400 }
    );
  }

  // --- Validate overall_score (optional) ---
  let overallScore: number | null = null;
  if (body.overall_score !== undefined) {
    if (
      typeof body.overall_score !== "number" ||
      !isFinite(body.overall_score)
    ) {
      return NextResponse.json(
        { error: "overall_score must be a finite number" },
        { status: 400 }
      );
    }
    if (body.overall_score < 0 || body.overall_score > 100) {
      return NextResponse.json(
        { error: "overall_score must be between 0 and 100" },
        { status: 400 }
      );
    }
    overallScore = body.overall_score as number;
  }

  // --- Validate dimension_scores (optional) ---
  let dimensionScores: Partial<DimensionScores> = {};
  if (body.dimension_scores !== undefined) {
    if (
      typeof body.dimension_scores !== "object" ||
      body.dimension_scores === null ||
      Array.isArray(body.dimension_scores)
    ) {
      return NextResponse.json(
        { error: "dimension_scores must be an object" },
        { status: 400 }
      );
    }
    const ds = body.dimension_scores as Record<string, unknown>;
    for (const [key, val] of Object.entries(ds)) {
      if (!VALID_DIMENSIONS.has(key)) {
        return NextResponse.json(
          { error: `dimension_scores has unknown dimension "${key}"` },
          { status: 400 }
        );
      }
      if (
        typeof val !== "number" ||
        !isFinite(val as number) ||
        (val as number) < 0 ||
        (val as number) > 100
      ) {
        return NextResponse.json(
          { error: `dimension_scores.${key} must be a number between 0 and 100` },
          { status: 400 }
        );
      }
    }
    dimensionScores = ds as Partial<DimensionScores>;
  }

  // --- Load only this user's chain from DB ---
  let existingChain: PromptVersion[] = [];
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const promptDb = db as any;
    const { data, error } = await promptDb
      .from("prompt_versions")
      .select("*")
      .match({ prompt_chain_id: promptChainId, user_id: user.id })
      .order("version_number", { ascending: true });
    if (error) {
      return NextResponse.json({ error: "db_error" }, { status: 500 });
    }
    if (Array.isArray(data)) {
      existingChain = data as PromptVersion[];
    }
  } catch {
    return NextResponse.json({ error: "service_unavailable" }, { status: 503 });
  }

  // --- Validate the proposed version against chain rules ---
  const pvId = typeof parentVersionId === "string" ? parentVersionId : null;
  const validationError = validateNewVersion(existingChain, pvId, rawPrompt);
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  // --- Circular reference detection ---
  if (pvId !== null) {
    const newVersionId = generateId(); // provisional id for cycle check
    if (wouldCreateCycle(existingChain, pvId, newVersionId)) {
      return NextResponse.json(
        { error: "Adding this version would create a circular reference in the chain" },
        { status: 400 }
      );
    }
  }

  // --- Compute version number ---
  const versionNumber =
    existingChain.length === 0 ? 1 : Math.max(...existingChain.map((v) => v.version_number)) + 1;

  // --- Compute diff from parent ---
  let parentText: string | null = null;
  if (pvId !== null) {
    const parentVersion = existingChain.find((v) => v.id === pvId);
    parentText = parentVersion ? parentVersion.raw_prompt : null;
  }
  const diffSummary = computeDiff(parentText, rawPrompt);

  // --- Build new version object ---
  const newVersionId = generateId();
  const now = new Date().toISOString();

  const newVersion: PromptVersion = {
    id: newVersionId,
    prompt_chain_id: promptChainId,
    parent_version_id: pvId,
    version_number: versionNumber,
    raw_prompt: rawPrompt,
    edit_source: editSource,
    overall_score: overallScore,
    dimension_scores: dimensionScores,
    diff_summary: diffSummary,
    created_at: now,
    user_id: user.id,
  };

  // --- Persist to DB ---
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const promptDb = db as any;
    const { error } = await promptDb.from("prompt_versions").insert({
      id: newVersionId,
      prompt_chain_id: promptChainId,
      parent_version_id: pvId,
      version_number: versionNumber,
      raw_prompt: rawPrompt,
      edit_source: editSource,
      overall_score: overallScore,
      dimension_scores: dimensionScores,
      diff_summary: diffSummary,
      user_id: user.id,
      created_at: now,
    });
    if (error) {
      return NextResponse.json({ error: "db_error" }, { status: 500 });
    }
  } catch {
    return NextResponse.json({ error: "service_unavailable" }, { status: 503 });
  }

  return NextResponse.json(newVersion, { status: 201 });
}
