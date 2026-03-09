import {
  Shield,
  Zap,
  TrendingUp,
  BarChart3,
  ArrowRight,
  Chrome,
  Lock,
  ChevronRight,
  Activity,
  Layers,
  MessageSquare,
  Code2,
  Terminal,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { PricingSection } from "@/components/pricing-section";
import { MobileNavToggle } from "@/components/mobile-nav";
import { LivePromptScorer } from "@/components/live-prompt-scorer";

/* ────────────────────────────────────────────
   DATA
   ──────────────────────────────────────────── */

const steps = [
  {
    num: "01",
    icon: Chrome,
    title: "Install the extension",
    desc: "One click in the Chrome Web Store. Works silently alongside ChatGPT, Claude, Gemini, Grok, DeepSeek, Perplexity, Copilot, and more.",
  },
  {
    num: "02",
    icon: Activity,
    title: "Prompt as usual",
    desc: "Every prompt is scored on-device across 6 research-backed dimensions. Nothing is sent to the cloud — ever.",
  },
  {
    num: "03",
    icon: TrendingUp,
    title: "Get measurably better",
    desc: "Watch your AES climb over weeks. Get personalized coaching tips, weekly digests, and proof of your improvement.",
  },
];

const features = [
  {
    icon: Activity,
    title: "Real-Time Scoring",
    desc: "Every prompt scored instantly across 6 dimensions. Your AES updates after each interaction — no delay, no cloud round-trip.",
    accent: "#0d9488",
  },
  {
    icon: Lock,
    title: "Privacy by Design",
    desc: "Raw prompts never leave your device. Only numeric scores sync to the cloud. We literally cannot read your prompts.",
    accent: "#10b981",
  },
  {
    icon: Layers,
    title: "9 AI Tools, One Dashboard",
    desc: "ChatGPT, Claude, Gemini, Grok, DeepSeek, Perplexity, GitHub Copilot, Microsoft Copilot, and Codex — all tracked in one place.",
    accent: "#06b6d4",
  },
  {
    icon: BarChart3,
    title: "Dimension Deep-Dive",
    desc: "See exactly which of the 6 skills you're strong at and where you're falling behind. Specificity? Context? Output spec?",
    accent: "#22d3ee",
  },
  {
    icon: MessageSquare,
    title: "Coaching After Every Prompt",
    desc: "120 actionable tips across 5 skill tiers. Each tip targets your weakest dimension with specific, concrete advice.",
    accent: "#f59e0b",
  },
  {
    icon: Code2,
    title: "CLI for Terminal Tools",
    desc: "Track Claude Code, Cursor, and Codex sessions from your terminal with the Measurably CLI.",
    accent: "#a78bfa",
  },
];

const stats = [
  { value: "6", label: "Dimensions" },
  { value: "0ms", label: "Cloud Latency" },
  { value: "9", label: "AI Tools" },
  { value: "120", label: "Coaching Tips" },
];

/* ────────────────────────────────────────────
   JSON-LD
   ──────────────────────────────────────────── */

const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebApplication",
      "@id": "https://measurably.dev/#application",
      name: "Measurably",
      url: "https://measurably.dev",
      description: "AI effectiveness tracking tool that scores every AI interaction across 6 research-backed dimensions.",
      applicationCategory: "ProductivityApplication",
      operatingSystem: "Web, Chrome",
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      creator: { "@type": "Organization", "@id": "https://measurably.dev/#organization" },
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
        { "@type": "Question", name: "What is an AI Effectiveness Score (AES)?", acceptedAnswer: { "@type": "Answer", text: "The AES is a composite metric from 0-100 that measures how effectively you interact with AI tools across 6 research-backed dimensions: Specificity, Context Engineering, Task Decomposition, Iteration Quality, Token Efficiency, and Output Specification." } },
        { "@type": "Question", name: "Is my prompt data private?", acceptedAnswer: { "@type": "Answer", text: "Yes. All prompt scoring happens entirely on your device via the Chrome extension. Raw prompts never leave your machine. Only numeric scores and anonymized metadata are synced to the cloud." } },
        { "@type": "Question", name: "Which AI tools does Measurably support?", acceptedAnswer: { "@type": "Answer", text: "Measurably tracks interactions with ChatGPT, Claude, Gemini, Grok, DeepSeek, Perplexity, GitHub Copilot, Microsoft Copilot, and OpenAI Codex." } },
        { "@type": "Question", name: "Is Measurably free?", acceptedAnswer: { "@type": "Answer", text: "Yes — the free tier includes real-time scoring, dimension breakdown, 7-day history, and the Chrome extension. Pro and Team plans unlock advanced analytics, coaching, and data export." } },
      ],
    },
  ],
};

