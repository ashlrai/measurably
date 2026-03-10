"use client";

import { useState, useEffect, useCallback } from "react";
import { Lock, Zap, ArrowRight, Sparkles, Check } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { createBrowserClient } from "@/lib/supabase/client";
import { tiers, type SubscriptionTier } from "@/lib/stripe/config";
import { hasAccess } from "@/lib/stripe/gates";

type Feature = Parameters<typeof hasAccess>[1];

interface UpgradeGateProps {
  feature: Feature;
  children: React.ReactNode;
  /** Descriptive label for the gated feature */
  featureLabel?: string;
}

/**
 * Wraps content that requires a paid subscription.
 * Shows the children if user has access, otherwise shows a stunning upgrade prompt.
 */
export function UpgradeGate({ feature, children, featureLabel }: UpgradeGateProps) {
  const { user } = useAuth();
  const [tier, setTier] = useState<SubscriptionTier>("free");
  const [loading, setLoading] = useState(true);
  const [upgrading, setUpgrading] = useState(false);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    const supabase = createBrowserClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase.from("users") as any)
      .select("subscription_tier")
      .eq("id", user.id)
      .single()
      .then(({ data }: { data: { subscription_tier: string } | null }) => {
        if (data?.subscription_tier) {
          setTier(data.subscription_tier as SubscriptionTier);
        }
        setLoading(false);
      });
  }, [user]);

  const handleUpgrade = useCallback(async () => {
    if (!user) return;
    setUpgrading(true);
    try {
      const supabase = createBrowserClient();
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session?.access_token}`,
        },
        body: JSON.stringify({ priceId: tiers.pro.priceId }),
      });
      const { url, error } = await res.json();
      if (error) throw new Error(error);
      if (url) {
        try {
          const parsed = new URL(url);
          if (parsed.hostname !== "checkout.stripe.com") {
            console.error("Invalid checkout URL");
            return;
          }
          window.location.href = url;
        } catch {
          console.error("Invalid checkout URL format");
        }
      }
    } catch (err) {
      console.error("Checkout error:", err);
    } finally {
      setUpgrading(false);
    }
  }, [user]);

  if (loading) return <>{children}</>;
  if (hasAccess(tier, feature)) return <>{children}</>;

  // Render the upgrade prompt
  return (
    <div className="relative">
      {/* Blurred preview of the actual content — capped height so gate card stays visible */}
      <div className="pointer-events-none select-none max-h-[80vh] overflow-hidden" style={{ filter: "blur(6px)", opacity: 0.4 }}>
        {children}
      </div>

      {/* Overlay */}
      <div className="absolute inset-0 flex items-start justify-center z-10 pt-8">
        {/* Atmospheric backdrop */}
        <div className="absolute inset-0 bg-[var(--background)]/60 backdrop-blur-sm" />

        {/* Gate card */}
        <div className="relative sticky top-8 upgrade-gate-card rounded-2xl p-8 max-w-md w-full mx-4 animate-fade-in">
          {/* Animated border */}
          <div className="upgrade-gate-border" />

          {/* Content */}
          <div className="relative z-10 text-center">
            {/* Icon */}
            <div className="relative w-16 h-16 mx-auto mb-6">
              <div className="absolute inset-0 rounded-2xl bg-[var(--primary)]/10 animate-beacon" />
              <div className="absolute inset-0 rounded-2xl bg-[var(--card)] border border-[var(--primary)]/20 flex items-center justify-center">
                <Lock className="w-6 h-6 text-[var(--primary)]" />
              </div>
              <div className="absolute -top-1 -right-1 w-6 h-6 rounded-full bg-gradient-to-br from-amber-400 to-orange-500 flex items-center justify-center">
                <Sparkles className="w-3 h-3 text-white" />
              </div>
            </div>

            <h3 className="text-xl font-bold text-[var(--foreground)] mb-2">
              Unlock {featureLabel ?? "this feature"}
            </h3>
            <p className="text-sm text-[var(--muted-foreground)] mb-6 leading-relaxed">
              Upgrade to Pro to access {featureLabel?.toLowerCase() ?? "this feature"} and
              take your AI effectiveness to the next level.
            </p>

            {/* Feature highlights */}
            <div className="space-y-2.5 mb-6 text-left">
              {["Unlimited history & analytics", "AI coaching recommendations", "Data export & reports", "Weekly insight digests"].map((f) => (
                <div key={f} className="flex items-center gap-2.5 text-sm">
                  <div className="w-5 h-5 rounded-full bg-emerald-500/10 flex items-center justify-center flex-shrink-0">
                    <Check className="w-3 h-3 text-emerald-400" />
                  </div>
                  <span className="text-[var(--foreground)]">{f}</span>
                </div>
              ))}
            </div>

            {/* CTA */}
            <button
              onClick={handleUpgrade}
              disabled={upgrading}
              className="w-full flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-[#0d9488] to-[#06b6d4] text-white text-sm font-semibold hover:brightness-110 transition-all animate-pulse-glow disabled:opacity-60"
            >
              {upgrading ? (
                "Redirecting..."
              ) : (
                <>
                  <Zap className="w-4 h-4" />
                  Upgrade to Pro — $9/mo
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            <p className="text-[10px] text-[var(--muted-foreground)] mt-3">
              Cancel anytime. 14-day money-back guarantee.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
