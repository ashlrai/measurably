/**
 * Email Module Index
 *
 * Re-exports all email functionality for easy importing.
 */

export {
  sendEmail,
  sendEmailWithPreferenceCheck,
  sendEmailToUser,
  sendHtmlEmail,
  checkUserNotificationPreference,
  getUserEmail,
  getUserInfo,
  EMAIL_TEMPLATES,
  emailTemplates,
  type EmailType,
  type SendEmailOptions,
  type SendEmailResult,
} from './sendgrid';

export {
  emailWrapper,
  welcomeEmail,
  weeklyDigestEmail,
  scoreMilestoneEmail,
  streakMilestoneEmail,
  goalCompletedEmail,
  type WeeklyDigestData,
} from './templates';

export {
  sendWelcomeEmail,
  sendWeeklyDigestEmail,
  sendScoreMilestoneEmail,
  sendStreakMilestoneEmail,
  sendGoalCompletedEmail,
} from './send';
