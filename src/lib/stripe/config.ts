/**
 * Stripe subscription tier configuration.
 *
 * Set STRIPE_PRICE_PRO, STRIPE_PRICE_TEAM, STRIPE_PRICE_ENTERPRISE in env
 * to the Stripe Price IDs for each tier.
 */

export type SubscriptionTier = "free" | "pro" | "team" | "enterprise";

export interface TierConfig {
  name: string;
  priceId: string | null;
  features: string[];
}

export const tiers: Record<SubscriptionTier, TierConfig> = {
  free: {
    name: "Free",
    priceId: null,
    features: [
      "Basic AES tracking",
      "6-dimension scoring",
      "7-day history",
      "Chrome extension",
    ],
  },
  pro: {
    name: "Pro",
    priceId: process.env.STRIPE_PRICE_PRO ?? "",
    features: [
      "Everything in Free",
      "Unlimited history",
      "Analytics deep-dive",
      "Coaching tips",
      "Data export",
      "Weekly digest emails",
      "AI-powered prompt rewriting",
      "LLM-based prompt scoring",
    ],
  },
  team: {
    name: "Team",
    priceId: process.env.STRIPE_PRICE_TEAM ?? "",
    features: [
      "Everything in Pro",
      "Team dashboards",
      "Manager reports",
      "Priority support",
    ],
  },
  enterprise: {
    name: "Enterprise",
    priceId: process.env.STRIPE_PRICE_ENTERPRISE ?? "",
    features: [
      "Everything in Team",
      "SSO / SAML",
      "Custom integrations",
      "Dedicated support",
    ],
  },
};

/** Map a Stripe price ID back to a tier name */
export function tierFromPriceId(priceId: string): SubscriptionTier {
  for (const [tier, config] of Object.entries(tiers)) {
    if (config.priceId && config.priceId === priceId) {
      return tier as SubscriptionTier;
    }
  }
  return "free";
}