/* ────────────────────────────────────────────
   PAGE
   ──────────────────────────────────────────── */

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)] overflow-x-hidden">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />

      {/* ═══ NAV ═══ */}
      <nav
        className="fixed top-0 inset-x-0 z-50 border-b border-[var(--border)]"
        style={{ background: "color-mix(in srgb, var(--background) 80%, transparent)", backdropFilter: "blur(16px)" }}
      >
        <div className="max-w-6xl mx-auto flex items-center justify-between px-5 h-14">
          <Link href="/" className="flex items-center gap-2">
            <svg width="26" height="26" viewBox="0 0 32 32" fill="none">
              <rect width="32" height="32" rx="8" fill="url(#mg)" />
              <path d="M8 22V14l4-4 4 6 4-8 4 6v8" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              <defs><linearGradient id="mg" x1="0" y1="0" x2="32" y2="32"><stop stopColor="#0d9488" /><stop offset="1" stopColor="#06b6d4" /></linearGradient></defs>
            </svg>
            <span className="text-base font-semibold tracking-tight">Measurably</span>
          </Link>
          <div className="hidden md:flex items-center gap-7 text-[13px] text-[var(--muted-foreground)]">
            <a href="#try-it" className="hover:text-[var(--foreground)] transition-colors">Try It</a>
            <a href="#how-it-works" className="hover:text-[var(--foreground)] transition-colors">How It Works</a>
            <a href="#features" className="hover:text-[var(--foreground)] transition-colors">Features</a>
            <a href="#pricing" className="hover:text-[var(--foreground)] transition-colors">Pricing</a>
            <Link href="/blog" className="hover:text-[var(--foreground)] transition-colors">Blog</Link>
          </div>
          <div className="flex items-center gap-3">
            <Link href="/auth" className="hidden sm:inline-flex text-[13px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors">
              Sign in
            </Link>
            <Link href="/auth" className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[var(--primary)] text-white text-[13px] font-medium hover:brightness-110 transition-all">
              Get Started <ArrowRight className="w-3 h-3" />
            </Link>
            <MobileNavToggle />
          </div>
        </div>
      </nav>

      {/* ═══ HERO ═══ */}
      <section className="relative pt-28 pb-20 md:pt-36 md:pb-28">
        {/* Ambient gradient orbs */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
          <div className="absolute top-[-20%] left-[10%] w-[600px] h-[600px] rounded-full bg-[#0d9488]/[0.04] blur-[120px]" />
          <div className="absolute top-[-10%] right-[5%] w-[500px] h-[500px] rounded-full bg-[#06b6d4]/[0.03] blur-[100px]" />
          <div className="absolute top-[40%] left-[50%] w-[400px] h-[400px] rounded-full bg-[#10b981]/[0.02] blur-[80px]" />
        </div>
        <div className="noise-overlay" />

        <div className="relative z-10 max-w-6xl mx-auto px-5">
          <div className="max-w-3xl animate-fade-in">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] tracking-wide text-[var(--muted-foreground)] mb-6 frosted-pill">
              <Sparkles className="w-3 h-3 text-[var(--primary)]" />
              Free Chrome extension — scores prompts on-device
            </div>

            <h1 className="text-4xl sm:text-5xl md:text-[3.5rem] font-bold tracking-tight leading-[1.1] mb-5">
              Stop guessing how good<br className="hidden sm:block" />
              you are at AI.{" "}
              <span className="text-gradient">Start measuring.</span>
            </h1>

            <p className="text-base sm:text-lg text-[var(--muted-foreground)] leading-relaxed max-w-2xl mb-8">
              Measurably scores every AI prompt across 6 dimensions — privately, on your
              device. Track your AI Effectiveness Score over time, get coaching tips, and
              prove your improvement with data.
            </p>

            <div className="flex flex-wrap items-center gap-3 mb-12">
              <Link
                href="/auth"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[var(--primary)] text-white font-medium text-sm hover:brightness-110 transition-all animate-pulse-glow"
              >
                Start Tracking — Free <ArrowRight className="w-4 h-4" />
              </Link>
              <a
                href="#try-it"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:border-[var(--muted-foreground)] transition-all text-sm"
              >
                Try it right now <ChevronRight className="w-4 h-4" />
              </a>
            </div>

            {/* Stats strip */}
            <div className="flex flex-wrap gap-8">
              {stats.map(s => (
                <div key={s.label}>
                  <div className="readout text-xl font-bold text-[var(--foreground)]">{s.value}</div>
                  <div className="text-[10px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mt-0.5">{s.label}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ═══ LIVE SCORER ═══ */}
      <section id="try-it" className="py-16 md:py-24">
        <div className="max-w-6xl mx-auto px-5">
          <div className="text-center max-w-2xl mx-auto mb-10 animate-reveal-up">
            <div className="text-xs readout uppercase tracking-[0.25em] text-[var(--primary)] mb-3">
              Try It Now
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight mb-3">
              Score any prompt.{" "}
              <span className="text-gradient">Instantly.</span>
            </h2>
            <p className="text-sm text-[var(--muted-foreground)]">
              Type or paste any AI prompt below. Scoring runs locally in your browser — nothing leaves this page.
            </p>
          </div>
          <LivePromptScorer />
        </div>
      </section>

      {/* ═══ PROBLEM ═══ */}
      <section className="py-16 md:py-24">
        <div className="max-w-6xl mx-auto px-5">
          <div className="text-center max-w-2xl mx-auto mb-12 animate-reveal-up">
            <div className="text-xs readout uppercase tracking-[0.25em] text-[var(--primary)] mb-3">
              The Problem
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight mb-3">
              Everyone uses AI. Nobody measures{" "}
              <span className="text-gradient">effectiveness.</span>
            </h2>
          </div>

          <div className="grid md:grid-cols-3 gap-5">
            {[
              { icon: Zap, title: "Invisible skill gaps", desc: "You write hundreds of prompts a week but have zero visibility into what separates your best from your worst." },
              { icon: BarChart3, title: "No way to prove fluency", desc: "Hiring managers ask about AI skills. You have anecdotes, not data. Try quantifying 'I'm good at ChatGPT.'" },
              { icon: TrendingUp, title: "No feedback loop", desc: "Every other professional skill has coaching and metrics. Prompting? You're repeating the same mistakes." },
            ].map((p, i) => (
              <div key={p.title} className="feature-card gradient-border-card p-6 animate-reveal-up" style={{ animationDelay: `${i * 100}ms` }}>
                <div className="w-9 h-9 rounded-lg bg-[var(--primary)]/10 flex items-center justify-center mb-4">
                  <p.icon className="w-4.5 h-4.5 text-[var(--primary)]" />
                </div>
                <h3 className="text-base font-semibold mb-1.5">{p.title}</h3>
                <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">{p.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ═══ HOW IT WORKS ═══ */}
      <section id="how-it-works" className="py-16 md:py-24 bg-[var(--card)]/40">
        <div className="max-w-6xl mx-auto px-5">
          <div className="text-center max-w-2xl mx-auto mb-14 animate-reveal-up">
            <div className="text-xs readout uppercase tracking-[0.25em] text-[var(--primary)] mb-3">How It Works</div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Three steps to measurable AI fluency
            </h2>
          </div>

          <div className="grid md:grid-cols-3 gap-8">
            {steps.map((s, i) => (
              <div key={s.num} className="text-center animate-reveal-up" style={{ animationDelay: `${i * 150}ms` }}>
                <div className="relative w-16 h-16 mx-auto mb-5">
                  <div className="absolute inset-0 rounded-full bg-[var(--primary)]/[0.06] animate-beacon" style={{ animationDelay: `${i * 600}ms` }} />
                  <div className="absolute inset-1.5 rounded-full bg-[var(--card)] border border-[var(--border)] flex items-center justify-center">
                    <s.icon className="w-6 h-6 text-[var(--primary)]" />
                  </div>
                  <div className="absolute -top-0.5 -right-0.5 w-5 h-5 rounded-full bg-[var(--primary)] flex items-center justify-center text-[9px] font-bold text-white readout">
                    {s.num}
                  </div>
                </div>
                <h3 className="text-lg font-semibold mb-1.5">{s.title}</h3>
                <p className="text-sm text-[var(--muted-foreground)] leading-relaxed max-w-xs mx-auto">{s.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ═══ FEATURES ═══ */}
      <section id="features" className="py-16 md:py-24">
        <div className="max-w-6xl mx-auto px-5">
          <div className="text-center max-w-2xl mx-auto mb-12 animate-reveal-up">
            <div className="text-xs readout uppercase tracking-[0.25em] text-[var(--primary)] mb-3">Features</div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight mb-3">
              Everything you need to{" "}
              <span className="text-gradient">master AI.</span>
            </h2>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
            {features.map((f, i) => (
              <div
                key={f.title}
                className="feature-card gradient-border-card p-6 rounded-2xl animate-reveal-up"
                style={{ animationDelay: `${i * 80}ms` }}
              >
                <div className="w-9 h-9 rounded-lg flex items-center justify-center mb-4" style={{ background: `${f.accent}15` }}>
                  <f.icon className="w-4.5 h-4.5" style={{ color: f.accent }} />
                </div>
                <h3 className="text-base font-semibold mb-1.5">{f.title}</h3>
                <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">{f.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ═══ PRIVACY ═══ */}
      <section className="py-12 border-y border-[var(--border)]">
        <div className="max-w-5xl mx-auto px-5 flex flex-col md:flex-row items-center gap-6 text-center md:text-left">
          <div className="w-14 h-14 rounded-2xl bg-[#10b981]/10 flex items-center justify-center flex-shrink-0">
            <Shield className="w-7 h-7 text-[#10b981]" />
          </div>
          <div className="flex-1">
            <h3 className="text-lg font-bold mb-1">Privacy-first. Always.</h3>
            <p className="text-[var(--muted-foreground)] text-sm leading-relaxed max-w-2xl">
              Your raw prompts are scored entirely on-device and never leave your machine. Only
              numeric scores and anonymized metadata reach the cloud. We cannot read your prompts.
            </p>
          </div>
          <div className="flex gap-3 flex-shrink-0">
            <div className="frosted-pill px-3 py-1.5 rounded-lg text-xs readout text-[var(--muted-foreground)]">
              <Lock className="w-3 h-3 inline-block mr-1 text-[#10b981]" /> On-Device
            </div>
            <div className="frosted-pill px-3 py-1.5 rounded-lg text-xs readout text-[var(--muted-foreground)]">
              <Shield className="w-3 h-3 inline-block mr-1 text-[#10b981]" /> Zero-Knowledge
            </div>
          </div>
        </div>
      </section>

      {/* ═══ FAQ ═══ */}
      <section id="faq" className="py-16 md:py-24">
        <div className="max-w-3xl mx-auto px-5">
          <div className="text-center mb-10 animate-reveal-up">
            <div className="text-xs readout uppercase tracking-[0.25em] text-[var(--primary)] mb-3">FAQ</div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">Common questions</h2>
          </div>
          <div className="space-y-3 animate-reveal-up" style={{ animationDelay: "100ms" }}>
            {[
              { q: "What is an AI Effectiveness Score (AES)?", a: "The AES is a composite metric from 0-100 that measures how effectively you interact with AI tools across 6 research-backed dimensions: Specificity, Context Engineering, Task Decomposition, Iteration Quality, Token Efficiency, and Output Specification." },
              { q: "Is my prompt data private?", a: "Yes. All scoring happens on your device via the Chrome extension. Raw prompts never leave your machine. Only numeric scores and anonymized metadata sync to the cloud." },
              { q: "Which AI tools does Measurably support?", a: "ChatGPT, Claude, Gemini, Grok, DeepSeek, Perplexity, GitHub Copilot, Microsoft Copilot, and OpenAI Codex. The CLI also supports Claude Code and Cursor." },
              { q: "How is the score calculated?", a: "Each prompt is analyzed across 6 dimensions using heuristic pattern matching. The dimension scores are weighted and combined into a single AES. All scoring runs locally — you can see the exact methodology on our methodology page." },
              { q: "Is Measurably free?", a: "Yes — the free tier includes real-time scoring, dimension breakdown, 7-day history, and the Chrome extension. Pro and Team plans unlock unlimited history, coaching tips, data export, and team dashboards." },
            ].map((item, i) => (
              <details key={i} className="glass-card rounded-xl group overflow-hidden">
                <summary className="flex items-center justify-between p-4 cursor-pointer list-none select-none text-sm font-medium text-[var(--foreground)]">
                  {item.q}
                  <ChevronRight className="h-4 w-4 text-[var(--muted-foreground)] transition-transform duration-200 group-open:rotate-90 shrink-0 ml-3" />
                </summary>
                <div className="px-4 pb-4 pt-0">
                  <p className="text-sm text-[var(--muted-foreground)] leading-relaxed border-t border-[var(--border)]/40 pt-3">
                    {item.a}
                  </p>
                </div>
              </details>
            ))}
          </div>
          <div className="text-center mt-6">
            <Link href="/methodology" className="text-sm text-[var(--primary)] hover:underline">
              Learn more about our scoring methodology &rarr;
            </Link>
          </div>
        </div>
      </section>

      {/* ═══ PRICING ═══ */}
      <section id="pricing" className="py-16 md:py-24 bg-[var(--card)]/40">
        <div className="max-w-6xl mx-auto px-5">
          <div className="text-center max-w-2xl mx-auto mb-12 animate-reveal-up">
            <div className="text-xs readout uppercase tracking-[0.25em] text-[var(--primary)] mb-3">Pricing</div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight mb-3">
              Start free. Scale when you&apos;re ready.
            </h2>
            <p className="text-sm text-[var(--muted-foreground)]">No credit card required.</p>
          </div>
          <PricingSection />
        </div>
      </section>

      {/* ═══ FINAL CTA ═══ */}
      <section className="relative py-16 md:py-24 overflow-hidden">
        <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
          <div className="absolute bottom-[-20%] left-[30%] w-[500px] h-[500px] rounded-full bg-[#0d9488]/[0.04] blur-[100px]" />
        </div>

        <div className="relative z-10 max-w-3xl mx-auto px-5 text-center animate-reveal-up">
          <div className="frosted-pill inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] tracking-wide text-[var(--muted-foreground)] mb-5">
            <Zap className="w-3 h-3 text-[#f59e0b]" />
            Free to start — no credit card required
          </div>
          <h2 className="text-3xl md:text-4xl font-bold tracking-tight mb-4">
            Stop guessing.{" "}
            <span className="text-gradient">Start measuring.</span>
          </h2>
          <p className="text-base text-[var(--muted-foreground)] mb-6 max-w-xl mx-auto">
            Get measurably better at AI — one prompt at a time.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link
              href="/auth"
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[var(--primary)] text-white font-medium hover:brightness-110 transition-all animate-pulse-glow"
            >
              Get Started Free <ArrowRight className="w-4 h-4" />
            </Link>
            <Link
              href="/demo"
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl border border-[var(--border)] text-[var(--foreground)] hover:border-[var(--muted-foreground)] transition-all"
            >
              Explore Demo
            </Link>
          </div>
        </div>
      </section>

      {/* ═══ FOOTER ═══ */}
      <footer className="border-t border-[var(--border)] py-10">
        <div className="max-w-6xl mx-auto px-5">
          <div className="flex flex-col md:flex-row items-center justify-between gap-5">
            <div className="flex items-center gap-2">
              <svg width="22" height="22" viewBox="0 0 32 32" fill="none">
                <rect width="32" height="32" rx="8" fill="url(#mg-f)" />
                <path d="M8 22V14l4-4 4 6 4-8 4 6v8" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                <defs><linearGradient id="mg-f" x1="0" y1="0" x2="32" y2="32"><stop stopColor="#0d9488" /><stop offset="1" stopColor="#06b6d4" /></linearGradient></defs>
              </svg>
              <span className="text-sm font-semibold">Measurably</span>
            </div>
            <div className="flex items-center gap-5 text-xs text-[var(--muted-foreground)]">
              <a href="/privacy" className="hover:text-[var(--foreground)] transition-colors">Privacy</a>
              <a href="/terms" className="hover:text-[var(--foreground)] transition-colors">Terms</a>
              <a href="/methodology" className="hover:text-[var(--foreground)] transition-colors">Methodology</a>
              <Link href="/blog" className="hover:text-[var(--foreground)] transition-colors">Blog</Link>
              <a href="https://github.com/Ashlar-inc/prompt-trackr" target="_blank" rel="noopener noreferrer" className="hover:text-[var(--foreground)] transition-colors">GitHub</a>
            </div>
            <div className="text-xs text-[var(--muted-foreground)]">
              &copy; 2026 Measurably by AshlrAI
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
