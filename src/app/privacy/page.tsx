import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy Policy — Measurably",
};

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-[var(--background)] relative overflow-hidden">
      <div className="absolute inset-0 hero-atmos opacity-30" />
      <div className="relative max-w-3xl mx-auto px-6 py-20">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-sm text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors mb-10"
        >
          &larr; Back to Measurably
        </Link>

        <h1 className="text-3xl font-bold text-[var(--foreground)] mb-2">
          Privacy Policy
        </h1>
        <p className="text-sm text-[var(--muted-foreground)] mb-10">
          Last updated: March 8, 2026
        </p>

        <div className="space-y-8 text-sm text-[var(--muted-foreground)] leading-relaxed">
          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Privacy-First by Design
            </h2>
            <p>
              Measurably is built with a privacy-first architecture. Your raw AI prompts are scored entirely on your local device using our browser extension. <strong className="text-[var(--foreground)]">Raw prompt text is never transmitted to our servers.</strong>
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              What We Collect
            </h2>
            <ul className="list-disc list-inside space-y-2 ml-2">
              <li><strong className="text-[var(--foreground)]">Account information:</strong> Email address and display name provided during registration.</li>
              <li><strong className="text-[var(--foreground)]">Aggregated scores:</strong> Your AI Effectiveness Score (AES) and six dimension scores (specificity, context engineering, task decomposition, iteration quality, token efficiency, output specification).</li>
              <li><strong className="text-[var(--foreground)]">Session metadata:</strong> Which AI tool was used (ChatGPT, Claude, etc.), token counts, timestamps, and session durations.</li>
              <li><strong className="text-[var(--foreground)]">Preferences:</strong> Notification settings, selected AI tools, and goal configurations.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              What We Do NOT Collect
            </h2>
            <ul className="list-disc list-inside space-y-2 ml-2">
              <li>Raw prompt text or AI conversation content</li>
              <li>Browsing history outside of supported AI tools</li>
              <li>Personal files, documents, or screenshots</li>
              <li>Data from non-supported websites</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              How We Use Your Data
            </h2>
            <ul className="list-disc list-inside space-y-2 ml-2">
              <li>Display your personal effectiveness dashboard and track progress</li>
              <li>Generate coaching tips and personalized improvement suggestions</li>
              <li>Send optional weekly digest emails (you can disable these in Settings)</li>
              <li>Compute anonymized community benchmarks (only if 10+ users have data; individual data is never identifiable)</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Data Storage &amp; Security
            </h2>
            <p>
              Data is stored in Supabase (PostgreSQL) with row-level security policies. All data is encrypted in transit (TLS) and at rest. Our infrastructure is hosted in AWS us-east-2.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Third-Party Services
            </h2>
            <ul className="list-disc list-inside space-y-2 ml-2">
              <li><strong className="text-[var(--foreground)]">Supabase:</strong> Database and authentication</li>
              <li><strong className="text-[var(--foreground)]">Vercel:</strong> Application hosting</li>
              <li><strong className="text-[var(--foreground)]">Stripe:</strong> Payment processing (we never see your full card details)</li>
              <li><strong className="text-[var(--foreground)]">SendGrid:</strong> Transactional emails</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Data Export &amp; Deletion
            </h2>
            <p>
              Pro subscribers can export all their data via the Export page. To request full account deletion, email{" "}
              <a href="mailto:support@ashlr.ai" className="text-[var(--primary)] hover:underline">
                support@ashlr.ai
              </a>
              . We will delete all your data within 30 days of the request.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Chrome Extension Permissions
            </h2>
            <p>
              The Measurably extension only activates on supported AI tool websites (ChatGPT, Claude, Gemini, Grok, DeepSeek, Perplexity). It reads prompt text locally to compute scores but does not transmit the text. The extension uses the <code className="text-[var(--foreground)] bg-[var(--secondary)] px-1.5 py-0.5 rounded">alarms</code> permission for periodic sync and <code className="text-[var(--foreground)] bg-[var(--secondary)] px-1.5 py-0.5 rounded">storage</code> for local data caching.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Changes to This Policy
            </h2>
            <p>
              We may update this policy periodically. We will notify registered users of material changes via email. Continued use after changes constitutes acceptance.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Contact
            </h2>
            <p>
              Privacy questions? Contact us at{" "}
              <a href="mailto:support@ashlr.ai" className="text-[var(--primary)] hover:underline">
                support@ashlr.ai
              </a>
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
