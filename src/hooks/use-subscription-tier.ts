"use client";

import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import { createBrowserClient } from "@/lib/supabase/client";
import { type SubscriptionTier } from "@/lib/stripe/config";
import { createElement } from "react";

interface SubscriptionContextType {
  tier: SubscriptionTier;
  stripeCustomerId: string | null;
  loading: boolean;
  refetch: () => Promise<void>;
}

const SubscriptionContext = createContext<SubscriptionContextType>({
  tier: "free",
  stripeCustomerId: null,
  loading: true,
  refetch: async () => {},
});

export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [tier, setTier] = useState<SubscriptionTier>("free");
  const [stripeCustomerId, setStripeCustomerId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const refetch = useCallback(async () => {
    if (!user) return;
    const supabase = createBrowserClient();
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data } = await (supabase.from("users") as any)
        .select("subscription_tier, stripe_customer_id")
        .eq("id", user.id)
        .single();
      if (data) {
        setTier((data.subscription_tier as SubscriptionTier) ?? "free");
        setStripeCustomerId((data.stripe_customer_id as string) ?? null);
      }
    } catch (err) {
      console.error("Failed to fetch subscription tier:", err);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    refetch();
  }, [user, refetch]);

  return createElement(
    SubscriptionContext.Provider,
    { value: { tier, stripeCustomerId, loading, refetch } },
    children
  );
}

export function useSubscriptionTier() {
  return useContext(SubscriptionContext);
}
