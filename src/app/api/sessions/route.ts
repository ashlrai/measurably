import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { Database } from "@/lib/supabase/types";
import { rateLimit } from "@/lib/rate-limit";

/**
 * POST /api/sessions
 *
 * Creates a new session for the authenticated user.
 * Called by the Chrome extension before syncing interactions.
 *
 * Body: { tool: string }
 * Returns: { sessionId: string }
 */
export async function POST(request: NextRequest) {
  const { success } = rateLimit(request, { window: 60, max: 30 });
  if (!success) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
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

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body" },
        { status: 400 }
      );
    }
    const ALLOWED_TOOLS = [
      "chatgpt", "claude", "gemini", "grok", "deepseek",
      "perplexity", "github-copilot", "microsoft-copilot", "openai-codex", "other",
    ];
    const rawTool = (body.tool as string) ?? "other";
    const tool = ALLOWED_TOOLS.includes(rawTool) ? rawTool : "other";

    // Create a new session
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: session, error: insertError } = await (supabase.from("sessions") as any)
      .insert({
        user_id: user.id,
        tool,
        started_at: new Date().toISOString(),
        prompt_count: 0,
        avg_pes: 0,
      })
      .select("id")
      .single();

    if (insertError) {
      console.error("Session creation error:", insertError);
      return NextResponse.json(
        { error: insertError.message },
        { status: 500 }
      );
    }

    return NextResponse.json({ sessionId: session.id });
  } catch (err) {
    console.error("Sessions API error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Internal server error" },
      { status: 500 }
    );
  }
}
