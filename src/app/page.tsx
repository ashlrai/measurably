import {
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Brain,
  Building2,
  Check,
  ChevronRight,
  CircleDot,
  Code2,
  Database,
  Download,
  Gauge,
  Globe2,
  Landmark,
  Laptop,
  LockKeyhole,
  MessageSquare,
  Network,
  ShieldCheck,
  Sparkles,
  Terminal,
} from "lucide-react";
import Link from "next/link";
import { headers } from "next/headers";
import { LivePromptScorer } from "@/components/live-prompt-scorer";
import { MobileNavToggle } from "@/components/mobile-nav";
import { PricingSection } from "@/components/pricing-section";
import { PromptPathVisual } from "@/components/prompt-path-visual";

const surfaces = [
  {
    name: "Web prompt coach",
    icon: Globe2,
    status: "Available now",
    statusClass: "text-[var(--primary-dark)] bg-[#10b981]/10",
    description: "Score, reshape, copy, and continue a prompt locally without installing anything.",
  },
  {
    name: "Browser workflow",
    icon: Gauge,
    status: "Developer preview",
    statusClass: "text-[var(--primary-dark)] bg-[#10b981]/10",
    description: "A checksummed Chromium package now offers local scoring and prompt actions; account pairing remains paused.",
  },
  {
    name: "Terminal agents",
    icon: Terminal,
    status: "CLI available",
    statusClass: "text-[var(--primary-dark)] bg-[#10b981]/10",
    description: "A checksummed local MCP CLI connects Codex and Claude Code; macOS is locally accepted and cmux inherits host settings.",
  },
  {
    name: "Desktop app",
    icon: Laptop,
    status: "Engineering preview",
    statusClass: "text-[#6d28d9] bg-[#8b5cf6]/10",
    description: "Source now includes an encrypted private prompt library, keyword recall, and optional local vector recall; trusted signed downloads are still gated.",
  },
] as const;

const capabilities = [
  {
    icon: Gauge,
    title: "A score you can act on",
    description:
      "One AES score, backed by six dimensions that explain what to improve: specificity, context, structure, iteration, efficiency, and output definition.",
  },
  {
    icon: Brain,
    title: "Coaching at the point of work",
    description:
      "See the missing context before you send, reshape a prompt in one click, dictate on device where supported, and prepare the next prompt with one shortcut.",
  },
  {
    icon: BarChart3,
    title: "Progress without prompt surveillance",
    description:
      "Build useful trends from derived scores, tool names, and timestamps. Raw prompt text is not an analytics event.",
  },
  {
    icon: Network,
    title: "A memory you choose",
    description:
      "The desktop source can save named prompts in a separate encrypted vault and recall them by words or local embeddings—only after an explicit action.",
  },
] as const;

const roadmap = [
  ["Now", "Local web and browser scoring, prompt actions, next-prompt previews, on-device voice where supported, and a downloadable MCP CLI for Codex and Claude Code."],
  ["In validation", "Encrypted explicit-save prompt library, local semantic recall, authenticated local agent, GUI companion mode, browser native pairing, and broader desktop integrations."],
  ["Release gate", "Trusted publisher-signed installers, macOS notarization, and physical acceptance on macOS, Windows, Linux, x64, and ARM64."],
] as const;

