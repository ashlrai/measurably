import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Chrome Extension Privacy Policy — Measurably",
  description:
    "Privacy policy for the Measurably Chrome extension. Your raw prompts never leave your device.",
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
          Last updated: March 10, 2026
        </p>

        <div className="space-y-8 text-sm text-[var(--muted-foreground)] leading-relaxed">
          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Overview
            </h2>
            <p>
              The Measurably Chrome extension tracks and scores your AI prompt
              effectiveness across supported tools.{" "}
              <strong className="text-[var(--foreground)]">
                Your raw prompt text is scored entirely on your device and is
                never transmitted to any server.
              </strong>{" "}
              Only aggregated scores and metadata are stored.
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
              <li>Raw prompt text or AI conversation content</li>
              <li>AI-generated responses or output</li>
              <li>Browsing history, cookies, or activity on other websites</li>
              <li>Personal files, documents, or screenshots</li>
              <li>Keystrokes outside of prompt submission events</li>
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
                If you sign in, scores and metadata (not raw prompts) are synced
                to our Supabase backend over HTTPS so you can view your
                dashboard at measurably.dev. This sync is entirely optional.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Supported Tools
            </h2>
            <p>
              The extension only activates on these AI tool websites:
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
              The extension has no access to any other websites.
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
                &mdash; Schedule periodic background sync (every 5 minutes when signed in).
              </li>
              <li>
                <strong className="text-[var(--foreground)]">
                  Host permissions:
                </strong>{" "}
                Limited to the 9 supported AI tool domains listed above.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              AI-Powered Prompt Improvement (Pro Users)
            </h2>
            <p className="mb-3">
              Pro, Team, and Enterprise subscribers have access to AI-powered
              prompt rewriting and scoring. When you use the{" "}
              <strong className="text-[var(--foreground)]">
                &ldquo;AI Improve&rdquo;
              </strong>{" "}
              or{" "}
              <strong className="text-[var(--foreground)]">
                &ldquo;AI Score&rdquo;
              </strong>{" "}
              features, your prompt text is sent to xAI (Grok) for processing.
            </p>
            <ul className="list-disc list-inside space-y-2 ml-2">
              <li>
                <strong className="text-[var(--foreground)]">
                  Opt-in only:
                </strong>{" "}
                Prompts are only sent when you explicitly click the AI Improve or
                AI Score button. No prompts are sent automatically.
              </li>
              <li>
                <strong className="text-[var(--foreground)]">
                  Not stored:
                </strong>{" "}
                Prompts sent for AI processing are not stored on our servers or by
                xAI beyond the immediate request.
              </li>
              <li>
                <strong className="text-[var(--foreground)]">
                  Free tier unaffected:
                </strong>{" "}
                Free users&apos; scoring and improvement remains fully local and
                heuristic-based. No prompt data leaves your device on the Free
                tier.
              </li>
              <li>
                <strong className="text-[var(--foreground)]">
                  First-use disclosure:
                </strong>{" "}
                The first time you use AI Improve, a notice is displayed
                informing you that your prompt will be sent for processing.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Third-Party Data Sharing
            </h2>
            <p>
              We do not sell, rent, or share your data with third parties.
              Synced data is stored in Supabase (PostgreSQL with row-level
              security) and is only used to power your personal Measurably
              dashboard. AI-powered features use xAI (Grok) as described above;
              no other third parties receive your data.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-[var(--foreground)] mb-3">
              Your Rights
            </h2>
            <ul className="list-disc list-inside space-y-2 ml-2">
              <li>
                <strong className="text-[var(--foreground)]">
                  Use without an account:
                </strong>{" "}
                The extension works fully offline. Scores are computed and
                displayed locally without signing in.
              </li>
              <li>
                <strong className="text-[var(--foreground)]">
                  Log out at any time:
                </strong>{" "}
                Logging out stops all cloud sync. Local data remains on your
                device.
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
