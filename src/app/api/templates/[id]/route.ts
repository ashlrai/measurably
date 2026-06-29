import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { scorePrompt } from "@/lib/scoring/engine";
import { rateLimitDb } from "@/lib/rate-limit-db";
import {
  VALID_CATEGORIES,
  VALID_DIMENSIONS,
  autoGenerateTags,
} from "../route";
import type { DimensionKey } from "@/lib/scoring/types";

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function serviceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

async function resolveUserId(request: NextRequest): Promise<string | null> {
  const authHeader = request.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice(7);
    const supabaseAuth = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { global: { headers: { Authorization: `Bearer ${token}` } } }
    );
    const {
      data: { user },
      error,
    } = await supabaseAuth.auth.getUser(token);
    return error || !user ? null : user.id;
  }

  const cookieStore = await cookies();
  const supabaseCookie = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(
          cookiesToSet: {
            name: string;
            value: string;
            options?: Record<string, unknown>;
          }[]
        ) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              cookieStore.set(name, value, options as any)
            );
          } catch {}
        },
      },
    }
  );
  const {
    data: { user },
  } = await supabaseCookie.auth.getUser();
  return user?.id ?? null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeRow(row: any) {
  return {
    id: row.id,
    user_id: row.user_id,
    name: row.name ?? row.title ?? null,
    category: row.category,
    raw_prompt: row.raw_prompt ?? row.template_text ?? null,
    dimension_weights: row.dimension_weights ?? {},
    tags: row.tags ?? [],
    is_public: row.is_public ?? true,
    usage_count: row.usage_count ?? row.times_used ?? 0,
    avg_aes: row.avg_aes ?? 0,
    created_at: row.created_at,
  };
}