const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebApplication",
      "@id": "https://measurably.dev/#application",
      name: "Measurably",
      url: "https://measurably.dev",
      description:
        "Local-first prompt measurement and coaching with a six-dimension AI Effectiveness Score.",
      applicationCategory: "ProductivityApplication",
      operatingSystem: "Web",
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      creator: {
        "@type": "Organization",
        "@id": "https://measurably.dev/#organization",
      },
    },
    {
      "@type": "Organization",
      "@id": "https://measurably.dev/#organization",
      name: "Measurably",
      legalName: "AshlrAI",
      url: "https://measurably.dev",
      logo: "https://measurably.dev/favicon.svg",
    },
    {
      "@type": "FAQPage",
      "@id": "https://measurably.dev/#faq",
      mainEntity: [
        {
          "@type": "Question",
          name: "What does Measurably store?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Measurably is designed to retain derived measurements such as scores, dimensions, timestamps, and tool names. Raw prompt text is not treated as analytics data.",
          },
        },
        {
          "@type": "Question",
          name: "Can I use Measurably with Codex, Claude Code, or cmux?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Yes, through the downloadable local MCP CLI for Codex and Claude Code. macOS host invocation is locally accepted; Windows and Linux are packaged source-preview targets pending native acceptance. A cmux session inherits its host tool configuration; Measurably does not scrape terminal panes or read chat history automatically.",
          },
        },
        {
          "@type": "Question",
          name: "Is the desktop app available?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "The desktop and terminal foundations are in an engineering preview. Trusted publisher-signed public installers for macOS, Windows, and Linux are not yet available.",
          },
        },
        {
          "@type": "Question",
          name: "Is Measurably open source?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Measurably is evaluating a community source release. The repository is private and unlicensed today. Any future public release remains gated on an approved license, governance, reproducible packages, and release evidence.",
          },
        },
      ],
    },
  ],
};

