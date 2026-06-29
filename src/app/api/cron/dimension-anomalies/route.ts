/**
 * GET /api/cron/dimension-anomalies
 *
 * Vercel Cron — nightly at 03:00 UTC (see vercel.json).
 *
 * For every user with enough dimension score history (≥ 10 days):
 *   1. Fetch last 30 days of daily_dimension_scores from DB.
 *   2. Run detectDimensionAnomalies() (z-score + CUSUM).
 *   3. If anomalies found AND user is Pro+ tier → send email notification.
 *   4. Record the run in dimension_anomaly_runs for idempotency.
 *
 * Auth: CRON_SECRET bearer token (same as all other cron routes).
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  detectDimensionAnomalies,
  groupScoresByDimension,
  type DimensionAnomaly,
} from "@/lib/analytics/anomaly-detector";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface UserRecord {
  id: string;
  email: string;
  display_name: string | null;
  subscription_tier: string | null;
}

interface CronUserResult {
  userId: string;
  email: string;
  status: "ok" | "skipped" | "insufficient_data" | "no_alerts" | "error";
  alertCount?: number;
  emailSent?: boolean;
  error?: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

/** ISO date string for N days ago (UTC). */
function daysAgo(n: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

/** True when the user has a Pro or higher subscription. */
function isProPlus(tier: string | null): boolean {
  return tier === "pro" || tier === "team" || tier === "enterprise";
}

/**
 * Send an anomaly alert email to a Pro+ user via SendGrid.
 * Uses the raw fetch pattern (same as sendgrid.ts) to avoid a circular dep.
 */
async function sendAnomalyEmail(
  supabase: ReturnType<typeof getAdminClient>,
  userId: string,
  email: string,
  userName: string,
  alerts: DimensionAnomaly[]
): Promise<boolean> {
  const apiKey = process.env.SENDGRID_API_KEY;
  if (!apiKey) {
    console.warn("[cron/dimension-anomalies] SENDGRID_API_KEY not configured");
    return false;
  }

  const fromEmail = process.env.SENDGRID_FROM_EMAIL || "support@measurably.ai";

  // Build a plain-text summary of the anomalies
  const alertLines = alerts
    .map(
      (a) =>
        `• ${a.dimension} (${a.severity} severity, z=${a.zScore.toFixed(2)}): ${a.hypothesis}`
    )
    .join("\n");

  const subject = `Measurably: ${alerts.length} prompting quality anomal${alerts.length === 1 ? "y" : "ies"} detected`;

  const htmlContent = `
<h2>Prompting Quality Anomalies Detected</h2>
<p>Hi ${userName},</p>
<p>We detected unusual shifts in your dimension scores over the last 3 days compared to your 30-day baseline.</p>
<ul>
${alerts
  .map(
    (a) => `
  <li>
    <strong>${a.dimension}</strong> — <em>${a.severity}</em> (z=${a.zScore.toFixed(2)})<br/>
    ${a.hypothesis.charAt(0).toUpperCase() + a.hypothesis.slice(1)}.<br/>
    Last good average: ${a.lastGoodValue}${a.shiftDate ? ` (shift detected ${a.shiftDate})` : ""}.
  </li>`
  )
  .join("")}
</ul>
<p>Review your recent prompts on your <a href="https://app.measurably.ai/dashboard/analytics">Analytics dashboard</a>.</p>
<p>— The Measurably Team</p>
`.trim();

  // Log email attempt
  await supabase.from("email_logs").insert({
    user_id: userId,
    email_type: "dimension_anomaly_alert",
    to_email: email,
    subject,
    status: "pending",
    metadata: { alert_count: alerts.length },
  });

  try {
    const response = await fetch("https://api.sendgrid.com/v3/mail/send", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email }] }],
        from: { email: fromEmail, name: "Measurably" },
        subject,
        content: [{ type: "text/html", value: htmlContent }],
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      console.error("[cron/dimension-anomalies] SendGrid error:", response.status, err);
      await supabase
        .from("email_logs")
        .update({ status: "failed", metadata: { alert_count: alerts.length, sg_error: err } })
        .eq("user_id", userId)
        .eq("email_type", "dimension_anomaly_alert")
        .order("created_at", { ascending: false })
        .limit(1);
      return false;
    }

    await supabase
      .from("email_logs")
      .update({ status: "sent", sent_at: new Date().toISOString() })
      .eq("user_id", userId)
      .eq("email_type", "dimension_anomaly_alert")
      .order("created_at", { ascending: false })
      .limit(1);

    return true;
  } catch (err) {
    console.error("[cron/dimension-anomalies] Fetch error:", err);
    return false;
  }
}

/**
 * Check whether we already ran anomaly detection for this user today
 * (idempotency guard).
 */
