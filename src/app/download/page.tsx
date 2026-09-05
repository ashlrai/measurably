import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  Chrome,
  Download,
  FileCheck2,
  Laptop,
  LockKeyhole,
  ShieldCheck,
  Terminal,
} from "lucide-react";

const EXTENSION_VERSION = "0.7.0";
const EXTENSION_ARCHIVE = `/downloads/measurably-browser-extension-${EXTENSION_VERSION}.zip`;
const EXTENSION_CHECKSUM = `${EXTENSION_ARCHIVE}.sha256`;
const EXTENSION_RECEIPT = `/downloads/measurably-browser-extension-${EXTENSION_VERSION}.json`;

export const metadata: Metadata = {
  title: "Download the Measurably browser preview",
  description:
    "Download the checksummed Measurably browser extension developer preview for local prompt scoring and enhancement.",
  alternates: { canonical: "https://measurably.dev/download" },
};

const steps = [
  ["Download and unzip", "Keep the measurably-extension folder intact after extracting the archive."],
  ["Open extensions", "Use chrome://extensions in Chrome or Brave, edge://extensions in Edge, or your Chromium browser’s extensions page."],
  ["Enable Developer mode", "Choose Load unpacked and select the extracted measurably-extension folder."],
  ["Coach a prompt", "Type at least ten characters in a supported AI prompt field and open the Measurably badge."],
] as const;

const platforms = [
  {
    icon: Chrome,
    name: "Chromium browsers",
    status: "Download available",
    description: "Local scoring and five deterministic prompt actions on supported AI websites.",
    active: true,
  },
  {
    icon: Terminal,
    name: "Terminal agents",
    status: "Source setup",
    description: "Codex and Claude Code hooks are available from source on macOS and Linux; Windows setup is not released.",
    active: false,
  },
  {
    icon: Laptop,
    name: "Desktop app",
    status: "Validation",
    description: "The owned editor builds from source. Signed and physically accepted installers are not available yet.",
    active: false,
  },
] as const;

