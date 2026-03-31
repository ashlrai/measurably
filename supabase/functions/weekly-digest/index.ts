/**
 * Measurably — Weekly Digest Edge Function
 *
 * Generates rich weekly insight summaries for each active user by analysing
 * the last 7 days of daily_metrics against the previous week. Produces
 * smart, pattern-aware insight text, upserts results into
 * improvement_trends, and sends a weekly digest email via SendGrid.
 *
 * Invoked weekly via cron or manual HTTP call.
 */

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface DailyRow {
  date: string;
  avg_pes: number;
  total_prompts: number;
  total_tokens: number;
  tool_breakdown: Record<string, { count: number; avg_pes: number }>;
  dimension_averages: Record<string, number>;
  dim_specificity: number;
  dim_context_engineering: number;
  dim_task_decomposition: number;
  dim_iteration_quality: number;
  dim_token_efficiency: number;
  dim_output_specification: number;
}

interface DimensionDelta {
  key: string;
  label: string;
  thisWeek: number;
  lastWeek: number;
  delta: number;
  percentChange: number;
}

const DIMENSION_MAP: Record<string, string> = {
  dim_specificity: "Specificity",
  dim_context_engineering: "Context Engineering",
  dim_task_decomposition: "Task Decomposition",
  dim_iteration_quality: "Iteration Quality",
  dim_token_efficiency: "Token Efficiency",
  dim_output_specification: "Output Specification",
};

const DIMENSION_KEYS = Object.keys(DIMENSION_MAP);

// ---------------------------------------------------------------------------
// Email template + sending (inline for Deno — mirrors src/lib/email/templates.ts style)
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

interface DigestEmailData {
  userName: string;
  weekRange: string;
  currentAes: number;
  aesDelta: number | null;
  totalPrompts: number;
  bestScore: number;
  bestDate: string;
  topImprovingDimension: string | null;
  topImprovingDelta: number | null;
  insightText: string;
  toolBreakdown: Record<string, { count: number; avgPes: number }>;
}

const TOOL_DISPLAY_NAMES: Record<string, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  gemini: "Gemini",
  grok: "Grok",
  deepseek: "DeepSeek",
  perplexity: "Perplexity",
  copilot: "GitHub Copilot",
  mscopilot: "Microsoft Copilot",
  codex: "OpenAI Codex",
};

const TOOL_COLORS: Record<string, string> = {
  chatgpt: "#10a37f",
  claude: "#d97706",
  gemini: "#4285f4",
  grok: "#1d9bf0",
  deepseek: "#6366f1",
  perplexity: "#22d3ee",
  copilot: "#6e40c9",
  mscopilot: "#0078d4",
  codex: "#10a37f",
};

function buildToolBreakdownSection(
  toolBreakdown: Record<string, { count: number; avgPes: number }>
): string {
  const tools = Object.entries(toolBreakdown).sort(
    (a, b) => b[1].count - a[1].count
  );

  if (tools.length === 0) return "";

  // Find the max count to calculate relative bar widths
  const maxCount = Math.max(...tools.map(([, d]) => d.count));

  const toolRows = tools
    .map(([key, data]) => {
      const displayName = TOOL_DISPLAY_NAMES[key] || key.charAt(0).toUpperCase() + key.slice(1);
      const dotColor = TOOL_COLORS[key] || COLORS.primary;
      const barWidth = maxCount > 0 ? Math.max(Math.round((data.count / maxCount) * 100), 8) : 8;
      const scoreColor =
        data.avgPes >= 70 ? COLORS.accent : data.avgPes >= 50 ? COLORS.warning : "#ef4444";

      return `<tr>
        <td style="padding:10px 16px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="vertical-align:middle;width:100%;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                  <tr>
                    <td style="vertical-align:middle;">
                      <span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${dotColor};margin-right:8px;vertical-align:middle;"></span>
                      <span style="font-size:14px;font-weight:600;color:${COLORS.white};vertical-align:middle;">${displayName}</span>
                    </td>
                    <td style="text-align:right;vertical-align:middle;white-space:nowrap;">
                      <span style="font-size:13px;color:${COLORS.textMuted};margin-right:12px;">${data.count} prompt${data.count !== 1 ? "s" : ""}</span>
                      <span style="font-size:14px;font-weight:700;color:${scoreColor};">${data.avgPes}</span>
                      <span style="font-size:11px;color:${COLORS.textDim};"> avg</span>
                    </td>
                  </tr>
                </table>
                <!-- Usage bar -->
                <div style="margin-top:6px;height:4px;background:rgba(255,255,255,0.06);border-radius:2px;">
                  <div style="height:4px;width:${barWidth}%;background:${dotColor};border-radius:2px;"></div>
                </div>
              </td>
            </tr>
          </table>
        </td>
      </tr>`;
    })
    .join("\n");

  const multiToolNote =
    tools.length === 1
      ? `<tr>
          <td style="padding:8px 16px 12px;font-size:12px;color:${COLORS.textDim};font-style:italic;">
            Try more AI tools to compare your effectiveness across platforms
          </td>
        </tr>`
      : "";

  return `<!-- Tool Breakdown -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
      <tr>
        <td style="padding:0;background:${COLORS.cardBg};border:1px solid ${COLORS.cardBorder};border-radius:10px;overflow:hidden;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="padding:14px 16px 6px;font-size:12px;color:${COLORS.primaryLight};text-transform:uppercase;letter-spacing:0.06em;border-bottom:1px solid rgba(255,255,255,0.04);">
                Your AI Tools This Week
              </td>
            </tr>
            ${toolRows}
            ${multiToolNote}
          </table>
        </td>
      </tr>
    </table>`;
}

