/**
 * HTML Email Templates for Measurably
 *
 * Beautiful dark-themed templates with indigo accent branding.
 * All templates use inline styles for maximum email client compatibility.
 */

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://measurably.app';

// Brand colors
const COLORS = {
  bg: '#0b0f1a',
  cardBg: '#131928',
  cardBorder: '#1e293b',
  text: '#e2e8f0',
  textMuted: '#94a3b8',
  textDim: '#64748b',
  primary: '#6366f1',
  primaryLight: '#818cf8',
  primaryDark: '#4f46e5',
  accent: '#10b981',
  accentLight: '#34d399',
  warning: '#f59e0b',
  white: '#ffffff',
};

/**
 * Wrapper that surrounds all email content with Measurably branding.
 * Provides header, footer, and responsive container.
 */
export function emailWrapper(content: string, preheader?: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <title>Measurably</title>
  <!--[if mso]>
  <noscript>
    <xml>
      <o:OfficeDocumentSettings>
        <o:PixelsPerInch>96</o:PixelsPerInch>
      </o:OfficeDocumentSettings>
    </xml>
  </noscript>
  <![endif]-->
</head>
<body style="margin:0;padding:0;background-color:${COLORS.bg};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;">
  ${preheader ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${preheader}</div>` : ''}

  <!-- Outer container -->
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:${COLORS.bg};">
    <tr>
      <td align="center" style="padding:40px 16px;">

        <!-- Inner card -->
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

          <!-- Body content -->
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
 * Reusable CTA button
 */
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

/**
 * Stat block used in digest emails
 */
function statBlock(label: string, value: string, color?: string): string {
  return `<td style="text-align:center;padding:12px 8px;">
  <div style="font-size:28px;font-weight:700;color:${color || COLORS.primaryLight};line-height:1.2;">${value}</div>
  <div style="font-size:12px;color:${COLORS.textMuted};margin-top:4px;text-transform:uppercase;letter-spacing:0.05em;">${label}</div>
</td>`;
}

// ─── Individual Templates ──────────────────────────────────────────────

/**
 * Welcome email — sent when a user first signs up
 */
export function welcomeEmail(userName: string): string {
  const content = `
    <h1 style="margin:0 0 8px;font-size:24px;font-weight:700;color:${COLORS.white};">
      Welcome to Measurably, ${userName}!
    </h1>
    <p style="margin:0 0 24px;font-size:15px;color:${COLORS.textMuted};line-height:1.6;">
      You've just taken the first step toward mastering AI. Measurably tracks your prompt effectiveness across every AI tool you use and helps you improve over time &mdash; like a fitness tracker for your AI skills.
    </p>

    <!-- Value props -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
      <tr>
        <td style="padding:16px;background:rgba(99,102,241,0.08);border:1px solid rgba(99,102,241,0.15);border-radius:12px;margin-bottom:12px;">
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td style="vertical-align:top;padding-right:12px;font-size:20px;">&#x1F4CA;</td>
              <td>
                <div style="font-size:14px;font-weight:600;color:${COLORS.white};margin-bottom:2px;">Track Your AES Score</div>
                <div style="font-size:13px;color:${COLORS.textMuted};line-height:1.5;">Your AI Effectiveness Score measures how well you prompt across 6 key dimensions.</div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
      <tr><td style="height:12px;"></td></tr>
      <tr>
        <td style="padding:16px;background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.15);border-radius:12px;margin-bottom:12px;">
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td style="vertical-align:top;padding-right:12px;font-size:20px;">&#x1F3AF;</td>
              <td>
                <div style="font-size:14px;font-weight:600;color:${COLORS.white};margin-bottom:2px;">Set Goals &amp; Build Streaks</div>
                <div style="font-size:13px;color:${COLORS.textMuted};line-height:1.5;">Challenge yourself with goals, earn achievements, and watch your consistency grow.</div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
      <tr><td style="height:12px;"></td></tr>
      <tr>
        <td style="padding:16px;background:rgba(245,158,11,0.08);border:1px solid rgba(245,158,11,0.15);border-radius:12px;">
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td style="vertical-align:top;padding-right:12px;font-size:20px;">&#x1F9E0;</td>
              <td>
                <div style="font-size:14px;font-weight:600;color:${COLORS.white};margin-bottom:2px;">AI Coaching Tips</div>
                <div style="font-size:13px;color:${COLORS.textMuted};line-height:1.5;">Get personalised insights on which prompt dimensions to focus on next.</div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>

    <p style="margin:0 0 4px;font-size:14px;color:${COLORS.textMuted};line-height:1.6;">
      Install the browser extension to start scoring your prompts automatically &mdash; it takes under a minute.
    </p>

    ${ctaButton('Install the Extension', `${APP_URL}/extension`)}
  `;

  return emailWrapper(content, `Welcome to Measurably, ${userName}! Start tracking your AI effectiveness.`);
}

/**
 * Weekly digest email — summary of the past week's AI usage
 */
export interface WeeklyDigestData {
  userName: string;
  weekRange: string;
  currentAes: number;
  previousAes: number;
  aesDelta: number;
  totalPrompts: number;
  topDimension: string;
  topDimensionScore: number;
  weakestDimension: string;
  weakestDimensionScore: number;
  streakDays: number;
  coachingTip: string;
}

export function weeklyDigestEmail(data: WeeklyDigestData): string {
  const trendArrow = data.aesDelta >= 0 ? '&#x2191;' : '&#x2193;';
  const trendColor = data.aesDelta >= 0 ? COLORS.accent : '#ef4444';
  const deltaDisplay = data.aesDelta >= 0 ? `+${data.aesDelta.toFixed(1)}` : data.aesDelta.toFixed(1);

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
          <div style="font-size:48px;font-weight:800;color:${COLORS.primaryLight};line-height:1;">${data.currentAes.toFixed(0)}</div>
          <div style="margin-top:8px;font-size:14px;font-weight:600;color:${trendColor};">
            ${trendArrow} ${deltaDisplay} from last week
          </div>
        </td>
      </tr>
    </table>

    <!-- Stats row -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
      <tr>
        ${statBlock('Prompts', data.totalPrompts.toLocaleString())}
        ${statBlock('Streak', `${data.streakDays}d`, COLORS.warning)}
        ${statBlock('Best Dim.', `${data.topDimensionScore.toFixed(0)}`, COLORS.accent)}
      </tr>
    </table>

    <!-- Dimension highlights -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
      <tr>
        <td style="padding:16px;background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.12);border-radius:10px;">
          <div style="font-size:12px;color:${COLORS.accentLight};text-transform:uppercase;letter-spacing:0.06em;margin-bottom:4px;">Strongest</div>
          <div style="font-size:15px;font-weight:600;color:${COLORS.white};">${data.topDimension} &mdash; ${data.topDimensionScore.toFixed(0)}/100</div>
        </td>
      </tr>
      <tr><td style="height:8px;"></td></tr>
      <tr>
        <td style="padding:16px;background:rgba(245,158,11,0.08);border:1px solid rgba(245,158,11,0.12);border-radius:10px;">
          <div style="font-size:12px;color:${COLORS.warning};text-transform:uppercase;letter-spacing:0.06em;margin-bottom:4px;">Focus Area</div>
          <div style="font-size:15px;font-weight:600;color:${COLORS.white};">${data.weakestDimension} &mdash; ${data.weakestDimensionScore.toFixed(0)}/100</div>
        </td>
      </tr>
    </table>

    <!-- Coaching tip -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:8px;">
      <tr>
        <td style="padding:16px 20px;background:rgba(99,102,241,0.06);border-left:3px solid ${COLORS.primary};border-radius:0 10px 10px 0;">
          <div style="font-size:12px;color:${COLORS.primaryLight};text-transform:uppercase;letter-spacing:0.06em;margin-bottom:6px;">&#x1F4A1; Coaching Tip</div>
          <div style="font-size:14px;color:${COLORS.text};line-height:1.6;">${data.coachingTip}</div>
        </td>
      </tr>
    </table>

    ${ctaButton('View Full Dashboard', `${APP_URL}/dashboard`)}
  `;

  return emailWrapper(
    content,
    `Your AES is ${data.currentAes.toFixed(0)} (${deltaDisplay}) — ${data.totalPrompts} prompts this week.`
  );
}

/**
 * Score milestone email — celebrate hitting a new AES milestone
 */
export function scoreMilestoneEmail(score: number, milestone: number): string {
  const milestoneLabels: Record<number, string> = {
    50: 'Competent Prompter',
    60: 'Skilled Prompter',
    70: 'Advanced Prompter',
    80: 'Expert Prompter',
    90: 'Master Prompter',
    95: 'Elite Prompter',
  };

  const label = milestoneLabels[milestone] || `AES ${milestone}`;

  const content = `
    <!-- Celebration header -->
    <div style="text-align:center;margin-bottom:24px;">
      <div style="font-size:48px;line-height:1;">&#x1F3C6;</div>
    </div>

    <h1 style="margin:0 0 8px;font-size:24px;font-weight:700;color:${COLORS.white};text-align:center;">
      You hit AES ${milestone}!
    </h1>
    <p style="margin:0 0 28px;font-size:15px;color:${COLORS.textMuted};text-align:center;line-height:1.6;">
      Congratulations! Your AI Effectiveness Score just crossed <strong style="color:${COLORS.primaryLight};">${milestone}</strong>. You're now a <strong style="color:${COLORS.accentLight};">${label}</strong>.
    </p>

    <!-- Score display -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:28px;">
      <tr>
        <td style="text-align:center;padding:32px;background:linear-gradient(135deg,rgba(99,102,241,0.15),rgba(16,185,129,0.1));border:1px solid rgba(99,102,241,0.25);border-radius:14px;">
          <div style="font-size:56px;font-weight:800;color:${COLORS.primaryLight};line-height:1;">${score.toFixed(0)}</div>
          <div style="margin-top:8px;font-size:13px;color:${COLORS.textMuted};text-transform:uppercase;letter-spacing:0.08em;">Current AES</div>
        </td>
      </tr>
    </table>

    <p style="margin:0;font-size:14px;color:${COLORS.textMuted};text-align:center;line-height:1.6;">
      Keep pushing &mdash; every prompt is an opportunity to sharpen your AI skills.
    </p>

    ${ctaButton('View Your Progress', `${APP_URL}/dashboard`)}
  `;

  return emailWrapper(content, `You hit AES ${milestone}! You're now a ${label}.`);
}

/**
 * Streak milestone email — celebrate consistent usage
 */
export function streakMilestoneEmail(streakDays: number, milestoneName: string): string {
  const streakEmoji: Record<number, string> = {
    3: '&#x1F525;',   // fire
    7: '&#x1F525;',   // fire
    14: '&#x26A1;',   // lightning
    30: '&#x1F48E;',  // gem
    60: '&#x1F31F;',  // star
    90: '&#x1F451;',  // crown
    180: '&#x1F3C6;', // trophy
    365: '&#x1F947;', // gold medal
  };

  const emoji = streakEmoji[streakDays] || '&#x1F525;';

  const content = `
    <!-- Celebration header -->
    <div style="text-align:center;margin-bottom:24px;">
      <div style="font-size:48px;line-height:1;">${emoji}</div>
    </div>

    <h1 style="margin:0 0 8px;font-size:24px;font-weight:700;color:${COLORS.white};text-align:center;">
      ${streakDays}-Day Streak!
    </h1>
    <p style="margin:0 0 8px;font-size:16px;font-weight:600;color:${COLORS.accentLight};text-align:center;">
      ${milestoneName}
    </p>
    <p style="margin:0 0 28px;font-size:15px;color:${COLORS.textMuted};text-align:center;line-height:1.6;">
      You've used AI intentionally for <strong style="color:${COLORS.white};">${streakDays} days in a row</strong>. Consistency is the fastest path to mastery.
    </p>

    <!-- Streak display -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:28px;">
      <tr>
        <td style="text-align:center;padding:28px;background:linear-gradient(135deg,rgba(245,158,11,0.12),rgba(239,68,68,0.08));border:1px solid rgba(245,158,11,0.2);border-radius:14px;">
          <div style="font-size:48px;font-weight:800;color:${COLORS.warning};line-height:1;">${streakDays}</div>
          <div style="margin-top:6px;font-size:13px;color:${COLORS.textMuted};text-transform:uppercase;letter-spacing:0.08em;">Days Straight</div>
        </td>
      </tr>
    </table>

    <p style="margin:0;font-size:14px;color:${COLORS.textMuted};text-align:center;line-height:1.6;">
      Don't break the chain &mdash; open Measurably tomorrow to keep it going.
    </p>

    ${ctaButton('Keep the Streak Alive', `${APP_URL}/dashboard`)}
  `;

  return emailWrapper(content, `${streakDays}-day streak! ${milestoneName} — keep it going!`);
}

/**
 * Goal completed email — celebrate reaching a user-defined goal
 */
export function goalCompletedEmail(goalName: string): string {
  const content = `
    <!-- Celebration header -->
    <div style="text-align:center;margin-bottom:24px;">
      <div style="font-size:48px;line-height:1;">&#x2705;</div>
    </div>

    <h1 style="margin:0 0 8px;font-size:24px;font-weight:700;color:${COLORS.white};text-align:center;">
      Goal Completed!
    </h1>
    <p style="margin:0 0 28px;font-size:15px;color:${COLORS.textMuted};text-align:center;line-height:1.6;">
      You did it! You've completed your goal:
    </p>

    <!-- Goal card -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:28px;">
      <tr>
        <td style="text-align:center;padding:24px 32px;background:linear-gradient(135deg,rgba(16,185,129,0.12),rgba(52,211,153,0.06));border:1px solid rgba(16,185,129,0.2);border-radius:14px;">
          <div style="font-size:18px;font-weight:700;color:${COLORS.accentLight};line-height:1.4;">&ldquo;${goalName}&rdquo;</div>
        </td>
      </tr>
    </table>

    <p style="margin:0;font-size:14px;color:${COLORS.textMuted};text-align:center;line-height:1.6;">
      Great work. Set your next goal to keep the momentum going.
    </p>

    ${ctaButton('Set a New Goal', `${APP_URL}/dashboard/goals`)}
  `;

  return emailWrapper(content, `Goal completed: "${goalName}" — nice work!`);
}