function Mark({ size = 28 }: { size?: number }) {
  const gradientId = size === 24 ? "measurably-footer-mark" : "measurably-nav-mark";
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill={`url(#${gradientId})`} />
      <path d="M8 22V14l4-4 4 6 4-8 4 6v8" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="32" y2="32">
          <stop stopColor="#0d9488" />
          <stop offset="1" stopColor="#06b6d4" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export default async function LandingPage() {
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  return (
    <div className="landing-shell min-h-screen bg-[var(--background)] text-[var(--foreground)]" style={{ overflowX: "clip" }}>
      <script nonce={nonce} type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />

      <nav
        aria-label="Main navigation"
        className="fixed inset-x-0 top-0 z-50 border-b border-[var(--border)]"
        style={{
          background: "color-mix(in srgb, var(--background) 86%, transparent)",
          backdropFilter: "blur(18px) saturate(1.25)",
          WebkitBackdropFilter: "blur(18px) saturate(1.25)",
        }}
      >
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5 lg:px-8">
          <Link href="/" className="flex items-center gap-2.5" aria-label="Measurably home">
            <Mark />
            <span className="text-base font-semibold tracking-tight">Measurably</span>
            <span className="hidden rounded-full border border-[var(--border)] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)] sm:inline-flex">Everywhere preview</span>
          </Link>
          <div className="hidden items-center gap-7 text-[13px] text-[var(--muted-foreground)] lg:flex">
            <a href="#product" className="transition-colors hover:text-[var(--foreground)]">Product</a>
            <Link href="/download" className="transition-colors hover:text-[var(--foreground)]">Download</Link>
            <a href="#privacy" className="transition-colors hover:text-[var(--foreground)]">Privacy</a>
            <a href="#community-release" className="transition-colors hover:text-[var(--foreground)]">Community release</a>
            <a href="#organizations" className="transition-colors hover:text-[var(--foreground)]">Organizations</a>
            <a href="#pricing" className="transition-colors hover:text-[var(--foreground)]">Plans</a>
          </div>
          <div className="flex items-center gap-3">
            <Link href="/auth/login" className="hidden text-[13px] text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)] lg:inline-flex">Sign in</Link>
            <a href="#try-it" className="hidden min-[360px]:inline-flex lg:hidden xl:inline-flex items-center gap-1.5 rounded-lg bg-[var(--foreground)] px-4 py-2 text-[13px] font-medium text-[var(--background)] transition-transform hover:-translate-y-0.5">
              Try the coach <ArrowRight className="h-3.5 w-3.5" />
            </a>
            <MobileNavToggle />
          </div>
        </div>
      </nav>

      <main>
        <section className="relative overflow-hidden pb-24 pt-32 md:pb-32 md:pt-44">
          <div className="pointer-events-none absolute inset-0" aria-hidden="true">
            <div className="absolute left-1/2 top-[-28rem] h-[54rem] w-[54rem] -translate-x-1/2 rounded-full bg-[#0d9488]/10 blur-[150px]" />
            <div
              className="absolute inset-0 opacity-[0.035]"
              style={{
                backgroundImage: "linear-gradient(var(--muted-foreground) 1px, transparent 1px), linear-gradient(90deg, var(--muted-foreground) 1px, transparent 1px)",
                backgroundSize: "64px 64px",
                maskImage: "linear-gradient(to bottom, black, transparent 78%)",
              }}
            />
          </div>

          <div className="relative mx-auto max-w-7xl px-5 lg:px-8">
            <div className="grid items-center gap-14 lg:grid-cols-[0.82fr_1.18fr] lg:gap-12">
              <div>
                <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-xs text-[var(--muted-foreground)]">
                  <CircleDot className="h-3.5 w-3.5 text-[var(--primary-dark)]" />
                  Local-first prompt intelligence
                </div>
                <h1 className="max-w-3xl font-display text-5xl font-semibold leading-[0.98] tracking-[-0.055em] sm:text-6xl lg:text-7xl">
                  See the structure. Shape the prompt. Keep the history private by default.
                </h1>
                <p className="mt-7 max-w-2xl text-lg leading-8 text-[var(--muted-foreground)]">
                  Measurably turns six prompt-structure signals into local coaching across the web, supported Chromium sites, and local Codex and Claude Code sessions today—with a desktop companion moving through platform validation.
                </p>
                <div className="mt-9 flex flex-wrap gap-3">
                  <a href="#try-it" className="inline-flex items-center gap-2 rounded-xl bg-[#0f766e] px-5 py-3 text-sm font-semibold text-white transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0f766e]">
                    Coach a prompt now <ArrowRight className="h-4 w-4" />
                  </a>
                  <a href="#availability" className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] px-5 py-3 text-sm font-medium transition-colors hover:border-[#0d9488]/50">
                    See what ships today <ChevronRight className="h-4 w-4" />
                  </a>
                  <Link href="/download" className="inline-flex items-center gap-2 rounded-xl border border-[#0d9488]/25 bg-[#0d9488]/8 px-5 py-3 text-sm font-medium text-[var(--primary-dark)] transition-colors hover:bg-[#0d9488]/12">
                    Download Everywhere previews <Download className="h-4 w-4" />
                  </Link>
                </div>
                <div className="mt-8 flex flex-wrap gap-x-6 gap-y-3 text-xs text-[var(--muted-foreground)]">
                  <span className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-[var(--primary-dark)]" />Six-dimension scoring</span>
                  <span className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-[var(--primary-dark)]" />One-click local enhancement</span>
                  <span className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-[var(--primary-dark)]" />On-device voice where supported</span>
                  <span className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-[var(--primary-dark)]" />Derived-only analytics</span>
                </div>
              </div>
              <PromptPathVisual />
            </div>
          </div>
        </section>

        <section id="availability" className="border-y border-[var(--border)] bg-[var(--card)]">
          <div className="mx-auto max-w-7xl px-5 py-10 lg:px-8">
            <div className="mb-7 flex flex-col justify-between gap-3 md:flex-row md:items-end">
              <div>
                <p className="text-sm font-medium text-[var(--primary-dark)]">Release truth, not roadmap theater</p>
                <h2 className="mt-2 text-2xl font-semibold tracking-tight">What you can use—and what we are still proving.</h2>
              </div>
              <p className="max-w-lg text-sm leading-6 text-[var(--muted-foreground)]">Cross-platform source is not the same as a trusted publisher-signed, installed, physically accepted product. We show the difference.</p>
            </div>
            <div className="grid gap-px overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--border)] sm:grid-cols-2 lg:grid-cols-4">
              {surfaces.map((surface) => {
                const Icon = surface.icon;
                return (
                  <article key={surface.name} className="bg-[var(--background)] p-5">
                    <div className="mb-6 flex items-center justify-between gap-3">
                      <Icon className="h-5 w-5 text-[var(--foreground)]" />
                      <span className={`rounded-full px-2 py-1 text-[10px] font-medium ${surface.statusClass}`}>{surface.status}</span>
                    </div>
                    <h3 className="font-medium">{surface.name}</h3>
                    <p className="mt-2 text-sm leading-6 text-[var(--muted-foreground)]">{surface.description}</p>
                  </article>
                );
              })}
            </div>
            <div className="mt-6 flex flex-col gap-3 rounded-2xl border border-[#0d9488]/20 bg-[#0d9488]/[0.055] p-5 sm:flex-row sm:items-center sm:justify-between">
              <p className="max-w-3xl text-sm leading-6 text-[var(--muted-foreground)]"><span className="font-medium text-[var(--foreground)]">Browser 0.8.0 and CLI 0.3.0 previews are downloadable now.</span> Bring explicit next-prompt previews to supported Chromium sites or local MCP coaching to Codex and Claude Code; verify each published SHA-256 receipt before installing.</p>
              <Link href="/download" className="inline-flex shrink-0 items-center gap-2 text-sm font-semibold text-[var(--primary-dark)] hover:underline">Install the preview <ArrowUpRight className="h-4 w-4" /></Link>
            </div>
          </div>
        </section>

        <section id="try-it" className="relative py-24 md:py-32">
          <div className="mx-auto max-w-6xl px-5">
            <div className="mx-auto mb-12 max-w-2xl text-center">
              <p className="text-sm font-medium text-[var(--primary-dark)]">Try the local prompt coach</p>
              <h2 className="mt-3 font-display text-4xl font-semibold tracking-[-0.035em] sm:text-5xl">Rate it. Rewrite it. Keep moving.</h2>
              <p className="mt-4 text-base leading-7 text-[var(--muted-foreground)]">Score all six AES dimensions, enhance or reshape the prompt, dictate on supported browsers, and prepare a current-prompt follow-up—all without sending prompt text to us.</p>
              <p className="mt-3 text-sm leading-6 text-[var(--muted-foreground)]">AES evaluates prompt structure with deterministic heuristics. It does not measure model-output quality or prove productivity gains.</p>
            </div>
            <LivePromptScorer />
          </div>
        </section>

        <section id="product" className="border-y border-[var(--border)] bg-[var(--card)] py-24 md:py-32">
          <div className="mx-auto max-w-7xl px-5 lg:px-8">
            <div className="grid gap-12 lg:grid-cols-[0.72fr_1.28fr]">
              <div>
                <p className="text-sm font-medium text-[var(--primary-dark)]">A measurement layer, not another chatbot</p>
                <h2 className="mt-3 font-display text-4xl font-semibold tracking-[-0.035em] sm:text-5xl">Make the request inspectable. Judge the response yourself.</h2>
                <p className="mt-5 max-w-xl text-base leading-7 text-[var(--muted-foreground)]">Models, IDEs, and interfaces keep changing. Measurably surfaces context, constraint, and output-format signals you can review before sending, while the resulting response remains the real test.</p>
                <Link href="/methodology" className="mt-7 inline-flex items-center gap-2 text-sm font-medium text-[var(--primary-dark)] hover:underline">Read the scoring methodology <ArrowUpRight className="h-4 w-4" /></Link>
              </div>
              <div className="grid gap-px overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--border)] sm:grid-cols-2">
                {capabilities.map((capability) => {
                  const Icon = capability.icon;
                  return (
                    <article key={capability.title} className="bg-[var(--background)] p-7">
                      <Icon className="h-5 w-5 text-[var(--primary-dark)]" />
                      <h3 className="mt-8 text-lg font-semibold">{capability.title}</h3>
                      <p className="mt-3 text-sm leading-6 text-[var(--muted-foreground)]">{capability.description}</p>
                    </article>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        <section id="privacy" className="py-24 md:py-32">
          <div className="mx-auto max-w-7xl px-5 lg:px-8">
            <div className="grid items-center gap-14 lg:grid-cols-2">
              <div>
                <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0d9488]/10 text-[var(--primary-dark)]"><ShieldCheck className="h-6 w-6" /></div>
                <h2 className="mt-7 font-display text-4xl font-semibold tracking-[-0.035em] sm:text-5xl">Useful measurement without prompt surveillance.</h2>
                <p className="mt-5 max-w-xl text-base leading-7 text-[var(--muted-foreground)]">The privacy boundary is architectural: local scoring is the default path, and prompt bodies are excluded from persisted measurement analytics, logs, and dashboards.</p>
              </div>
              <div className="space-y-3">
                {[
                  [LockKeyhole, "Local by default", "Deterministic scoring can run without sending the prompt to a model provider."],
                  [Database, "Derived history", "Store the score, dimensions, source tool, and time—not the sentence that produced them."],
                  [Brain, "Explicit private memory", "Saved prompts and embeddings use a separate encrypted desktop vault and never become measurement analytics."],
                  [Sparkles, "AI only when invoked", "A rewrite or deeper model analysis is a separate, explicit action with its own processing boundary."],
                  [Code2, "Inspectable contracts", "Versioned schemas and privacy tests make the intended data boundary reviewable."],
                ].map(([Icon, title, description]) => (
                  <div key={String(title)} className="flex gap-4 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5">
                    <Icon className="mt-0.5 h-5 w-5 shrink-0 text-[var(--primary-dark)]" />
                    <div><h3 className="font-medium">{String(title)}</h3><p className="mt-1 text-sm leading-6 text-[var(--muted-foreground)]">{String(description)}</p></div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section id="community-release" className="relative overflow-hidden bg-[#07121d] py-24 text-slate-100 md:py-32">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_18%_20%,rgba(20,184,166,0.18),transparent_36%)]" aria-hidden="true" />
          <div className="relative mx-auto max-w-7xl px-5 lg:px-8">
            <div className="grid gap-14 lg:grid-cols-[0.9fr_1.1fr]">
              <div>
                <p className="text-sm font-medium text-teal-300">Community release under evaluation</p>
                <h2 className="mt-3 font-display text-4xl font-semibold tracking-[-0.035em] sm:text-5xl">Trust belongs in the source, the tests, and the release evidence.</h2>
                <p className="mt-5 max-w-xl text-base leading-7 text-slate-400">Measurably is private and has no approved root license today. Any future public release remains gated on an approved license, governance, reproducible packages, and verified release evidence.</p>
                <a href="mailto:support@ashlr.ai?subject=Measurably%20community%20release" className="mt-8 inline-flex items-center gap-2 rounded-xl bg-slate-100 px-5 py-3 text-sm font-semibold text-slate-950 transition-transform hover:-translate-y-0.5">Request a launch notice <ArrowRight className="h-4 w-4" /></a>
              </div>
              <div className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-white/[0.035]">
                {roadmap.map(([label, description]) => (
                  <div key={label} className="grid gap-2 p-6 sm:grid-cols-[120px_1fr] sm:gap-5">
                    <span className="text-sm font-medium text-teal-300">{label}</span>
                    <p className="text-sm leading-6 text-slate-400">{description}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section id="organizations" className="py-24 md:py-32">
          <div className="mx-auto max-w-7xl px-5 lg:px-8">
            <div className="mx-auto max-w-3xl text-center">
              <p className="text-sm font-medium text-[var(--primary-dark)]">Enterprise and public-sector design partners</p>
              <h2 className="mt-3 font-display text-4xl font-semibold tracking-[-0.035em] sm:text-5xl">Measure prompt structure with explicit data boundaries.</h2>
              <p className="mt-5 text-base leading-7 text-[var(--muted-foreground)]">We are evaluating possible controlled pilots for organizations that need local processing and reviewable data boundaries. No certified or production organization deployment is offered today.</p>
            </div>
            <div className="mt-12 grid gap-5 lg:grid-cols-2">
              <article className="rounded-3xl border border-[var(--border)] bg-[var(--card)] p-7 sm:p-9">
                <Building2 className="h-6 w-6 text-[var(--primary-dark)]" />
                <p className="mt-6 text-xs font-medium text-[var(--primary-dark)]">Possible pilot scope</p>
                <h3 className="mt-2 text-2xl font-semibold">Enterprise</h3>
                <p className="mt-3 text-sm leading-6 text-[var(--muted-foreground)]">Evaluate a measurement policy, retention boundary, rollout plan, and support model. This is not a current production deployment offering.</p>
                <ul className="mt-7 space-y-3 text-sm text-[var(--muted-foreground)]">
                  <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--primary-dark)]" />Organization-level derived metrics and controls</li>
                  <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--primary-dark)]" />Deployment and identity architecture review</li>
                  <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--primary-dark)]" />Commercial support and pilot terms</li>
                </ul>
              </article>
              <article className="rounded-3xl border border-[var(--border)] bg-[var(--card)] p-7 sm:p-9">
                <Landmark className="h-6 w-6 text-[#8b5cf6]" />
                <p className="mt-6 text-xs font-medium text-[#8b5cf6]">Possible pilot scope</p>
                <h3 className="mt-2 text-2xl font-semibold">Government</h3>
                <p className="mt-3 text-sm leading-6 text-[var(--muted-foreground)]">Evaluate mission constraints, local operation, auditability, and evidence needs. This is not a certified or authorized government deployment.</p>
                <ul className="mt-7 space-y-3 text-sm text-[var(--muted-foreground)]">
                  <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-[#8b5cf6]" />Local-first and disconnected-use architecture review</li>
                  <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-[#8b5cf6]" />Data-flow, threat-model, and release evidence package</li>
                  <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-[#8b5cf6]" />Procurement and support terms scoped per engagement</li>
                </ul>
              </article>
            </div>
            <div className="mt-8 text-center"><a href="mailto:support@ashlr.ai?subject=Measurably%20design%20partner" className="inline-flex items-center gap-2 text-sm font-medium text-[var(--primary-dark)] hover:underline">Discuss a design-partner pilot <ArrowUpRight className="h-4 w-4" /></a></div>
          </div>
        </section>

        <section id="pricing" className="border-y border-[var(--border)] bg-[var(--card)] py-24 md:py-32">
          <div className="mx-auto max-w-7xl px-5 lg:px-8">
            <div className="mx-auto mb-14 max-w-2xl text-center">
              <p className="text-sm font-medium text-[var(--primary-dark)]">Plans</p>
              <h2 className="mt-3 font-display text-4xl font-semibold tracking-[-0.035em] sm:text-5xl">Start with your own prompts. Scale with evidence.</h2>
              <p className="mt-4 text-base text-[var(--muted-foreground)]">No credit card is required for the free plan.</p>
            </div>
            <PricingSection />
          </div>
        </section>

        <section id="faq" className="py-24 md:py-32">
          <div className="mx-auto max-w-3xl px-5">
            <h2 className="font-display text-4xl font-semibold tracking-[-0.035em]">Questions worth asking.</h2>
            <div className="mt-10 space-y-3">
              {[
                ["What is the AI Effectiveness Score?", "AES is a 0–100 composite of six structural-signal dimensions: specificity, context, structure, iteration, efficiency, and output definition."],
                ["Does Measurably collect my prompts?", "Raw prompt text is not treated as analytics. Local scoring can run on-device. If you explicitly request an AI rewrite or deeper model analysis, the prompt is processed for that request under a separate boundary."],
                ["Can I use the browser extension today?", "Yes, as a checksummed developer preview loaded unpacked in Chrome or another Chromium browser. Local scoring and prompt actions work without an account; secure pairing, cloud sync, and public browser-store publication remain paused."],
                ["Can I use Codex, Claude Code, or cmux today?", "Yes on the locally accepted macOS path. Install the checksummed CLI, explicitly configure its local MCP server for Codex or Claude Code, restart the host, and invoke a tool to prove execution. Windows and Linux are packaged source-preview targets pending native host acceptance. cmux inherits host configuration; Measurably does not automatically read chat history, inspect panes, or submit prompts."],
                ["Can I download the desktop app today?", "Not yet. The macOS, Windows, and Linux architecture is in active engineering validation. We will not call it released until trusted publisher-signed packages, macOS notarization, and physical platform acceptance are complete."],
                ["Can Measurably remember useful prompts?", "The desktop source candidate now has an explicit encrypted prompt library with keyword recall and optional semantic recall through a user-configured local Ollama or OpenAI-compatible embedding model. It never indexes prompts automatically, and it is not yet a trusted signed public download."],
                ["Is the project open source?", "Not today. The repository is private and unlicensed. Any future community release remains gated on an approved license, governance, reproducible packages, and verified release artifacts."],
                ["Do you offer enterprise or government licensing?", "We are evaluating possible design-partner pilots. No production organization deployment, government authorization, or compliance certification is offered today; possible scope and terms would be agreed per engagement."],
              ].map(([question, answer]) => (
                <details key={question} className="group overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)]">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 p-5 text-sm font-medium transition-colors hover:text-[var(--primary-dark)]">
                    {question}<ChevronRight className="h-4 w-4 shrink-0 text-[var(--muted-foreground)] transition-transform group-open:rotate-90" />
                  </summary>
                  <p className="border-t border-[var(--border)] px-5 py-5 text-sm leading-6 text-[var(--muted-foreground)]">{answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="px-5 pb-24 md:pb-32">
          <div className="relative mx-auto max-w-7xl overflow-hidden rounded-[2rem] bg-[#0f766e] px-6 py-14 text-white sm:px-12 md:py-20">
            <div className="pointer-events-none absolute -right-24 -top-36 h-96 w-96 rounded-full border-[80px] border-white/10" aria-hidden="true" />
            <div className="relative max-w-3xl">
              <MessageSquare className="h-6 w-6" />
              <h2 className="mt-7 font-display text-4xl font-semibold tracking-[-0.04em] sm:text-5xl">Make better prompting a measurable practice.</h2>
              <p className="mt-5 max-w-2xl text-base leading-7 text-white/90">Try the live score now, or talk with us about shaping the cross-platform community and organization releases.</p>
              <div className="mt-8 flex flex-wrap gap-3">
                <a href="#try-it" className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-semibold text-[#075e56]">Try Measurably <ArrowRight className="h-4 w-4" /></a>
                <Link href="/download" className="inline-flex items-center gap-2 rounded-xl border border-white/30 px-5 py-3 text-sm font-medium text-white hover:bg-white/10">Download the previews <Download className="h-4 w-4" /></Link>
                <a href="mailto:support@ashlr.ai?subject=Measurably%20Everywhere" className="inline-flex items-center gap-2 rounded-xl border border-white/30 px-5 py-3 text-sm font-medium text-white hover:bg-white/10">Talk to the team</a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--border)] py-12">
        <div className="mx-auto flex max-w-7xl flex-col gap-8 px-5 md:flex-row md:items-center md:justify-between lg:px-8">
          <div className="flex items-center gap-2.5"><Mark size={24} /><span className="text-sm font-semibold">Measurably</span><span className="text-xs text-[var(--muted-foreground)]">by AshlrAI</span></div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3 text-xs text-[var(--muted-foreground)]">
            <Link href="/privacy" className="hover:text-[var(--foreground)]">Privacy</Link>
            <Link href="/terms" className="hover:text-[var(--foreground)]">Terms</Link>
            <Link href="/methodology" className="hover:text-[var(--foreground)]">Methodology</Link>
            <Link href="/download" className="hover:text-[var(--foreground)]">Download</Link>
            <Link href="/blog" className="hover:text-[var(--foreground)]">Blog</Link>
            <a href="#community-release" className="hover:text-[var(--foreground)]">Community release</a>
          </div>
          <p className="text-xs text-[var(--muted-foreground)]">© 2026 AshlrAI</p>
        </div>
      </footer>
    </div>
  );
}