function buildDigestEmailHtml(data: DigestEmailData): string {
  const hasPrevious = data.aesDelta !== null;
  const trendArrow = hasPrevious
    ? data.aesDelta! >= 0
      ? "&#x2191;"
      : "&#x2193;"
    : "";
  const trendColor = hasPrevious
    ? data.aesDelta! >= 0
      ? COLORS.accent
      : "#ef4444"
    : COLORS.textMuted;
  const deltaDisplay = hasPrevious
    ? data.aesDelta! >= 0
      ? `+${data.aesDelta}`
      : `${data.aesDelta}`
    : "N/A";

  const improvingSection = data.topImprovingDimension
    ? `<tr>
        <td style="padding:16px;background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.12);border-radius:10px;">
          <div style="font-size:12px;color:${COLORS.accentLight};text-transform:uppercase;letter-spacing:0.06em;margin-bottom:4px;">Top Improving</div>
          <div style="font-size:15px;font-weight:600;color:${COLORS.white};">${data.topImprovingDimension} &mdash; +${data.topImprovingDelta} pts</div>
        </td>
      </tr>
      <tr><td style="height:8px;"></td></tr>`
    : "";

  const content = `
    <h1 style="margin:0 0 4px;font-size:22px;font-weight:700;color:${COLORS.white};">
      Your Weekly AI Report
    </h1>
    <p style="margin:0 0 28px;font-size:13px;color:${COLORS.textDim};">${data.weekRange}</p>

    <!-- AES Score hero -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
      <tr>
        <td style="text-align:center;padding:28px 20px;background:linear-gradient(135deg,rgba(99,102,241,0.12),rgba(139,92,246,0.08));border:1px solid rgba(99,102,241,0.2);border-radius:14px;">
          <div style="font-size:13px;color:${COLORS.textMuted};text-transform:uppercase;letter-spacing:0.08em;margin-bottom:8px;">AI Effectiveness Score</div>
          <div style="font-size:48px;font-weight:800;color:${COLORS.primaryLight};line-height:1;">${data.currentAes}</div>
          ${hasPrevious ? `<div style="margin-top:8px;font-size:14px;font-weight:600;color:${trendColor};">${trendArrow} ${deltaDisplay} from last week</div>` : `<div style="margin-top:8px;font-size:13px;color:${COLORS.textMuted};">Your first weekly report!</div>`}
        </td>
      </tr>
    </table>

    <!-- Stats row -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
      <tr>
        <td style="text-align:center;padding:12px 8px;">
          <div style="font-size:28px;font-weight:700;color:${COLORS.primaryLight};line-height:1.2;">${data.totalPrompts}</div>
          <div style="font-size:12px;color:${COLORS.textMuted};margin-top:4px;text-transform:uppercase;letter-spacing:0.05em;">Prompts</div>
        </td>
        <td style="text-align:center;padding:12px 8px;">
          <div style="font-size:28px;font-weight:700;color:${COLORS.accent};line-height:1.2;">${data.bestScore}</div>
          <div style="font-size:12px;color:${COLORS.textMuted};margin-top:4px;text-transform:uppercase;letter-spacing:0.05em;">Best Score</div>
        </td>
      </tr>
    </table>

    <!-- Dimension highlight -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
      ${improvingSection}
      <tr>
        <td style="padding:16px;background:rgba(245,158,11,0.08);border:1px solid rgba(245,158,11,0.12);border-radius:10px;">
          <div style="font-size:12px;color:${COLORS.warning};text-transform:uppercase;letter-spacing:0.06em;margin-bottom:4px;">Best Day</div>
          <div style="font-size:15px;font-weight:600;color:${COLORS.white};">${data.bestDate} &mdash; AES ${data.bestScore}</div>
        </td>
      </tr>
    </table>

    ${buildToolBreakdownSection(data.toolBreakdown)}

    <!-- Insight -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:8px;">
      <tr>
        <td style="padding:16px 20px;background:rgba(99,102,241,0.06);border-left:3px solid ${COLORS.primary};border-radius:0 10px 10px 0;">
          <div style="font-size:12px;color:${COLORS.primaryLight};text-transform:uppercase;letter-spacing:0.06em;margin-bottom:6px;">&#x1F4A1; Weekly Insight</div>
          <div style="font-size:14px;color:${COLORS.text};line-height:1.6;">${data.insightText}</div>
        </td>
      </tr>
    </table>

    <!-- CTA -->
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px auto 0;">
      <tr>
        <td style="background:linear-gradient(135deg,${COLORS.primary},${COLORS.primaryDark});border-radius:10px;text-align:center;">
          <a href="${APP_URL}/dashboard" style="display:inline-block;padding:14px 32px;color:${COLORS.white};font-size:15px;font-weight:600;text-decoration:none;letter-spacing:0.01em;">
            View Full Dashboard
          </a>
        </td>
      </tr>
    </table>`;

  const preheader = `Your AES is ${data.currentAes}${hasPrevious ? ` (${deltaDisplay})` : ""} — ${data.totalPrompts} prompts this week.`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <title>Measurably</title>
</head>
<body style="margin:0;padding:0;background-color:${COLORS.bg};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${preheader}</div>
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

/**
 * Send a weekly digest email via SendGrid using raw HTML content.
 * Mirrors the pattern from src/lib/email/sendgrid.ts (sendHtmlEmail)
 * but uses Deno.env and runs without Node dependencies.
 */
async function sendDigestEmail(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  userEmail: string,
  digestEmailData: DigestEmailData
): Promise<{ success: boolean; error?: string }> {
  const apiKey = Deno.env.get("SENDGRID_API_KEY");
  if (!apiKey) {
    console.warn("[Measurably][WeeklyDigest] SENDGRID_API_KEY not set — skipping email");
    return { success: false, error: "SendGrid not configured" };
  }

  const fromEmail = Deno.env.get("SENDGRID_FROM_EMAIL") || "support@ashlr.ai";

  // Check notification preferences (default to enabled)
  const { data: prefs } = await supabase
    .from("notification_preferences")
    .select("weekly_digest_email")
    .eq("user_id", userId)
    .single();

  if (prefs && prefs.weekly_digest_email === false) {
    console.log(`[Measurably][WeeklyDigest] User ${userId} opted out of digest emails`);
    return { success: true }; // Silently skip
  }

  const htmlContent = buildDigestEmailHtml(digestEmailData);
  const subject = `Your Weekly AI Report — AES ${digestEmailData.currentAes}`;

  // Log to email_logs (pending)
  const { data: logRecord } = await supabase
    .from("email_logs")
    .insert({
      user_id: userId,
      email_type: "weekly_digest",
      to_email: userEmail,
      subject,
      template_id: "inline-html",
      status: "pending",
      metadata: { aes: digestEmailData.currentAes, delta: digestEmailData.aesDelta },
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

    console.log(`[Measurably][WeeklyDigest] Email sent to ${userEmail}`);
    return { success: true };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error";
    console.error(`[Measurably][WeeklyDigest] Email failed for ${userId}:`, errorMessage);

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
// Insight generation helpers
// ---------------------------------------------------------------------------

function avg(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}

function getDimensionDeltas(
  thisWeek: DailyRow[],
  lastWeek: DailyRow[]
): DimensionDelta[] {
  // If there is no last-week data, return zeroed deltas so callers can detect
  // first-week users and avoid displaying misleading percent-change values.
  if (lastWeek.length === 0) {
    return DIMENSION_KEYS.map((key) => {
      const twValues = thisWeek.map(
        (d) => (d as unknown as Record<string, number>)[key] || 0
      );
      const twAvg = avg(twValues);
      return {
        key,
        label: DIMENSION_MAP[key],
        thisWeek: Math.round(twAvg),
        lastWeek: 0,
        delta: 0,
        percentChange: 0,
      };
    });
  }

  return DIMENSION_KEYS.map((key) => {
    const twValues = thisWeek.map(
      (d) => (d as unknown as Record<string, number>)[key] || 0
    );
    const lwValues = lastWeek.map(
      (d) => (d as unknown as Record<string, number>)[key] || 0
    );
    const twAvg = avg(twValues);
    const lwAvg = avg(lwValues);
    const delta = twAvg - lwAvg;
    const percentChange = lwAvg > 0 ? (delta / lwAvg) * 100 : 0;

    return {
      key,
      label: DIMENSION_MAP[key],
      thisWeek: Math.round(twAvg),
      lastWeek: Math.round(lwAvg),
      delta: Math.round(delta),
      percentChange: Math.round(percentChange),
    };
  });
}

function getToolBreakdownSummary(
  thisWeek: DailyRow[]
): Record<string, { count: number; avgPes: number }> {
  const toolData: Record<string, { totalPrompts: number; weightedPesSum: number }> = {};

  for (const day of thisWeek) {
    const breakdown = day.tool_breakdown || {};
    for (const [tool, entry] of Object.entries(breakdown)) {
      if (!toolData[tool]) {
        toolData[tool] = { totalPrompts: 0, weightedPesSum: 0 };
      }
      // tool_breakdown stores { count: N, avg_pes: M } per tool (written by increment_daily_metrics RPC)
      const count = typeof entry === "object" && entry !== null ? entry.count : (entry as unknown as number);
      const avgPes = typeof entry === "object" && entry !== null ? (entry.avg_pes ?? 0) : 0;
      toolData[tool].totalPrompts += count || 0;
      toolData[tool].weightedPesSum += (count || 0) * avgPes;
    }
  }

  const result: Record<string, { count: number; avgPes: number }> = {};
  for (const [tool, data] of Object.entries(toolData)) {
    result[tool] = {
      count: data.totalPrompts,
      avgPes: data.totalPrompts > 0 ? Math.round(data.weightedPesSum / data.totalPrompts) : 0,
    };
  }
  return result;
}

function generateSmartInsight(
  thisWeek: DailyRow[],
  lastWeek: DailyRow[],
  dimDeltas: DimensionDelta[],
  totalPrompts: number,
  thisWeekAvgPes: number,
  lastWeekAvgPes: number | null,
  pesDelta: number | null,
  bestDay: DailyRow,
  toolSummary: Record<string, { count: number; avgPes: number }>
): string {
  const lines: string[] = [];

  // -- Headline based on trend --
  if (pesDelta !== null && lastWeekAvgPes !== null) {
    const absDelta = Math.abs(pesDelta);
    const percentChange = Math.round(
      (absDelta / Math.max(lastWeekAvgPes, 1)) * 100
    );

    if (pesDelta > 5) {
      lines.push(
        `Great week! Your average AES climbed ${absDelta} points to ${Math.round(thisWeekAvgPes)} — that's a ${percentChange}% improvement.`
      );
    } else if (pesDelta > 0) {
      lines.push(
        `Solid progress — your average AES nudged up ${absDelta} points to ${Math.round(thisWeekAvgPes)}.`
      );
    } else if (pesDelta > -3) {
      lines.push(
        `Your average AES held steady at ${Math.round(thisWeekAvgPes)} this week. Consistency is underrated!`
      );
    } else {
      lines.push(
        `Your average AES dipped ${absDelta} points to ${Math.round(thisWeekAvgPes)} this week. Let's get it back up.`
      );
    }
  } else {
    lines.push(
      `Welcome to your first weekly digest! You averaged a AES of ${Math.round(thisWeekAvgPes)} across ${totalPrompts} prompts.`
    );
  }

  // -- Most improved dimension --
  const sorted = [...dimDeltas].sort((a, b) => b.delta - a.delta);
  const mostImproved = sorted[0];
  const weakest = sorted[sorted.length - 1];

  if (lastWeek.length === 0) {
    // First-week user — no prior data to compare against, skip percent-change copy
    lines.push("First week tracked — keep scoring!");
  } else if (mostImproved && mostImproved.delta > 0) {
    if (mostImproved.percentChange >= 15) {
      lines.push(
        `Your ${mostImproved.label} score jumped ${mostImproved.percentChange}% this week — you're leveling up in this area.`
      );
    } else if (mostImproved.percentChange >= 5) {
      lines.push(
        `${mostImproved.label} improved by ${mostImproved.delta} points — nice incremental growth.`
      );
    }
  }

  // -- Weakest dimension tip --
  if (weakest && weakest.thisWeek < 60) {
    const tips: Record<string, string> = {
      dim_specificity:
        "Try adding precise technical language and exact requirements to your prompts.",
      dim_context_engineering:
        "Include more background context — project goals, constraints, and what you've tried.",
      dim_task_decomposition:
        "Break complex requests into numbered steps or sub-tasks.",
      dim_iteration_quality:
        "Reference previous responses and build on them rather than starting fresh.",
      dim_token_efficiency:
        "Trim filler words — every token should earn its place in the prompt.",
      dim_output_specification:
        "Specify the exact output format: JSON, bullet points, table, code block, etc.",
    };
    const tip = tips[weakest.key] || "Focus on strengthening your weakest dimension.";
    lines.push(`${weakest.label} is your growth area (avg ${weakest.thisWeek}). ${tip}`);
  }

  // -- Prompt volume insight --
  if (lastWeek.length > 0) {
    const lastWeekPrompts = lastWeek.reduce(
      (s, d) => s + (d.total_prompts || 0),
      0
    );
    if (lastWeekPrompts > 0) {
      const volumeChange = Math.round(
        ((totalPrompts - lastWeekPrompts) / lastWeekPrompts) * 100
      );
      if (volumeChange < -30 && pesDelta !== null && pesDelta > 0) {
        lines.push(
          `You wrote ${Math.abs(volumeChange)}% fewer prompts but your average AES was higher — quality over quantity!`
        );
      } else if (volumeChange > 30) {
        lines.push(
          `You ramped up with ${volumeChange}% more prompts this week. Make sure quality keeps pace.`
        );
      }
    }
  }

  // -- Token efficiency --
  const totalTokens = thisWeek.reduce((s, d) => s + (d.total_tokens || 0), 0);
  if (totalPrompts > 0 && totalTokens > 0) {
    const avgTokensPerPrompt = Math.round(totalTokens / totalPrompts);
    if (avgTokensPerPrompt < 200) {
      lines.push(
        `Efficient prompting — you averaged only ${avgTokensPerPrompt} tokens per prompt.`
      );
    } else if (avgTokensPerPrompt > 500) {
      lines.push(
        `Your prompts averaged ${avgTokensPerPrompt} tokens each. Consider whether all that context is necessary.`
      );
    }
  }

  // -- Best day callout --
  lines.push(
    `Best day: ${bestDay.date} with an average AES of ${Math.round(bestDay.avg_pes)}.`
  );

  // -- Tool usage --
  const toolNames = Object.keys(toolSummary);
  if (toolNames.length > 1) {
    const toolParts = toolNames.map(
      (t) => `${t} (${toolSummary[t].count} prompts, avg AES ${toolSummary[t].avgPes})`
    );
    lines.push(`Tool usage: ${toolParts.join(" | ")}.`);
  }

  return lines.join(" ");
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

    // -------------------------------------------------------------------
    // 1. Find all users active in the last 7 days
    // -------------------------------------------------------------------
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);

    // Find active users, then filter to paid tiers only (weekly_digest is a Pro feature)
    const { data: users, error: usersError } = await supabase
      .from("daily_metrics")
      .select("user_id")
      .gte("date", sevenDaysAgo);

    if (usersError) throw usersError;

    const allActiveUserIds = [
      ...new Set((users || []).map((r: { user_id: string }) => r.user_id)),
    ];

    // Filter to users with a paid subscription tier
    const { data: paidUsers, error: paidUsersError } = await supabase
      .from("users")
      .select("id, subscription_tier")
      .in("id", allActiveUserIds)
      .in("subscription_tier", ["pro", "team", "enterprise"]);

    if (paidUsersError) throw paidUsersError;

    const uniqueUserIds = (paidUsers || []).map((u: { id: string }) => u.id);
    console.log(
      `[Measurably][WeeklyDigest] Processing ${uniqueUserIds.length} paid users (${allActiveUserIds.length} total active)`
    );

    const results: Array<{
      user_id: string;
      status: string;
      pesDelta?: number | null;
      emailSent?: boolean;
    }> = [];

    for (const userId of uniqueUserIds) {
      try {
        // ---------------------------------------------------------------
        // 2. Fetch this week + last week daily_metrics
        // ---------------------------------------------------------------
        const { data: thisWeek, error: twError } = await supabase
          .from("daily_metrics")
          .select("*")
          .eq("user_id", userId)
          .gte("date", sevenDaysAgo)
          .order("date", { ascending: true });

        if (twError) throw twError;

        const { data: lastWeek, error: lwError } = await supabase
          .from("daily_metrics")
          .select("*")
          .eq("user_id", userId)
          .gte("date", fourteenDaysAgo)
          .lt("date", sevenDaysAgo)
          .order("date", { ascending: true });

        if (lwError) throw lwError;

        if (!thisWeek || thisWeek.length === 0) {
          results.push({ user_id: userId, status: "skipped_no_data" });
          continue;
        }

        // ---------------------------------------------------------------
        // 3. Core calculations
        // ---------------------------------------------------------------
        const thisWeekAvgPes = avg(thisWeek.map((d: DailyRow) => d.avg_pes || 0));
        const lastWeekAvgPes =
          lastWeek && lastWeek.length > 0
            ? avg(lastWeek.map((d: DailyRow) => d.avg_pes || 0))
            : null;

        const pesDelta =
          lastWeekAvgPes !== null
            ? Math.round(thisWeekAvgPes - lastWeekAvgPes)
            : null;

        const totalPrompts = thisWeek.reduce(
          (s: number, d: DailyRow) => s + (d.total_prompts || 0),
          0
        );

        const bestDay = thisWeek.reduce(
          (best: DailyRow, d: DailyRow) =>
            (d.avg_pes || 0) > (best.avg_pes || 0) ? d : best,
          thisWeek[0] as DailyRow
        );

        // ---------------------------------------------------------------
        // 4. Dimension analysis
        // ---------------------------------------------------------------
        const dimDeltas = getDimensionDeltas(
          thisWeek as DailyRow[],
          (lastWeek || []) as DailyRow[]
        );

        const mostImproved = [...dimDeltas].sort(
          (a, b) => b.delta - a.delta
        )[0];
        const weakest = [...dimDeltas].sort(
          (a, b) => a.thisWeek - b.thisWeek
        )[0];

        // ---------------------------------------------------------------
        // 5. Tool usage breakdown
        // ---------------------------------------------------------------
        const toolSummary = getToolBreakdownSummary(thisWeek as DailyRow[]);

        // ---------------------------------------------------------------
        // 6. Token efficiency trend
        // ---------------------------------------------------------------
        const totalTokens = thisWeek.reduce(
          (s: number, d: DailyRow) => s + (d.total_tokens || 0),
          0
        );
        const avgTokensPerPrompt =
          totalPrompts > 0 ? Math.round(totalTokens / totalPrompts) : 0;

        // ---------------------------------------------------------------
        // 7. Generate rich insight text
        // ---------------------------------------------------------------
        const insightText = generateSmartInsight(
          thisWeek as DailyRow[],
          (lastWeek || []) as DailyRow[],
          dimDeltas,
          totalPrompts,
          thisWeekAvgPes,
          lastWeekAvgPes,
          pesDelta,
          bestDay as DailyRow,
          toolSummary
        );

        // ---------------------------------------------------------------
        // 8. Build metadata JSON for richer client-side rendering
        // ---------------------------------------------------------------
        const digestMetadata = {
          thisWeekAvgPes: Math.round(thisWeekAvgPes),
          lastWeekAvgPes:
            lastWeekAvgPes !== null ? Math.round(lastWeekAvgPes) : null,
          pesDelta,
          totalPrompts,
          totalTokens,
          avgTokensPerPrompt,
          bestDay: {
            date: bestDay.date,
            avgPes: Math.round((bestDay as DailyRow).avg_pes),
          },
          mostImprovedDimension: mostImproved
            ? {
                label: mostImproved.label,
                delta: mostImproved.delta,
                percentChange: mostImproved.percentChange,
              }
            : null,
          weakestDimension: weakest
            ? {
                label: weakest.label,
                score: weakest.thisWeek,
              }
            : null,
          toolBreakdown: toolSummary,
          dimensionDeltas: dimDeltas.map((d) => ({
            label: d.label,
            thisWeek: d.thisWeek,
            lastWeek: d.lastWeek,
            delta: d.delta,
          })),
          activeDays: thisWeek.length,
          generatedAt: new Date().toISOString(),
        };

        // ---------------------------------------------------------------
        // 9. Upsert into improvement_trends
        // ---------------------------------------------------------------
        const weekKey = sevenDaysAgo;
        const { error: upsertError } = await supabase
          .from("improvement_trends")
          .upsert(
            {
              user_id: userId,
              week: weekKey,
              avg_pes: Math.round(thisWeekAvgPes),
              pes_delta: pesDelta ?? 0,
              top_improving_dimension: mostImproved?.label || "Specificity",
              prompt_count: totalPrompts,
              insight_text: insightText,
              metadata: digestMetadata,
              computed_at: new Date().toISOString(),
            },
            { onConflict: "user_id,week" }
          );

        if (upsertError) throw upsertError;

        // ---------------------------------------------------------------
        // 10. Send weekly digest email via SendGrid
        // ---------------------------------------------------------------
        const { data: authUser } = await supabase.auth.admin.getUserById(userId);
        const userEmail = authUser?.user?.email;
        const userName =
          authUser?.user?.user_metadata?.name ||
          authUser?.user?.user_metadata?.full_name ||
          userEmail?.split("@")[0] ||
          "there";

        if (!userEmail) {
          console.warn(`[Measurably][WeeklyDigest] No email for user ${userId}, skipping`);
          results.push({ user_id: userId, status: "skipped_no_email" });
          continue;
        }

        const weekEnd = new Date().toISOString().slice(0, 10);
        const weekRange = `${sevenDaysAgo} — ${weekEnd}`;

        const emailResult = await sendDigestEmail(supabase, userId, userEmail, {
          userName,
          weekRange,
          currentAes: Math.round(thisWeekAvgPes),
          aesDelta: pesDelta,
          totalPrompts,
          bestScore: Math.round((bestDay as DailyRow).avg_pes),
          bestDate: bestDay.date,
          topImprovingDimension: mostImproved?.delta > 0 ? mostImproved.label : null,
          topImprovingDelta: mostImproved?.delta > 0 ? mostImproved.delta : null,
          insightText,
          toolBreakdown: toolSummary,
        });

        results.push({
          user_id: userId,
          status: "ok",
          pesDelta,
          emailSent: emailResult.success,
        });
      } catch (userErr) {
        console.error(
          `[Measurably][WeeklyDigest] Error for user ${userId}:`,
          userErr
        );
        results.push({
          user_id: userId,
          status: `error: ${(userErr as Error).message}`,
        });
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        processed: results.length,
        results,
      }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 200,
      }
    );
  } catch (err) {
    console.error("[Measurably][WeeklyDigest] Fatal error:", err);
    return new Response(
      JSON.stringify({ success: false, error: (err as Error).message }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 500,
      }
    );
  }
});
