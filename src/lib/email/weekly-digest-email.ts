/**
 * Weekly Digest Email Template Generator
 *
 * Generates personalized HTML weekly digest emails from WeeklyInsight data.
 * Includes AES hero section, top/bottom dimension cards, streak status,
 * next-week goal, a personalized coaching tip, and an unsubscribe footer.
 */

import type { WeeklyInsight } from "@/lib/insights/generator";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://measurably.app";

// Brand palette (matches templates.ts)
const C = {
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
  red: "#ef4444",
  white: "#ffffff",
};

// ---------------------------------------------------------------------------
// Coaching tips per dimension (mirrors generator.ts DIMENSION_TIPS)
// ---------------------------------------------------------------------------

const DIMENSION_COACHING_TIPS: Record<string, string> = {
  Specificity:
    "Replace vague verbs like 'make' or 'do' with precise actions like 'generate', 'refactor', or 'analyze'. Include exact numbers and measurable success criteria.",
  "Context Engineering":
    "Start every prompt with a one-sentence project summary. Mention the target audience, environment, or deployment context before your request.",
  "Task Decomposition":
    "Add explicit constraints: 'under 200 words', 'no external libraries', 'TypeScript only'. Define what to avoid — exclusions are as helpful as inclusions.",
  "Iteration Quality":
    "Provide one concrete example of your desired output format. Show a before/after pair to illustrate the transformation you want.",
  "Token Efficiency":
    "Set a clear role: 'Act as a senior TypeScript engineer'. Define the AI's expertise level, communication style, and frame the task with stakes.",
  "Output Specification":
    "Specify the exact format: JSON, markdown table, bullet list, numbered steps. Show the structure you expect with a concrete schema example.",
};

function getDimensionCoachingTip(dimensionName: string): string {
  return (
    DIMENSION_COACHING_TIPS[dimensionName] ||
    "Focus on providing clearer context and specifying your desired output format explicitly."
  );
}

// ---------------------------------------------------------------------------
// Next-week goal suggestion based on weakest dimension
// ---------------------------------------------------------------------------

const DIMENSION_GOALS: Record<string, string> = {
  Specificity:
    "Write 5 prompts with explicit success criteria — tell the AI exactly when it has met your goal.",
  "Context Engineering":
    "Include a project summary sentence in every prompt you write this week.",
  "Task Decomposition":
    "Add at least one explicit constraint (format, length, scope) to every prompt.",
  "Iteration Quality":
    "Include one concrete example of your desired output in at least 3 prompts.",
  "Token Efficiency":
    "Set a specific role (e.g. 'Act as a senior engineer') at the start of your next 5 prompts.",
  "Output Specification":
    "Specify the exact output structure — JSON, bullet list, table, or code block — in every prompt this week.",
};

