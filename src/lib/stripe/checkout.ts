import { createBrowserClient } from "@/lib/supabase/client";
import { tiers } from "@/lib/stripe/config";

/**
 * Redirect to Stripe Checkout for Pro upgrade.
 * Validates the returned URL before navigating.
 */
export async function redirectToCheckout(): Promise<void> {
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
  if (!url) return;

  const parsed = new URL(url);
  if (parsed.hostname !== "checkout.stripe.com") {
    throw new Error("Invalid checkout URL");
  }
  window.location.href = url;
}

/**
 * Redirect to Stripe Billing Portal for subscription management.
 * Validates the returned URL before navigating.
 */
export async function redirectToBillingPortal(customerId: string): Promise<void> {
  const supabase = createBrowserClient();
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch("/api/stripe/portal", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session?.access_token}`,
    },
    body: JSON.stringify({ customerId }),
  });
  const { url, error } = await res.json();
  if (error) throw new Error(error);
  if (!url) return;

  const parsed = new URL(url);
  if (parsed.hostname !== "billing.stripe.com") {
    throw new Error("Invalid billing portal URL");
  }
  window.location.href = url;
}
