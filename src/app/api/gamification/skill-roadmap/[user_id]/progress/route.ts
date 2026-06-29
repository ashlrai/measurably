/**
 * GET /api/gamification/skill-roadmap/{user_id}/progress
 *
 * Tracks adherence to a previously generated roadmap and auto-adjusts the plan
 * if the user has deviated significantly from projections.
 *
 * Query params:
 *   roadmapId       — the roadmap ID to check progress against (required)
 *   checkpointDay   — 15 | 30 | 60 | 90 (required)
 *   promptFrequency — "low" | "medium" | "high" (required, for any re-generation)
 *
 * Body (JSON) or query params:
 *   observedScores  — Record<SkillDimension, number> of current actual scores
 *
 * Returns:
 *   RoadmapProgressResponse
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { SKILL_DIMENSIONS, type SkillDimension } from "@/lib/gamification/skill-progression";
import {
  generateSkillRoadmap,
  computeRoadmapProgress,
  computeAdherenceRate,
  isOnTrack,
  autoAdjustRoadmap,
  type PromptFrequency,
  type SkillRoadmap,
} from "@/lib/gamification/skill-roadmap";

const VALID_FREQUENCIES: PromptFrequency[] = ["low", "medium", "high"];
const VALID_CHECKPOINT_DAYS = [15, 30, 60, 90] as const;

interface RouteContext {
  params: Promise<{ user_id: string }>;
}

export async function GET(request: NextRequest, context: RouteContext) {
  const { success } = await rateLimitDb(request, { window: 60, max: 30 });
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

    const { user_id } = await context.params;

    if (user_id !== user.id) {
      return NextResponse.json(
        { error: "Forbidden: cannot view another user's roadmap progress" },
        { status: 403 }
      );
    }

    // --- Parse query params ---
    const { searchParams } = new URL(request.url);
    const roadmapId = searchParams.get("roadmapId");
    const checkpointDayStr = searchParams.get("checkpointDay");
    const promptFrequencyStr = searchParams.get("promptFrequency");

    if (!roadmapId) {
      return NextResponse.json({ error: "roadmapId query param is required" }, { status: 400 });
    }

    const checkpointDay = Number(checkpointDayStr);
    if (!VALID_CHECKPOINT_DAYS.includes(checkpointDay as typeof VALID_CHECKPOINT_DAYS[number])) {
      return NextResponse.json(
        { error: `checkpointDay must be one of: ${VALID_CHECKPOINT_DAYS.join(", ")}` },
        { status: 400 }
      );
    }

    const promptFrequency = promptFrequencyStr as PromptFrequency;
    if (!VALID_FREQUENCIES.includes(promptFrequency)) {
      return NextResponse.json(
        { error: `promptFrequency must be one of: ${VALID_FREQUENCIES.join(", ")}` },
        { status: 400 }
      );
    }

    // --- Parse observed scores from body ---
    let body: Record<string, unknown> = {};
    try {
      body = await request.json();
    } catch {
      /* ok — scores may come from DB */
    }

    let observedScores: Record<SkillDimension, number>;

    if (body.observedScores && typeof body.observedScores === "object") {
      const raw = body.observedScores as Record<string, unknown>;
      observedScores = {} as Record<SkillDimension, number>;
      for (const dim of SKILL_DIMENSIONS) {
        const val = raw[dim];
        observedScores[dim] = val !== undefined ? Math.max(0, Math.min(100, Number(val))) : 0;
      }
    } else {
      // Fall back to fetching from daily_metrics
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: metricsRows } = await (supabase.from("daily_metrics") as any)
        .select(
          "specificity_score, context_engineering_score, task_decomposition_score, iteration_quality_score, token_efficiency_score, output_specification_score"
        )
        .eq("user_id", user_id)
        .order("date", { ascending: false })
        .limit(30);

      const rows = (metricsRows ?? []) as Array<Record<string, number | null>>;
      observedScores = {
        specificity: 0,
        contextEngineering: 0,
        taskDecomposition: 0,
        iterationQuality: 0,
        tokenEfficiency: 0,
        outputSpecification: 0,
      };

      if (rows.length > 0) {
        const sums: Record<SkillDimension, number> = { ...observedScores };
        const counts: Record<SkillDimension, number> = { ...observedScores };
        const colMap: [SkillDimension, string][] = [
          ["specificity", "specificity_score"],
          ["contextEngineering", "context_engineering_score"],
          ["taskDecomposition", "task_decomposition_score"],
          ["iterationQuality", "iteration_quality_score"],
          ["tokenEfficiency", "token_efficiency_score"],
          ["outputSpecification", "output_specification_score"],
        ];
        for (const row of rows) {
          for (const [dim, col] of colMap) {
            const val = row[col];
            if (val !== null && val !== undefined) {
              sums[dim] += val;
              counts[dim]++;
            }
          }
        }
        for (const dim of SKILL_DIMENSIONS) {
          if (counts[dim] > 0) {
            observedScores[dim] = Math.round((sums[dim] / counts[dim]) * 10) / 10;
          }
        }
      }
    }

    // --- Reconstruct the roadmap from current observed scores ---
    // In production this would be stored/fetched from DB; here we regenerate
    // deterministically from the user's scores and frequency.
    const roadmapResult = generateSkillRoadmap({
      userId: user_id,
      dimensionScores: observedScores,
      promptFrequency,
    });

    // Find the matching roadmap by ID prefix pattern
    let matchedRoadmap: SkillRoadmap | undefined = roadmapResult.roadmaps.find(
      (r) => r.id === roadmapId || roadmapId.startsWith(r.id.split("-").slice(0, -1).join("-"))
    );
    if (!matchedRoadmap) {
      matchedRoadmap = roadmapResult.roadmaps[0];
    }

    const progressRecord = computeRoadmapProgress(
      user_id,
      roadmapId,
      checkpointDay,
      observedScores,
      matchedRoadmap,
      promptFrequency
    );

    const onTrack = isOnTrack(progressRecord.adherenceRate);

    let adjustedRoadmap: SkillRoadmap | undefined;
    if (!onTrack) {
      const checkpoint = matchedRoadmap.checkpoints.find((c) => c.day === checkpointDay);
      if (checkpoint) {
        const { roadmap } = autoAdjustRoadmap(
          matchedRoadmap,
          observedScores,
          checkpoint.projectedScores,
          promptFrequency
        );
        adjustedRoadmap = roadmap;
      }
    }

    const adherenceRate = computeAdherenceRate(
      observedScores,
      matchedRoadmap.checkpoints.find((c) => c.day === checkpointDay)?.projectedScores ??
        observedScores
    );

    return NextResponse.json({
      userId: user_id,
      roadmapId,
      progressRecords: [progressRecord],
      currentAdherenceRate: adherenceRate,
      onTrack,
      adjustedRoadmap,
      lastCheckedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error(`[GET /api/gamification/skill-roadmap/{user_id}/progress] error:`, err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