async function alreadyRanToday(
  supabase: ReturnType<typeof getAdminClient>,
  userId: string
): Promise<boolean> {
  const today = new Date().toISOString().slice(0, 10);
  const { data } = await supabase
    .from("dimension_anomaly_runs")
    .select("id")
    .eq("user_id", userId)
    .eq("run_date", today)
    .limit(1);
  return (data?.length ?? 0) > 0;
}

async function recordRun(
  supabase: ReturnType<typeof getAdminClient>,
  userId: string,
  alertCount: number
): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  await supabase.from("dimension_anomaly_runs").upsert(
    {
      user_id: userId,
      run_date: today,
      alert_count: alertCount,
      run_at: new Date().toISOString(),
    },
    { onConflict: "user_id,run_date" }
  );
}

// ---------------------------------------------------------------------------
// Per-user processing
// ---------------------------------------------------------------------------

async function processUser(
  supabase: ReturnType<typeof getAdminClient>,
  user: UserRecord
): Promise<CronUserResult> {
  const { id: userId, email, display_name, subscription_tier } = user;
  const userName = display_name ?? email.split("@")[0];

  // Idempotency: skip if already processed today
  const alreadyRan = await alreadyRanToday(supabase, userId);
  if (alreadyRan) {
    return { userId, email, status: "skipped" };
  }

  // Fetch last 30 days of daily dimension scores
  const startDate = daysAgo(30);
  const today = new Date().toISOString().slice(0, 10);

  const { data: rows, error: dbError } = await supabase
    .from("daily_dimension_scores")
    .select("date, dimension, avg_score")
    .eq("user_id", userId)
    .gte("date", startDate)
    .lte("date", today)
    .order("date", { ascending: true });

  if (dbError) {
    console.error(`[cron/dimension-anomalies] DB error for user ${userId}:`, dbError);
    return { userId, email, status: "error", error: dbError.message };
  }

  if (!rows || rows.length === 0) {
    return { userId, email, status: "insufficient_data" };
  }

  const scoresByDimension = groupScoresByDimension(
    rows as Array<{ date: string; dimension: string; avg_score: number }>
  );
  const { alerts } = detectDimensionAnomalies(scoresByDimension);

  // Record the run regardless of whether alerts fired
  await recordRun(supabase, userId, alerts.length);

  if (alerts.length === 0) {
    return { userId, email, status: "no_alerts", alertCount: 0 };
  }

  // Send email only for Pro+ users
  let emailSent = false;
  if (isProPlus(subscription_tier)) {
    emailSent = await sendAnomalyEmail(supabase, userId, email, userName, alerts);
  }

  return {
    userId,
    email,
    status: "ok",
    alertCount: alerts.length,
    emailSent,
  };
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest): Promise<NextResponse> {
  // Auth: require CRON_SECRET
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("[cron/dimension-anomalies] Missing required env vars");
    return NextResponse.json({ error: "config_error" }, { status: 500 });
  }

  const supabase = getAdminClient();

  try {
    // Fetch all users with emails and subscription info
    const { data: users, error: usersError } = await supabase
      .from("users")
      .select("id, email, display_name, subscription_tier")
      .not("email", "is", null);

    if (usersError) {
      console.error("[cron/dimension-anomalies] Failed to fetch users:", usersError);
      return NextResponse.json({ error: "db_error" }, { status: 500 });
    }

    if (!users || users.length === 0) {
      return NextResponse.json({ success: true, processed: 0, results: [] });
    }

    // Process each user sequentially
    const results: CronUserResult[] = [];
    for (const user of users as UserRecord[]) {
      try {
        const result = await processUser(supabase, user);
        results.push(result);
      } catch (err) {
        console.error(`[cron/dimension-anomalies] Error for user ${user.id}:`, err);
        results.push({
          userId: user.id,
          email: user.email,
          status: "error",
          error: String(err),
        });
      }
    }

    const summary = {
      processed: results.length,
      withAlerts: results.filter((r) => r.status === "ok").length,
      noAlerts: results.filter((r) => r.status === "no_alerts").length,
      skipped: results.filter((r) => r.status === "skipped").length,
      insufficientData: results.filter((r) => r.status === "insufficient_data").length,
      errors: results.filter((r) => r.status === "error").length,
      emailsSent: results.filter((r) => r.emailSent === true).length,
    };

    console.log("[cron/dimension-anomalies] Completed:", summary);
    return NextResponse.json({ success: true, ...summary });
  } catch (err) {
    console.error("[cron/dimension-anomalies] Unexpected error:", err);
    return NextResponse.json(
      { error: "Internal error", details: String(err) },
      { status: 500 }
    );
  }
}
