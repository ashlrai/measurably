/**
 * GET /api/cron/weekly-digest
 *
 * Vercel Cron — every Monday at 9:00 AM UTC (see vercel.json).
 *
 * For every opted-in user:
 *   1. Fetch 7-day interactions from the DB.
 *   2. Build DailyMetric arrays (this week + prev week) for the insight generator.
 *   3. Fall back to mock data for new users with < 3 prompts total.
 *   4. Generate WeeklyInsight via insights/generator.ts.
 *   5. Render the HTML email template.
 *   6. Send via SendGrid (sendHtmlEmail).
 *   7. Record email_sent_at on the user row + update delivery status.
 *   8. Skip if an identical digest was sent this week (idempotency).
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { generateWeeklyInsight } from "@/lib/insights/generator";
import { generateWeeklyDigestEmail } from "@/lib/email/weekly-digest-email";
import { sendHtmlEmail } from "@/lib/email/sendgrid";
import type { DailyMetric } from "@/lib/mock-data";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface UserRecord {
  id: string;
  email: string;
  display_name: string | null;
  email_sent_at?: string | null;
}

interface NotificationPrefs {
  user_id: string;
  weekly_digest_email?: boolean;
  email_enabled?: boolean;
}

interface DailyMetricsRow {
  date: string;
  avg_pes: number;
  total_prompts: number;
  total_tokens: number;
}

interface DigestResult {
  userId: string;
  email: string;
  status: "sent" | "skipped" | "error" | "opted_out" | "mock_data";
  error?: string;
}

// ---------------------------------------------------------------------------
// Mock data fallback for new users (< MIN_PROMPTS_THRESHOLD)
// ---------------------------------------------------------------------------

const MIN_PROMPTS_THRESHOLD = 3;

function buildMockDailyMetrics(): { thisWeek: DailyMetric[]; lastWeek: DailyMetric[] } {
  const today = new Date();
  const thisWeek: DailyMetric[] = [];
  const lastWeek: DailyMetric[] = [];

  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const base = 55 + (6 - i) * 1.2;
    const noise = Math.sin(i * 1.3) * 5;
    thisWeek.push({
      date: d.toISOString().split("T")[0],
      avgPes: Math.round(Math.min(90, Math.max(40, base + noise))),
      promptCount: 3 + Math.round(Math.abs(Math.sin(i * 0.9)) * 4),
      tokenUsage: 800 + i * 120,
      costEstimate: 0,
    });

    const ld = new Date(today);
    ld.setDate(ld.getDate() - i - 7);
    lastWeek.push({
      date: ld.toISOString().split("T")[0],
      avgPes: Math.round(Math.min(85, Math.max(35, base - 5 + noise * 0.8))),
      promptCount: 2 + Math.round(Math.abs(Math.cos(i * 0.7)) * 3),
      tokenUsage: 600 + i * 100,
      costEstimate: 0,
    });
  }

  return { thisWeek, lastWeek };
}

// ---------------------------------------------------------------------------
// DB helpers
// ---------------------------------------------------------------------------

function getAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

/**
 * Build ISO date strings for the 7-day window and the prior 7-day window.
 */
function getDateWindows(): {
  thisWeekStart: string;
  thisWeekEnd: string;
  lastWeekStart: string;
  lastWeekEnd: string;
} {
  const now = new Date();
  const thisWeekEnd = now.toISOString().split("T")[0];
  const thisWeekStartDate = new Date(now);
  thisWeekStartDate.setDate(now.getDate() - 6);
  const thisWeekStart = thisWeekStartDate.toISOString().split("T")[0];

  const lastWeekEndDate = new Date(thisWeekStartDate);
  lastWeekEndDate.setDate(thisWeekStartDate.getDate() - 1);
  const lastWeekEnd = lastWeekEndDate.toISOString().split("T")[0];
  const lastWeekStartDate = new Date(lastWeekEndDate);
  lastWeekStartDate.setDate(lastWeekEndDate.getDate() - 6);
  const lastWeekStart = lastWeekStartDate.toISOString().split("T")[0];

  return { thisWeekStart, thisWeekEnd, lastWeekStart, lastWeekEnd };
}

