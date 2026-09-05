import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  assignDivisions,
  computeDivisionBoundaries,
  detectTransitions,
  DIVISION_METADATA,
  type Division,
  type DivisionTransition,
} from "@/lib/leaderboard/divisions";
import { momentumScore } from "@/lib/leaderboard";
import {
  hydrateWeeklyStreakSnapshots,
  isMissingWeeklyStreakColumn,
} from "@/lib/leaderboard/streak-snapshots";

/**
 * GET /api/cron/division-update
 *
 * Called by Vercel Cron daily at 01:00 UTC.
 * Responsibilities:
 *  1. Fetch all leaderboard_weeks entries for the current period
 *  2. Re-compute division assignments
 *  3. Diff against last-known user_division_history rows
 *  4. Insert promotion/demotion records into user_division_history
 *  5. Send promotion/demotion emails to affected users
 *  6. Persist a fresh leaderboard_divisions boundary snapshot
 *
 * Idempotent: running twice in the same day is safe — the "recorded_at" date
 * guard ensures we don't re-emit duplicate history rows.
 */
export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("[division-update] Missing required env vars");
    return NextResponse.json({ error: "config_error" }, { status: 500 });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);
  const now = new Date();
  const todayStr = now.toISOString().split("T")[0];

  try {
    // -----------------------------------------------------------------------
    // 1. Current week boundaries
    // -----------------------------------------------------------------------
    const dayOfWeek = now.getUTCDay();
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(now);
    monday.setUTCDate(now.getUTCDate() + mondayOffset);
    monday.setUTCHours(0, 0, 0, 0);
    const weekStart = monday.toISOString().split("T")[0];

    // -----------------------------------------------------------------------
    // 2. Fetch leaderboard_weeks for current week
    // -----------------------------------------------------------------------
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let { data: weekRows, error: weekErr } = await (supabase.from("leaderboard_weeks") as any)
      .select("user_id, handle, avg_aes, prompt_count, weighted_score, period_end, current_streak_days")
      .eq("period_start", weekStart);

    if (weekErr && isMissingWeeklyStreakColumn(weekErr)) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const fallback = await (supabase.from("leaderboard_weeks") as any)
        .select("user_id, handle, avg_aes, prompt_count, weighted_score, period_end")
        .eq("period_start", weekStart);
      if (fallback.error) throw fallback.error;
      weekRows = await hydrateWeeklyStreakSnapshots(
        supabase,
        (fallback.data ?? []) as Array<{
          user_id: string;
          period_end: string | null;
        }>
      );
      weekErr = null;
    }

    if (weekErr) throw weekErr;

    const rows = (weekRows ?? []) as Array<{
      user_id: string;
      handle: string | null;
      avg_aes: number;
      prompt_count: number;
      weighted_score: number;
      period_end: string | null;
      current_streak_days: number;
    }>;

    if (rows.length === 0) {
      return NextResponse.json({
        success: true,
        message: "No leaderboard data for current week",
        week_start: weekStart,
        transitions: 0,
        emails_sent: 0,
      });
    }

    // -----------------------------------------------------------------------
    // 3. Enrich with momentum scores
    // -----------------------------------------------------------------------
    const enriched = rows.map((row) => ({
      user_id: row.user_id,
      handle: row.handle ?? "Anonymous",
      raw_score: Math.round((row.weighted_score ?? 0) * 1000) / 1000,
      avg_aes: row.avg_aes ?? 0,
      prompt_count: row.prompt_count ?? 0,
      momentum_score: momentumScore(
        row.avg_aes ?? 0,
        row.prompt_count ?? 0,
        row.period_end,
        row.current_streak_days ?? 0
      ),
    }));

    // -----------------------------------------------------------------------
    // 4. Assign divisions
    // -----------------------------------------------------------------------
    const currentEntries = assignDivisions(enriched);

    // -----------------------------------------------------------------------
    // 5. Fetch previous division assignments from user_division_history
    // -----------------------------------------------------------------------
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: histRows } = await (supabase.from("user_division_history") as any)
      .select("user_id, division, recorded_at")
      .in("user_id", enriched.map((e) => e.user_id))
      .order("recorded_at", { ascending: false });

    // Build a map of userId → most recent division (one per user)
    const previousDivisionMap = new Map<string, Division>();
    const seen = new Set<string>();
    for (const r of (histRows ?? []) as { user_id: string; division: Division; recorded_at: string }[]) {
      if (!seen.has(r.user_id)) {
        previousDivisionMap.set(r.user_id, r.division);
        seen.add(r.user_id);
      }
    }

    // -----------------------------------------------------------------------
    // 6. Detect transitions
    // -----------------------------------------------------------------------
    const transitions = detectTransitions(previousDivisionMap, currentEntries);
    const promotions = transitions.filter((t) => t.type === "promotion");
    const demotions = transitions.filter((t) => t.type === "demotion");

    // -----------------------------------------------------------------------
    // 7. Guard: skip re-processing users already logged today (idempotence)
    // -----------------------------------------------------------------------
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: todayLogs } = await (supabase.from("user_division_history") as any)
      .select("user_id")
      .gte("recorded_at", `${todayStr}T00:00:00.000Z`);

    const alreadyLoggedToday = new Set(
      (todayLogs ?? []).map((r: { user_id: string }) => r.user_id)
    );

    const newTransitions = transitions.filter((t) => !alreadyLoggedToday.has(t.user_id));

    // -----------------------------------------------------------------------
    // 8. Insert history rows for ALL users (their current division) + mark
    //    promotion_at / demoted_at for changed users
    // -----------------------------------------------------------------------
    const historyInserts = currentEntries
      .filter((e) => !alreadyLoggedToday.has(e.user_id))
      .map((e) => {
        const transition = newTransitions.find((t) => t.user_id === e.user_id);
        return {
          user_id: e.user_id,
          division: e.division,
          promoted_at: transition?.type === "promotion" ? now.toISOString() : null,
          demoted_at: transition?.type === "demotion" ? now.toISOString() : null,
          reason: transition?.reason ?? "Daily refresh",
          season_id: null, // filled in by aggregate-leaderboard cron if season exists
          recorded_at: now.toISOString(),
        };
      });

    if (historyInserts.length > 0) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: insertErr } = await (supabase.from("user_division_history") as any)
        .insert(historyInserts);
      if (insertErr) throw insertErr;
    }

    // -----------------------------------------------------------------------
    // 9. Persist fresh boundary snapshot to leaderboard_divisions
    // -----------------------------------------------------------------------
    const scores = enriched.map((e) => e.raw_score);
    const boundaries = computeDivisionBoundaries(scores);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from("leaderboard_divisions") as any)
      .insert({
        season_id: null,
        computed_at: now.toISOString(),
        total_users: rows.length,
        boundaries,
      });

    // -----------------------------------------------------------------------
    // 10. Send promotion / demotion emails (best-effort — don't fail the cron)
    // -----------------------------------------------------------------------
    let emailsSent = 0;
    const emailErrors: string[] = [];

    const emailTargets = newTransitions.filter(
      (t): t is DivisionTransition & { type: "promotion" | "demotion" } =>
        t.type === "promotion" || t.type === "demotion"
    );

    for (const transition of emailTargets) {
      try {
        emailsSent += await sendDivisionEmail(supabase, transition);
      } catch (emailErr) {
        emailErrors.push(`${transition.user_id}: ${String(emailErr)}`);
      }
    }

    // -----------------------------------------------------------------------
    // 11. Summary response
    // -----------------------------------------------------------------------
    return NextResponse.json({
      success: true,
      week_start: weekStart,
      users_processed: rows.length,
      transitions: newTransitions.length,
      promotions: promotions.filter((t) => !alreadyLoggedToday.has(t.user_id)).length,
      demotions: demotions.filter((t) => !alreadyLoggedToday.has(t.user_id)).length,
      emails_sent: emailsSent,
      email_errors: emailErrors.length > 0 ? emailErrors : undefined,
      boundaries_snapshot: boundaries,
    });
  } catch (err) {
    console.error("[division-update] error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// Email helper
// ---------------------------------------------------------------------------

/**
 * Send a promotion or demotion email to the affected user.
 * Uses the SendGrid integration in src/lib/email/sendgrid.ts.
 * Returns 1 if sent, 0 otherwise (e.g. user has no email, or API not configured).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function sendDivisionEmail(supabase: ReturnType<typeof createClient<any>>, transition: DivisionTransition): Promise<number> {
  const apiKey = process.env.SENDGRID_API_KEY;
  if (!apiKey) return 0;

  // Fetch user email
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: userData } = await (supabase.from("users") as any)
    .select("email, display_name")
    .eq("id", transition.user_id)
    .maybeSingle();

  const user = userData as { email: string | null; display_name: string | null } | null;
  if (!user?.email) return 0;

  const divMeta = DIVISION_METADATA[transition.new_division];
  const isPromotion = transition.type === "promotion";
  const subject = isPromotion
    ? `${divMeta.badge} You've been promoted to ${divMeta.label}!`
    : `Division update: You've moved to ${divMeta.label}`;

  const fromEmail = process.env.SENDGRID_FROM_EMAIL ?? "support@measurably.ai";
  const userName = user.display_name ?? user.email.split("@")[0];

  const htmlBody = isPromotion
    ? buildPromotionEmail(userName, transition.new_division, transition.previous_division)
    : buildDemotionEmail(userName, transition.new_division, transition.previous_division);

  const response = await fetch("https://api.sendgrid.com/v3/mail/send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      personalizations: [{ to: [{ email: user.email }] }],
      from: { email: fromEmail },
      subject,
      content: [{ type: "text/html", value: htmlBody }],
    }),
  });

  return response.ok ? 1 : 0;
}

function buildPromotionEmail(userName: string, newDiv: Division, prevDiv: Division | null): string {
  const meta = DIVISION_METADATA[newDiv];
  const prevLabel = prevDiv ? DIVISION_METADATA[prevDiv].label : "unranked";
  return `
    <div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:32px">
      <h1 style="font-size:28px;color:#1a1a1a">
        ${meta.badge} Promoted to ${meta.label}!
      </h1>
      <p style="color:#555;font-size:16px">
        Hi ${userName},
      </p>
      <p style="color:#555;font-size:16px">
        Your prompt engineering skills have crossed into the
        <strong>${meta.label}</strong> division — up from <strong>${prevLabel}</strong>.
      </p>
      <p style="color:#555;font-size:16px">
        Keep improving your prompts to climb even higher. You're now competing with
        the best in the ${meta.label} bracket.
      </p>
      <a href="https://measurably.ai/leaderboard?division=${newDiv}"
         style="display:inline-block;margin-top:16px;padding:12px 24px;background:#6366f1;color:#fff;border-radius:8px;text-decoration:none">
        View your ${meta.label} leaderboard
      </a>
    </div>
  `;
}

function buildDemotionEmail(userName: string, newDiv: Division, prevDiv: Division | null): string {
  const meta = DIVISION_METADATA[newDiv];
  const prevLabel = prevDiv ? DIVISION_METADATA[prevDiv].label : "your previous division";
  return `
    <div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:32px">
      <h1 style="font-size:28px;color:#1a1a1a">
        ${meta.badge} Division update: ${meta.label}
      </h1>
      <p style="color:#555;font-size:16px">
        Hi ${userName},
      </p>
      <p style="color:#555;font-size:16px">
        Your ranking has moved from <strong>${prevLabel}</strong> to
        <strong>${meta.label}</strong> this week.
      </p>
      <p style="color:#555;font-size:16px">
        Don't worry — keep scoring more prompts to work your way back up!
        You can see exactly where you stand in your division leaderboard.
      </p>
      <a href="https://measurably.ai/leaderboard?division=${newDiv}"
         style="display:inline-block;margin-top:16px;padding:12px 24px;background:#6366f1;color:#fff;border-radius:8px;text-decoration:none">
        View your ${meta.label} leaderboard
      </a>
    </div>
  `;
}
