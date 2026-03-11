/**
 * Convenience Functions for Sending Emails
 *
 * Easy-to-use functions for sending specific email types.
 * Uses inline HTML templates (no SendGrid template config needed).
 */

import { sendHtmlEmail, getUserInfo, type SendEmailResult } from './sendgrid';
import {
  welcomeEmail,
  weeklyDigestEmail,
  scoreMilestoneEmail,
  streakMilestoneEmail,
  goalCompletedEmail,
  subscriptionDowngradedEmail,
  type WeeklyDigestData,
} from './templates';

/**
 * Send welcome email to a new user
 */
export async function sendWelcomeEmail(userId: string): Promise<SendEmailResult> {
  const userInfo = await getUserInfo(userId);
  if (!userInfo.email) {
    return { success: false, error: 'User email not found' };
  }

  const userName = userInfo.name || userInfo.email.split('@')[0];
  const htmlContent = welcomeEmail(userName);

  return sendHtmlEmail({
    to: userInfo.email,
    subject: `Welcome to Measurably, ${userName}!`,
    htmlContent,
    emailType: 'welcome',
    userId,
  });
}

/**
 * Send weekly digest email with AES summary
 */
export async function sendWeeklyDigestEmail(
  userId: string,
  digestData: Omit<WeeklyDigestData, 'userName'>
): Promise<SendEmailResult> {
  const userInfo = await getUserInfo(userId);
  if (!userInfo.email) {
    return { success: false, error: 'User email not found' };
  }

  const userName = userInfo.name || userInfo.email.split('@')[0];

  const htmlContent = weeklyDigestEmail({
    userName,
    ...digestData,
  });

  return sendHtmlEmail({
    to: userInfo.email,
    subject: `Your Weekly AI Report — AES ${digestData.currentAes.toFixed(0)}`,
    htmlContent,
    emailType: 'weekly_digest',
    userId,
  });
}

/**
 * Send score milestone celebration email
 */
export async function sendScoreMilestoneEmail(
  userId: string,
  score: number,
  milestone: number
): Promise<SendEmailResult> {
  const userInfo = await getUserInfo(userId);
  if (!userInfo.email) {
    return { success: false, error: 'User email not found' };
  }

  const htmlContent = scoreMilestoneEmail(score, milestone);

  return sendHtmlEmail({
    to: userInfo.email,
    subject: `You hit AES ${milestone}!`,
    htmlContent,
    emailType: 'score_milestone',
    userId,
  });
}

/**
 * Send streak milestone celebration email
 */
export async function sendStreakMilestoneEmail(
  userId: string,
  days: number,
  name: string
): Promise<SendEmailResult> {
  const userInfo = await getUserInfo(userId);
  if (!userInfo.email) {
    return { success: false, error: 'User email not found' };
  }

  const htmlContent = streakMilestoneEmail(days, name);

  return sendHtmlEmail({
    to: userInfo.email,
    subject: `${days}-Day Streak! ${name}`,
    htmlContent,
    emailType: 'streak_milestone',
    userId,
  });
}

/**
 * Send goal completed celebration email
 */
export async function sendGoalCompletedEmail(
  userId: string,
  goalName: string
): Promise<SendEmailResult> {
  const userInfo = await getUserInfo(userId);
  if (!userInfo.email) {
    return { success: false, error: 'User email not found' };
  }

  const htmlContent = goalCompletedEmail(goalName);

  return sendHtmlEmail({
    to: userInfo.email,
    subject: `Goal Completed: ${goalName}`,
    htmlContent,
    emailType: 'goal_completed',
    userId,
  });
}

/**
 * Send subscription downgraded notification email
 */
export async function sendSubscriptionDowngradedEmail(userId: string): Promise<SendEmailResult> {
  const userInfo = await getUserInfo(userId);
  if (!userInfo.email) {
    return { success: false, error: 'User email not found' };
  }

  const userName = userInfo.name || userInfo.email.split('@')[0];
  const htmlContent = subscriptionDowngradedEmail(userName);

  return sendHtmlEmail({
    to: userInfo.email,
    subject: 'Your Measurably Pro subscription has ended',
    htmlContent,
    emailType: 'subscription_downgraded',
    userId,
  });
}
