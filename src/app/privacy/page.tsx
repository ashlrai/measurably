import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy Policy — Measurably",
  alternates: {
    canonical: "https://measurably.dev/privacy",
  },
};

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-[var(--background)] relative overflow-hidden">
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
          Last updated: September 3, 2026
        </p>

        <div className="space-y-8 text-sm text-[var(--muted-foreground)] leading-relaxed">
          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Privacy-First by Design
            </h2>
            <p>
              Measurably uses local scoring as its default measurement path. New persisted measurement events exclude raw prompt text. If you explicitly save a prompt as a template or version, that content is stored for that feature. User-invoked comparison tools may process prompt text transiently on our server without persisting it. If you explicitly request an AI-powered rewrite or deeper analysis, the prompt is transmitted to our service and xAI for that request, as described below.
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
              <li>Raw prompt text in new measurement analytics or automatic history</li>
              <li>Browsing history outside of supported AI tools</li>
              <li>Personal files, documents, or screenshots</li>
              <li>Data from non-supported websites</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Legacy Records
            </h2>
            <p>
              Earlier product versions could store raw prompt text in interaction history. We have stopped new measurement events from doing so and are preparing a controlled database migration for remaining legacy records. You may request account deletion at any time using the contact below.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              How We Use Your Data
            </h2>
            <ul className="list-disc list-inside space-y-2 ml-2">
              <li>Display your personal effectiveness dashboard and track progress</li>
              <li>Generate coaching tips and personalized improvement suggestions</li>
              <li>Send optional weekly digest emails (you can disable these in Settings)</li>
              <li>Compute aggregate community benchmarks when minimum group thresholds are met</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Optional AI Features
            </h2>
            <p>
              When you explicitly invoke an AI rewrite or other model-powered analysis, the prompt text is sent to Measurably&apos;s server and then to xAI for processing. We do not persist that prompt text as analytics or history. Provider processing is governed by the applicable provider configuration and terms; we do not make a blanket claim here about provider retention.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Local Web Coach and Voice
            </h2>
            <p>
              The public prompt coach&apos;s scoring, action-based rewrites, recommendations, and current-prompt follow-up templates run in your browser and are not sent to or saved by Measurably. The Copy action writes the current prompt to your system clipboard, which your operating system or clipboard tools may retain or sync. Local voice is requested only when you press its control and is enabled only when the browser reports that dictation-quality speech recognition can run on device. The browser may offer to download a language pack. Measurably does not silently fall back to cloud speech recognition, retain audio or transcripts, or submit a prompt automatically.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Data Storage &amp; Security
            </h2>
            <p>
              Account and application data is stored in Supabase (PostgreSQL),
              and the web application is hosted on Vercel. Connections use
              TLS in transit, and each provider applies its configured
              at-rest protections. Deployment regions and additional controls
              are documented per contracted environment rather than assumed
              to be identical across every service.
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
              <li><strong className="text-[var(--foreground)]">xAI:</strong> Processing for AI features you explicitly invoke</li>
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
              . After verifying the request, we aim to remove account data from
              active systems within 30 days. Limited records may remain where
              required for security, fraud prevention, legal compliance, or
              time-bounded backup retention; we will explain any applicable
              exception in the deletion response.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Chrome Extension Permissions
            </h2>
            <p>
              The current browser developer preview includes integrations for listed AI-tool domains and any custom HTTPS site you explicitly authorize. It reads submitted prompt text locally to compute the baseline score. An explicit next-prompt action may transiently read the current draft and latest visible assistant response or, when the composer is empty, the latest visible preceding user/assistant pair; that context is not stored, logged, messaged to the background worker, or sent over the network. Account pairing, cloud sync, and remote AI improvement are disabled while secure device pairing is rebuilt. Version 0.8.0 is distributed as a checksummed ZIP loaded unpacked in Chromium browsers; it is not a browser-store release. The preview uses the <code className="text-[var(--foreground)] bg-[var(--secondary)] px-1.5 py-0.5 rounded">alarms</code> permission for local background maintenance and <code className="text-[var(--foreground)] bg-[var(--secondary)] px-1.5 py-0.5 rounded">storage</code> for derived local measurements.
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
    </main>
  );
}
