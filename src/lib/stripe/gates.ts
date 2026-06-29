import type { SubscriptionTier } from "./config";

/**
 * Feature gates by tier.
 *
 * Usage:
 *   const tier = user.subscription_tier ?? "free";
 *   if (!hasAccess(tier, "analytics")) { show upgrade prompt }
 */

type Feature =
  | "analytics"
  | "export"
  | "coaching"
  | "weekly_digest"
  | "unlimited_history"
  | "team_dashboard"
  | "compare"
  | "ai_rewrite"
  | "ai_score"
  | "regression_coaching";

const featureAccess: Record<Feature, SubscriptionTier[]> = {
  analytics: ["pro", "team", "enterprise"],
  regression_coaching: ["pro", "team", "enterprise"],
  export: ["pro", "team", "enterprise"],
  // Coaching tips and templates are free — users see value before upgrading.
  // Advanced analytics (trends, tool breakdown) remain Pro.
  coaching: ["free", "pro", "team", "enterprise"],
  weekly_digest: ["pro", "team", "enterprise"],
  unlimited_history: ["pro", "team", "enterprise"],
  compare: ["free", "pro", "team", "enterprise"],
  team_dashboard: ["team", "enterprise"],
  ai_rewrite: ["pro", "team", "enterprise"],
  ai_score: ["pro", "team", "enterprise"],
};

export function hasAccess(tier: SubscriptionTier, feature: Feature): boolean {
  return featureAccess[feature]?.includes(tier) ?? false;
}

export function isFreeTier(tier: SubscriptionTier): boolean {
  return tier === "free";
}
