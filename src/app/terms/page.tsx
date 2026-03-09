import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Terms of Service — Measurably",
};

export default function TermsPage() {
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
          Terms of Service
        </h1>
        <p className="text-sm text-[var(--muted-foreground)] mb-10">
          Last updated: March 8, 2026
        </p>

        <div className="space-y-8 text-sm text-[var(--muted-foreground)] leading-relaxed">
          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              1. Acceptance of Terms
            </h2>
            <p>
              By accessing or using Measurably (&quot;the Service&quot;), provided by AshlrAI (&quot;we&quot;, &quot;us&quot;, &quot;our&quot;), you agree to be bound by these Terms of Service. If you do not agree, do not use the Service.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              2. Description of Service
            </h2>
            <p>
              Measurably is an AI effectiveness tracking platform that scores your prompts locally in the browser, tracks skill progression over time, and provides coaching insights. The Service includes a web dashboard and a Chrome browser extension.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              3. Privacy &amp; Data
            </h2>
            <p>
              Your raw prompts are scored locally on your device and are never transmitted to our servers. We only store aggregated scores, metadata (tool used, token counts, dimension scores), and session information. See our{" "}
              <Link href="/privacy" className="text-[var(--primary)] hover:underline">
                Privacy Policy
              </Link>{" "}
              for details.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              4. Accounts &amp; Security
            </h2>
            <p>
              You are responsible for maintaining the security of your account credentials. You must provide accurate information when creating your account. We reserve the right to suspend accounts that violate these terms.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              5. Subscriptions &amp; Billing
            </h2>
            <p>
              Paid subscriptions are billed monthly through Stripe. You may cancel at any time through the billing portal. Refunds are handled on a case-by-case basis. We may change pricing with 30 days&apos; notice.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              6. Acceptable Use
            </h2>
            <p>
              You agree not to misuse the Service, including but not limited to: reverse engineering the scoring algorithms, attempting to access other users&apos; data, using the Service for illegal purposes, or circumventing subscription restrictions.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              7. Intellectual Property
            </h2>
            <p>
              All content, branding, and code within Measurably are the property of AshlrAI. You retain ownership of your data. By using the Service, you grant us a limited license to process your aggregated, anonymized data for community benchmarking features.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              8. Limitation of Liability
            </h2>
            <p>
              The Service is provided &quot;as is&quot; without warranties of any kind. AshlrAI shall not be liable for any indirect, incidental, special, or consequential damages arising from your use of the Service.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              9. Changes to Terms
            </h2>
            <p>
              We may update these terms at any time. Continued use of the Service after changes constitutes acceptance. We will notify registered users of material changes via email.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              10. Contact
            </h2>
            <p>
              Questions about these terms? Contact us at{" "}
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
