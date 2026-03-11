import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";

/**
 * POST /api/templates/[id]
 *
 * Fork or use a template. Increments times_used or times_forked on the template
 * and returns the template text.
 *
 * Body: { action: "use" | "fork" }
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { success } = await rateLimitDb(request, { window: 60, max: 60 });
  if (!success)
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    // ---------- Auth (Bearer token) ----------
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
      return NextResponse.json(
        { error: "Missing template ID" },
        { status: 400 }
      );
    }

    // Parse body
    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body" },
        { status: 400 }
      );
    }

    const action = body.action as string;
    if (!action || !["use", "fork"].includes(action)) {
      return NextResponse.json(
        { error: 'Action must be "use" or "fork"' },
        { status: 400 }
      );
    }

    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );

    // Fetch the template
    const { data: template, error: fetchError } = await (
      supabase.from("prompt_templates") as any
    )
      .select(
        "id, title, description, template_text, category, dimension_focus, tags, avg_aes, times_used, times_forked"
      )
      .eq("id", id)
      .single();

    if (fetchError || !template) {
      return NextResponse.json(
        { error: "Template not found" },
        { status: 404 }
      );
    }

    // Increment the appropriate counter
    const column =
      action === "use" ? "times_used" : "times_forked";
    const currentValue =
      action === "use" ? template.times_used : template.times_forked;

    await (supabase.from("prompt_templates") as any)
      .update({ [column]: (currentValue ?? 0) + 1 })
      .eq("id", id);

    return NextResponse.json({
      success: true,
      action,
      template: {
        id: template.id,
        title: template.title,
        template_text: template.template_text,
        category: template.category,
        dimension_focus: template.dimension_focus,
        avg_aes: template.avg_aes,
      },
    });
  } catch (err) {
    console.error("Template action API error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
