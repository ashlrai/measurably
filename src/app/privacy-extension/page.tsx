import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Chrome Extension Privacy Policy — Measurably",
  description:
    "Privacy policy and current availability boundary for the Measurably browser extension developer preview.",
  alternates: {
    canonical: "https://measurably.dev/privacy-extension",
  },
};

export default function ExtensionPrivacyPage() {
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
          Chrome Extension Privacy Policy
        </h1>
        <p className="text-sm text-[var(--muted-foreground)] mb-10">
          Last updated: September 9, 2026
        </p>

        <div className="space-y-8 text-sm text-[var(--muted-foreground)] leading-relaxed">
          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Overview
            </h2>
            <p>
              The Measurably Chrome extension tracks and scores your AI prompt
              effectiveness across supported tools.{" "}
              Version 0.8.0 is offered as a checksummed developer-preview ZIP
              that users load unpacked in a Chromium browser. It is not a
              browser-store release. In the current preview, baseline scoring runs on your device, raw prompt text
              is excluded from analytics sync and stored history, and account
              pairing plus remote AI features are disabled.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              What the Extension Collects
            </h2>
            <p className="mb-3">
              When you submit a prompt on a supported AI tool, the extension
              computes the following <em>locally on your device</em>:
            </p>
            <ul className="list-disc list-inside space-y-2 ml-2">
              <li>
                <strong className="text-[var(--foreground)]">
                  AI Effectiveness Score (AES):
                </strong>{" "}
                A 0&ndash;100 composite score computed from six dimensions.
              </li>
              <li>
                <strong className="text-[var(--foreground)]">
                  Dimension scores:
                </strong>{" "}
                Specificity, Context Engineering, Task Decomposition, Iteration
                Quality, Token Efficiency, and Output Specification.
              </li>
              <li>
                <strong className="text-[var(--foreground)]">
                  Session metadata:
                </strong>{" "}
                Tool name (e.g. ChatGPT, Claude), estimated token count, prompt
                length, and timestamp.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              What the Extension Does NOT Collect
            </h2>
            <ul className="list-disc list-inside space-y-2 ml-2">
              <li>Raw prompt text as analytics or stored prompt history</li>
              <li>
                AI-generated responses as analytics or stored history. The
                explicit Suggest next action may read the latest visible
                response transiently in the page; it is not stored, logged, or sent.
              </li>
              <li>Browsing history, cookies, or activity on other websites</li>
              <li>Personal files, documents, or screenshots</li>
              <li>
                Typed keystroke content. A local key handler recognizes only
                Tab to accept a visible suggestion and Escape to dismiss it;
                those control keys are not recorded or sent.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              How Data Is Stored
            </h2>
            <ul className="list-disc list-inside space-y-2 ml-2">
              <li>
                <strong className="text-[var(--foreground)]">
                  Locally (always):
                </strong>{" "}
                Scores, sessions, and daily metrics are cached in{" "}
                <code className="text-[var(--foreground)] bg-[var(--secondary)] px-1.5 py-0.5 rounded">
                  chrome.storage.local
                </code>{" "}
                on your device.
              </li>
              <li>
                <strong className="text-[var(--foreground)]">
                  Cloud sync (optional):
                </strong>{" "}
                Secure account pairing is temporarily unavailable while the
                legacy browser-token bridge is replaced. When pairing returns,
                only scores and measurement metadata—not prompt bodies—will be
                eligible for optional dashboard sync.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Supported Tools
            </h2>
            <p>
              The current developer preview includes integrations for these AI
              tool websites:
            </p>
            <ul className="list-disc list-inside space-y-1 ml-2 mt-2">
              <li>ChatGPT (chatgpt.com, chat.openai.com)</li>
              <li>Claude (claude.ai)</li>
              <li>Google Gemini (gemini.google.com)</li>
              <li>Grok (grok.x.ai, x.com/i/grok)</li>
              <li>DeepSeek (chat.deepseek.com)</li>
              <li>Perplexity (perplexity.ai)</li>
              <li>GitHub Copilot (github.com/copilot)</li>
              <li>Microsoft Copilot (copilot.microsoft.com)</li>
              <li>OpenAI Codex (codex.openai.com)</li>
            </ul>
            <p className="mt-2">
              You may also add a custom HTTPS tool. The extension requests host
              access for that site only after your explicit browser permission;
              you can revoke it from Chrome at any time.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Permissions Used
            </h2>
            <ul className="list-disc list-inside space-y-2 ml-2">
              <li>
                <code className="text-[var(--foreground)] bg-[var(--secondary)] px-1.5 py-0.5 rounded">
                  storage
                </code>{" "}
                &mdash; Cache scores and session data locally on your device.
              </li>
              <li>
                <code className="text-[var(--foreground)] bg-[var(--secondary)] px-1.5 py-0.5 rounded">
                  alarms
                </code>{" "}
                &mdash; Schedule local background maintenance. Cloud sync is
                disabled while secure account pairing is rebuilt.
              </li>
              <li>
                <strong className="text-[var(--foreground)]">
                  Host permissions:
                </strong>{" "}
                Includes the built-in tool domains above. Optional access to a
                custom HTTPS site is requested only when you add that site.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Remote AI Features
            </h2>
            <p>
              Account pairing and remote AI improvement are disabled in the
              current browser developer preview while secure, device-bound
              pairing is rebuilt. Automatic baseline scoring remains local and
              does not call a model provider.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Third-Party Data Sharing
            </h2>
            <p>
              We do not sell or rent your data. The current browser source
              candidate does not sync or send prompt bodies to an AI provider.
              The web product&apos;s separately invoked AI features are governed by
              the main Measurably Privacy Policy.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Your Rights
            </h2>
            <ul className="list-disc list-inside space-y-2 ml-2">
              <li>
                <strong className="text-[var(--foreground)]">
                  Local source-candidate use:
                </strong>{" "}
                Once installed for evaluation, baseline scores can be computed
                and displayed locally without signing in. A verified public
                browser package is not yet available.
              </li>
              <li>
                <strong className="text-[var(--foreground)]">
                  Local use without an account:
                </strong>{" "}
                Account authentication and cloud sync are disabled in the
                current developer preview. Local derived measurements remain on
                your device.
              </li>
              <li>
                <strong className="text-[var(--foreground)]">
                  Request data deletion:
                </strong>{" "}
                Email{" "}
                <a
                  href="mailto:support@ashlr.ai"
                  className="text-[var(--primary)] hover:underline"
                >
                  support@ashlr.ai
                </a>{" "}
                to delete all server-side data. Local data can be cleared by
                removing the extension.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Contact
            </h2>
            <p>
              Privacy questions? Contact us at{" "}
              <a
                href="mailto:support@ashlr.ai"
                className="text-[var(--primary)] hover:underline"
              >
                support@ashlr.ai
              </a>
            </p>
            <p className="mt-2">
              See also our{" "}
              <Link
                href="/privacy"
                className="text-[var(--primary)] hover:underline"
              >
                general privacy policy
              </Link>
              .
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
