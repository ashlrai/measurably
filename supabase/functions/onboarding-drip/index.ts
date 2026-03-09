/**
 * Measurably — Onboarding Drip Edge Function
 *
 * Sends onboarding emails at day 0 (welcome), day 3, and day 7 after signup.
 * Checks notification preferences before sending. Logs all emails to email_logs.
 *
 * Invoked daily via Vercel cron at 9:00 AM UTC.
 */

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

// ---------------------------------------------------------------------------
// Brand constants (mirrors src/lib/email/templates.ts)
// ---------------------------------------------------------------------------

const APP_URL = Deno.env.get("NEXT_PUBLIC_APP_URL") || "https://measurably.dev";

const COLORS = {
  bg: "#0b0f1a",
  cardBg: "#131928",
  cardBorder: "#1e293b",
  text: "#e2e8f0",
  textMuted: "#94a3b8",
  textDim: "#64748b",
  primary: "#0d9488",
  primaryLight: "#14b8a6",
  primaryDark: "#0f766e",
  accent: "#10b981",
  accentLight: "#34d399",
  warning: "#f59e0b",
  white: "#ffffff",
};

// ---------------------------------------------------------------------------
// Email wrapper (same as src/lib/email/templates.ts emailWrapper)
// ---------------------------------------------------------------------------

