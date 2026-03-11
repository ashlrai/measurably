/**
 * HTML Email Templates for Measurably
 *
 * Beautiful dark-themed templates with teal accent branding.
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
  primary: '#0d9488',
  primaryLight: '#14b8a6',
  primaryDark: '#0f766e',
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
 * Welcome email — sent immediately on signup.
 * 3 clear steps: install extension, use any AI tool, check your score.
 */
export function welcomeEmail(userName: string): string {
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

    ${ctaButton('Install the Extension', `${APP_URL}/extension`)}
  `;

  return emailWrapper(content, `Welcome to Measurably, ${userName}! 3 steps to start tracking your AI effectiveness.`);
}

/**
 * Day 3 onboarding email — check in on progress.
 * If user has an AES score, show it and encourage improvement.
 * If no score, remind them to install the extension.
 */
export function dayThreeEmail(userName: string, aesScore?: number): string {
  const hasScore = aesScore !== undefined && aesScore > 0;

  const scoreSection = hasScore
    ? `
    <!-- AES Score display -->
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

    ${ctaButton('View Your Dashboard', `${APP_URL}/dashboard`)}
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

    ${ctaButton('Install the Extension', `${APP_URL}/extension`)}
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

/**
 * Day 7 onboarding email — weekly progress recap.
 * Shows score progress if available, tips for improvement, CTA to analytics.
 */
export function daySevenEmail(userName: string, aesScore?: number, weeklyChange?: number): string {
  const hasScore = aesScore !== undefined && aesScore > 0;
  const hasChange = weeklyChange !== undefined && weeklyChange !== 0;

  const trendArrow = hasChange ? (weeklyChange! >= 0 ? '&#x2191;' : '&#x2193;') : '';
  const trendColor = hasChange ? (weeklyChange! >= 0 ? COLORS.accent : '#ef4444') : COLORS.textMuted;
  const deltaDisplay = hasChange ? (weeklyChange! >= 0 ? `+${weeklyChange}` : `${weeklyChange}`) : '';

  const scoreSection = hasScore
    ? `
    <!-- AES Score hero -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
      <tr>
        <td style="text-align:center;padding:24px 20px;background:linear-gradient(135deg,rgba(13,148,136,0.12),rgba(6,182,212,0.08));border:1px solid rgba(13,148,136,0.2);border-radius:14px;">
          <div style="font-size:13px;color:${COLORS.textMuted};text-transform:uppercase;letter-spacing:0.08em;margin-bottom:8px;">Your AES After 1 Week</div>
          <div style="font-size:48px;font-weight:800;color:${COLORS.primaryLight};line-height:1;">${aesScore}</div>
          ${hasChange ? `<div style="margin-top:8px;font-size:14px;font-weight:600;color:${trendColor};">${trendArrow} ${deltaDisplay} this week</div>` : ''}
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

    ${ctaButton(hasScore ? 'Explore Your Analytics' : 'Install the Extension', hasScore ? `${APP_URL}/dashboard/analytics` : `${APP_URL}/extension`)}
  `;

  return emailWrapper(
    content,
    hasScore
      ? `Your first week: AES ${aesScore}${hasChange ? ` (${deltaDisplay})` : ''}. See your analytics.`
      : `Your first week with Measurably. Install the extension to start.`
  );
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
        <td style="text-align:center;padding:28px 20px;background:linear-gradient(135deg,rgba(13,148,136,0.12),rgba(6,182,212,0.08));border:1px solid rgba(13,148,136,0.2);border-radius:14px;">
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
        <td style="padding:16px 20px;background:rgba(13,148,136,0.06);border-left:3px solid ${COLORS.primary};border-radius:0 10px 10px 0;">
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
        <td style="text-align:center;padding:32px;background:linear-gradient(135deg,rgba(13,148,136,0.15),rgba(16,185,129,0.1));border:1px solid rgba(13,148,136,0.25);border-radius:14px;">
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

/**
 * Subscription downgraded email — sent when a Pro subscription is cancelled.
 * Warm tone, lists lost features, encourages resubscription.
 */
export function subscriptionDowngradedEmail(userName: string): string {
  const content = `
    <h1 style="margin:0 0 8px;font-size:24px;font-weight:700;color:${COLORS.white};">
      Your Pro subscription has ended
    </h1>
    <p style="margin:0 0 24px;font-size:15px;color:${COLORS.textMuted};line-height:1.6;">
      Hey ${userName}, your Measurably Pro subscription has been cancelled. Your account is still active and all your data is safe &mdash; you've been moved to the free plan.
    </p>

    <!-- What you'll lose -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
      <tr>
        <td style="padding:20px;background:rgba(245,158,11,0.08);border:1px solid rgba(245,158,11,0.15);border-radius:12px;">
          <div style="font-size:13px;color:${COLORS.warning};text-transform:uppercase;letter-spacing:0.06em;margin-bottom:12px;font-weight:600;">Features no longer available</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="padding:6px 0;font-size:14px;color:${COLORS.text};line-height:1.5;">
                &#x2717;&nbsp;&nbsp;Advanced Analytics &amp; dimension trends
              </td>
            </tr>
            <tr>
              <td style="padding:6px 0;font-size:14px;color:${COLORS.text};line-height:1.5;">
                &#x2717;&nbsp;&nbsp;AI-powered scoring &amp; coaching tips
              </td>
            </tr>
            <tr>
              <td style="padding:6px 0;font-size:14px;color:${COLORS.text};line-height:1.5;">
                &#x2717;&nbsp;&nbsp;Data export (CSV / JSON)
              </td>
            </tr>
            <tr>
              <td style="padding:6px 0;font-size:14px;color:${COLORS.text};line-height:1.5;">
                &#x2717;&nbsp;&nbsp;Weekly digest emails
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>

    <!-- What stays -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:28px;">
      <tr>
        <td style="padding:20px;background:rgba(13,148,136,0.08);border:1px solid rgba(13,148,136,0.15);border-radius:12px;">
          <div style="font-size:13px;color:${COLORS.primaryLight};text-transform:uppercase;letter-spacing:0.06em;margin-bottom:12px;font-weight:600;">Still included on free</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="padding:6px 0;font-size:14px;color:${COLORS.text};line-height:1.5;">
                &#x2713;&nbsp;&nbsp;Your AES score &amp; prompt history
              </td>
            </tr>
            <tr>
              <td style="padding:6px 0;font-size:14px;color:${COLORS.text};line-height:1.5;">
                &#x2713;&nbsp;&nbsp;Chrome extension tracking
              </td>
            </tr>
            <tr>
              <td style="padding:6px 0;font-size:14px;color:${COLORS.text};line-height:1.5;">
                &#x2713;&nbsp;&nbsp;Streaks, achievements &amp; leaderboard
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>

    <p style="margin:0 0 4px;font-size:14px;color:${COLORS.textMuted};text-align:center;line-height:1.6;">
      We'd love to have you back. You can resubscribe anytime from your settings.
    </p>

    ${ctaButton('Resubscribe', `https://measurably.dev/dashboard/settings`)}
  `;

  return emailWrapper(content, `Your Measurably Pro subscription has ended. Your data is safe — resubscribe anytime.`);
}
