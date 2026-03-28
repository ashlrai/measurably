import {
  Shield,
  Zap,
  TrendingUp,
  BarChart3,
  ArrowRight,
  ChevronRight,
  Activity,
  Layers,
  MessageSquare,
  Code2,
  Sparkles,
  ArrowUpRight,
  Terminal,
  Target,
  Wand2,
  Trophy,
  Swords,
  Brain,
  RefreshCw,
  Flame,
} from "lucide-react";
import Link from "next/link";
import { PricingSection } from "@/components/pricing-section";
import { MobileNavToggle } from "@/components/mobile-nav";
import { LivePromptScorer } from "@/components/live-prompt-scorer";
import { HeroScoreDisplay } from "@/components/hero-score-display";
import { toolIconMap } from "@/components/tool-icons";
import { WorkflowAnimation } from "@/components/workflow-animation";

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

const features = [
  {
    icon: Brain,
    title: "AI-Powered Scoring",
    desc: "Go beyond heuristics. Pro users get deep AI analysis that scores every prompt across 6 dimensions with nuanced, context-aware feedback.",
    accent: "#0d9488",
  },
  {
    icon: RefreshCw,
    title: "AI Prompt Rewriting",
    desc: "Paste a weak prompt, get a strong one back. Three rewrite tiers — aggressive restructuring, surgical edits, or light polish — with before/after scores.",
    accent: "#8b5cf6",
  },
  {
    icon: BarChart3,
    title: "6-Dimension Analysis",
    desc: "Specificity, Context, Structure, Iteration, Efficiency, and Output Spec — see exactly where you excel and where you\u2019re leaving performance on the table.",
    accent: "#06b6d4",
  },
  {
    icon: Layers,
    title: "9 AI Tools, One Dashboard",
    desc: "ChatGPT, Claude, Gemini, Grok, DeepSeek, Perplexity, GitHub Copilot, Microsoft Copilot, and Codex — all tracked in one place.",
    accent: "#22d3ee",
  },
  {
    icon: Wand2,
    title: "Smart Suggestions",
    desc: "Get Grammarly-style improvement tips as you type. Accept suggestions inline to instantly boost your prompt before you send it.",
    accent: "#f59e0b",
  },
  {
    icon: Flame,
    title: "Streaks, Levels & Achievements",
    desc: "35+ achievements across 4 tiers, 10 XP levels, daily challenges, streak freezes, and personal records. Skill-building that feels like a game.",
    accent: "#ec4899",
  },
  {
    icon: Swords,
    title: "Leaderboard & Duels",
    desc: "Compete on anonymous weekly rankings, give boosts to top prompters, or challenge someone to a head-to-head dimension duel.",
    accent: "#eab308",
  },
  {
    icon: MessageSquare,
    title: "120 Coaching Tips",
    desc: "Personalized advice across 5 skill tiers per dimension. Each tip targets your weakest area with specific, actionable guidance.",
    accent: "#10b981",
  },
  {
    icon: Code2,
    title: "CLI for Terminal Tools",
    desc: "Track Claude Code, Cursor, and Codex sessions from your terminal. Score prompts locally and sync to your dashboard.",
    accent: "#0f766e",
  },
];

