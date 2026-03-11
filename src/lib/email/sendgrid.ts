/**
 * SendGrid Email Integration
 *
 * Handles sending emails via SendGrid with template support,
 * logging, and preference checking.
 */

import { createClient } from '@supabase/supabase-js';

// SendGrid email types for Measurably
export type EmailType =
  | 'welcome'
  | 'onboarding_day3'
  | 'onboarding_day7'
  | 'weekly_digest'
  | 'score_milestone'
  | 'streak_milestone'
  | 'achievement_unlocked'
  | 'coaching_tip'
  | 'goal_completed'
  | 'export_ready'
  | 'account_updated'
  | 'subscription_downgraded';

// Template IDs for each email type (configure in SendGrid dashboard)
export const EMAIL_TEMPLATES: Record<EmailType, string> = {
  welcome: process.env.SENDGRID_TEMPLATE_WELCOME || 'd-welcome',
  weekly_digest: process.env.SENDGRID_TEMPLATE_WEEKLY_DIGEST || 'd-weekly-digest',
  score_milestone: process.env.SENDGRID_TEMPLATE_SCORE_MILESTONE || 'd-score-milestone',
  streak_milestone: process.env.SENDGRID_TEMPLATE_STREAK_MILESTONE || 'd-streak-milestone',
  achievement_unlocked: process.env.SENDGRID_TEMPLATE_ACHIEVEMENT || 'd-achievement',
  coaching_tip: process.env.SENDGRID_TEMPLATE_COACHING_TIP || 'd-coaching-tip',
  onboarding_day3: process.env.SENDGRID_TEMPLATE_ONBOARDING_DAY3 || 'd-onboarding-day3',
  onboarding_day7: process.env.SENDGRID_TEMPLATE_ONBOARDING_DAY7 || 'd-onboarding-day7',
  goal_completed: process.env.SENDGRID_TEMPLATE_GOAL_COMPLETED || 'd-goal-completed',
  export_ready: process.env.SENDGRID_TEMPLATE_EXPORT_READY || 'd-export-ready',
  account_updated: process.env.SENDGRID_TEMPLATE_ACCOUNT_UPDATED || 'd-account-updated',
  subscription_downgraded: process.env.SENDGRID_TEMPLATE_SUBSCRIPTION_DOWNGRADED || 'd-subscription-downgraded',
};

// Email sending options
export interface SendEmailOptions {
  to: string;
  emailType: EmailType;
  subject: string;
  dynamicData: Record<string, unknown>;
  userId?: string;
}

// Email send result
export interface SendEmailResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

/**
 * Create a Supabase admin client for server-side operations.
 * Measurably doesn't have a shared createAdminClient helper,
 * so we build one inline using service role credentials.
 */
function getAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

/**
 * Send an email via SendGrid using a dynamic template
 */
export async function sendEmail(options: SendEmailOptions): Promise<SendEmailResult> {
  const { to, emailType, subject, dynamicData, userId } = options;
  const supabase = getAdminClient();

  // Check if we have API key
  const apiKey = process.env.SENDGRID_API_KEY;
  if (!apiKey) {
    console.warn('SendGrid API key not configured');
    return { success: false, error: 'SendGrid not configured' };
  }

  const fromEmail = process.env.SENDGRID_FROM_EMAIL || 'support@ashlr.ai';
  const templateId = EMAIL_TEMPLATES[emailType];

  // Create email log record (pending)
  const { data: logRecord, error: logError } = await supabase
    .from('email_logs')
    .insert({
      user_id: userId || null,
      email_type: emailType,
      to_email: to,
      subject,
      template_id: templateId,
      status: 'pending',
      metadata: dynamicData,
    })
    .select()
    .single();

  if (logError) {
    console.error('Failed to create email log:', logError);
  }

  try {
    const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        personalizations: [
          {
            to: [{ email: to }],
            dynamic_template_data: {
              subject,
              ...dynamicData,
            },
          },
        ],
        from: { email: fromEmail, name: 'Measurably' },
        template_id: templateId,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`SendGrid error: ${response.status} - ${errorText}`);
    }

    // Get message ID from headers
    const messageId = response.headers.get('x-message-id') || undefined;

    // Update log record to sent
    if (logRecord?.id) {
      await supabase
        .from('email_logs')
        .update({
          status: 'sent',
          sendgrid_message_id: messageId,
          sent_at: new Date().toISOString(),
        })
        .eq('id', logRecord.id);
    }

    return { success: true, messageId };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    console.error('Failed to send email:', errorMessage);

    // Update log record to failed
    if (logRecord?.id) {
      await supabase
        .from('email_logs')
        .update({
          status: 'failed',
          error_message: errorMessage,
        })
        .eq('id', logRecord.id);
    }

    return { success: false, error: errorMessage };
  }
}

/**
 * Send raw HTML email via SendGrid.
 * Used when SendGrid dynamic templates aren't configured —
 * we render inline HTML on the server instead.
 */
