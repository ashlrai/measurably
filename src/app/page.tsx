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
  Sparkles,
  Eye,
  EyeOff,
  ArrowUpRight,
  Terminal,
  Target,
  Brain,
} from "lucide-react";
import Link from "next/link";
import { PricingSection } from "@/components/pricing-section";
import { MobileNavToggle } from "@/components/mobile-nav";
import { LivePromptScorer } from "@/components/live-prompt-scorer";
import { HeroScoreDisplay } from "@/components/hero-score-display";
import { toolIconMap } from "@/components/tool-icons";

/* ────────────────────────────────────────────
   DATA
   ──────────────────────────────────────────── */

const dimensions = [
  { name: "Specificity", short: "SPEC", score: 82, color: "#0d9488" },
  { name: "Context", short: "CNTX", score: 71, color: "#14b8a6" },
  { name: "Structure", short: "DCMP", score: 68, color: "#06b6d4" },
  { name: "Iteration", short: "ITER", score: 59, color: "#22d3ee" },
  { name: "Efficiency", short: "TOKN", score: 88, color: "#10b981" },
  { name: "Output Spec", short: "OUTP", score: 75, color: "#f59e0b" },
];

const steps = [
  {
    num: "01",
    icon: Chrome,
    title: "Install the extension",
    desc: "One click in the Chrome Web Store. Works silently alongside ChatGPT, Claude, Gemini, Grok, DeepSeek, Perplexity, Copilot, and more.",
    color: "#0d9488",
  },
  {
    num: "02",
    icon: Activity,
    title: "Prompt as usual",
    desc: "Every prompt is scored on-device across 6 research-backed dimensions. Nothing is sent to the cloud — ever.",
    color: "#06b6d4",
  },
  {
    num: "03",
    icon: TrendingUp,
    title: "Get measurably better",
    desc: "Watch your AES climb over weeks. Get personalized coaching tips, weekly digests, and proof of your improvement.",
    color: "#10b981",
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
    desc: "See exactly which of the 6 skills you\u2019re strong at and where you\u2019re falling behind. Specificity? Context? Output spec?",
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
    accent: "#0f766e",
  },
];