const stats = [
  { value: "6", label: "Dimensions", color: "#0d9488" },
  { value: "AI", label: "Powered", color: "#8b5cf6" },
  { value: "9", label: "AI Tools", color: "#10b981" },
  { value: "35+", label: "Achievements", color: "#f59e0b" },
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
      description: "AI-powered prompt mastery platform. Scores every AI interaction across 6 dimensions with AI analysis, rewrites weak prompts, and gamifies your improvement.",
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
        { "@type": "Question", name: "Is my prompt data private?", acceptedAnswer: { "@type": "Answer", text: "Free-tier scoring runs entirely on-device — your prompts never leave your machine. Pro AI features process prompts securely on our servers for deeper analysis but never store raw prompt text. Only numeric scores and anonymized metadata are persisted." } },
        { "@type": "Question", name: "Which AI tools does Measurably support?", acceptedAnswer: { "@type": "Answer", text: "Measurably tracks interactions with ChatGPT, Claude, Gemini, Grok, DeepSeek, Perplexity, GitHub Copilot, Microsoft Copilot, and OpenAI Codex. The CLI also supports Claude Code and Cursor." } },
        { "@type": "Question", name: "Is Measurably free?", acceptedAnswer: { "@type": "Answer", text: "Yes — the free tier includes real-time scoring, dimension breakdown, 7-day history, AI rewrites, and the Chrome extension. Pro plans unlock unlimited AI scoring, full coaching, data export, and more." } },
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
    <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)]"
      style={{ overflowX: "clip" }}>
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
              <Brain className="w-3.5 h-3.5 text-[#8b5cf6]" />
              AI-powered Chrome extension — scores &amp; enhances every prompt
            </div>

            {/* Headline */}
            <h1 className="text-4xl sm:text-5xl lg:text-6xl xl:text-7xl font-extrabold tracking-tight leading-[1.05] mb-6">
              <span className="animate-reveal-up inline-block" style={{ animationDelay: "100ms" }}>AI that makes</span>
              <br />
              <span className="animate-reveal-up inline-block" style={{ animationDelay: "150ms" }}>you{" "}</span>
              <span
                className="animate-reveal-shimmer inline-block bg-clip-text text-transparent"
                style={{
                  animationDelay: "200ms",
                  backgroundImage: "linear-gradient(90deg, #0d9488, #06b6d4, #8b5cf6, #06b6d4, #0d9488)",
                }}
              >
                measurably
              </span>
              {" "}
              <span className="animate-reveal-up inline-block" style={{ animationDelay: "250ms" }}>better.</span>
            </h1>

            {/* Subhead */}
            <p className="text-lg sm:text-xl text-[var(--muted-foreground)] leading-relaxed max-w-xl mb-10 animate-reveal-up" style={{ animationDelay: "400ms" }}>
              AI-powered scoring across 6 dimensions. Intelligent prompt rewriting. Gamified skill tracking. Every prompt is a chance to level up.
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
          DEMO VIDEO
         ═══════════════════════════════════════════ */}
      <section className="py-16 px-4">
        <div className="max-w-4xl mx-auto">
          <video
            autoPlay
            muted
            loop
            playsInline
            poster="/og-image.png"
            className="w-full rounded-2xl shadow-2xl border border-[var(--border)]"
          >
            <source src="/video/measurably-demo.webm" type="video/webm" />
            <source src="/video/measurably-demo.mp4" type="video/mp4" />
          </video>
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
              Type or paste any AI prompt below for a quick heuristic score. The full extension adds AI-powered analysis across all your tools.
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
          HOW IT WORKS — Scroll-driven animation
         ═══════════════════════════════════════════ */}
      <WorkflowAnimation />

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
              AI-powered tools to{" "}
              <span className="bg-clip-text text-transparent" style={{ backgroundImage: "linear-gradient(135deg, #0d9488, #8b5cf6)" }}>
                master prompting.
              </span>
            </h2>
            <p className="text-base text-[var(--muted-foreground)] max-w-lg mx-auto">
              From AI scoring and rewriting to gamified skill tracking — built for people who take AI seriously.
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
                <h3 className="text-xl font-bold mb-3">Privacy you can trust.</h3>
                <p className="text-[var(--muted-foreground)] text-sm leading-relaxed mb-8 max-w-2xl">
                  Free-tier scoring runs entirely on-device — your prompts never leave your machine.
                  Pro AI features process prompts securely for deeper analysis, but raw text is never stored.
                  Only numeric scores and anonymized metadata are persisted.
                </p>

                {/* Privacy flow diagram — dual path */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#10b981]/[0.06] border border-[#10b981]/10">
                      <Shield className="w-3.5 h-3.5 text-[#10b981]" />
                      <span className="text-xs readout text-[var(--muted-foreground)]">Free: On-device scoring</span>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-[var(--muted-foreground)] opacity-30 hidden sm:block" />
                    <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#10b981]/[0.06] border border-[#10b981]/10">
                      <Activity className="w-3.5 h-3.5 text-[#10b981]" />
                      <span className="text-xs readout text-[var(--muted-foreground)]">Only scores sync</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#8b5cf6]/[0.06] border border-[#8b5cf6]/10">
                      <Brain className="w-3.5 h-3.5 text-[#8b5cf6]" />
                      <span className="text-xs readout text-[var(--muted-foreground)]">Pro: AI-powered analysis</span>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-[var(--muted-foreground)] opacity-30 hidden sm:block" />
                    <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#8b5cf6]/[0.06] border border-[#8b5cf6]/10">
                      <Activity className="w-3.5 h-3.5 text-[#8b5cf6]" />
                      <span className="text-xs readout text-[var(--muted-foreground)]">Processed securely, never stored</span>
                    </div>
                  </div>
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
              { q: "How does AI scoring work?", a: "Free-tier scoring uses fast on-device heuristics for instant feedback. Pro unlocks AI-powered scoring that deeply analyzes your prompt\u2019s context, structure, and intent \u2014 catching nuances that pattern matching can\u2019t. Pro also includes AI prompt rewriting that restructures weak prompts and shows you the score improvement." },
              { q: "Is my prompt data private?", a: "Free-tier scoring runs entirely on-device \u2014 your prompts never leave your machine. Pro AI features securely process prompts on our servers for deeper analysis, but raw prompt text is never stored. Only numeric scores and anonymized metadata are persisted." },
              { q: "Which AI tools does Measurably support?", a: "ChatGPT, Claude, Gemini, Grok, DeepSeek, Perplexity, GitHub Copilot, Microsoft Copilot, and OpenAI Codex via the Chrome extension. The CLI also supports Claude Code and Cursor." },
              { q: "Is Measurably free?", a: "Yes \u2014 the free tier includes real-time scoring, dimension breakdown, 7-day history, AI rewrites, and the Chrome extension. Pro plans unlock unlimited AI scoring, full coaching, data export, goals, achievements, and more." },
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
            <Sparkles className="w-3.5 h-3.5 text-[#8b5cf6]" />
            Free to start — no credit card required
          </div>
          <h2 className="text-4xl md:text-5xl font-extrabold tracking-tight mb-5">
            Stop guessing.{" "}
            <span className="bg-clip-text text-transparent" style={{ backgroundImage: "linear-gradient(135deg, #0d9488, #06b6d4, #10b981)" }}>
              Start measuring.
            </span>
          </h2>
          <p className="text-lg text-[var(--muted-foreground)] mb-10 max-w-xl mx-auto">
            AI-powered scoring, intelligent rewriting, and gamified tracking — one prompt at a time.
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
