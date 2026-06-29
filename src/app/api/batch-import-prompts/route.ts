import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";
import type { SubscriptionTier } from "@/lib/stripe/config";
import { scorePrompt } from "@/lib/scoring/engine";
import {
  parseImport,
  detectFormat,
  detectDuplicates,
  MAX_PROMPT_LEN,
  type ImportFormat,
} from "@/lib/import/parsers";
import type { ImportedPrompt } from "@/lib/import/parsers";

/**
 * POST /api/batch-import-prompts
 *
 * Accepts bulk prompt uploads in four formats:
 *   json    — JSON array of { prompt, timestamp?, tool?, metadata? }
 *   csv     — header row + data rows
 *   chatgpt — ChatGPT conversations.json export
 *   claude  — Claude Code session transcript (JSON array or JSONL)
 *
 * Body params (multipart/form-data OR application/json):
 *   content  — string: raw file content
 *   format   — (optional) "json" | "csv" | "chatgpt" | "claude"
 *   dedup    — (optional) "true" to drop duplicate prompts
 *
 * Limits:
 *   - Max 500 prompts per request
 *   - Max 10 000 chars per prompt
 *   - Rate limit: 5 req/min (Pro), 2 req/min (free — but import is Pro-gated anyway)
 *
 * Response:
 *   {
 *     imported:     number,
 *     scored:       number,
 *     errors:       { index: number; error: string }[],
 *     earliestDate: string | null,
 *     latestDate:   string | null,
 *     avgScore:     number | null,
 *     duplicatesRemoved: number,
 *     format:       ImportFormat,
 *   }
 *
 * Requires Authorization: Bearer <supabase_access_token>
 * Requires Pro subscription (export gate — same gate as data export).
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MAX_PROMPTS_PER_REQUEST = 500;
const MIN_PROMPT_LEN = 2;
const RATE_LIMIT_MAX = 5; // per 60 s
const BATCH_SIZE = 50;    // score in batches to stay within serverless timeout

const DIMENSION_KEYS = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
] as const;

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: RATE_LIMIT_MAX });
  if (!success) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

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
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: userData, error: userError } = await (supabase.from("users") as any)
      .select("subscription_tier")
      .eq("id", user.id)
      .single();

    if (userError || !userData) {
      return NextResponse.json({ error: "User not found" }, { status: 400 });
    }

    const tier = ((userData as Record<string, unknown>).subscription_tier as SubscriptionTier) ?? "free";
    if (!hasAccess(tier, "export")) {
      return NextResponse.json(
        { error: "upgrade_required", message: "Bulk import requires a Pro subscription" },
        { status: 403 }
      );
    }

    // ---------- Parse request body ----------
    let content: string;
    let formatHint: ImportFormat | undefined;
    let dedup = false;

    const contentType = request.headers.get("content-type") ?? "";

    if (contentType.includes("multipart/form-data")) {
      let form: FormData;
      try {
        form = await request.formData();
      } catch {
        return NextResponse.json({ error: "Invalid multipart body" }, { status: 400 });
      }
      const rawContent = form.get("content");
      if (!rawContent || typeof rawContent !== "string") {
        return NextResponse.json(
          { error: 'Missing "content" field in form data' },
          { status: 400 }
        );
      }
      content = rawContent;
      const fmt = form.get("format");
      if (typeof fmt === "string") formatHint = fmt as ImportFormat;
      dedup = form.get("dedup") === "true";
    } else {
      // application/json (default)
      let body: Record<string, unknown>;
      try {
        body = await request.json();
      } catch {
        return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
      }

      if (typeof body.content !== "string") {
        return NextResponse.json(
          { error: 'Missing required field "content" (string)' },
          { status: 400 }
        );
      }
      content = body.content;
      if (typeof body.format === "string") formatHint = body.format as ImportFormat;
      dedup = body.dedup === true || body.dedup === "true";
    }

    if (content.trim().length === 0) {
      return NextResponse.json({ error: "Content is empty" }, { status: 400 });
    }

    // Validate format hint if provided
    const VALID_FORMATS: ImportFormat[] = ["json", "csv", "chatgpt", "claude"];
    if (formatHint && !VALID_FORMATS.includes(formatHint)) {
      return NextResponse.json(
        { error: `Invalid format. Use one of: ${VALID_FORMATS.join(", ")}` },
        { status: 400 }
      );
    }

    // ---------- Parse ----------
    let parsed: ReturnType<typeof parseImport>;
    try {
      parsed = parseImport(content, formatHint ?? detectFormat(content));
    } catch (parseErr) {
      return NextResponse.json(
        { error: `Parse error: ${(parseErr as Error).message}` },
        { status: 400 }
      );
    }

    let { prompts } = parsed;
    const { format: detectedFormat, warnings } = parsed;

    // ---------- Deduplication ----------
    let duplicatesRemoved = 0;
    if (dedup) {
      const dupIndices = new Set(detectDuplicates(prompts));
      duplicatesRemoved = dupIndices.size;
      prompts = prompts.filter((_, i) => !dupIndices.has(i));
    }

    // ---------- Rate limit: prompt count ----------
    if (prompts.length > MAX_PROMPTS_PER_REQUEST) {
      return NextResponse.json(
        {
          error: `Too many prompts. Maximum ${MAX_PROMPTS_PER_REQUEST} per request, got ${prompts.length}.`,
        },
        { status: 400 }
      );
    }

    if (prompts.length === 0) {
      return NextResponse.json({
        imported: 0,
        scored: 0,
        errors: [],
        earliestDate: null,
        latestDate: null,
        avgScore: null,
        duplicatesRemoved,
        format: detectedFormat,
        warnings,
      });
    }

    // ---------- Validate individual prompts ----------
    const validationErrors: { index: number; error: string }[] = [];
    const validPrompts: { idx: number; item: ImportedPrompt }[] = [];

    for (let i = 0; i < prompts.length; i++) {
      const p = prompts[i];
      if (!p.prompt || p.prompt.trim().length < MIN_PROMPT_LEN) {
        validationErrors.push({ index: i, error: "Prompt is too short (min 2 chars)" });
        continue;
      }
      if (p.prompt.length > MAX_PROMPT_LEN) {
        validationErrors.push({ index: i, error: `Prompt exceeds ${MAX_PROMPT_LEN} chars` });
        continue;
      }
      validPrompts.push({ idx: i, item: p });
    }

    // ---------- Batch score using heuristic engine ----------
    const importErrors: { index: number; error: string }[] = [...validationErrors];
    const scoredRecords: {
      idx: number;
      item: ImportedPrompt;
      score: number;
      dimensions: Record<string, number>;
      tokenCount: number;
    }[] = [];

    for (let b = 0; b < validPrompts.length; b += BATCH_SIZE) {
      const batch = validPrompts.slice(b, b + BATCH_SIZE);
      for (const { idx, item } of batch) {
        try {
          const result = scorePrompt(item.prompt.trim());
          const dimensions: Record<string, number> = {};
          for (const key of DIMENSION_KEYS) {
            dimensions[key] = result.dimensions[key].score;
          }
          scoredRecords.push({
            idx,
            item,
            score: result.overall,
            dimensions,
            tokenCount: result.estimatedTokens,
          });
        } catch (scoreErr) {
          importErrors.push({
            index: idx,
            error: `Scoring failed: ${(scoreErr as Error).message}`,
          });
        }
      }
    }

    // ---------- Persist scored interactions ----------
    const now = new Date().toISOString();
    let insertedCount = 0;

    // Use a stable synthetic session ID for imported prompts
    const importSessionId = `import-${user.id}-${Date.now()}`;

    for (const rec of scoredRecords) {
      const { item, score, dimensions, tokenCount } = rec;

      const timestamp = item.timestamp ?? now;
      const tool = item.tool ?? "other";

      // Build combined metadata
      const metadata: Record<string, unknown> = {
        imported: true,
        import_format: detectedFormat,
        ...(item.metadata ?? {}),
      };

      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { error: insertErr } = await (supabase.from("interactions") as any).insert({
          session_id: importSessionId,
          user_id: user.id,
          tool,
          prompt_score: score,
          token_count: tokenCount,
          dimensions_json: dimensions,
          raw_prompt: item.prompt,
          scoring_method: "heuristic",
          timestamp,
          metadata,
        });

        if (insertErr) {
          importErrors.push({
            index: rec.idx,
            error: `DB insert failed: ${insertErr.message}`,
          });
        } else {
          insertedCount++;
        }
      } catch (dbErr) {
        importErrors.push({
          index: rec.idx,
          error: `DB error: ${(dbErr as Error).message}`,
        });
      }
    }

    // ---------- Compute response stats ----------
    const timestamps = scoredRecords
      .map((r) => r.item.timestamp)
      .filter((t): t is string => t !== null)
      .map((t) => new Date(t).getTime())
      .filter((t) => !isNaN(t));

    const earliestDate =
      timestamps.length > 0
        ? new Date(Math.min(...timestamps)).toISOString()
        : null;
    const latestDate =
      timestamps.length > 0
        ? new Date(Math.max(...timestamps)).toISOString()
        : null;

    const scores = scoredRecords.map((r) => r.score);
    const avgScore =
      scores.length > 0
        ? Math.round((scores.reduce((s, v) => s + v, 0) / scores.length) * 100) / 100
        : null;

    console.log("[BatchImport]", {
      userId: user.id,
      format: detectedFormat,
      parsedCount: prompts.length,
      scoredCount: scoredRecords.length,
      insertedCount,
      duplicatesRemoved,
      errorCount: importErrors.length,
    });

    return NextResponse.json({
      imported: insertedCount,
      scored: scoredRecords.length,
      errors: importErrors,
      earliestDate,
      latestDate,
      avgScore,
      duplicatesRemoved,
      format: detectedFormat,
      warnings,
    });
  } catch (err) {
    console.error("[BatchImport] Unhandled error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