const stats = [
  { value: "6", label: "Dimensions", color: "#0d9488" },
  { value: "0ms", label: "Cloud Latency", color: "#06b6d4" },
  { value: "9", label: "AI Tools", color: "#10b981" },
  { value: "120", label: "Coaching Tips", color: "#f59e0b" },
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
   TOOL LOGOS — AI Platform Icons
   ──────────────────────────────────────────── */

const tools = [
  { name: "ChatGPT", color: "#10b981" },
  { name: "Claude", color: "#f59e0b" },
  { name: "Gemini", color: "#4285f4" },
  { name: "Grok", color: "#1d9bf0" },
  { name: "DeepSeek", color: "#0066ff" },
  { name: "Perplexity", color: "#20b2aa" },
  { name: "Copilot", color: "#0f766e" },
  { name: "Codex", color: "#10b981" },
  { name: "Cursor", color: "#0d9488", cli: true },
];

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

      {/* ═══════════════════════════════════════════
          NAV
         ═══════════════════════════════════════════ */}
      <nav
        aria-label="Main navigation"
        className="fixed top-0 inset-x-0 z-50"
        style={{
          background: "color-mix(in srgb, var(--background) 70%, transparent)",
          backdropFilter: "blur(20px) saturate(1.4)",
          WebkitBackdropFilter: "blur(20px) saturate(1.4)",
          borderBottom: "1px solid color-mix(in srgb, var(--border) 50%, transparent)",
        }}
      >
        <div className="max-w-6xl mx-auto flex items-center justify-between px-5 h-14">
          <Link href="/" className="flex items-center gap-2.5 group">
            <svg width="28" height="28" viewBox="0 0 32 32" fill="none">
              <rect width="32" height="32" rx="8" fill="url(#mg)" />
              <path d="M8 22V14l4-4 4 6 4-8 4 6v8" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              <defs><linearGradient id="mg" x1="0" y1="0" x2="32" y2="32"><stop stopColor="#0d9488" /><stop offset="1" stopColor="#06b6d4" /></linearGradient></defs>
            </svg>
            <span className="text-base font-semibold tracking-tight">Measurably</span>
          </Link>
          <div className="hidden md:flex items-center gap-7 text-[13px] text-[var(--muted-foreground)]">
            <a href="#try-it" className="hover:text-[var(--foreground)] transition-colors duration-200">Try It</a>
            <a href="#how-it-works" className="hover:text-[var(--foreground)] transition-colors duration-200">How It Works</a>
            <a href="#features" className="hover:text-[var(--foreground)] transition-colors duration-200">Features</a>
            <a href="#pricing" className="hover:text-[var(--foreground)] transition-colors duration-200">Pricing</a>
            <Link href="/blog" className="hover:text-[var(--foreground)] transition-colors duration-200">Blog</Link>
          </div>
          <div className="flex items-center gap-3">
            <Link href="/auth/login" className="hidden sm:inline-flex text-[13px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors">
              Sign in
            </Link>
            <Link
              href="/auth/signup"
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-[13px] font-medium text-white transition-all hover:shadow-lg hover:shadow-[#0d9488]/20"
              style={{ background: "linear-gradient(135deg, #0d9488, #06b6d4)" }}
            >
              Get Started <ArrowRight className="w-3 h-3" />
            </Link>
            <MobileNavToggle />
          </div>
        </div>
      </nav>

      {/* ═══════════════════════════════════════════
          HERO — Immersive depth with layered atmosphere
         ═══════════════════════════════════════════ */}
      <section className="relative pt-28 pb-20 md:pt-40 md:pb-32 overflow-hidden">
        {/* Deep atmospheric layers */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
          {/* Primary nebula */}
          <div className="absolute top-[-30%] left-[5%] w-[800px] h-[800px] rounded-full bg-[#0d9488]/[0.07] blur-[160px]" />
          <div className="absolute top-[-15%] right-[10%] w-[600px] h-[600px] rounded-full bg-[#06b6d4]/[0.05] blur-[140px]" />
          <div className="absolute top-[20%] left-[40%] w-[500px] h-[500px] rounded-full bg-[#10b981]/[0.04] blur-[120px]" />
          {/* Deep background glow */}
          <div className="absolute bottom-0 left-[20%] w-[700px] h-[400px] rounded-full bg-[#0d9488]/[0.03] blur-[100px]" />
          {/* Subtle grid lines */}
          <div className="absolute inset-0 opacity-[0.03]" style={{ backgroundImage: "linear-gradient(var(--muted-foreground) 1px, transparent 1px), linear-gradient(90deg, var(--muted-foreground) 1px, transparent 1px)", backgroundSize: "80px 80px" }} />
          {/* Radial vignette */}
          <div className="absolute inset-0" style={{ background: "radial-gradient(ellipse at 50% 30%, transparent 0%, var(--background) 75%)" }} />
        </div>
        <div className="noise-overlay" />

        <div className="relative z-10 max-w-6xl mx-auto px-5">
          <div className="flex flex-col items-center text-center">
            {/* Badge */}
            <div
              className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-[11px] tracking-wide text-[var(--muted-foreground)] mb-8 animate-reveal-up"
              style={{
                background: "color-mix(in srgb, var(--card) 60%, transparent)",
                border: "1px solid color-mix(in srgb, var(--border) 60%, transparent)",
                backdropFilter: "blur(8px)",
              }}
            >
              <Sparkles className="w-3.5 h-3.5 text-[#0d9488]" />
              Free Chrome extension — scores prompts on-device
            </div>

            {/* Headline */}
            <h1 className="text-4xl sm:text-5xl lg:text-6xl xl:text-7xl font-extrabold tracking-tight leading-[1.05] mb-6">
              <span className="animate-reveal-up inline-block" style={{ animationDelay: "100ms" }}>Get</span>
              {" "}
              <span
                className="animate-reveal-up animate-shimmer-once inline-block bg-clip-text text-transparent"
                style={{
                  animationDelay: "150ms",
                  backgroundImage: "linear-gradient(90deg, #0d9488, #06b6d4, #99f6e4, #06b6d4, #0d9488)",
                  backgroundSize: "400% 100%",
                }}
              >
                measurably
              </span>
              <br />
              <span className="animate-reveal-up inline-block" style={{ animationDelay: "200ms" }}>better at AI.</span>
            </h1>

            {/* Subhead */}
            <p className="text-lg sm:text-xl text-[var(--muted-foreground)] leading-relaxed max-w-xl mb-10 animate-reveal-up" style={{ animationDelay: "350ms" }}>
              Track your AI Effectiveness Score across 6 dimensions. Every prompt scored on-device. Zero data leaves your machine.
            </p>

            {/* CTAs */}
            <div className="flex flex-wrap items-center justify-center gap-4 mb-14">
              <Link
                href="/auth/signup"
                className="inline-flex items-center gap-2.5 px-6 py-3 rounded-xl text-white font-semibold text-sm transition-all hover:shadow-xl hover:shadow-[#0d9488]/25 hover:-translate-y-0.5 animate-pulse-glow animate-reveal-up"
                style={{ background: "linear-gradient(135deg, #0d9488, #06b6d4)", animationDelay: "500ms" }}
              >
                Start Tracking — Free <ArrowRight className="w-4 h-4" />
              </Link>
              <a
                href="#try-it"
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-all text-sm font-medium hover:-translate-y-0.5 animate-reveal-up"
                style={{
                  animationDelay: "600ms",
                  border: "1px solid var(--border)",
                  background: "color-mix(in srgb, var(--card) 40%, transparent)",
                  backdropFilter: "blur(8px)",
                }}
              >
                Try it right now <ChevronRight className="w-4 h-4" />
              </a>
            </div>

            {/* Hero Visual Card */}
            <div className="w-full mb-14">
              <HeroScoreDisplay />
            </div>

            {/* Stats strip — centered */}
            <div className="flex flex-wrap justify-center gap-8 sm:gap-12">
              {stats.map((s, i) => (
                <div key={s.label} className="animate-reveal-up" style={{ animationDelay: `${700 + i * 100}ms` }}>
                  <div className="readout text-2xl font-extrabold" style={{ color: s.color }}>{s.value}</div>
                  <div className="text-[10px] readout uppercase tracking-[0.2em] text-[var(--muted-foreground)] mt-1">{s.label}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Section transition — gradient fade */}
        <div className="absolute bottom-0 left-0 right-0 h-32 pointer-events-none" style={{ background: "linear-gradient(180deg, transparent, var(--background))" }} />
      </section>

      {/* ═══════════════════════════════════════════
          TOOLS STRIP — Supported platforms
         ═══════════════════════════════════════════ */}
      <section className="py-10 relative">
        <div className="max-w-6xl mx-auto px-5">
          <div className="text-center mb-6">
            <p className="text-[11px] readout uppercase tracking-[0.25em] text-[var(--muted-foreground)]">Works with every major AI platform</p>
          </div>
          <div className="flex flex-wrap justify-center gap-3">
            {tools.map((t, i) => {
              const Icon = toolIconMap[t.name];
              return (
                <div
                  key={t.name}
                  className="group flex items-center gap-2 px-4 py-2 rounded-xl text-xs readout text-[var(--muted-foreground)] transition-all hover:text-[var(--foreground)] hover:-translate-y-0.5 animate-reveal-up"
                  style={{
                    animationDelay: `${i * 60}ms`,
                    background: "var(--card)",
                    border: "1px solid var(--border)",
                  }}
                >
                  {Icon ? (
                    <span className="transition-transform duration-200 group-hover:scale-110">
                      <Icon color={t.color} size={18} />
                    </span>
                  ) : (
                    <span className="w-2 h-2 rounded-full" style={{ background: t.color }} />
                  )}
                  {t.name}
                  {"cli" in t && t.cli && <span className="text-[9px] readout text-[var(--muted-foreground)] opacity-60 ml-0.5">CLI</span>}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════════════
          LIVE SCORER
         ═══════════════════════════════════════════ */}
      <section id="try-it" className="py-24 md:py-32 relative">
        {/* Background atmosphere */}
        <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[800px] h-[600px] rounded-full bg-[#0d9488]/[0.03] blur-[120px]" />
        </div>

        <div className="relative max-w-6xl mx-auto px-5">
          <div className="text-center max-w-2xl mx-auto mb-14 animate-reveal-up">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] readout uppercase tracking-[0.2em] text-[#0d9488] mb-4" style={{ background: "rgba(13,148,136,0.06)", border: "1px solid rgba(13,148,136,0.1)" }}>
              <Terminal className="w-3 h-3" />
              Interactive Demo
            </div>
            <h2 className="text-3xl sm:text-4xl font-bold tracking-tight mb-4">
              Score any prompt.{" "}
              <span className="bg-clip-text text-transparent" style={{ backgroundImage: "linear-gradient(135deg, #0d9488, #06b6d4)" }}>
                Instantly.
              </span>
            </h2>
            <p className="text-base text-[var(--muted-foreground)] max-w-lg mx-auto">
              Type or paste any AI prompt below. Scoring runs locally in your browser — nothing leaves this page.
            </p>
          </div>
          <LivePromptScorer />
        </div>
      </section>

      {/* ═══════════════════════════════════════════
          PROBLEM
         ═══════════════════════════════════════════ */}
      <section className="py-24 md:py-32 relative">
        {/* Layered background */}
        <div className="absolute inset-0 pointer-events-none">
          <div style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg, transparent 0%, var(--card) 15%, var(--card) 85%, transparent 100%)", opacity: 0.5 }} />
          <div className="absolute top-0 left-0 right-0 h-px" style={{ background: "linear-gradient(90deg, transparent, var(--border), transparent)" }} />
          <div className="absolute bottom-0 left-0 right-0 h-px" style={{ background: "linear-gradient(90deg, transparent, var(--border), transparent)" }} />
        </div>

        <div className="relative max-w-6xl mx-auto px-5">
          <div className="text-center max-w-2xl mx-auto mb-16 animate-reveal-up">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] readout uppercase tracking-[0.2em] text-[#f59e0b] mb-4" style={{ background: "rgba(245,158,11,0.06)", border: "1px solid rgba(245,158,11,0.1)" }}>
              <Target className="w-3 h-3" />
              The Problem
            </div>
            <h2 className="text-3xl sm:text-4xl font-bold tracking-tight mb-5">
              Everyone uses AI. Nobody measures{" "}
              <span className="bg-clip-text text-transparent" style={{ backgroundImage: "linear-gradient(135deg, #0d9488, #06b6d4)" }}>
                effectiveness.
              </span>
            </h2>
            <p className="text-base text-[var(--muted-foreground)]">
              Without metrics, you can&apos;t improve. Without proof, you can&apos;t demonstrate fluency.
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-6">
            {[
              {
                icon: Zap,
                title: "Invisible skill gaps",
                desc: "You write hundreds of prompts a week but have zero visibility into what separates your best from your worst.",
                accent: "#0d9488",
              },
              {
                icon: BarChart3,
                title: "No way to prove fluency",
                desc: "Hiring managers ask about AI skills. You have anecdotes, not data. Try quantifying \u2018I\u2019m good at ChatGPT.\u2019",
                accent: "#06b6d4",
              },
              {
                icon: TrendingUp,
                title: "No feedback loop",
                desc: "Every other professional skill has coaching and metrics. Prompting? You\u2019re repeating the same mistakes.",
                accent: "#10b981",
              },
            ].map((p, i) => (
              <div
                key={p.title}
                className="group relative rounded-2xl p-7 animate-reveal-up transition-all duration-300 hover:-translate-y-1.5"
                style={{
                  animationDelay: `${i * 120}ms`,
                  background: "var(--card)",
                  border: "1px solid var(--border)",
                  boxShadow: "0 4px 24px rgba(0,0,0,0.06)",
                }}
              >
                {/* Top accent line */}
                <div className="absolute top-0 left-8 right-8 h-px" style={{ background: `linear-gradient(90deg, transparent, ${p.accent}50, transparent)` }} />

                {/* Hover glow */}
                <div
                  className="absolute inset-0 rounded-2xl opacity-0 group-hover:opacity-100 transition-opacity duration-500 pointer-events-none"
                  style={{ boxShadow: `inset 0 1px 0 ${p.accent}15, 0 12px 40px ${p.accent}08` }}
                />

                <div className="relative">
                  <div
                    className="w-12 h-12 rounded-xl flex items-center justify-center mb-5 transition-all duration-300 group-hover:scale-110 group-hover:shadow-lg"
                    style={{ background: `${p.accent}10`, boxShadow: `0 0 0 1px ${p.accent}10` }}
                  >
                    <p.icon className="w-5 h-5" style={{ color: p.accent }} />
                  </div>
                  <h3 className="text-lg font-semibold mb-2.5">{p.title}</h3>
                  <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">{p.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════════════
          HOW IT WORKS
         ═══════════════════════════════════════════ */}
      <section id="how-it-works" className="py-24 md:py-32">
        <div className="max-w-6xl mx-auto px-5">
          <div className="text-center max-w-2xl mx-auto mb-20 animate-reveal-up">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] readout uppercase tracking-[0.2em] text-[var(--primary)] mb-4" style={{ background: "rgba(13,148,136,0.06)", border: "1px solid rgba(13,148,136,0.1)" }}>
              <Brain className="w-3 h-3" />
              How It Works
            </div>
            <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">
              Three steps to measurable AI fluency
            </h2>
          </div>

          <div className="relative max-w-4xl mx-auto">
            {/* Connector line (desktop) */}
            <div className="hidden md:block absolute top-[56px] left-[16%] right-[16%] h-px" style={{ background: "linear-gradient(90deg, transparent, #0d9488, #06b6d4, #10b981, transparent)", opacity: 0.3 }} />

            <div className="grid md:grid-cols-3 gap-12">
              {steps.map((s, i) => (
                <div key={s.num} className="text-center animate-reveal-up" style={{ animationDelay: `${i * 150}ms` }}>
                  {/* Step circle */}
                  <div className="relative w-[112px] h-[112px] mx-auto mb-7">
                    {/* Outer pulse ring */}
                    <div className="absolute inset-0 rounded-full animate-beacon" style={{ background: `${s.color}06`, animationDelay: `${i * 600}ms` }} />
                    {/* Middle ring */}
                    <div className="absolute inset-2 rounded-full" style={{ border: `1px solid ${s.color}18` }} />
                    {/* Inner circle */}
                    <div
                      className="absolute inset-4 rounded-full flex items-center justify-center"
                      style={{
                        background: "var(--card)",
                        border: "1px solid var(--border)",
                        boxShadow: `0 0 32px ${s.color}12, 0 4px 16px rgba(0,0,0,0.1)`,
                      }}
                    >
                      <s.icon className="w-6 h-6" style={{ color: s.color }} />
                    </div>
                    {/* Step number badge */}
                    <div
                      className="absolute -top-1 -right-1 w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold text-white readout"
                      style={{ background: `linear-gradient(135deg, ${s.color}, ${s.color}cc)`, boxShadow: `0 2px 12px ${s.color}50` }}
                    >
                      {s.num}
                    </div>
                  </div>
                  <h3 className="text-lg font-semibold mb-2.5">{s.title}</h3>
                  <p className="text-sm text-[var(--muted-foreground)] leading-relaxed max-w-xs mx-auto">{s.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════════════
          FEATURES — Premium glass cards
         ═══════════════════════════════════════════ */}
      <section id="features" className="py-24 md:py-32 relative">
        {/* Background layers */}
        <div className="absolute inset-0 pointer-events-none">
          <div style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg, transparent 0%, var(--card) 10%, var(--card) 90%, transparent 100%)", opacity: 0.4 }} />
          <div className="absolute top-0 left-0 right-0 h-px" style={{ background: "linear-gradient(90deg, transparent, var(--border), transparent)" }} />
        </div>

        <div className="relative max-w-6xl mx-auto px-5">
          <div className="text-center max-w-2xl mx-auto mb-16 animate-reveal-up">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] readout uppercase tracking-[0.2em] text-[var(--primary)] mb-4" style={{ background: "rgba(13,148,136,0.06)", border: "1px solid rgba(13,148,136,0.1)" }}>
              <Layers className="w-3 h-3" />
              Features
            </div>
            <h2 className="text-3xl sm:text-4xl font-bold tracking-tight mb-4">
              Everything you need to{" "}
              <span className="bg-clip-text text-transparent" style={{ backgroundImage: "linear-gradient(135deg, #0d9488, #06b6d4)" }}>
                master AI.
              </span>
            </h2>
            <p className="text-base text-[var(--muted-foreground)] max-w-lg mx-auto">
              From real-time scoring to personalized coaching — built for people who take AI seriously.
            </p>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
            {features.map((f, i) => (
              <div
                key={f.title}
                className="group relative rounded-2xl p-7 transition-all duration-300 hover:-translate-y-1.5 animate-reveal-up"
                style={{
                  animationDelay: `${i * 80}ms`,
                  background: "var(--card)",
                  border: "1px solid var(--border)",
                  boxShadow: "0 4px 24px rgba(0,0,0,0.04)",
                }}
              >
                {/* Top accent line */}
                <div className="absolute top-0 left-8 right-8 h-px opacity-0 group-hover:opacity-100 transition-opacity duration-500" style={{ background: `linear-gradient(90deg, transparent, ${f.accent}, transparent)` }} />

                {/* Hover glow */}
                <div
                  className="absolute inset-0 rounded-2xl opacity-0 group-hover:opacity-100 transition-opacity duration-500 pointer-events-none"
                  style={{ boxShadow: `inset 0 0 80px ${f.accent}06, 0 12px 40px ${f.accent}08` }}
                />

                <div className="relative">
                  <div
                    className="w-12 h-12 rounded-xl flex items-center justify-center mb-5 transition-all duration-300 group-hover:scale-110 group-hover:shadow-lg"
                    style={{
                      background: `${f.accent}10`,
                      boxShadow: `0 0 0 1px ${f.accent}10`,
                    }}
                  >
                    <f.icon className="w-5 h-5" style={{ color: f.accent }} />
                  </div>
                  <h3 className="text-base font-semibold mb-2.5">{f.title}</h3>
                  <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">{f.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════════════
          PRIVACY — Full-width accent section
         ═══════════════════════════════════════════ */}
      <section className="py-24 md:py-32 relative">
        <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
          <div className="absolute top-1/2 left-1/3 -translate-y-1/2 w-[600px] h-[400px] rounded-full bg-[#10b981]/[0.04] blur-[120px]" />
        </div>

        <div className="relative max-w-4xl mx-auto px-5">
          <div
            className="relative rounded-2xl p-8 md:p-14 overflow-hidden animate-reveal-up"
            style={{
              background: "var(--card)",
              border: "1px solid rgba(16,185,129,0.15)",
              boxShadow: "0 0 80px rgba(16,185,129,0.04), 0 20px 60px rgba(0,0,0,0.08)",
            }}
          >
            {/* Gradient top border */}
            <div className="absolute top-0 left-0 right-0 h-px" style={{ background: "linear-gradient(90deg, transparent 10%, #10b981, #06b6d4, transparent 90%)" }} />
            {/* Corner accent */}
            <div className="absolute top-0 right-0 w-32 h-32 pointer-events-none" style={{ background: "radial-gradient(circle at 100% 0%, rgba(16,185,129,0.06) 0%, transparent 70%)" }} />

            <div className="flex flex-col md:flex-row items-start gap-8">
              {/* Icon */}
              <div className="flex-shrink-0">
                <div
                  className="w-16 h-16 rounded-2xl flex items-center justify-center"
                  style={{ background: "rgba(16,185,129,0.08)", border: "1px solid rgba(16,185,129,0.12)", boxShadow: "0 8px 24px rgba(16,185,129,0.08)" }}
                >
                  <Shield className="w-8 h-8 text-[#10b981]" style={{ filter: "drop-shadow(0 0 12px rgba(16,185,129,0.5))" }} />
                </div>
              </div>

              {/* Content */}
              <div className="flex-1">
                <h3 className="text-xl font-bold mb-3">Privacy-first. Always.</h3>
                <p className="text-[var(--muted-foreground)] text-sm leading-relaxed mb-8 max-w-2xl">
                  Your raw prompts are scored entirely on-device and never leave your machine. Only
                  numeric scores and anonymized metadata reach the cloud. We cannot read your prompts.
                </p>

                {/* Privacy flow diagram */}
                <div className="flex flex-wrap items-center gap-3">
                  {[
                    { icon: Eye, label: "Your prompt" },
                    { icon: Activity, label: "On-device scoring" },
                    { icon: EyeOff, label: "Only scores sync" },
                  ].map((step, i) => (
                    <div key={step.label} className="contents">
                      {i > 0 && <ArrowRight className="w-3.5 h-3.5 text-[var(--muted-foreground)] opacity-30 hidden sm:block" />}
                      <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#10b981]/[0.06] border border-[#10b981]/10">
                        <step.icon className="w-3.5 h-3.5 text-[#10b981]" />
                        <span className="text-xs readout text-[var(--muted-foreground)]">{step.label}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════════════
          FAQ
         ═══════════════════════════════════════════ */}
      <section id="faq" className="py-24 md:py-32">
        <div className="max-w-3xl mx-auto px-5">
          <div className="text-center mb-14 animate-reveal-up">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] readout uppercase tracking-[0.2em] text-[var(--primary)] mb-4" style={{ background: "rgba(13,148,136,0.06)", border: "1px solid rgba(13,148,136,0.1)" }}>
              <MessageSquare className="w-3 h-3" />
              FAQ
            </div>
            <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">Common questions</h2>
          </div>
          <div className="space-y-3 animate-reveal-up" style={{ animationDelay: "100ms" }}>
            {[
              { q: "What is an AI Effectiveness Score (AES)?", a: "The AES is a composite metric from 0\u2013100 that measures how effectively you interact with AI tools across 6 research-backed dimensions: Specificity, Context Engineering, Task Decomposition, Iteration Quality, Token Efficiency, and Output Specification." },
              { q: "Is my prompt data private?", a: "Yes. All scoring happens on your device via the Chrome extension. Raw prompts never leave your machine. Only numeric scores and anonymized metadata sync to the cloud." },
              { q: "Which AI tools does Measurably support?", a: "ChatGPT, Claude, Gemini, Grok, DeepSeek, Perplexity, GitHub Copilot, Microsoft Copilot, and OpenAI Codex. The CLI also supports Claude Code and Cursor." },
              { q: "How is the score calculated?", a: "Each prompt is analyzed across 6 dimensions using heuristic pattern matching. The dimension scores are weighted and combined into a single AES. All scoring runs locally \u2014 you can see the exact methodology on our methodology page." },
              { q: "Is Measurably free?", a: "Yes \u2014 the free tier includes real-time scoring, dimension breakdown, 7-day history, and the Chrome extension. Pro and Team plans unlock unlimited history, coaching tips, data export, and team dashboards." },
            ].map((item, i) => (
              <details
                key={i}
                className="group rounded-xl overflow-hidden transition-all"
                style={{ background: "var(--card)", border: "1px solid var(--border)", boxShadow: "0 2px 12px rgba(0,0,0,0.03)" }}
              >
                <summary className="flex items-center justify-between p-5 cursor-pointer list-none select-none text-sm font-medium text-[var(--foreground)] hover:text-[var(--primary)] transition-colors">
                  {item.q}
                  <ChevronRight aria-hidden="true" className="h-4 w-4 text-[var(--muted-foreground)] transition-transform duration-200 group-open:rotate-90 shrink-0 ml-3" />
                </summary>
                <div className="px-5 pb-5 pt-0">
                  <p className="text-sm text-[var(--muted-foreground)] leading-relaxed border-t border-[var(--border)] pt-4">
                    {item.a}
                  </p>
                </div>
              </details>
            ))}
          </div>
          <div className="text-center mt-8">
            <Link href="/methodology" className="inline-flex items-center gap-1.5 text-sm text-[var(--primary)] hover:underline">
              Learn more about our scoring methodology <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════════════
          PRICING
         ═══════════════════════════════════════════ */}
      <section id="pricing" className="py-24 md:py-32 relative">
        <div className="absolute inset-0 pointer-events-none">
          <div style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg, transparent 0%, var(--card) 10%, var(--card) 90%, transparent 100%)", opacity: 0.3 }} />
          <div className="absolute top-0 left-0 right-0 h-px" style={{ background: "linear-gradient(90deg, transparent, var(--border), transparent)" }} />
        </div>

        <div className="relative max-w-6xl mx-auto px-5">
          <div className="text-center max-w-2xl mx-auto mb-16 animate-reveal-up">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] readout uppercase tracking-[0.2em] text-[var(--primary)] mb-4" style={{ background: "rgba(13,148,136,0.06)", border: "1px solid rgba(13,148,136,0.1)" }}>
              <Sparkles className="w-3 h-3" />
              Pricing
            </div>
            <h2 className="text-3xl sm:text-4xl font-bold tracking-tight mb-4">
              Start free. Scale when you&apos;re ready.
            </h2>
            <p className="text-base text-[var(--muted-foreground)]">No credit card required.</p>
          </div>
          <PricingSection />
        </div>
      </section>

      {/* ═══════════════════════════════════════════
          FINAL CTA — Dramatic close
         ═══════════════════════════════════════════ */}
      <section className="relative py-28 md:py-36 overflow-hidden">
        {/* Deep atmospheric glow */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
          <div className="absolute bottom-[-20%] left-[25%] w-[600px] h-[600px] rounded-full bg-[#0d9488]/[0.08] blur-[140px]" />
          <div className="absolute top-[10%] right-[15%] w-[400px] h-[400px] rounded-full bg-[#06b6d4]/[0.05] blur-[100px]" />
          <div className="absolute top-[40%] left-[60%] w-[300px] h-[300px] rounded-full bg-[#10b981]/[0.04] blur-[80px]" />
        </div>

        <div className="relative z-10 max-w-3xl mx-auto px-5 text-center animate-reveal-up">
          <div
            className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-[11px] readout uppercase tracking-[0.2em] text-[var(--muted-foreground)] mb-8"
            style={{
              background: "color-mix(in srgb, var(--card) 60%, transparent)",
              border: "1px solid var(--border)",
            }}
          >
            <Zap className="w-3.5 h-3.5 text-[#f59e0b]" />
            Free to start — no credit card required
          </div>
          <h2 className="text-4xl md:text-5xl font-extrabold tracking-tight mb-5">
            Stop guessing.{" "}
            <span className="bg-clip-text text-transparent" style={{ backgroundImage: "linear-gradient(135deg, #0d9488, #06b6d4, #10b981)" }}>
              Start measuring.
            </span>
          </h2>
          <p className="text-lg text-[var(--muted-foreground)] mb-10 max-w-xl mx-auto">
            Get measurably better at AI — one prompt at a time.
          </p>
          <div className="flex flex-wrap justify-center gap-4">
            <Link
              href="/auth/signup"
              className="inline-flex items-center gap-2.5 px-8 py-3.5 rounded-xl text-white font-semibold transition-all hover:shadow-xl hover:shadow-[#0d9488]/25 hover:-translate-y-0.5 animate-pulse-glow"
              style={{ background: "linear-gradient(135deg, #0d9488, #06b6d4)" }}
            >
              Get Started Free <ArrowRight className="w-4 h-4" />
            </Link>
            <Link
              href="/demo"
              className="inline-flex items-center gap-2 px-8 py-3.5 rounded-xl text-[var(--foreground)] font-medium transition-all hover:-translate-y-0.5"
              style={{
                border: "1px solid var(--border)",
                background: "color-mix(in srgb, var(--card) 40%, transparent)",
                backdropFilter: "blur(8px)",
              }}
            >
              Explore Demo
            </Link>
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════════════
          FOOTER
         ═══════════════════════════════════════════ */}
      <footer className="border-t border-[var(--border)] py-14">
        <div className="max-w-6xl mx-auto px-5">
          <div className="flex flex-col md:flex-row items-center justify-between gap-6">
            <div className="flex items-center gap-2.5">
              <svg width="22" height="22" viewBox="0 0 32 32" fill="none">
                <rect width="32" height="32" rx="8" fill="url(#mg-f)" />
                <path d="M8 22V14l4-4 4 6 4-8 4 6v8" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                <defs><linearGradient id="mg-f" x1="0" y1="0" x2="32" y2="32"><stop stopColor="#0d9488" /><stop offset="1" stopColor="#06b6d4" /></linearGradient></defs>
              </svg>
              <span className="text-sm font-semibold">Measurably</span>
            </div>
            <div className="flex items-center gap-5 text-xs text-[var(--muted-foreground)]">
              <Link href="/privacy" className="hover:text-[var(--foreground)] transition-colors">Privacy</Link>
              <Link href="/terms" className="hover:text-[var(--foreground)] transition-colors">Terms</Link>
              <Link href="/methodology" className="hover:text-[var(--foreground)] transition-colors">Methodology</Link>
              <Link href="/blog" className="hover:text-[var(--foreground)] transition-colors">Blog</Link>
              <a href="https://github.com/ashlrai/prompt-trackr" target="_blank" rel="noopener noreferrer" className="hover:text-[var(--foreground)] transition-colors">GitHub</a>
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