export async function sendHtmlEmail(options: {
  to: string;
  subject: string;
  htmlContent: string;
  emailType: EmailType;
  userId?: string;
}): Promise<SendEmailResult> {
  const { to, subject, htmlContent, emailType, userId } = options;
  const supabase = getAdminClient();

  const apiKey = process.env.SENDGRID_API_KEY;
  if (!apiKey) {
    console.warn('SendGrid API key not configured');
    return { success: false, error: 'SendGrid not configured' };
  }

  const fromEmail = process.env.SENDGRID_FROM_EMAIL || 'support@ashlr.ai';

  // Create email log record
  const { data: logRecord, error: logError } = await supabase
    .from('email_logs')
    .insert({
      user_id: userId || null,
      email_type: emailType,
      to_email: to,
      subject,
      template_id: 'inline-html',
      status: 'pending',
      metadata: { html_length: htmlContent.length },
    })
    .select()
    .single();

  if (logError) {
    console.error('Failed to create email log:', logError);
  }

  try {
    const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: to }] }],
        from: { email: fromEmail, name: 'Measurably' },
        subject,
        content: [{ type: 'text/html', value: htmlContent }],
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`SendGrid error: ${response.status} - ${errorText}`);
    }

    const messageId = response.headers.get('x-message-id') || undefined;

    if (logRecord?.id) {
      await supabase
        .from('email_logs')
        .update({
          status: 'sent',
          sendgrid_message_id: messageId,
          sent_at: new Date().toISOString(),
        })
        .eq('id', logRecord.id);
    }

    return { success: true, messageId };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    console.error('Failed to send HTML email:', errorMessage);

    if (logRecord?.id) {
      await supabase
        .from('email_logs')
        .update({
          status: 'failed',
          error_message: errorMessage,
        })
        .eq('id', logRecord.id);
    }

    return { success: false, error: errorMessage };
  }
}

/**
 * Check if user has enabled notifications for a specific email type
 */
export async function checkUserNotificationPreference(
  userId: string,
  notificationType: EmailType
): Promise<boolean> {
  const supabase = getAdminClient();

  const { data: prefs } = await supabase
    .from('notification_preferences')
    .select('*')
    .eq('user_id', userId)
    .single();

  if (!prefs) {
    return true; // Default to enabled if no preferences set
  }

  // Map email types to preference fields
  const preferenceMap: Record<EmailType, string> = {
    welcome: 'email_enabled',
    weekly_digest: 'weekly_digest_email',
    onboarding_day3: 'email_enabled',
    onboarding_day7: 'email_enabled',
    score_milestone: 'milestone_alerts',
    streak_milestone: 'milestone_alerts',
    achievement_unlocked: 'achievement_alerts',
    coaching_tip: 'coaching_emails',
    goal_completed: 'goal_alerts',
    export_ready: 'email_enabled',
    account_updated: 'email_enabled',
    subscription_downgraded: 'email_enabled',
  };

  const prefKey = preferenceMap[notificationType];
  return (prefs as Record<string, unknown>)[prefKey] !== false;
}

/**
 * Send email with preference check — silently skips if the user has
 * opted out of this notification type.
 */
export async function sendEmailWithPreferenceCheck(
  options: SendEmailOptions
): Promise<SendEmailResult> {
  if (options.userId) {
    const enabled = await checkUserNotificationPreference(options.userId, options.emailType);
    if (!enabled) {
      return { success: true }; // Silently skip if disabled
    }
  }

  return sendEmail(options);
}

/**
 * Get user email from Supabase auth
 */
export async function getUserEmail(userId: string): Promise<string | null> {
  const supabase = getAdminClient();

  const { data } = await supabase.auth.admin.getUserById(userId);
  return data?.user?.email || null;
}

/**
 * Get user info (name and email) from Supabase auth + users table
 */
export async function getUserInfo(userId: string): Promise<{
  email: string | null;
  name: string | null;
}> {
  const supabase = getAdminClient();

  // First try auth metadata
  const { data: authData } = await supabase.auth.admin.getUserById(userId);
  const user = authData?.user;

  // Also check the users table for display_name
  const { data: profile } = await supabase
    .from('users')
    .select('display_name, email')
    .eq('id', userId)
    .single();

  return {
    email: user?.email || profile?.email || null,
    name:
      profile?.display_name ||
      user?.user_metadata?.name ||
      user?.user_metadata?.full_name ||
      null,
  };
}

/**
 * Send email to user by ID (with preference check).
 * Resolves the user's email from auth automatically.
 */
export async function sendEmailToUser(
  userId: string,
  emailType: EmailType,
  subject: string,
  dynamicData: Record<string, unknown>
): Promise<SendEmailResult> {
  const email = await getUserEmail(userId);
  if (!email) {
    return { success: false, error: 'User email not found' };
  }

  return sendEmailWithPreferenceCheck({
    to: email,
    emailType,
    subject,
    dynamicData,
    userId,
  });
}

// Export alias for convenience
export { EMAIL_TEMPLATES as emailTemplates };
