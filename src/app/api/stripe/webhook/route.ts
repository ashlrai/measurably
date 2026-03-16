import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getStripe } from "@/lib/stripe/client";
import { tierFromPriceId } from "@/lib/stripe/config";
import { sendSubscriptionDowngradedEmail } from "@/lib/email/send";

/**
 * POST /api/stripe/webhook
 *
 * Handles Stripe webhook events for subscription lifecycle.
 * Verifies the webhook signature and updates user tiers in Supabase.
 *
 * Idempotency: every handled event writes a record to email_logs keyed
 * by stripe_event_id. On retry delivery, the idempotency check finds
 * the record and returns 200 immediately.
 *
 * DB errors inside event handlers return 200 (not 500) so Stripe does
 * not retry — the error is logged and monitored via console.error.
 * Returning 500 would cause infinite retries that can't succeed if the
 * DB is persistently unavailable.
 */
export async function POST(request: NextRequest) {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error("[Stripe Webhook] Missing STRIPE_WEBHOOK_SECRET");
    return NextResponse.json({ error: "config_error" }, { status: 500 });
  }

  const body = await request.text();
  const signature = request.headers.get("stripe-signature");

  if (!signature) {
    return NextResponse.json({ error: "Missing signature" }, { status: 400 });
  }

  const stripe = getStripe();
  let event;

  try {
    event = stripe.webhooks.constructEvent(
      body,
      signature,
      webhookSecret
    );
  } catch (err) {
    console.error("Webhook signature verification failed:", err);
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  // Use service role client for admin writes
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  // Idempotency check — prevent duplicate processing for any event type
  const { data: existingLog } = await (supabase
    .from("email_logs") as any)
    .select("id")
    .filter("metadata->>'stripe_event_id'", "eq", event.id)
    .maybeSingle();

  if (existingLog) {
    console.log(`[Stripe Webhook] Already processed event ${event.id} — skipping`);
    return NextResponse.json({ received: true });
  }

  // Track whether a branch-specific email_logs insert already ran
  let eventLogged = false;

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object;
        const supabaseUserId = session.metadata?.supabase_user_id;
        const subscriptionId = session.subscription as string;

        if (!supabaseUserId || !subscriptionId) break;

        // Fetch the subscription to get the price ID
        const subscription = await stripe.subscriptions.retrieve(subscriptionId);
        const priceId = subscription.items.data[0]?.price.id;
        if (!priceId) {
          console.error("[Stripe Webhook] No price ID on subscription", subscriptionId);
          break;
        }
        const tier = tierFromPriceId(priceId);

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { error: checkoutErr } = await (supabase.from("users") as any).update({
          subscription_tier: tier,
          stripe_customer_id: session.customer as string,
          stripe_subscription_id: subscriptionId,
        }).eq("id", supabaseUserId);

        if (checkoutErr) {
          // Log error but return 200 — returning 500 causes Stripe to retry indefinitely
          console.error("[Stripe Webhook] DB update failed (checkout):", checkoutErr);
        }

        break;
      }

      case "customer.subscription.updated": {
        const subscription = event.data.object;
        const priceId = subscription.items.data[0]?.price.id;
        const status = subscription.status;
        const tier = status === "active" && priceId ? tierFromPriceId(priceId) : "free";
        const customerId = subscription.customer as string;

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { error: updateErr } = await (supabase.from("users") as any).update({
          subscription_tier: tier,
        }).eq("stripe_customer_id", customerId);

        if (updateErr) {
          console.error("[Stripe Webhook] DB update failed (sub updated):", updateErr);
        }

        break;
      }

      case "customer.subscription.deleted": {
        const subscription = event.data.object;
        const customerId = subscription.customer as string;

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { error: deleteErr } = await (supabase.from("users") as any).update({
          subscription_tier: "free",
          stripe_subscription_id: null,
        }).eq("stripe_customer_id", customerId);

        if (deleteErr) {
          console.error("[Stripe Webhook] DB update failed (sub deleted):", deleteErr);
        }

        // Send downgrade notification email and write the idempotency log with user context
        try {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { data: user } = await (supabase.from("users") as any)
            .select("id")
            .eq("stripe_customer_id", customerId)
            .single();

          if (user?.id) {
            const emailResult = await sendSubscriptionDowngradedEmail(user.id);
            if (emailResult.success) {
              console.log(`[Stripe Webhook] Downgrade email sent to user ${user.id}`);
            } else {
              console.warn(`[Stripe Webhook] Downgrade email failed for user ${user.id}:`, emailResult.error);
            }
            // Write idempotency log with user context; skip the generic insert below
            const { error: logInsertErr } = await (supabase.from("email_logs") as any).insert({
              user_id: user.id,
              template: `stripe_event_${event.type}`,
              status: emailResult.success ? "sent" : "email_failed",
              metadata: { stripe_event_id: event.id },
            });
            if (logInsertErr) {
              console.error("[Stripe Webhook] Failed to write idempotency log for sub.deleted:", logInsertErr);
            } else {
              eventLogged = true;
            }
          } else {
            console.warn(`[Stripe Webhook] No user found for customer ${customerId}, skipping downgrade email`);
          }
        } catch (emailErr) {
          console.error("[Stripe Webhook] Error sending downgrade email:", emailErr);
        }

        break;
      }

      case "invoice.payment_failed": {
        const invoice = event.data.object;
        const customerId = invoice.customer as string;
        const attemptCount = invoice.attempt_count;

        console.warn(`Payment failed for customer ${customerId}, attempt ${attemptCount}`);

        // After 3 failed attempts, downgrade to free
        if (attemptCount >= 3) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { error: failErr } = await (supabase.from("users") as any).update({
            subscription_tier: "free",
          }).eq("stripe_customer_id", customerId);

          if (failErr) {
            console.error("[Stripe Webhook] DB update failed (payment failed):", failErr);
          }
        }

        break;
      }
    }
  } catch (err) {
    console.error("Webhook handler error:", err);
    return NextResponse.json({ error: "Webhook handler failed" }, { status: 500 });
  }

  // Record processed event for idempotency (skipped if branch already wrote a specific log)
  if (!eventLogged) {
    const { error: genericLogErr } = await (supabase.from("email_logs") as any).insert({
      template: `stripe_event_${event.type}`,
      status: "processed",
      metadata: { stripe_event_id: event.id },
    });
    if (genericLogErr) console.error("[Stripe Webhook] Failed to write idempotency log:", genericLogErr);
  }

  return NextResponse.json({ received: true });
}