// ---------------------------------------------------------------------------
// GET /api/templates/[id] — fetch single template detail
// ---------------------------------------------------------------------------

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { success } = await rateLimitDb(request, { window: 60, max: 100 });
  if (!success)
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    const { id } = await params;
    if (!id || typeof id !== "string") {
      return NextResponse.json({ error: "Missing template ID" }, { status: 400 });
    }

    const supabase = serviceClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: template, error } = await (supabase.from("prompt_templates") as any)
      .select(
        "id, user_id, name, title, category, raw_prompt, template_text, dimension_weights, tags, is_public, usage_count, times_used, avg_aes, created_at"
      )
      .eq("id", id)
      .single();

    if (error || !template) {
      return NextResponse.json({ error: "Template not found" }, { status: 404 });
    }

    // Private templates are only accessible to their owner
    const isPublic = template.is_public ?? true;
    if (!isPublic) {
      const userId = await resolveUserId(request);
      if (!userId || userId !== template.user_id) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }

    return NextResponse.json({ template: normalizeRow(template) });
  } catch (err) {
    console.error("Template GET [id] error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// PUT /api/templates/[id] — update a template (owner only)
// ---------------------------------------------------------------------------

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { success } = await rateLimitDb(request, { window: 60, max: 100 });
  if (!success)
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  const userId = await resolveUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id } = await params;
    if (!id) {
      return NextResponse.json({ error: "Missing template ID" }, { status: 400 });
    }

    const supabase = serviceClient();

    // Fetch existing to verify ownership
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: existing, error: fetchError } = await (supabase.from("prompt_templates") as any)
      .select("id, user_id")
      .eq("id", id)
      .single();

    if (fetchError || !existing) {
      return NextResponse.json({ error: "Template not found" }, { status: 404 });
    }

    if (existing.user_id !== userId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    // Build update patch — only update fields that are explicitly provided
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const patch: Record<string, any> = {};

    if (body.name !== undefined) {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) {
        return NextResponse.json({ error: "name must not be empty" }, { status: 400 });
      }
      if (name.length > 200) {
        return NextResponse.json({ error: "name must be at most 200 characters" }, { status: 400 });
      }
      patch.name = name;
      patch.title = name; // keep legacy column in sync
    }

    if (body.category !== undefined) {
      const cat = body.category as string;
      if (!VALID_CATEGORIES.includes(cat as (typeof VALID_CATEGORIES)[number])) {
        return NextResponse.json(
          { error: `category must be one of: ${VALID_CATEGORIES.join(", ")}` },
          { status: 400 }
        );
      }
      patch.category = cat;
    }

    if (body.raw_prompt !== undefined) {
      const rp = typeof body.raw_prompt === "string" ? body.raw_prompt : "";
      if (rp.length > 10_000) {
        return NextResponse.json(
          { error: "raw_prompt must be at most 10,000 characters" },
          { status: 400 }
        );
      }
      if (rp.trim().length === 0) {
        return NextResponse.json({ error: "raw_prompt must not be blank" }, { status: 400 });
      }
      patch.raw_prompt = rp;
      patch.template_text = rp; // keep legacy column in sync
      // Re-score if raw_prompt changed
      const score = scorePrompt(rp);
      patch.avg_aes = score.overall;
      // Regenerate auto-tags and merge with existing
      patch._autoTags = autoGenerateTags(rp); // will be handled below
    }

    if (body.dimension_weights !== undefined) {
      if (typeof body.dimension_weights !== "object" || Array.isArray(body.dimension_weights)) {
        return NextResponse.json({ error: "dimension_weights must be an object" }, { status: 400 });
      }
      const dw = body.dimension_weights as Record<string, unknown>;
      for (const [k, v] of Object.entries(dw)) {
        if (!VALID_DIMENSIONS.includes(k as DimensionKey)) {
          return NextResponse.json({ error: `Unknown dimension key: ${k}` }, { status: 400 });
        }
        if (typeof v !== "number" || v < 0 || v > 1) {
          return NextResponse.json(
            { error: `dimension_weights.${k} must be a number between 0 and 1` },
            { status: 400 }
          );
        }
      }
      patch.dimension_weights = dw;
    }

    if (body.tags !== undefined) {
      if (!Array.isArray(body.tags)) {
        return NextResponse.json({ error: "tags must be an array" }, { status: 400 });
      }
      if (body.tags.length > 10) {
        return NextResponse.json({ error: "tags must have at most 10 items" }, { status: 400 });
      }
      for (const t of body.tags) {
        if (typeof t !== "string" || t.length > 50) {
          return NextResponse.json(
            { error: "each tag must be a string of at most 50 characters" },
            { status: 400 }
          );
        }
      }
      const userTags = body.tags as string[];
      const autoTags = patch._autoTags as string[] | undefined;
      patch.tags = autoTags
        ? [...new Set([...userTags, ...autoTags])].slice(0, 10)
        : userTags;
    } else if (patch._autoTags) {
      // raw_prompt changed but user didn't supply new tags — auto-generate only
      patch.tags = (patch._autoTags as string[]).slice(0, 10);
    }
    delete patch._autoTags;

    if (body.is_public !== undefined) {
      patch.is_public = Boolean(body.is_public);
    }

    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ error: "No valid fields provided for update" }, { status: 400 });
    }

    patch.updated_at = new Date().toISOString();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: updated, error: updateError } = await (supabase.from("prompt_templates") as any)
      .update(patch)
      .eq("id", id)
      .select()
      .single();

    if (updateError) {
      console.error("Template PUT error:", updateError);
      return NextResponse.json({ error: "Failed to update template" }, { status: 500 });
    }

    return NextResponse.json({ success: true, template: normalizeRow(updated) });
  } catch (err) {
    console.error("Template PUT unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// DELETE /api/templates/[id] — remove a template (owner only)
// ---------------------------------------------------------------------------

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { success } = await rateLimitDb(request, { window: 60, max: 100 });
  if (!success)
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  const userId = await resolveUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id } = await params;
    if (!id) {
      return NextResponse.json({ error: "Missing template ID" }, { status: 400 });
    }

    const supabase = serviceClient();

    // Fetch first to verify ownership
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: existing, error: fetchError } = await (supabase.from("prompt_templates") as any)
      .select("id, user_id")
      .eq("id", id)
      .single();

    if (fetchError || !existing) {
      return NextResponse.json({ error: "Template not found" }, { status: 404 });
    }

    if (existing.user_id !== userId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: deleteError } = await (supabase.from("prompt_templates") as any)
      .delete()
      .eq("id", id);

    if (deleteError) {
      console.error("Template DELETE error:", deleteError);
      return NextResponse.json({ error: "Failed to delete template" }, { status: 500 });
    }

    return NextResponse.json({ success: true, id });
  } catch (err) {
    console.error("Template DELETE unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// POST /api/templates/[id] — track use/fork action (legacy + new)
// ---------------------------------------------------------------------------

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { success } = await rateLimitDb(request, { window: 60, max: 100 });
  if (!success)
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json(
        { error: "Missing or invalid Authorization header" },
        { status: 401 }
      );
    }

    const accessToken = authHeader.slice(7);
    const authSupabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
    );
    const {
      data: { user },
      error: authError,
    } = await authSupabase.auth.getUser(accessToken);

    if (authError || !user) {
      return NextResponse.json(
        { error: "Invalid or expired token" },
        { status: 401 }
      );
    }

    const { id } = await params;
    if (!id || typeof id !== "string") {
      return NextResponse.json({ error: "Missing template ID" }, { status: 400 });
    }

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const action = body.action as string;
    if (!action || !["use", "fork"].includes(action)) {
      return NextResponse.json(
        { error: 'Action must be "use" or "fork"' },
        { status: 400 }
      );
    }

    const supabase = serviceClient();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: template, error: fetchError } = await (supabase.from("prompt_templates") as any)
      .select(
        "id, name, title, raw_prompt, template_text, category, dimension_weights, dimension_focus, tags, avg_aes, usage_count, times_used, times_forked"
      )
      .eq("id", id)
      .single();

    if (fetchError || !template) {
      return NextResponse.json({ error: "Template not found" }, { status: 404 });
    }

    // Increment counters
    if (action === "use") {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from("prompt_templates") as any)
        .update({
          usage_count: (template.usage_count ?? 0) + 1,
          times_used: (template.times_used ?? 0) + 1,
        })
        .eq("id", id);
    } else {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from("prompt_templates") as any)
        .update({ times_forked: (template.times_forked ?? 0) + 1 })
        .eq("id", id);
    }

    return NextResponse.json({
      success: true,
      action,
      template: {
        id: template.id,
        name: template.name ?? template.title ?? null,
        raw_prompt: template.raw_prompt ?? template.template_text ?? null,
        category: template.category,
        dimension_weights: template.dimension_weights ?? {},
        avg_aes: template.avg_aes,
      },
    });
  } catch (err) {
    console.error("Template action API error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