function getNextWeekGoal(weakestDimension: string): string {
  return (
    DIMENSION_GOALS[weakestDimension] ||
    "Focus on one dimension and try to improve it by 5 points through deliberate practice."
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function aesColor(score: number): string {
  if (score >= 80) return C.accentLight;
  if (score >= 65) return C.primaryLight;
  if (score >= 50) return C.warning;
  return C.red;
}

function dimensionBar(
  name: string,
  score: number,
  isTop: boolean,
  isBottom: boolean
): string {
  const color = isTop ? C.accentLight : isBottom ? C.warning : C.primaryLight;
  const bgColor = isTop
    ? "rgba(52,211,153,0.08)"
    : isBottom
    ? "rgba(245,158,11,0.08)"
    : "rgba(13,148,136,0.06)";
  const borderColor = isTop
    ? "rgba(52,211,153,0.15)"
    : isBottom
    ? "rgba(245,158,11,0.15)"
    : "rgba(13,148,136,0.12)";
  const label = isTop ? "TOP" : isBottom ? "FOCUS" : "";
  const labelHtml = label
    ? `<span style="font-size:10px;color:${color};font-weight:700;text-transform:uppercase;letter-spacing:0.06em;margin-left:6px;">${label}</span>`
    : "";
  const pct = Math.min(100, Math.max(0, score));

  return `
  <tr>
    <td style="padding:6px 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
        style="background:${bgColor};border:1px solid ${borderColor};border-radius:8px;padding:10px 14px;">
        <tr>
          <td>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
              <tr>
                <td style="font-size:13px;color:${C.text};font-weight:500;">${name}${labelHtml}</td>
                <td style="text-align:right;font-size:13px;font-weight:700;color:${color};">${score}</td>
              </tr>
            </table>
            <!-- Progress bar -->
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px;">
              <tr>
                <td style="background:rgba(255,255,255,0.06);border-radius:4px;height:4px;overflow:hidden;">
                  <div style="width:${pct}%;height:4px;background:${color};border-radius:4px;"></div>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </td>
  </tr>`;
}

function ctaButton(text: string, url: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px auto 0;">
  <tr>
    <td style="background:linear-gradient(135deg,${C.primary},${C.primaryDark});border-radius:10px;text-align:center;">
      <a href="${url}" style="display:inline-block;padding:14px 32px;color:${C.white};font-size:15px;font-weight:600;text-decoration:none;letter-spacing:0.01em;">
        ${text}
      </a>
    </td>
  </tr>
</table>`;
}

// ---------------------------------------------------------------------------
// Public interface
// ---------------------------------------------------------------------------

export interface WeeklyDigestEmailOptions {
  userName: string;
  weekRange: string;
  insight: WeeklyInsight;
  unsubscribeToken: string;
  /** Whether this email uses mock/fallback data (shown as a badge) */
  isMockData?: boolean;
}

/**
 * Generate the full HTML for a weekly digest email.
 *
 * Sections:
 *  1. AES hero with week-over-week delta
 *  2. Stats row (prompts · streak · best score)
 *  3. Dimension bars chart (top + bottom highlighted)
 *  4. Personalized coaching tip for weakest dimension
 *  5. Next-week goal suggestion
 *  6. CTA button → dashboard
 *  7. Footer with unsubscribe link
 */
export function generateWeeklyDigestEmail(
  opts: WeeklyDigestEmailOptions
): string {
  const { userName, weekRange, insight, unsubscribeToken, isMockData } = opts;

  const { aesChange, stats, dimensionChanges } = insight;
  const trendArrow = aesChange >= 0 ? "&#x2191;" : "&#x2193;";
  const trendColor = aesChange >= 0 ? C.accent : C.red;
  const deltaDisplay =
    aesChange >= 0 ? `+${aesChange}` : String(aesChange);

  const sortedDims = [...dimensionChanges].sort(
    (a, b) => b.thisWeek - a.thisWeek
  );
  const topDim = sortedDims[0];
  const bottomDim = sortedDims[sortedDims.length - 1];

  const coachingTip = getDimensionCoachingTip(bottomDim?.name ?? "Specificity");
  const nextWeekGoal = getNextWeekGoal(bottomDim?.name ?? "Specificity");

  const mockBadge = isMockData
    ? `<div style="text-align:center;margin-bottom:16px;">
        <span style="display:inline-block;padding:4px 12px;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.25);border-radius:20px;font-size:11px;color:${C.warning};text-transform:uppercase;letter-spacing:0.06em;">Based on sample data — score more prompts for real insights</span>
       </div>`
    : "";

  const dimensionBarsHtml = dimensionChanges
    .map((d) =>
      dimensionBar(
        d.name,
        d.thisWeek,
        d.name === topDim?.name,
        d.name === bottomDim?.name
      )
    )
    .join("");

  const streakLabel =
    stats.streakDays > 0
      ? `${stats.streakDays} day${stats.streakDays !== 1 ? "s" : ""}`
      : "No streak";
  const streakColor = stats.streakDays >= 7 ? C.warning : stats.streakDays >= 3 ? C.accentLight : C.textMuted;

  const unsubscribeUrl = `${APP_URL}/api/unsubscribe?token=${encodeURIComponent(unsubscribeToken)}&type=weekly_digest`;
  const settingsUrl = `${APP_URL}/dashboard/settings`;

  const content = `
    ${mockBadge}

    <!-- Headline -->
    <h1 style="margin:0 0 4px;font-size:22px;font-weight:700;color:${C.white};">
      Your Weekly AI Report
    </h1>
    <p style="margin:0 0 24px;font-size:13px;color:${C.textDim};">${weekRange}</p>

    <!-- AES Hero -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:20px;">
      <tr>
        <td style="text-align:center;padding:28px 20px;background:linear-gradient(135deg,rgba(13,148,136,0.12),rgba(6,182,212,0.08));border:1px solid rgba(13,148,136,0.2);border-radius:14px;">
          <div style="font-size:12px;color:${C.textMuted};text-transform:uppercase;letter-spacing:0.08em;margin-bottom:8px;">AI Effectiveness Score</div>
          <div style="font-size:52px;font-weight:800;color:${aesColor(stats.avgAES)};line-height:1;">${stats.avgAES}</div>
          <div style="margin-top:10px;font-size:14px;font-weight:600;color:${trendColor};">
            ${trendArrow} ${deltaDisplay} from last week
          </div>
          <div style="margin-top:6px;font-size:13px;color:${C.textMuted};font-style:italic;">${insight.headline}</div>
        </td>
      </tr>
    </table>

    <!-- Stats row -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:20px;">
      <tr>
        <td style="text-align:center;padding:12px 8px;width:33%;">
          <div style="font-size:26px;font-weight:700;color:${C.primaryLight};line-height:1.2;">${stats.totalPrompts}</div>
          <div style="font-size:11px;color:${C.textMuted};margin-top:4px;text-transform:uppercase;letter-spacing:0.05em;">Prompts</div>
        </td>
        <td style="text-align:center;padding:12px 8px;width:33%;border-left:1px solid ${C.cardBorder};border-right:1px solid ${C.cardBorder};">
          <div style="font-size:26px;font-weight:700;color:${streakColor};line-height:1.2;">${streakLabel}</div>
          <div style="font-size:11px;color:${C.textMuted};margin-top:4px;text-transform:uppercase;letter-spacing:0.05em;">Streak</div>
        </td>
        <td style="text-align:center;padding:12px 8px;width:33%;">
          <div style="font-size:26px;font-weight:700;color:${C.accent};line-height:1.2;">${stats.bestScore}</div>
          <div style="font-size:11px;color:${C.textMuted};margin-top:4px;text-transform:uppercase;letter-spacing:0.05em;">Best Score</div>
        </td>
      </tr>
    </table>

    <!-- Dimension Bars -->
    <div style="font-size:12px;color:${C.textMuted};text-transform:uppercase;letter-spacing:0.06em;margin-bottom:10px;font-weight:600;">Dimension Breakdown</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:20px;">
      ${dimensionBarsHtml}
    </table>

    <!-- Coaching Tip -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:16px;">
      <tr>
        <td style="padding:16px 20px;background:rgba(13,148,136,0.06);border-left:3px solid ${C.primary};border-radius:0 10px 10px 0;">
          <div style="font-size:11px;color:${C.primaryLight};text-transform:uppercase;letter-spacing:0.06em;margin-bottom:6px;font-weight:700;">&#x1F4A1; Coaching Tip for ${bottomDim?.name ?? "Specificity"}</div>
          <div style="font-size:13px;color:${C.text};line-height:1.7;">${coachingTip}</div>
        </td>
      </tr>
    </table>

    <!-- Next Week's Goal -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:4px;">
      <tr>
        <td style="padding:16px 20px;background:rgba(16,185,129,0.06);border-left:3px solid ${C.accent};border-radius:0 10px 10px 0;">
          <div style="font-size:11px;color:${C.accentLight};text-transform:uppercase;letter-spacing:0.06em;margin-bottom:6px;font-weight:700;">&#x1F3AF; Next Week's Goal</div>
          <div style="font-size:13px;color:${C.text};line-height:1.7;">${nextWeekGoal}</div>
        </td>
      </tr>
    </table>

    ${ctaButton("View Full Dashboard", `${APP_URL}/dashboard/insights`)}
  `;

  const preheader = `Your AES is ${stats.avgAES} (${deltaDisplay}) — ${stats.totalPrompts} prompts this week. See your full breakdown.`;

  // Full email with custom footer that includes unsubscribe link
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <title>Measurably Weekly Report</title>
</head>
<body style="margin:0;padding:0;background-color:${C.bg};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${preheader}</div>

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:${C.bg};">
    <tr>
      <td align="center" style="padding:40px 16px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background-color:${C.cardBg};border:1px solid ${C.cardBorder};border-radius:16px;overflow:hidden;">

          <!-- Header -->
          <tr>
            <td style="padding:28px 40px 20px;text-align:center;border-bottom:1px solid ${C.cardBorder};">
              <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto;">
                <tr>
                  <td style="width:32px;height:32px;background:linear-gradient(135deg,${C.primary},${C.primaryLight});border-radius:8px;text-align:center;vertical-align:middle;">
                    <span style="color:${C.white};font-size:16px;font-weight:700;line-height:32px;">M</span>
                  </td>
                  <td style="padding-left:12px;">
                    <span style="font-size:20px;font-weight:700;color:${C.white};letter-spacing:-0.02em;">Measurably</span>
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

          <!-- Footer with unsubscribe -->
          <tr>
            <td style="padding:20px 40px 28px;border-top:1px solid ${C.cardBorder};text-align:center;">
              <p style="margin:0 0 8px;font-size:12px;color:${C.textDim};">
                Measurably by <a href="https://ashlr.ai" style="color:${C.primaryLight};text-decoration:none;">AshlrAI</a> &mdash; Strava for AI Usage
              </p>
              <p style="margin:0;font-size:11px;color:${C.textDim};">
                <a href="${settingsUrl}" style="color:${C.textDim};text-decoration:underline;">Manage preferences</a>
                &nbsp;&middot;&nbsp;
                <a href="${unsubscribeUrl}" style="color:${C.textDim};text-decoration:underline;">Unsubscribe from weekly digest</a>
                &nbsp;&middot;&nbsp;
                <a href="${APP_URL}" style="color:${C.textDim};text-decoration:underline;">Open Measurably</a>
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