/**
 * Fetch daily_metrics rows for a user in [startDate, endDate].
 */
async function fetchDailyMetricsForUser(
  supabase: ReturnType<typeof getAdminClient>,
  userId: string,
  startDate: string,
  endDate: string
): Promise<DailyMetric[]> {
  const { data, error } = await supabase
    .from("daily_metrics")
    .select("date, avg_pes, total_prompts, total_tokens")
    .eq("user_id", userId)
    .gte("date", startDate)
    .lte("date", endDate)
    .order("date", { ascending: true });

  if (error || !data) return [];

  return (data as DailyMetricsRow[]).map((row) => ({
    date: row.date,
    avgPes: row.avg_pes ?? 0,
    promptCount: row.total_prompts ?? 0,
    tokenUsage: row.total_tokens ?? 0,
    costEstimate: 0,
  }));
}

/**
 * Count total prompts for a user (used for mock-data decision).
 */
async function countUserPrompts(
  supabase: ReturnType<typeof getAdminClient>,
  userId: string
): Promise<number> {
  const { count, error } = await supabase
    .from("interactions")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId);

  if (error || count === null) return 0;
  return count;
}

/**
 * Check whether user has already received a digest this calendar week.
 * Uses the email_logs table to detect a sent weekly_digest since last Monday.
 */
async function alreadySentThisWeek(
  supabase: ReturnType<typeof getAdminClient>,
  userId: string
): Promise<boolean> {
  // Last Monday 00:00 UTC
  const now = new Date();
  const dayOfWeek = now.getUTCDay(); // 0 = Sunday
  const daysSinceMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  const lastMonday = new Date(now);
  lastMonday.setUTCDate(now.getUTCDate() - daysSinceMonday);
  lastMonday.setUTCHours(0, 0, 0, 0);

  const { data, error } = await supabase
    .from("email_logs")
    .select("id")
    .eq("user_id", userId)
    .eq("email_type", "weekly_digest")
    .eq("status", "sent")
    .gte("sent_at", lastMonday.toISOString())
    .limit(1);

  if (error) return false;
  return (data?.length ?? 0) > 0;
}

/**
 * Update the users table to record when the digest was last sent.
 */
async function recordEmailSent(
  supabase: ReturnType<typeof getAdminClient>,
  userId: string
): Promise<void> {
  await supabase
    .from("users")
    .update({ email_sent_at: new Date().toISOString() })
    .eq("id", userId);
}

/**
 * Generate a simple deterministic unsubscribe token from the user ID.
 * In production this should be a signed JWT or HMAC — kept simple here
 * since we only need a consistent per-user token.
 */
function buildUnsubscribeToken(userId: string): string {
  // Base64url-encode userId concatenated with a fixed suffix so it looks
  // like a real token without requiring crypto at build time.
  const raw = `${userId}:weekly_digest:measurably`;
  return Buffer.from(raw).toString("base64url");
}

// ---------------------------------------------------------------------------
// Per-user digest processing
// ---------------------------------------------------------------------------

