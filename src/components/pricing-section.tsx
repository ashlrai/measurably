"use client";

import { useState, useCallback } from "react";
import { ArrowRight, Check, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

const pricingPlans = [
  {
    name: "Free",
    price: "$0",
    period: "forever",
    desc: "Measure your own prompting practice.",
    features: [
      "Local six-dimension AES scoring",
      "Live web scorer",
      "Personal trend history",
      "Core improvement guidance",
    ],
    cta: "Start free",
    href: "/auth/signup",
    highlighted: false,
    stripeAction: false,
  },
  {
    name: "Pro",
    price: "$9",
    period: "/month",
    desc: "Deeper coaching for an individual practice.",
    features: [
      "Everything in Free",
      "AI-assisted scoring and rewriting",
      "Full personal history",
      "Weekly insight digest",
      "Expanded coaching library",
      "Effectiveness reports and exports",
      "Goals, streaks, and personal records",
    ],
    cta: "Choose Pro",
    href: "/auth/signup",
    highlighted: true,
    stripeAction: true,
  },
  {
    name: "Organizations",
    price: "Custom",
    period: "engagement",
    desc: "Possible enterprise and public-sector design-partner scope; no current certified deployment.",
    features: [
      "Controlled design-partner scope",
      "Data-flow and deployment review",
      "Organization measurement policy",
      "Commercial support terms",
      "Evidence package scoped per engagement",
    ],
    cta: "Discuss a design-partner engagement",
    href: "mailto:support@ashlr.ai?subject=Measurably%20organization%20design%20partner",
    highlighted: false,
    stripeAction: false,
    external: true,
  },
];

export function PricingSection() {
  const router = useRouter();
  const [loadingPlan, setLoadingPlan] = useState<string | null>(null);

  const handleStripeCheckout = useCallback(async () => {
    setLoadingPlan("Pro");
    try {
      // For unauthenticated users on landing page, redirect to auth first
      // The checkout flow is handled after login in the dashboard settings
      router.push("/auth/signup?plan=pro");
    } catch {
      setLoadingPlan(null);
    }
  }, [router]);

  return (
    <div className="grid md:grid-cols-3 gap-6 max-w-5xl mx-auto">
      {pricingPlans.map((plan, i) => (
        <div
          key={plan.name}
          className={`rounded-2xl p-8 animate-reveal-up pricing-card-hover ${
            plan.highlighted
              ? "pro-card"
              : "glass-card border border-white/[0.04]"
          }`}
          style={{ animationDelay: `${i * 150}ms` }}
        >
          {plan.highlighted && (
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--primary)]/10 text-[var(--primary-dark)] text-[10px] font-semibold uppercase tracking-wider mb-4">
              <Sparkles className="w-3 h-3" />
              Individual plan
            </div>
          )}
          <div className="mb-1">
            <span className="text-sm font-medium text-[var(--muted-foreground)]">
              {plan.name}
            </span>
          </div>
          <div className="flex items-baseline gap-1 mb-2">
            <span className="text-4xl font-bold pricing-price">{plan.price}</span>
            <span className="text-sm text-[var(--muted-foreground)]">
              {plan.period}
            </span>
          </div>
          <p className="text-sm text-[var(--muted-foreground)] mb-6">
            {plan.desc}
          </p>

          {plan.stripeAction ? (
            <button
              onClick={handleStripeCheckout}
              disabled={loadingPlan === plan.name}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium transition-all bg-[var(--primary-dark)] text-white hover:brightness-110 disabled:opacity-60"
            >
              {loadingPlan === plan.name ? "Redirecting..." : plan.cta}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : "external" in plan && plan.external ? (
            <a
              href={plan.href}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium transition-all border border-white/10 text-[var(--foreground)] hover:border-white/20 hover:bg-white/[0.02]"
            >
              {plan.cta}
              <ArrowRight className="w-3.5 h-3.5" />
            </a>
          ) : (
            <Link
              href={plan.href}
              className={`w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium transition-all ${
                plan.highlighted
                  ? "bg-[var(--primary-dark)] text-white hover:brightness-110"
                  : "border border-white/10 text-[var(--foreground)] hover:border-white/20 hover:bg-white/[0.02]"
              }`}
            >
              {plan.cta}
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          )}

          <div className="mt-6 pt-6 border-t border-white/[0.06] space-y-3">
            {plan.features.map((feat) => (
              <div key={feat} className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#10b981] mt-0.5 flex-shrink-0" />
                <span className="text-sm text-[var(--muted-foreground)]">
                  {feat}
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
