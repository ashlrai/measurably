/**
 * POST /api/gamification/skill-roadmap
 *
 * Generates a personalized 30-60-90 day skill progression roadmap for a user,
 * optimized for their weak dimensions using a Markov-chain state model and
 * multi-objective optimization.
 *
 * Body (JSON):
 *   userId           — UUID of the user (required)
 *   dimensionScores  — Record<SkillDimension, number> of current scores (required)
 *   promptFrequency  — "low" | "medium" | "high" (required)
 *   focusDimensions  — optional array of dimensions to restrict focus to
 *
 * Returns:
 *   SkillRoadmapResponse — ranked roadmaps, weak dimensions, checkpoints, coaching cues
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { SKILL_DIMENSIONS, type SkillDimension } from "@/lib/gamification/skill-progression";
import {
  generateSkillRoadmap,
  type SkillRoadmapRequest,
  type PromptFrequency,
} from "@/lib/gamification/skill-roadmap";

const VALID_FREQUENCIES: PromptFrequency[] = ["low", "medium", "high"];

export async function POST(request: NextRequest) {
  const { success } = await rateLimitDb(request, { window: 60, max: 20 });
  if (!success) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  try {
    // --- Auth ---
    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json(
        { error: "Missing or invalid Authorization header" },
        { status: 401 }
      );
    }
    const accessToken = authHeader.slice(7);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const supabase = createClient<any>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
    );

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(accessToken);
    if (authError || !user) {
      return NextResponse.json({ error: "Invalid or expired token" }, { status: 401 });
    }

    // --- Parse body ---
    let body: Record<string, unknown> = {};
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const userId = (body.userId as string) ?? null;
    if (!userId) {
      return NextResponse.json({ error: "userId is required" }, { status: 400 });
    }

    if (userId !== user.id) {
      return NextResponse.json(
        { error: "Forbidden: cannot generate roadmap for another user" },
        { status: 403 }
      );
    }

    // Validate dimensionScores
    const rawScores = body.dimensionScores as Record<string, unknown> | undefined;
    if (!rawScores || typeof rawScores !== "object") {
      return NextResponse.json({ error: "dimensionScores is required" }, { status: 400 });
    }

    const dimensionScores = {} as Record<SkillDimension, number>;
    for (const dim of SKILL_DIMENSIONS) {
      const val = rawScores[dim];
      if (val !== undefined && val !== null) {
        const num = Number(val);
        if (isNaN(num) || num < 0 || num > 100) {
          return NextResponse.json(
            { error: `dimensionScores.${dim} must be a number 0–100` },
            { status: 400 }
          );
        }
        dimensionScores[dim] = num;
      } else {
        dimensionScores[dim] = 0;
      }
    }

    // Validate promptFrequency
    const promptFrequency = body.promptFrequency as string | undefined;
    if (!promptFrequency || !VALID_FREQUENCIES.includes(promptFrequency as PromptFrequency)) {
      return NextResponse.json(
        { error: `promptFrequency must be one of: ${VALID_FREQUENCIES.join(", ")}` },
        { status: 400 }
      );
    }

    // Optional focusDimensions
    let focusDimensions: SkillDimension[] | undefined;
    if (Array.isArray(body.focusDimensions)) {
      const filtered = (body.focusDimensions as unknown[]).filter(
        (d): d is SkillDimension =>
          typeof d === "string" && (SKILL_DIMENSIONS as readonly string[]).includes(d)
      );
      if (filtered.length > 0) {
        focusDimensions = filtered;
      }
    }

    const roadmapRequest: SkillRoadmapRequest = {
      userId,
      dimensionScores,
      promptFrequency: promptFrequency as PromptFrequency,
      focusDimensions,
    };

    const result = generateSkillRoadmap(roadmapRequest);

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    console.error("[POST /api/gamification/skill-roadmap] error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
