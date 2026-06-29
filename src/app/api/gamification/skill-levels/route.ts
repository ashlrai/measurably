/**
 * POST /api/gamification/skill-levels
 *
 * Returns the current skill level state for a user across one or all dimensions.
 * Reads from the progression_achievements table for persisted level history,
 * and from daily_metrics for current dimension scores.
 *
 * Body (JSON):
 *   userId    — UUID of the user (required)
 *   dimension — optional; if omitted, returns all 6 dimensions
 *
 * Returns:
 *   states    — array of UserSkillState for requested dimension(s)
 *   levelUps  — any newly detected level-ups (compared to persisted state)
 *   meta      — { userId, computedAt, dimensionsReturned }
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimitDb } from "@/lib/rate-limit-db";
import {
  computeSkillState,
  computeAllSkillStates,
  detectLevelUps,
  SKILL_DIMENSIONS,
  type SkillDimension,
  type UserSkillState,
  type LevelUpEvent,
} from "@/lib/gamification/skill-progression";

// ---------------------------------------------------------------------------
// Type for the progression_achievements row
// ---------------------------------------------------------------------------

interface ProgressionAchievementRow {
  id: string;
  user_id: string;
  dimension: SkillDimension;
  level: number;
  score_at_unlock: number;
  badge_name: string;
  badge_icon: string;
  badge_rarity: string;
  unlocked_at: string;
}

// ---------------------------------------------------------------------------
// POST handler
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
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

    // --- Parse body ---
    let body: Record<string, unknown> = {};
    try {
      body = await request.json();
    } catch {
      /* empty body is fine */
    }

    const userId = (body.userId as string) ?? null;
    if (!userId) {
      return NextResponse.json({ error: "userId is required" }, { status: 400 });
    }

    // Users can only query their own data unless they are service role
    if (userId !== user.id) {
      return NextResponse.json({ error: "Forbidden: cannot query another user's skill levels" }, { status: 403 });
    }

    const rawDimension = body.dimension as string | undefined;
    const dimensionFilter: SkillDimension | null =
      rawDimension && (SKILL_DIMENSIONS as readonly string[]).includes(rawDimension)
        ? (rawDimension as SkillDimension)
        : null;

    // --- Fetch current dimension scores from daily_metrics ---
    // Use the most recent entry per dimension (rolling average approach)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: metricsRows, error: metricsErr } = await (supabase.from("daily_metrics") as any)
      .select(
        "specificity_score, context_engineering_score, task_decomposition_score, iteration_quality_score, token_efficiency_score, output_specification_score"
      )
      .eq("user_id", userId)
      .order("date", { ascending: false })
      .limit(30);

    if (metricsErr) throw metricsErr;

    // Compute rolling average across recent days for each dimension
    const rows = (metricsRows ?? []) as Array<{
      specificity_score: number | null;
      context_engineering_score: number | null;
      task_decomposition_score: number | null;
      iteration_quality_score: number | null;
      token_efficiency_score: number | null;
      output_specification_score: number | null;
    }>;

    const dimScores: Record<SkillDimension, number> = {
      specificity: 0,
      contextEngineering: 0,
      taskDecomposition: 0,
      iterationQuality: 0,
      tokenEfficiency: 0,
      outputSpecification: 0,
    };

    if (rows.length > 0) {
      const counts: Record<SkillDimension, number> = {
        specificity: 0,
        contextEngineering: 0,
        taskDecomposition: 0,
        iterationQuality: 0,
        tokenEfficiency: 0,
        outputSpecification: 0,
      };
      for (const row of rows) {
        const pairs: [SkillDimension, number | null][] = [
          ["specificity", row.specificity_score],
          ["contextEngineering", row.context_engineering_score],
          ["taskDecomposition", row.task_decomposition_score],
          ["iterationQuality", row.iteration_quality_score],
          ["tokenEfficiency", row.token_efficiency_score],
          ["outputSpecification", row.output_specification_score],
        ];
        for (const [dim, val] of pairs) {
          if (val !== null && val !== undefined) {
            dimScores[dim] += val;
            counts[dim]++;
          }
        }
      }
      for (const dim of SKILL_DIMENSIONS) {
        if (counts[dim] > 0) {
          dimScores[dim] = Math.round((dimScores[dim] / counts[dim]) * 10) / 10;
        }
      }
    }

    // --- Fetch persisted progression achievements ---
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: paRows } = await (supabase.from("progression_achievements") as any)
      .select("id, user_id, dimension, level, score_at_unlock, badge_name, badge_icon, badge_rarity, unlocked_at")
      .eq("user_id", userId)
      .order("unlocked_at", { ascending: false });

    const persistedRows = (paRows ?? []) as ProgressionAchievementRow[];

    // Build a map of dimension → highest persisted level
    const persistedLevelMap = new Map<SkillDimension, number>();
    for (const row of persistedRows) {
      const current = persistedLevelMap.get(row.dimension) ?? 0;
      if (row.level > current) {
        persistedLevelMap.set(row.dimension, row.level);
      }
    }

    // Build previous scores from persisted levels (we use level thresholds as proxy)
    // This lets detectLevelUps compare persisted state vs current computed state
    const LEVEL_TO_MIN_SCORE: Record<number, number> = { 1: 0, 2: 30, 3: 51, 4: 66, 5: 76 };
    const previousScores: Record<SkillDimension, number> = {} as Record<SkillDimension, number>;
    for (const dim of SKILL_DIMENSIONS) {
      const persistedLevel = persistedLevelMap.get(dim) ?? 1;
      previousScores[dim] = LEVEL_TO_MIN_SCORE[persistedLevel] ?? 0;
    }

    // --- Compute current states ---
    const computedAt = new Date().toISOString();
    let states: UserSkillState[];
    let levelUps: LevelUpEvent[];

    if (dimensionFilter) {
      states = [computeSkillState(dimensionFilter, dimScores[dimensionFilter])];
      const prevForDim = { ...previousScores };
      levelUps = detectLevelUps(userId, prevForDim, dimScores, computedAt).filter(
        (e) => e.dimension === dimensionFilter
      );
    } else {
      const allStates = computeAllSkillStates(dimScores);
      states = SKILL_DIMENSIONS.map((d) => allStates[d]);
      levelUps = detectLevelUps(userId, previousScores, dimScores, computedAt);
    }

    // --- Persist newly detected level-ups (best-effort) ---
    if (levelUps.length > 0) {
      try {
        const insertRows = levelUps.map((ev) => ({
          user_id: userId,
          dimension: ev.dimension,
          level: ev.newLevel,
          score_at_unlock: dimScores[ev.dimension],
          badge_name: ev.badge.name,
          badge_icon: ev.badge.icon,
          badge_rarity: ev.badge.rarity,
          unlocked_at: ev.occurredAt,
        }));
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (supabase.from("progression_achievements") as any).insert(insertRows);
      } catch {
        /* non-fatal — table may not exist in all environments yet */
      }
    }

    return NextResponse.json({
      states,
      levelUps,
      meta: {
        userId,
        computedAt,
        dimensionsReturned: states.map((s) => s.dimension),
        periodDaysAnalyzed: rows.length,
      },
    });
  } catch (err) {
    console.error("[POST /api/gamification/skill-levels] error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