function emailWrapper(content: string, preheader?: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <title>Measurably</title>
</head>
<body style="margin:0;padding:0;background-color:${COLORS.bg};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;">
  ${preheader ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${preheader}</div>` : ""}
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:${COLORS.bg};">
    <tr>
      <td align="center" style="padding:40px 16px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background-color:${COLORS.cardBg};border:1px solid ${COLORS.cardBorder};border-radius:16px;overflow:hidden;">
          <!-- Header -->
          <tr>
            <td style="padding:32px 40px 24px;text-align:center;border-bottom:1px solid ${COLORS.cardBorder};">
              <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto;">
                <tr>
                  <td style="width:32px;height:32px;background:linear-gradient(135deg,${COLORS.primary},${COLORS.primaryLight});border-radius:8px;text-align:center;vertical-align:middle;">
                    <span style="color:${COLORS.white};font-size:16px;font-weight:700;line-height:32px;">M</span>
                  </td>
                  <td style="padding-left:12px;">
                    <span style="font-size:20px;font-weight:700;color:${COLORS.white};letter-spacing:-0.02em;">Measurably</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <!-- Body -->
          <tr>
            <td style="padding:32px 40px;">
              ${content}
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="padding:24px 40px 32px;border-top:1px solid ${COLORS.cardBorder};text-align:center;">
              <p style="margin:0 0 8px;font-size:12px;color:${COLORS.textDim};">
                Measurably by <a href="https://ashlr.ai" style="color:${COLORS.primaryLight};text-decoration:none;">AshlrAI</a> &mdash; Strava for AI Usage
              </p>
              <p style="margin:0;font-size:11px;color:${COLORS.textDim};">
                <a href="${APP_URL}/settings" style="color:${COLORS.textDim};text-decoration:underline;">Manage preferences</a>
                &nbsp;&middot;&nbsp;
                <a href="${APP_URL}" style="color:${COLORS.textDim};text-decoration:underline;">Open Measurably</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function ctaButton(text: string, url: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px auto 0;">
  <tr>
    <td style="background:linear-gradient(135deg,${COLORS.primary},${COLORS.primaryDark});border-radius:10px;text-align:center;">
      <a href="${url}" style="display:inline-block;padding:14px 32px;color:${COLORS.white};font-size:15px;font-weight:600;text-decoration:none;letter-spacing:0.01em;">
        ${text}
      </a>
    </td>
  </tr>
</table>`;
}

// ---------------------------------------------------------------------------
// Onboarding email builders
// ---------------------------------------------------------------------------

function buildWelcomeEmail(userName: string): string {
  const content = `
    <h1 style="margin:0 0 8px;font-size:24px;font-weight:700;color:${COLORS.white};">
      Welcome to Measurably, ${userName}!
    </h1>
    <p style="margin:0 0 24px;font-size:15px;color:${COLORS.textMuted};line-height:1.6;">
      You're in. Here's how to start tracking your AI effectiveness in 3 steps:
    </p>

    <!-- Step 1 -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:12px;">
      <tr>
        <td style="padding:16px;background:rgba(13,148,136,0.08);border:1px solid rgba(13,148,136,0.15);border-radius:12px;">
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td style="vertical-align:top;padding-right:12px;">
                <div style="width:28px;height:28px;background:${COLORS.primary};border-radius:50%;text-align:center;line-height:28px;font-size:14px;font-weight:700;color:${COLORS.white};">1</div>
              </td>
              <td>
                <div style="font-size:14px;font-weight:600;color:${COLORS.white};margin-bottom:2px;">Install the Chrome Extension</div>
                <div style="font-size:13px;color:${COLORS.textMuted};line-height:1.5;">Takes under a minute. Works with ChatGPT, Claude, Gemini, Grok, DeepSeek, and Perplexity.</div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>

    <!-- Step 2 -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:12px;">
      <tr>
        <td style="padding:16px;background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.15);border-radius:12px;">
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td style="vertical-align:top;padding-right:12px;">
                <div style="width:28px;height:28px;background:${COLORS.accent};border-radius:50%;text-align:center;line-height:28px;font-size:14px;font-weight:700;color:${COLORS.white};">2</div>
              </td>
              <td>
                <div style="font-size:14px;font-weight:600;color:${COLORS.white};margin-bottom:2px;">Use Any AI Tool</div>
                <div style="font-size:13px;color:${COLORS.textMuted};line-height:1.5;">Just prompt like you normally do. Measurably scores your prompts automatically in the background.</div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>

    <!-- Step 3 -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
      <tr>
        <td style="padding:16px;background:rgba(245,158,11,0.08);border:1px solid rgba(245,158,11,0.15);border-radius:12px;">
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td style="vertical-align:top;padding-right:12px;">
                <div style="width:28px;height:28px;background:${COLORS.warning};border-radius:50%;text-align:center;line-height:28px;font-size:14px;font-weight:700;color:${COLORS.white};">3</div>
              </td>
              <td>
                <div style="font-size:14px;font-weight:600;color:${COLORS.white};margin-bottom:2px;">Check Your AES Score</div>
                <div style="font-size:13px;color:${COLORS.textMuted};line-height:1.5;">Open your dashboard to see your AI Effectiveness Score across 6 prompt dimensions.</div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>

    ${ctaButton("Install the Extension", `${APP_URL}/extension`)}
  `;

  return emailWrapper(content, `Welcome to Measurably, ${userName}! 3 steps to start tracking your AI effectiveness.`);
}

function buildDayThreeEmail(userName: string, aesScore?: number): string {
  const hasScore = aesScore !== undefined && aesScore > 0;

  const scoreSection = hasScore
    ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
      <tr>
        <td style="text-align:center;padding:24px 20px;background:linear-gradient(135deg,rgba(13,148,136,0.12),rgba(6,182,212,0.08));border:1px solid rgba(13,148,136,0.2);border-radius:14px;">
          <div style="font-size:13px;color:${COLORS.textMuted};text-transform:uppercase;letter-spacing:0.08em;margin-bottom:8px;">Your Current AES</div>
          <div style="font-size:48px;font-weight:800;color:${COLORS.primaryLight};line-height:1;">${aesScore}</div>
        </td>
      </tr>
    </table>
    <p style="margin:0 0 4px;font-size:14px;color:${COLORS.textMuted};line-height:1.6;">
      You're off to a solid start. The more you prompt, the more patterns Measurably finds to help you improve. Check your dashboard for coaching tips tailored to your weakest dimensions.
    </p>
    ${ctaButton("View Your Dashboard", `${APP_URL}/dashboard`)}
    `
    : `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
      <tr>
        <td style="padding:20px;background:rgba(245,158,11,0.08);border:1px solid rgba(245,158,11,0.15);border-radius:12px;text-align:center;">
          <div style="font-size:14px;font-weight:600;color:${COLORS.white};margin-bottom:6px;">You don't have a score yet</div>
          <div style="font-size:13px;color:${COLORS.textMuted};line-height:1.5;">Install the Chrome extension to start scoring your prompts automatically. It works with ChatGPT, Claude, Gemini, and more.</div>
        </td>
      </tr>
    </table>
    ${ctaButton("Install the Extension", `${APP_URL}/extension`)}
    `;

  const content = `
    <h1 style="margin:0 0 8px;font-size:24px;font-weight:700;color:${COLORS.white};">
      How's it going, ${userName}?
    </h1>
    <p style="margin:0 0 24px;font-size:15px;color:${COLORS.textMuted};line-height:1.6;">
      You signed up 3 days ago. ${hasScore ? "Here's where you stand." : "Let's get you set up."}
    </p>
    ${scoreSection}
  `;

  return emailWrapper(
    content,
    hasScore
      ? `Your AES is ${aesScore}. See how to improve.`
      : `You haven't scored any prompts yet. Install the extension to get started.`
  );
}

