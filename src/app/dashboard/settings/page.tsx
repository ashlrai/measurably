"use client";

import { Suspense, useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import {
  User,
  Bell,
  Shield,
  CreditCard,
  Download,
  Trash2,
  Save,
  Chrome,
  Check,
  Zap,
  BarChart3,
  Globe,
  AlertTriangle,
  Settings,
  ExternalLink,
  X,
  PartyPopper,
  Terminal,
  Copy,
  Share2,
  Users,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { createBrowserClient } from "@/lib/supabase/client";
import Link from "next/link";
import { tiers, type SubscriptionTier } from "@/lib/stripe/config";
import { redirectToCheckout, redirectToBillingPortal } from "@/lib/stripe/checkout";
import { useToast } from "@/hooks/use-toast";
import { LoadingButton } from "@/components/ui/loading-button";
import { FadeIn } from "@/components/ui/fade-in";
import { TabNav } from "@/components/ui/tab-nav";
import type { Tab } from "@/components/ui/tab-nav";
import { useSubscriptionTier } from "@/hooks/use-subscription-tier";
import { ShareExportContent } from "./share-export-content";
import { TeamContent } from "./team-content";
import { ScoringProfilesContent } from "./scoring-profiles-content";

export default function SettingsPage() {
  return (
    <Suspense>
      <SettingsPageInner />
    </Suspense>
  );
}

function SettingsPageInner() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { tier } = useSubscriptionTier();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [weeklyDigest, setWeeklyDigest] = useState(true);
  const [scoreMilestones, setScoreMilestones] = useState(true);
  const [streakUpdates, setStreakUpdates] = useState(true);
  const [scoringTooltips, setScoringTooltips] = useState(true);
  const [shareAnonymized, setShareAnonymized] = useState(false);
  const [leaderboardOptIn, setLeaderboardOptIn] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [subscriptionTier, setSubscriptionTier] = useState<SubscriptionTier>("free");
  const [stripeCustomerId, setStripeCustomerId] = useState<string | null>(null);
  const [upgrading, setUpgrading] = useState(false);
  const [checkoutBanner, setCheckoutBanner] = useState<"success" | "cancelled" | null>(null);
  const [cliToken, setCliToken] = useState<string | null>(null);
  const [cliTokenLoading, setCliTokenLoading] = useState(false);
  const [cliTokenCopied, setCliTokenCopied] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmEmail, setDeleteConfirmEmail] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const upgradeCardRef = useRef<HTMLDivElement>(null);
  const searchParams = useSearchParams();
  const router = useRouter();

  // Active tab from searchParams
  const activeTab = searchParams.get("tab") || "account";

  // Build tabs array — Team tab only visible for team/enterprise tiers
  const tabs = useMemo<Tab[]>(() => {
    const base: Tab[] = [
      { key: "account", label: "Account", icon: User },
      { key: "notifications", label: "Notifications", icon: Bell },
      { key: "share-export", label: "Share & Export", icon: Share2 },
    ];
    if (tier === "team" || tier === "enterprise") {
      base.push({ key: "team", label: "Team", icon: Users });
      base.push({ key: "scoring-profiles", label: "Scoring Profiles", icon: BarChart3 });
    }
    return base;
  }, [tier]);

  const handleTabChange = useCallback(
    (key: string) => {
      router.replace(`/dashboard/settings?tab=${key}`, { scroll: false });
    },
    [router]
  );

  // Handle checkout redirect params (?checkout=success|cancelled, ?upgrade=pro)
  useEffect(() => {
    const checkout = searchParams.get("checkout");
    const upgrade = searchParams.get("upgrade");

    if (checkout === "success") {
      setCheckoutBanner("success");
      // Re-fetch subscription tier after successful checkout
      if (user) {
        const supabase = createBrowserClient();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase.from("users") as any)
          .select("subscription_tier, stripe_customer_id")
          .eq("id", user.id)
          .single()
          .then(({ data }: { data: Record<string, unknown> | null }) => {
            if (data) {
              setSubscriptionTier((data.subscription_tier as SubscriptionTier) ?? "free");
              setStripeCustomerId((data.stripe_customer_id as string) ?? null);
            }
          });
      }
      // Clear the URL param without a full navigation
      router.replace("/dashboard/settings?tab=account", { scroll: false });
    } else if (checkout === "cancelled") {
      setCheckoutBanner("cancelled");
      router.replace("/dashboard/settings?tab=account", { scroll: false });
    }

    if (upgrade === "pro") {
      // Auto-scroll to the upgrade card after a short delay for render
      setTimeout(() => {
        upgradeCardRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 300);
      router.replace("/dashboard/settings?tab=account", { scroll: false });
    }
  }, [searchParams, user, router]);

  // Load user data and notification preferences
  useEffect(() => {
    if (!user) return;
    setName(
      user.user_metadata?.full_name ||
        user.user_metadata?.name ||
        user.email?.split("@")[0] ||
        ""
    );
    setEmail(user.email || "");

    const supabase = createBrowserClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase.from("notification_preferences") as any)
      .select("*")
      .eq("user_id", user.id)
      .single()
      .then(({ data }: { data: Record<string, unknown> | null }) => {
        if (data) {
          setWeeklyDigest((data.weekly_digest_email as boolean) ?? true);
          setScoreMilestones((data.score_milestone_email as boolean) ?? true);
          setStreakUpdates((data.streak_milestone_email as boolean) ?? true);
          setScoringTooltips((data.coaching_tips_email as boolean) ?? true);
          setShareAnonymized((data.share_anonymized as boolean) ?? false);
        }
        setLoaded(true);
      })
      .catch((err: unknown) => {
        console.error("Failed to load notification preferences:", err);
        setLoaded(true);
      });

    // Fetch subscription tier
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase.from("users") as any)
      .select("subscription_tier, stripe_customer_id, leaderboard_opt_in")
      .eq("id", user.id)
      .single()
      .then(({ data }: { data: Record<string, unknown> | null }) => {
        if (data) {
          setSubscriptionTier((data.subscription_tier as SubscriptionTier) ?? "free");
          setStripeCustomerId((data.stripe_customer_id as string) ?? null);
          setLeaderboardOptIn((data.leaderboard_opt_in as boolean) ?? false);
        }
      })
      .catch((err: unknown) => {
        console.error("Failed to load subscription tier:", err);
      });
  }, [user]);

  const handleUpgrade = useCallback(async () => {
    if (!user) return;
    setUpgrading(true);
    try {
      await redirectToCheckout();
    } catch (err) {
      console.error("Checkout error:", err);
      toast({ title: "Checkout failed", description: "Please try again.", type: "error" });
    } finally {
      setUpgrading(false);
    }
  }, [user, toast]);

  const [billingLoading, setBillingLoading] = useState(false);

  const handleManageBilling = useCallback(async () => {
    if (!user || !stripeCustomerId) return;
    setBillingLoading(true);
    try {
      await redirectToBillingPortal(stripeCustomerId);
    } catch (err) {
      console.error("Portal error:", err);
      toast({ title: "Failed to open billing portal", type: "error" });
    } finally {
      setBillingLoading(false);
    }
  }, [user, stripeCustomerId, toast]);

  const handleDeleteAccount = useCallback(async () => {
    if (!user) return;
    if (deleteConfirmEmail !== user.email) {
      setDeleteError("Email doesn't match your account email.");
      return;
    }
    setDeleteError(null);
    setDeleting(true);
    try {
      const supabase = createBrowserClient();
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("No session");

      const res = await fetch("/api/account/delete", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) throw new Error("Delete failed");

      await supabase.auth.signOut();
      window.location.href = "/";
    } catch (err) {
      console.error("Delete account error:", err);
      toast({ title: "Failed to delete account", description: "Please try again.", type: "error" });
    } finally {
      setDeleting(false);
    }
  }, [user, deleteConfirmEmail, toast]);

  const handleGenerateCliToken = useCallback(async () => {
    if (!user) return;
    setCliTokenLoading(true);
    try {
      const supabase = createBrowserClient();
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("No session");

      const res = await fetch("/api/cli-token", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) throw new Error("Failed to generate token");
      const data = await res.json();
      setCliToken(data.token);
      toast({ title: "CLI token generated", type: "success" });
    } catch (err) {
      console.error("Generate CLI token error:", err);
      toast({ title: "Failed to generate token", type: "error" });
    } finally {
      setCliTokenLoading(false);
    }
  }, [user, toast]);

  const handleRevokeCliToken = useCallback(async () => {
    if (!user) return;
    setCliTokenLoading(true);
    try {
      const supabase = createBrowserClient();
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("No session");

      const res = await fetch("/api/cli-token", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) throw new Error("Failed to revoke token");
      setCliToken(null);
      toast({ title: "CLI token revoked", type: "success" });
    } catch (err) {
      console.error("Revoke CLI token error:", err);
      toast({ title: "Failed to revoke token", type: "error" });
    } finally {
      setCliTokenLoading(false);
    }
  }, [user, toast]);

  const handleCopyCliToken = useCallback(() => {
    if (!cliToken) return;
    navigator.clipboard.writeText(cliToken);
    setCliTokenCopied(true);
    setTimeout(() => setCliTokenCopied(false), 2000);
  }, [cliToken]);

  const handleSave = useCallback(async () => {
    if (!user) return;
    setSaving(true);
    try {
      const supabase = createBrowserClient();

      // Upsert notification preferences
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from("notification_preferences") as any).upsert(
        {
          user_id: user.id,
          weekly_digest_email: weeklyDigest,
          score_milestone_email: scoreMilestones,
          streak_milestone_email: streakUpdates,
          coaching_tips_email: scoringTooltips,
          share_anonymized: shareAnonymized,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      );

      // Update leaderboard opt-in on users table
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from("users") as any)
        .update({ leaderboard_opt_in: leaderboardOptIn })
        .eq("id", user.id);

      // Update display name in auth metadata
      if (name !== (user.user_metadata?.full_name || user.user_metadata?.name)) {
        await supabase.auth.updateUser({
          data: { full_name: name },
        });
      }

      setSaved(true);
      toast({ title: "Settings saved", type: "success" });
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      console.error("Failed to save settings:", err);
      toast({ title: "Failed to save settings", description: "Please try again.", type: "error" });
    } finally {
      setSaving(false);
    }
  }, [user, name, weeklyDigest, scoreMilestones, streakUpdates, scoringTooltips, shareAnonymized, leaderboardOptIn]);

  return (
    <div className="space-y-8 max-w-3xl pb-20 lg:pb-0">
      {/* Page header */}
      <div>
        <div className="flex items-center gap-3">
          <Settings className="h-7 w-7 text-[var(--primary)]" />
          <h1 className="text-2xl font-bold text-[var(--foreground)]">
            Settings
          </h1>
        </div>
        <p className="text-sm text-[var(--muted-foreground)] mt-1">
          Manage your account, preferences, and subscription
        </p>
      </div>

      {/* Tab Navigation */}
      <TabNav tabs={tabs} activeTab={activeTab} onChange={handleTabChange} />

      {/* Checkout feedback banner — show on account tab */}
      {activeTab === "account" && checkoutBanner === "success" && (
        <FadeIn className="flex items-center justify-between p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
          <div className="flex items-center gap-3">
            <PartyPopper className="w-5 h-5 text-emerald-400 flex-shrink-0" />
            <div>
              <div className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                Welcome to Pro!
              </div>
              <div className="text-xs text-[var(--muted-foreground)]">
                Your account has been upgraded. All Pro features are now unlocked.
              </div>
            </div>
          </div>
          <button onClick={() => setCheckoutBanner(null)} className="p-1 rounded-lg hover:bg-emerald-500/10 transition-colors flex-shrink-0">
            <X className="w-4 h-4 text-[var(--muted-foreground)]" />
          </button>
        </FadeIn>
      )}
      {activeTab === "account" && checkoutBanner === "cancelled" && (
        <FadeIn className="flex items-center justify-between p-4 rounded-xl bg-[var(--secondary)]/50 border border-[var(--border)]">
          <div className="flex items-center gap-3">
            <CreditCard className="w-4 h-4 text-[var(--muted-foreground)] flex-shrink-0" />
            <div className="text-sm text-[var(--muted-foreground)]">
              Checkout cancelled. You can upgrade anytime from here.
            </div>
          </div>
          <button onClick={() => setCheckoutBanner(null)} className="p-1 rounded-lg hover:bg-[var(--secondary)] transition-colors flex-shrink-0">
            <X className="w-4 h-4 text-[var(--muted-foreground)]" />
          </button>
        </FadeIn>
      )}

      {/* ═══ Account Tab ═══ */}
      {activeTab === "account" && (
        <>
          {/* Profile */}
          <FadeIn className="glass-card rounded-2xl p-6">
            <div className="flex items-center gap-3 mb-6">
              <div className="h-10 w-10 rounded-xl bg-teal-500/15 flex items-center justify-center">
                <User className="w-5 h-5 text-teal-400" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-[var(--foreground)]">
                  Profile
                </h2>
                <p className="text-xs text-[var(--muted-foreground)]">
                  Your personal information
                </p>
              </div>
            </div>
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[var(--muted-foreground)] uppercase tracking-wider mb-2">
                  Display Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-4 py-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/50 text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)] focus:border-transparent transition-all"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--muted-foreground)] uppercase tracking-wider mb-2">
                  Email
                </label>
                <input
                  type="email"
                  value={email}
                  disabled
                  className="w-full px-4 py-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30 text-[var(--muted-foreground)] cursor-not-allowed"
                />
                <p className="text-[10px] text-[var(--muted-foreground)] mt-1.5">
                  Email is managed through your authentication provider
                </p>
              </div>
            </div>
          </FadeIn>

          {/* Privacy */}
          <FadeIn delay={1} className="glass-card rounded-2xl p-6">
            <div className="flex items-center gap-3 mb-6">
              <div className="h-10 w-10 rounded-xl bg-emerald-500/15 flex items-center justify-center">
                <Shield className="w-5 h-5 text-emerald-400" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-[var(--foreground)]">
                  Privacy
                </h2>
                <p className="text-xs text-[var(--muted-foreground)]">
                  Your data, your control
                </p>
              </div>
            </div>
            <div className="p-4 rounded-xl bg-emerald-500/5 border border-emerald-500/15 mb-5">
              <div className="flex items-start gap-3">
                <Shield className="w-4 h-4 text-emerald-400 mt-0.5 flex-shrink-0" />
                <p className="text-sm text-emerald-600 dark:text-emerald-400">
                  Automatic measurement is analyzed locally. New sync writes
                  contain scores and derived metadata, not prompt bodies.
                  Explicitly saved content and invoked AI features use the
                  boundaries described in the Privacy Policy.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-between p-4 rounded-xl bg-[var(--secondary)]/50 border border-[var(--border)]">
              <div>
                <div className="text-sm font-medium text-[var(--foreground)]">
                  Share Derived Benchmark Signals
                </div>
                <div className="text-xs text-[var(--muted-foreground)] mt-0.5">
                  Share eligible score and dimension metadata for thresholded
                  community benchmarks; account-linked records are treated as
                  pseudonymous before aggregation
                </div>
              </div>
              <button
                onClick={() => setShareAnonymized(!shareAnonymized)}
                className={`relative w-12 h-7 rounded-full transition-colors duration-200 flex-shrink-0 ${
                  shareAnonymized ? "bg-teal-500" : "bg-[var(--muted)]"
                }`}
              >
                <span
                  className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                    shareAnonymized ? "translate-x-5" : ""
                  }`}
                />
              </button>
            </div>
            <div className="flex items-center justify-between p-4 rounded-xl bg-[var(--secondary)]/50 border border-[var(--border)] mt-3">
              <div>
                <div className="text-sm font-medium text-[var(--foreground)]">
                  Appear on Weekly Leaderboard
                </div>
                <div className="text-xs text-[var(--muted-foreground)] mt-0.5">
                  Leaderboard entries are pseudonymous — only your handle and scores are shown
                </div>
              </div>
              <button
                onClick={() => setLeaderboardOptIn(!leaderboardOptIn)}
                className={`relative w-12 h-7 rounded-full transition-colors duration-200 flex-shrink-0 ${
                  leaderboardOptIn ? "bg-teal-500" : "bg-[var(--muted)]"
                }`}
              >
                <span
                  className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                    leaderboardOptIn ? "translate-x-5" : ""
                  }`}
                />
              </button>
            </div>
          </FadeIn>

          {/* Subscription */}
          <FadeIn delay={2} className="glass-card rounded-2xl p-6">
            <div className="flex items-center gap-3 mb-6">
              <div className="h-10 w-10 rounded-xl bg-cyan-500/15 flex items-center justify-center">
                <CreditCard className="w-5 h-5 text-cyan-400" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-[var(--foreground)]">
                  Subscription
                </h2>
                <p className="text-xs text-[var(--muted-foreground)]">
                  Manage your plan and billing
                </p>
              </div>
            </div>

            {/* Current plan */}
            <div className="flex items-center justify-between p-4 rounded-xl bg-[var(--secondary)]/50 border border-[var(--border)] mb-4">
              <div className="flex items-center gap-3">
                <div className="text-sm font-medium text-[var(--foreground)]">
                  Current Plan
                </div>
                <span className={`text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full border ${
                  subscriptionTier === "free"
                    ? "bg-[var(--secondary)] text-[var(--muted-foreground)] border-[var(--border)]"
                    : "bg-gradient-to-r from-teal-500/20 to-cyan-500/20 text-cyan-400 border-cyan-500/20"
                }`}>
                  {tiers[subscriptionTier].name}
                </span>
              </div>
              {stripeCustomerId && (
                <LoadingButton
                  loading={billingLoading}
                  onClick={handleManageBilling}
                  className="flex items-center gap-1.5 text-xs text-[var(--primary)] hover:text-[var(--primary-light)] transition-colors"
                >
                  Manage Billing
                  <ExternalLink className="w-3 h-3" />
                </LoadingButton>
              )}
            </div>

            {/* Pro upgrade card */}
            {subscriptionTier === "free" && (
              <div ref={upgradeCardRef} className="pro-card rounded-2xl p-6">
                <div className="flex items-center gap-2 mb-4">
                  <Zap className="w-5 h-5 text-cyan-400" />
                  <h3 className="text-base font-bold text-[var(--foreground)]">
                    Upgrade to Pro
                  </h3>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-gradient-to-r from-teal-500/20 to-cyan-500/20 text-cyan-400 border border-cyan-500/20">
                    Recommended
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-5">
                  {tiers.pro.features.map((feature) => (
                    <div key={feature} className="flex items-center gap-2.5 text-sm text-[var(--foreground)]">
                      <div className="h-5 w-5 rounded-full bg-emerald-500/15 flex items-center justify-center flex-shrink-0">
                        <Check className="w-3 h-3 text-emerald-400" />
                      </div>
                      {feature}
                    </div>
                  ))}
                </div>
                <LoadingButton
                  loading={upgrading}
                  onClick={handleUpgrade}
                  className="px-6 py-3 rounded-xl bg-gradient-to-r from-[#0d9488] to-[#06b6d4] text-white text-sm font-semibold hover:brightness-110 transition-all animate-pulse-glow"
                >
                  Upgrade to Pro — $9/mo
                </LoadingButton>
              </div>
            )}
          </FadeIn>

          {/* Extension */}
          <FadeIn delay={3} className="glass-card rounded-2xl p-6">
            <div className="flex items-center gap-3 mb-6">
              <div className="h-10 w-10 rounded-xl bg-cyan-500/15 flex items-center justify-center">
                <Chrome className="w-5 h-5 text-cyan-400" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-[var(--foreground)]">
                  Browser Extension
                </h2>
                <p className="text-xs text-[var(--muted-foreground)]">
                  Secure pairing and package status
                </p>
              </div>
            </div>
            <div className="flex items-center justify-between p-4 rounded-xl bg-[var(--secondary)]/50 border border-[var(--border)]">
              <div className="flex items-center gap-4">
                <div className="h-12 w-12 rounded-xl bg-[var(--secondary)] flex items-center justify-center">
                  <Globe className="w-6 h-6 text-[var(--muted-foreground)]" />
                </div>
                <div>
                  <div className="text-sm font-medium text-[var(--foreground)]">
                    Browser developer preview
                  </div>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="flex items-center gap-1.5 text-xs text-amber-500">
                      <span className="lumi-dot !bg-amber-400" />
                      Pairing paused
                    </span>
                    <span className="text-[var(--muted-foreground)]">&middot;</span>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-[var(--secondary)] text-[var(--muted-foreground)] border border-[var(--border)]">
                      version 0.7.0
                    </span>
                  </div>
                </div>
              </div>
              <a href="/download" className="text-xs font-medium text-[var(--primary)] hover:underline">
                Download preview
              </a>
            </div>
          </FadeIn>

          {/* CLI Token */}
          <FadeIn delay={4} className="glass-card rounded-2xl p-6">
            <div className="flex items-center gap-3 mb-6">
              <div className="h-10 w-10 rounded-xl bg-teal-500/15 flex items-center justify-center">
                <Terminal className="w-5 h-5 text-teal-400" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-[var(--foreground)]">
                  CLI Token
                </h2>
                <p className="text-xs text-[var(--muted-foreground)]">
                  Authenticate the Measurably CLI with your account
                </p>
              </div>
            </div>

            {cliToken ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2 p-3 rounded-xl bg-[var(--secondary)]/50 border border-[var(--border)] font-mono text-xs">
                  <code className="flex-1 truncate text-[var(--foreground)]">{cliToken}</code>
                  <button
                    onClick={handleCopyCliToken}
                    className="flex-shrink-0 p-1.5 rounded-lg hover:bg-[var(--secondary)] transition-colors"
                    title="Copy token"
                  >
                    {cliTokenCopied ? (
                      <Check className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <Copy className="w-4 h-4 text-[var(--muted-foreground)]" />
                    )}
                  </button>
                </div>
                <p className="text-[10px] text-amber-400">
                  Save this token — it won&apos;t be shown again after you leave this page.
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={handleGenerateCliToken}
                    disabled={cliTokenLoading}
                    className="text-xs text-[var(--primary)] hover:text-[var(--primary-light)] transition-colors"
                  >
                    Regenerate
                  </button>
                  <span className="text-[var(--muted-foreground)]">&middot;</span>
                  <button
                    onClick={handleRevokeCliToken}
                    disabled={cliTokenLoading}
                    className="text-xs text-red-400 hover:text-red-300 transition-colors"
                  >
                    Revoke
                  </button>
                </div>
                <div className="mt-3 p-3 rounded-xl bg-[var(--secondary)]/30 border border-[var(--border)]">
                  <p className="text-xs text-[var(--muted-foreground)] mb-1">After copying above, pipe the clipboard over stdin:</p>
                  <div className="space-y-1 text-xs text-[var(--foreground)] font-mono">
                    <code className="block">macOS: pbpaste | measurably login --token-stdin</code>
                    <code className="block">Linux (Wayland): wl-paste -n | measurably login --token-stdin</code>
                    <code className="block">PowerShell: Get-Clipboard | measurably login --token-stdin</code>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-[var(--muted-foreground)]">
                  Generate a token to use the Measurably CLI for tracking AI usage from Claude Code, Cursor, and other terminal tools.
                </p>
                <LoadingButton
                  loading={cliTokenLoading}
                  onClick={handleGenerateCliToken}
                  className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[var(--secondary)] border border-[var(--border)] text-sm font-medium text-[var(--foreground)] hover:bg-[var(--secondary)]/80 transition-colors"
                >
                  <Terminal className="w-4 h-4" />
                  Generate CLI Token
                </LoadingButton>
              </div>
            )}
          </FadeIn>

          {/* Data Management */}
          <FadeIn delay={5} className="glass-card rounded-2xl p-6">
            <div className="flex items-center gap-3 mb-6">
              <div className="h-10 w-10 rounded-xl bg-teal-500/15 flex items-center justify-center">
                <BarChart3 className="w-5 h-5 text-teal-400" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-[var(--foreground)]">
                  Data Management
                </h2>
                <p className="text-xs text-[var(--muted-foreground)]">
                  Export or delete your data
                </p>
              </div>
            </div>
            <div className="space-y-3">
              <button
                onClick={() => handleTabChange("share-export")}
                className="w-full flex items-center justify-between p-4 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30 hover:bg-[var(--secondary)]/60 transition-colors group"
              >
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 rounded-lg bg-[var(--secondary)] flex items-center justify-center group-hover:bg-[var(--primary)]/10 transition-colors">
                    <Download className="w-4 h-4 text-[var(--muted-foreground)] group-hover:text-[var(--primary)] transition-colors" />
                  </div>
                  <div className="text-left">
                    <div className="text-sm font-medium text-[var(--foreground)]">
                      Export Data
                    </div>
                    <div className="text-xs text-[var(--muted-foreground)]">
                      Download your scores and metrics as CSV
                    </div>
                  </div>
                </div>
                <span className="text-xs text-[var(--muted-foreground)] group-hover:text-[var(--primary)] transition-colors">
                  Download
                </span>
              </button>

              <div className="pt-3 border-t border-[var(--border)]">
                <button onClick={() => setDeleteModalOpen(true)} className="w-full flex items-center justify-between p-4 rounded-xl border border-red-500/20 bg-red-500/5 hover:bg-red-500/10 transition-colors group">
                  <div className="flex items-center gap-3">
                    <div className="h-9 w-9 rounded-lg bg-red-500/10 flex items-center justify-center">
                      <Trash2 className="w-4 h-4 text-red-400" />
                    </div>
                    <div className="text-left">
                      <div className="text-sm font-medium text-red-500 dark:text-red-400">
                        Delete Account
                      </div>
                      <div className="text-xs text-[var(--muted-foreground)]">
                        Permanently delete your account and all data
                      </div>
                    </div>
                  </div>
                </button>
                <div className="flex items-start gap-2 mt-3 px-1">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 mt-0.5 flex-shrink-0" />
                  <p className="text-[11px] text-[var(--muted-foreground)]">
                    This action is permanent and cannot be undone. All your prompt
                    history, scores, achievements, and account data will be
                    irreversibly deleted.
                  </p>
                </div>
              </div>
            </div>
          </FadeIn>

          {/* Save Button */}
          <div className="flex justify-end pt-2">
            <LoadingButton
              loading={saving}
              onClick={handleSave}
              className="flex items-center gap-2 px-8 py-3 rounded-xl bg-gradient-to-r from-[#0d9488] to-[#06b6d4] text-white font-semibold hover:brightness-110 hover:shadow-lg hover:shadow-teal-500/25 transition-all"
            >
              {saved ? (
                <Check className="w-4 h-4" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              {saved ? "Saved!" : "Save Changes"}
            </LoadingButton>
          </div>
        </>
      )}

      {/* ═══ Notifications Tab ═══ */}
      {activeTab === "notifications" && (
        <>
          <FadeIn className="glass-card rounded-2xl p-6">
            <div className="flex items-center gap-3 mb-6">
              <div className="h-10 w-10 rounded-xl bg-amber-500/15 flex items-center justify-center">
                <Bell className="w-5 h-5 text-amber-400" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-[var(--foreground)]">
                  Notifications
                </h2>
                <p className="text-xs text-[var(--muted-foreground)]">
                  Control how and when you hear from us
                </p>
              </div>
            </div>
            <div className="space-y-4">
              {[
                { label: "Weekly Digest Email", desc: "Receive a weekly summary of your AI effectiveness metrics", value: weeklyDigest, toggle: () => setWeeklyDigest(!weeklyDigest) },
                { label: "Score Milestones", desc: "Get notified when you hit score milestones (50, 60, 70+)", value: scoreMilestones, toggle: () => setScoreMilestones(!scoreMilestones) },
                { label: "Streak Updates", desc: "Celebrate streak milestones and get reminders to keep going", value: streakUpdates, toggle: () => setStreakUpdates(!streakUpdates) },
                { label: "Coaching Tips", desc: "Receive personalized tips to improve your weakest dimensions", value: scoringTooltips, toggle: () => setScoringTooltips(!scoringTooltips) },
              ].map((item) => (
                <div key={item.label} className="flex items-center justify-between p-4 rounded-xl bg-[var(--secondary)]/50 border border-[var(--border)]">
                  <div>
                    <div className="text-sm font-medium text-[var(--foreground)]">
                      {item.label}
                    </div>
                    <div className="text-xs text-[var(--muted-foreground)] mt-0.5">
                      {item.desc}
                    </div>
                  </div>
                  <button
                    onClick={item.toggle}
                    className={`relative w-12 h-7 rounded-full transition-colors duration-200 flex-shrink-0 ${
                      item.value ? "bg-teal-500" : "bg-[var(--muted)]"
                    }`}
                  >
                    <span
                      className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                        item.value ? "translate-x-5" : ""
                      }`}
                    />
                  </button>
                </div>
              ))}
            </div>
          </FadeIn>

          {/* Save Button */}
          <div className="flex justify-end pt-2">
            <LoadingButton
              loading={saving}
              onClick={handleSave}
              className="flex items-center gap-2 px-8 py-3 rounded-xl bg-gradient-to-r from-[#0d9488] to-[#06b6d4] text-white font-semibold hover:brightness-110 hover:shadow-lg hover:shadow-teal-500/25 transition-all"
            >
              {saved ? (
                <Check className="w-4 h-4" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              {saved ? "Saved!" : "Save Changes"}
            </LoadingButton>
          </div>
        </>
      )}

      {/* ═══ Share & Export Tab ═══ */}
      {activeTab === "share-export" && <ShareExportContent />}

      {/* ═══ Team Tab ═══ */}
      {activeTab === "team" && <TeamContent />}

      {/* ═══ Scoring Profiles Tab ═══ */}
      {activeTab === "scoring-profiles" && <ScoringProfilesContent />}

      {/* Delete Account Confirmation Modal */}
      {deleteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setDeleteModalOpen(false)} />
          <div className="relative glass-card rounded-2xl p-6 max-w-md w-full" role="dialog" aria-modal="true">
            <div className="flex items-center gap-3 mb-4">
              <div className="h-10 w-10 rounded-xl bg-red-500/15 flex items-center justify-center">
                <AlertTriangle className="w-5 h-5 text-red-400" />
              </div>
              <div>
                <h3 className="text-lg font-semibold text-[var(--foreground)]">Delete Account</h3>
                <p className="text-xs text-[var(--muted-foreground)]">This action cannot be undone</p>
              </div>
            </div>
            <p className="text-sm text-[var(--muted-foreground)] mb-4">
              All your data will be permanently deleted, including your prompt history, scores, achievements, and subscription.
            </p>
            <div className="mb-4">
              <label className="block text-xs font-medium text-[var(--muted-foreground)] uppercase tracking-wider mb-2">
                Type your email to confirm
              </label>
              <input
                type="email"
                value={deleteConfirmEmail}
                onChange={(e) => setDeleteConfirmEmail(e.target.value)}
                placeholder={user?.email ?? ""}
                className="w-full px-4 py-3 rounded-xl border border-red-500/30 bg-[var(--secondary)]/50 text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-red-500/50 focus:border-transparent transition-all"
              />
            </div>
            {deleteError && (
              <p className="text-xs text-red-400 mb-3">{deleteError}</p>
            )}
            <div className="flex gap-3">
              <button
                onClick={() => { setDeleteModalOpen(false); setDeleteConfirmEmail(""); setDeleteError(null); }}
                className="flex-1 px-4 py-3 rounded-xl border border-[var(--border)] text-sm font-medium text-[var(--foreground)] hover:bg-[var(--secondary)] transition-colors"
              >
                Cancel
              </button>
              <LoadingButton
                loading={deleting}
                onClick={handleDeleteAccount}
                disabled={deleteConfirmEmail !== user?.email}
                className="flex-1 px-4 py-3 rounded-xl bg-red-500 text-white text-sm font-semibold hover:bg-red-600 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Delete Forever
              </LoadingButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