export default function DownloadPage() {
  return (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <div className="mx-auto max-w-6xl px-5 py-8 sm:py-12">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-sm text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)]"
        >
          <ArrowLeft className="h-4 w-4" /> Measurably
        </Link>

        <section className="relative mt-10 overflow-hidden rounded-[2rem] border border-[var(--border)] bg-[var(--card)] px-6 py-10 sm:px-10 lg:px-14 lg:py-14">
          <div className="pointer-events-none absolute -right-32 -top-48 h-[32rem] w-[32rem] rounded-full border-[84px] border-[#0d9488]/10" aria-hidden="true" />
          <div className="relative grid gap-10 lg:grid-cols-[1.05fr_0.95fr] lg:items-end">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-[#0d9488]/25 bg-[#0d9488]/8 px-3 py-1.5 text-xs font-medium text-[var(--primary-dark)]">
                <Chrome className="h-3.5 w-3.5" /> Browser developer preview
              </div>
              <h1 className="mt-6 max-w-3xl font-display text-4xl font-semibold leading-[1.02] tracking-[-0.045em] sm:text-6xl">
                Put the prompt coach where you already write.
              </h1>
              <p className="mt-6 max-w-2xl text-base leading-7 text-[var(--muted-foreground)] sm:text-lg">
                Version {EXTENSION_VERSION} brings six-dimension scoring, recommendations, and Enhance, Polish, Formalize, Shorten, and Structure actions into supported AI websites. Baseline coaching stays in the active tab.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <a
                  href={EXTENSION_ARCHIVE}
                  download
                  className="inline-flex items-center gap-2 rounded-xl bg-[#0f766e] px-5 py-3 text-sm font-semibold text-white transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]"
                >
                  <Download className="h-4 w-4" /> Download version {EXTENSION_VERSION}
                </a>
                <a
                  href={EXTENSION_CHECKSUM}
                  className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--background)] px-5 py-3 text-sm font-medium hover:border-[#0d9488]/50"
                >
                  <FileCheck2 className="h-4 w-4" /> SHA-256 checksum
                </a>
              </div>
            </div>

            <aside className="rounded-2xl border border-white/10 bg-[#07121d] p-6 text-slate-100 shadow-2xl shadow-[#07121d]/15">
              <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-4">
                <span className="text-sm font-medium">Release evidence</span>
                <span className="rounded-full bg-teal-300/10 px-2.5 py-1 text-[11px] text-teal-200">Developer preview</span>
              </div>
              <dl className="mt-5 space-y-4 text-sm">
                <div className="flex justify-between gap-6"><dt className="text-slate-400">Package</dt><dd className="font-medium">Manifest V3 ZIP</dd></div>
                <div className="flex justify-between gap-6"><dt className="text-slate-400">Build</dt><dd className="font-medium">Deterministic</dd></div>
                <div className="flex justify-between gap-6"><dt className="text-slate-400">Prompt actions</dt><dd className="font-medium">Local rules</dd></div>
                <div className="flex justify-between gap-6"><dt className="text-slate-400">Account pairing</dt><dd className="font-medium text-amber-200">Paused</dd></div>
              </dl>
              <a href={EXTENSION_RECEIPT} className="mt-6 inline-flex items-center gap-2 text-xs font-medium text-teal-200 hover:text-white">
                View machine-readable package receipt
              </a>
            </aside>
          </div>
        </section>

        <section className="grid gap-10 py-16 lg:grid-cols-[0.72fr_1.28fr] lg:py-20">
          <div>
            <h2 className="font-display text-3xl font-semibold tracking-[-0.035em] sm:text-4xl">Install it in four deliberate steps.</h2>
            <p className="mt-4 max-w-lg text-sm leading-6 text-[var(--muted-foreground)]">
              This is a direct developer-preview package, not a Chrome Web Store listing. Chromium browsers require Developer mode for unpacked extensions.
            </p>
          </div>
          <ol className="border-t border-[var(--border)]">
            {steps.map(([title, description], index) => (
              <li key={title} className="grid gap-3 border-b border-[var(--border)] py-5 sm:grid-cols-[3rem_1fr] sm:gap-5">
                <span className="text-sm font-semibold text-[var(--primary-dark)]">{String(index + 1).padStart(2, "0")}</span>
                <div><h3 className="font-medium">{title}</h3><p className="mt-1 text-sm leading-6 text-[var(--muted-foreground)]">{description}</p></div>
              </li>
            ))}
          </ol>
        </section>

        <section className="border-y border-[var(--border)] py-16 lg:py-20">
          <div className="mb-8 max-w-2xl">
            <h2 className="font-display text-3xl font-semibold tracking-[-0.035em] sm:text-4xl">One product, three release states.</h2>
            <p className="mt-4 text-sm leading-6 text-[var(--muted-foreground)]">A downloadable archive is evidence for the browser preview only. It does not turn unsigned desktop source into a released installer.</p>
          </div>
          <div className="grid gap-px overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--border)] md:grid-cols-3">
            {platforms.map((platform) => {
              const Icon = platform.icon;
              return (
                <article key={platform.name} className="bg-[var(--card)] p-6">
                  <div className="flex items-center justify-between gap-4"><Icon className="h-5 w-5" /><span className={`text-xs font-medium ${platform.active ? "text-[var(--primary-dark)]" : "text-[var(--muted-foreground)]"}`}>{platform.status}</span></div>
                  <h3 className="mt-8 font-semibold">{platform.name}</h3>
                  <p className="mt-2 text-sm leading-6 text-[var(--muted-foreground)]">{platform.description}</p>
                </article>
              );
            })}
          </div>
        </section>

        <section className="grid gap-6 py-16 md:grid-cols-2 lg:py-20">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 sm:p-8">
            <ShieldCheck className="h-6 w-6 text-[var(--primary-dark)]" />
            <h2 className="mt-6 text-xl font-semibold">What stays local</h2>
            <ul className="mt-5 space-y-3 text-sm leading-6 text-[var(--muted-foreground)]">
              {["Baseline scoring and prompt transformations", "Raw prompt text used transiently in the active tab", "Apply, copy, discard, and send remain user actions"].map((item) => <li key={item} className="flex gap-2"><Check className="mt-1 h-4 w-4 shrink-0 text-[var(--primary-dark)]" />{item}</li>)}
            </ul>
          </div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 sm:p-8">
            <LockKeyhole className="h-6 w-6 text-[#8b5cf6]" />
            <h2 className="mt-6 text-xl font-semibold">Preview boundaries</h2>
            <p className="mt-5 text-sm leading-6 text-[var(--muted-foreground)]">
              Account pairing and cloud sync are paused. Third-party sites can change their prompt fields without notice. This package is checksummed but is not store-reviewed or publisher-signed.
            </p>
            <Link href="/privacy-extension" className="mt-5 inline-flex text-sm font-medium text-[var(--primary-dark)] hover:underline">Read the extension privacy policy</Link>
          </div>
        </section>
      </div>
    </main>
  );
}