function buildDaySevenEmail(userName: string, aesScore?: number, weeklyChange?: number): string {
  const hasScore = aesScore !== undefined && aesScore > 0;
  const hasChange = weeklyChange !== undefined && weeklyChange !== 0;

  const trendArrow = hasChange ? (weeklyChange! >= 0 ? "&#x2191;" : "&#x2193;") : "";
  const trendColor = hasChange ? (weeklyChange! >= 0 ? COLORS.accent : "#ef4444") : COLORS.textMuted;
  const deltaDisplay = hasChange ? (weeklyChange! >= 0 ? `+${weeklyChange}` : `${weeklyChange}`) : "";

  const scoreSection = hasScore
    ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
      <tr>
        <td style="text-align:center;padding:24px 20px;background:linear-gradient(135deg,rgba(13,148,136,0.12),rgba(6,182,212,0.08));border:1px solid rgba(13,148,136,0.2);border-radius:14px;">
          <div style="font-size:13px;color:${COLORS.textMuted};text-transform:uppercase;letter-spacing:0.08em;margin-bottom:8px;">Your AES After 1 Week</div>
          <div style="font-size:48px;font-weight:800;color:${COLORS.primaryLight};line-height:1;">${aesScore}</div>
          ${hasChange ? `<div style="margin-top:8px;font-size:14px;font-weight:600;color:${trendColor};">${trendArrow} ${deltaDisplay} this week</div>` : ""}
        </td>
      </tr>
    </table>
    `
    : `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
      <tr>
        <td style="padding:20px;background:rgba(245,158,11,0.08);border:1px solid rgba(245,158,11,0.15);border-radius:12px;text-align:center;">
          <div style="font-size:14px;font-weight:600;color:${COLORS.white};margin-bottom:6px;">It's not too late to start</div>
          <div style="font-size:13px;color:${COLORS.textMuted};line-height:1.5;">Install the extension and you'll have your first AES score within minutes.</div>
        </td>
      </tr>
    </table>
    `;

  const content = `
    <h1 style="margin:0 0 8px;font-size:24px;font-weight:700;color:${COLORS.white};">
      Your First Week with Measurably
    </h1>
    <p style="margin:0 0 24px;font-size:15px;color:${COLORS.textMuted};line-height:1.6;">
      ${hasScore ? `Here's your progress after 7 days, ${userName}.` : `Hey ${userName}, you've been signed up for a week. Here's what you're missing.`}
    </p>

    ${scoreSection}

    <!-- Tips -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
      <tr>
        <td style="padding:16px 20px;background:rgba(13,148,136,0.06);border-left:3px solid ${COLORS.primary};border-radius:0 10px 10px 0;">
          <div style="font-size:12px;color:${COLORS.primaryLight};text-transform:uppercase;letter-spacing:0.06em;margin-bottom:8px;">Tips to Improve</div>
          <div style="font-size:13px;color:${COLORS.text};line-height:1.8;">
            &#x2022; Be specific &mdash; vague prompts get vague answers.<br>
            &#x2022; Add context &mdash; tell the AI what you're building and why.<br>
            &#x2022; Specify output format &mdash; ask for JSON, bullet points, or code blocks.
          </div>
        </td>
      </tr>
    </table>

    ${ctaButton(hasScore ? "Explore Your Analytics" : "Install the Extension", hasScore ? `${APP_URL}/dashboard/analytics` : `${APP_URL}/extension`)}
  `;

  return emailWrapper(
    content,
    hasScore
      ? `Your first week: AES ${aesScore}${hasChange ? ` (${deltaDisplay})` : ""}. See your analytics.`
      : `Your first week with Measurably. Install the extension to start.`
  );
}

// ---------------------------------------------------------------------------
// SendGrid email sender (mirrors weekly-digest pattern)
// ---------------------------------------------------------------------------

async function sendOnboardingEmail(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  userEmail: string,
  emailType: "welcome" | "onboarding_day3" | "onboarding_day7",
  subject: string,
  htmlContent: string
): Promise<{ success: boolean; error?: string }> {
  const apiKey = Deno.env.get("SENDGRID_API_KEY");
  if (!apiKey) {
    console.warn("[Measurably][OnboardingDrip] SENDGRID_API_KEY not set — skipping");
    return { success: false, error: "SendGrid not configured" };
  }

  const fromEmail = Deno.env.get("SENDGRID_FROM_EMAIL") || "support@ashlr.ai";

  // Log to email_logs (pending)
  const { data: logRecord } = await supabase
    .from("email_logs")
    .insert({
      user_id: userId,
      email_type: emailType,
      to_email: userEmail,
      subject,
      template_id: "inline-html",
      status: "pending",
      metadata: { drip_type: emailType },
    })
    .select()
    .single();

  try {
    const response = await fetch("https://api.sendgrid.com/v3/mail/send", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: userEmail }] }],
        from: { email: fromEmail, name: "Measurably" },
        subject,
        content: [{ type: "text/html", value: htmlContent }],
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`SendGrid error: ${response.status} - ${errorText}`);
    }

    const messageId = response.headers.get("x-message-id") || undefined;

    if (logRecord?.id) {
      await supabase
        .from("email_logs")
        .update({
          status: "sent",
          sendgrid_message_id: messageId,
          sent_at: new Date().toISOString(),
        })
        .eq("id", logRecord.id);
    }

    console.log(`[Measurably][OnboardingDrip] ${emailType} sent to ${userEmail}`);
    return { success: true };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error";
    console.error(`[Measurably][OnboardingDrip] ${emailType} failed for ${userId}:`, errorMessage);

    if (logRecord?.id) {
      await supabase
        .from("email_logs")
        .update({ status: "failed", error_message: errorMessage })
        .eq("id", logRecord.id);
    }

    return { success: false, error: errorMessage };
  }
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);

    // Calculate target signup dates for each drip stage
    const day0Date = todayStr; // signed up today → welcome
    const day3Date = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const day7Date = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    // Fetch users whose created_at date matches each drip stage
    const { data: allUsers, error: usersError } = await supabase
      .from("users")
      .select("id, display_name, email, created_at")
      .or(
        `created_at.gte.${day0Date}T00:00:00Z,created_at.gte.${day3Date}T00:00:00Z,created_at.gte.${day7Date}T00:00:00Z`
      );

    if (usersError) throw usersError;

    // Bucket users by signup date
    const day0Users: typeof allUsers = [];
    const day3Users: typeof allUsers = [];
    const day7Users: typeof allUsers = [];

    for (const user of allUsers || []) {
      const signupDate = user.created_at?.slice(0, 10);
      if (signupDate === day0Date) day0Users.push(user);
      else if (signupDate === day3Date) day3Users.push(user);
      else if (signupDate === day7Date) day7Users.push(user);
    }

    console.log(
      `[Measurably][OnboardingDrip] Found: ${day0Users.length} welcome, ${day3Users.length} day3, ${day7Users.length} day7`
    );

    const results: Array<{ user_id: string; drip: string; status: string }> = [];

    // Helper: resolve user name and email
    async function resolveUser(user: { id: string; display_name?: string; email?: string }) {
      // Get email from auth if not in users table
      let email = user.email;
      let name = user.display_name;

      if (!email || !name) {
        const { data: authData } = await supabase.auth.admin.getUserById(user.id);
        if (!email) email = authData?.user?.email || null;
        if (!name) {
          name =
            authData?.user?.user_metadata?.name ||
            authData?.user?.user_metadata?.full_name ||
            authData?.user?.email?.split("@")[0] ||
            "there";
        }
      }

      return { email, name: name || "there" };
    }

    // Helper: check if user opted out of emails
    async function isEmailEnabled(userId: string): Promise<boolean> {
      const { data: prefs } = await supabase
        .from("notification_preferences")
        .select("email_enabled")
        .eq("user_id", userId)
        .single();

      // Default to enabled if no preferences
      if (!prefs) return true;
      return prefs.email_enabled !== false;
    }

    // Helper: check if this drip was already sent (prevent duplicates)
    async function alreadySent(userId: string, emailType: string): Promise<boolean> {
      const { data } = await supabase
        .from("email_logs")
        .select("id")
        .eq("user_id", userId)
        .eq("email_type", emailType)
        .eq("status", "sent")
        .limit(1);

      return (data?.length || 0) > 0;
    }

    // --- Day 0: Welcome emails ---
    for (const user of day0Users) {
      try {
        if (await alreadySent(user.id, "welcome")) {
          results.push({ user_id: user.id, drip: "welcome", status: "skipped_already_sent" });
          continue;
        }

        const { email, name } = await resolveUser(user);
        if (!email) {
          results.push({ user_id: user.id, drip: "welcome", status: "skipped_no_email" });
          continue;
        }

        if (!(await isEmailEnabled(user.id))) {
          results.push({ user_id: user.id, drip: "welcome", status: "skipped_opted_out" });
          continue;
        }

        const html = buildWelcomeEmail(name);
        const result = await sendOnboardingEmail(
          supabase, user.id, email, "welcome",
          `Welcome to Measurably, ${name}!`, html
        );
        results.push({ user_id: user.id, drip: "welcome", status: result.success ? "sent" : `error: ${result.error}` });
      } catch (err) {
        results.push({ user_id: user.id, drip: "welcome", status: `error: ${(err as Error).message}` });
      }
    }

    // --- Day 3: Check-in emails ---
    for (const user of day3Users) {
      try {
        if (await alreadySent(user.id, "onboarding_day3")) {
          results.push({ user_id: user.id, drip: "day3", status: "skipped_already_sent" });
          continue;
        }

        const { email, name } = await resolveUser(user);
        if (!email) {
          results.push({ user_id: user.id, drip: "day3", status: "skipped_no_email" });
          continue;
        }

        if (!(await isEmailEnabled(user.id))) {
          results.push({ user_id: user.id, drip: "day3", status: "skipped_opted_out" });
          continue;
        }

        // Get user's latest AES score from daily_metrics
        const { data: metrics } = await supabase
          .from("daily_metrics")
          .select("avg_pes")
          .eq("user_id", user.id)
          .order("date", { ascending: false })
          .limit(1);

        const aesScore = metrics?.[0]?.avg_pes ? Math.round(metrics[0].avg_pes) : undefined;

        const html = buildDayThreeEmail(name, aesScore);
        const subject = aesScore
          ? `Your AES is ${aesScore} — here's how to improve`
          : `${name}, let's get you started with Measurably`;

        const result = await sendOnboardingEmail(
          supabase, user.id, email, "onboarding_day3", subject, html
        );
        results.push({ user_id: user.id, drip: "day3", status: result.success ? "sent" : `error: ${result.error}` });
      } catch (err) {
        results.push({ user_id: user.id, drip: "day3", status: `error: ${(err as Error).message}` });
      }
    }

    // --- Day 7: Weekly recap emails ---
    for (const user of day7Users) {
      try {
        if (await alreadySent(user.id, "onboarding_day7")) {
          results.push({ user_id: user.id, drip: "day7", status: "skipped_already_sent" });
          continue;
        }

        const { email, name } = await resolveUser(user);
        if (!email) {
          results.push({ user_id: user.id, drip: "day7", status: "skipped_no_email" });
          continue;
        }

        if (!(await isEmailEnabled(user.id))) {
          results.push({ user_id: user.id, drip: "day7", status: "skipped_opted_out" });
          continue;
        }

        // Get latest and earliest AES scores to compute weekly change
        const { data: latestMetric } = await supabase
          .from("daily_metrics")
          .select("avg_pes")
          .eq("user_id", user.id)
          .order("date", { ascending: false })
          .limit(1);

        const { data: earliestMetric } = await supabase
          .from("daily_metrics")
          .select("avg_pes")
          .eq("user_id", user.id)
          .order("date", { ascending: true })
          .limit(1);

        const latestAes = latestMetric?.[0]?.avg_pes ? Math.round(latestMetric[0].avg_pes) : undefined;
        const earliestAes = earliestMetric?.[0]?.avg_pes ? Math.round(earliestMetric[0].avg_pes) : undefined;

        let weeklyChange: number | undefined;
        if (latestAes !== undefined && earliestAes !== undefined && latestAes !== earliestAes) {
          weeklyChange = latestAes - earliestAes;
        }

        const html = buildDaySevenEmail(name, latestAes, weeklyChange);
        const subject = latestAes
          ? `Your first week: AES ${latestAes}${weeklyChange ? ` (${weeklyChange >= 0 ? "+" : ""}${weeklyChange})` : ""}`
          : `${name}, your first week with Measurably`;

        const result = await sendOnboardingEmail(
          supabase, user.id, email, "onboarding_day7", subject, html
        );
        results.push({ user_id: user.id, drip: "day7", status: result.success ? "sent" : `error: ${result.error}` });
      } catch (err) {
        results.push({ user_id: user.id, drip: "day7", status: `error: ${(err as Error).message}` });
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        processed: results.length,
        breakdown: {
          welcome: day0Users.length,
          day3: day3Users.length,
          day7: day7Users.length,
        },
        results,
      }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 200,
      }
    );
  } catch (err) {
    console.error("[Measurably][OnboardingDrip] Fatal error:", err);
    return new Response(
      JSON.stringify({ success: false, error: (err as Error).message }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 500,
      }
    );
  }
});