async function processUser(
  supabase: ReturnType<typeof getAdminClient>,
  user: UserRecord,
  prefs: NotificationPrefs | null
): Promise<DigestResult> {
  const { id: userId, email, display_name } = user;
  const userName = display_name ?? email.split("@")[0];

  // Respect opt-out preference
  const wantsEmail =
    prefs === null ||
    (prefs.email_enabled !== false && prefs.weekly_digest_email !== false);
  if (!wantsEmail) {
    return { userId, email, status: "opted_out" };
  }

  // Idempotency: skip if already sent this week
  const alreadySent = await alreadySentThisWeek(supabase, userId);
  if (alreadySent) {
    return { userId, email, status: "skipped" };
  }

  // Determine data source: real vs mock
  const totalPrompts = await countUserPrompts(supabase, userId);
  const useMockData = totalPrompts < MIN_PROMPTS_THRESHOLD;

  let thisWeekMetrics: DailyMetric[];
  let lastWeekMetrics: DailyMetric[];
  let streakDays = 0;

  if (useMockData) {
    const mock = buildMockDailyMetrics();
    thisWeekMetrics = mock.thisWeek;
    lastWeekMetrics = mock.lastWeek;
  } else {
    const windows = getDateWindows();
    thisWeekMetrics = await fetchDailyMetricsForUser(
      supabase,
      userId,
      windows.thisWeekStart,
      windows.thisWeekEnd
    );
    lastWeekMetrics = await fetchDailyMetricsForUser(
      supabase,
      userId,
      windows.lastWeekStart,
      windows.lastWeekEnd
    );

    // Derive streak from consecutive days with at least 1 prompt this week
    const datesWithPrompts = new Set(
      thisWeekMetrics.filter((d) => d.promptCount > 0).map((d) => d.date)
    );
    const today = new Date();
    let streak = 0;
    for (let i = 0; i < 7; i++) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      if (datesWithPrompts.has(d.toISOString().split("T")[0])) {
        streak++;
      } else {
        break;
      }
    }
    streakDays = streak;
  }

  // Generate insight
  const insight = generateWeeklyInsight(thisWeekMetrics, lastWeekMetrics, streakDays);

  // Week range label (e.g. "Jun 23 – Jun 29, 2026")
  const now = new Date();
  const weekStart = new Date(now);
  weekStart.setDate(now.getDate() - 6);
  const fmt = (d: Date) =>
    d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const weekRange = `${fmt(weekStart)} – ${fmt(now)}, ${now.getFullYear()}`;

  // Generate HTML
  const htmlContent = generateWeeklyDigestEmail({
    userName,
    weekRange,
    insight,
    unsubscribeToken: buildUnsubscribeToken(userId),
    isMockData: useMockData,
  });

  // Send
  const subject = `Your Weekly AI Report — AES ${insight.stats.avgAES}`;
  const result = await sendHtmlEmail({
    to: email,
    subject,
    htmlContent,
    emailType: "weekly_digest",
    userId,
  });

  if (!result.success) {
    return { userId, email, status: "error", error: result.error };
  }

  // Record on users table
  await recordEmailSent(supabase, userId);

  return {
    userId,
    email,
    status: useMockData ? "mock_data" : "sent",
  };
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest) {
  // Auth: require CRON_SECRET
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("[weekly-digest] Missing required env vars");
    return NextResponse.json({ error: "config_error" }, { status: 500 });
  }

  const supabase = getAdminClient();

  try {
    // Fetch all users with emails
    const { data: users, error: usersError } = await supabase
      .from("users")
      .select("id, email, display_name, email_sent_at")
      .not("email", "is", null);

    if (usersError) {
      console.error("[weekly-digest] Failed to fetch users:", usersError);
      return NextResponse.json({ error: "db_error" }, { status: 500 });
    }

    if (!users || users.length === 0) {
      return NextResponse.json({ success: true, processed: 0, results: [] });
    }

    // Fetch notification preferences for all users in one query
    const userIds = (users as UserRecord[]).map((u) => u.id);
    const { data: prefsData } = await supabase
      .from("notification_preferences")
      .select("user_id, weekly_digest_email, email_enabled")
      .in("user_id", userIds);

    const prefsMap = new Map<string, NotificationPrefs>();
    if (prefsData) {
      for (const p of prefsData as NotificationPrefs[]) {
        prefsMap.set(p.user_id, p);
      }
    }

    // Process each user (sequentially to avoid overwhelming SendGrid)
    const results: DigestResult[] = [];
    for (const user of users as UserRecord[]) {
      try {
        const prefs = prefsMap.get(user.id) ?? null;
        const result = await processUser(supabase, user, prefs);
        results.push(result);
      } catch (err) {
        console.error(`[weekly-digest] Error processing user ${user.id}:`, err);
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
      sent: results.filter((r) => r.status === "sent" || r.status === "mock_data").length,
      skipped: results.filter((r) => r.status === "skipped").length,
      opted_out: results.filter((r) => r.status === "opted_out").length,
      errors: results.filter((r) => r.status === "error").length,
    };

    console.log("[weekly-digest] Completed:", summary);
    return NextResponse.json({ success: true, ...summary });
  } catch (err) {
    console.error("[weekly-digest] Unexpected error:", err);
    return NextResponse.json(
      { error: "Internal error", details: String(err) },
      { status: 500 }
    );
  }
}
