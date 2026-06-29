/**
 * POST /api/templates/publish
 *
 * Publish a prompt template to the community marketplace (Pro+ only).
 *
 * Request body:
 * {
 *   template_text:    string  (required, 1–10 000 chars, sanitised)
 *   tags:             string[] (optional, max 10, each max 50 chars)
 *   description:      string  (optional, max 500 chars, sanitised)
 *   example_output:   string  (optional, max 2 000 chars, sanitised)
 *   author_profile_id: string (optional — defaults to authenticated user)
 * }
 *
 * Response 201:
 * { template_id: string, community_rating: 0, use_count: 0 }
 *
 * Auth: Bearer token or cookie. Pro+ subscription required.
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createServerClient as createServerClientSSR } from "@supabase/ssr";
import { cookies } from "next/headers";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { validateTemplateText } from "@/lib/templates/marketplace-engine";
import { scorePrompt } from "@/lib/scoring/engine";
import type { DimensionKey } from "@/lib/scoring/types";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MAX_TEMPLATE_TEXT = 10_000;
const MAX_DESCRIPTION = 500;
const MAX_EXAMPLE_OUTPUT = 2_000;
const MAX_TAG_LENGTH = 50;
const MAX_TAGS = 10;

const PRO_TIERS = ["pro", "team", "enterprise"] as const;

// ---------------------------------------------------------------------------
// Auth helper
// ---------------------------------------------------------------------------

async function resolveUserId(request: NextRequest): Promise<string | null> {
  const authHeader = request.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice(7);
    const client = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { global: { headers: { Authorization: `Bearer ${token}` } } }
    );
    const { data: { user }, error } = await client.auth.getUser(token);
    return error || !user ? null : user.id;
  }

  const cookieStore = await cookies();
  const client = createServerClientSSR(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return cookieStore.getAll(); },
        setAll(list: { name: string; value: string; options?: Record<string, unknown> }[]) {
          try {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            list.forEach(({ name, value, options }) => cookieStore.set(name, value, options as any));
          } catch {}
        },
      },
    }
  );
  const { data: { user } } = await client.auth.getUser();
  return user?.id ?? null;
}

function serviceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 20 });
  if (!success) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const userId = await resolveUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // --- Parse body ---
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // --- Pro+ tier check ---
  const supabase = serviceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: profile } = await (supabase.from("users") as any)
    .select("subscription_tier")
    .eq("id", userId)
    .single();

  const tier = profile?.subscription_tier ?? "free";
  if (!PRO_TIERS.includes(tier as (typeof PRO_TIERS)[number])) {
    return NextResponse.json(
      { error: "Pro subscription required to publish templates" },
      { status: 403 }
    );
  }

  // --- Validate template_text ---
  const textResult = validateTemplateText(body.template_text, "template_text", MAX_TEMPLATE_TEXT, true);
  if (!textResult.ok) {
    return NextResponse.json({ error: textResult.error }, { status: 400 });
  }

  // --- Validate description (optional) ---
  const descResult = validateTemplateText(body.description, "description", MAX_DESCRIPTION, false);
  if (!descResult.ok) {
    return NextResponse.json({ error: descResult.error }, { status: 400 });
  }

  // --- Validate example_output (optional) ---
  const exResult = validateTemplateText(body.example_output, "example_output", MAX_EXAMPLE_OUTPUT, false);
  if (!exResult.ok) {
    return NextResponse.json({ error: exResult.error }, { status: 400 });
  }

  // --- Validate tags ---
  const rawTags = body.tags;
  let tags: string[] = [];
  if (rawTags !== undefined && rawTags !== null) {
    if (!Array.isArray(rawTags)) {
      return NextResponse.json({ error: "tags must be an array" }, { status: 400 });
    }
    if (rawTags.length > MAX_TAGS) {
      return NextResponse.json({ error: `tags must have at most ${MAX_TAGS} items` }, { status: 400 });
    }
    for (const t of rawTags) {
      if (typeof t !== "string") {
        return NextResponse.json({ error: "each tag must be a string" }, { status: 400 });
      }
      if (t.length > MAX_TAG_LENGTH) {
        return NextResponse.json({ error: `each tag must be at most ${MAX_TAG_LENGTH} characters` }, { status: 400 });
      }
    }
    tags = rawTags as string[];
  }

  // --- author_profile_id defaults to authenticated user ---
  const authorProfileId =
    typeof body.author_profile_id === "string" && body.author_profile_id.trim()
      ? body.author_profile_id.trim()
      : userId;

  // --- Score the template_text to get initial avg_aes ---
  const score = scorePrompt(textResult.value, {});
  const avgAes = score.overall;

  // Compute initial dimension scores for the metadata
  const dims = score.dimensions as Record<DimensionKey, { score: number }>;

  try {
    // 1. Insert into prompt_templates
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: tpl, error: tplError } = await (supabase.from("prompt_templates") as any)
      .insert({
        user_id: userId,
        name: textResult.value.slice(0, 200).split("\n")[0] || "Marketplace Template",
        title: textResult.value.slice(0, 200).split("\n")[0] || "Marketplace Template",
        category: "general",
        raw_prompt: textResult.value,
        template_text: textResult.value,
        dimension_weights: {},
        tags,
        is_public: true,
        usage_count: 0,
        times_used: 0,
        avg_aes: avgAes,
      })
      .select("id")
      .single();

    if (tplError || !tpl) {
      console.error("publish: insert prompt_templates error", tplError);
      return NextResponse.json({ error: "Failed to create template" }, { status: 500 });
    }

    const templateId: string = tpl.id;

    // 2. Insert marketplace metadata
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: metaError } = await (supabase.from("template_marketplace_metadata") as any)
      .insert({
        template_id: templateId,
        description: descResult.value || null,
        example_output: exResult.value || null,
        author_profile_id: authorProfileId,
        community_rating: 0,
        rating_count: 0,
        use_count: 0,
        avg_score_when_used: 0,
        avg_specificity: dims.specificity?.score ?? 0,
        avg_context_engineering: dims.contextEngineering?.score ?? 0,
        avg_task_decomposition: dims.taskDecomposition?.score ?? 0,
        avg_iteration_quality: dims.iterationQuality?.score ?? 0,
        avg_token_efficiency: dims.tokenEfficiency?.score ?? 0,
        avg_output_specification: dims.outputSpecification?.score ?? 0,
      });

    if (metaError) {
      console.error("publish: insert template_marketplace_metadata error", metaError);
      // Rollback: delete the prompt_template we just created
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from("prompt_templates") as any).delete().eq("id", templateId);
      return NextResponse.json({ error: "Failed to publish template" }, { status: 500 });
    }

    return NextResponse.json(
      { template_id: templateId, community_rating: 0, use_count: 0 },
      { status: 201 }
    );
  } catch (err) {
    console.error("publish: unexpected error", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
