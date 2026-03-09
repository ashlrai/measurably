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
} from "lucide-react";
import Link from "next/link";
import { PricingSection } from "@/components/pricing-section";
import { MobileNavToggle } from "@/components/mobile-nav";
import { LivePromptScorer } from "@/components/live-prompt-scorer";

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
    desc: "See exactly which of the 6 skills you&apos;re strong at and where you&apos;re falling behind. Specificity? Context? Output spec?",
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
   HERO VISUAL — Animated Dashboard Mockup
   ──────────────────────────────────────────── */

function HeroDashboardVisual() {
  const trendPoints = [42, 48, 45, 55, 58, 62, 68, 65, 72, 74];
  const maxY = 100;
  const w = 280;
  const h = 100;
  const pathD = trendPoints
    .map((v, i) => {
      const x = (i / (trendPoints.length - 1)) * w;
      const y = h - (v / maxY) * h;
      return `${i === 0 ? "M" : "L"}${x},${y}`;
    })
    .join(" ");
  const areaD = `${pathD} L${w},${h} L0,${h} Z`;

  return (
    <div className="relative w-full max-w-md mx-auto lg:mx-0 animate-fade-in" style={{ animationDelay: "200ms" }}>
      {/* Glow backdrop */}
      <div
        className="absolute inset-0 -inset-x-8 -inset-y-8 rounded-3xl"
        style={{
          background: "radial-gradient(ellipse at 50% 40%, rgba(13,148,136,0.15) 0%, transparent 70%)",
          filter: "blur(40px)",
        }}
      />

      {/* Main card */}
      <div
        className="relative glass-card rounded-2xl overflow-hidden"
        style={{
          boxShadow: "0 32px 80px rgba(0,0,0,0.3), 0 0 0 1px rgba(13,148,136,0.1), inset 0 1px 0 rgba(255,255,255,0.05)",
        }}
      >
        {/* Top bar */}
        <div className="flex items-center gap-2 px-5 py-3 border-b border-[var(--border)]">
          <div className="flex gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#f87171]/60" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#fbbf24]/60" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#34d399]/60" />
          </div>
          <span className="text-[10px] readout text-[var(--muted-foreground)] ml-2">measurably.dev/dashboard</span>
        </div>

        <div className="p-5">
          {/* Score + Label row */}
          <div className="flex items-center gap-5 mb-5">
            {/* Score ring */}
            <div className="relative flex-shrink-0">
              <svg width="96" height="96" viewBox="0 0 96 96">
                <circle cx="48" cy="48" r="40" fill="none" stroke="var(--border)" strokeWidth="4" opacity={0.4} />
                <circle
                  cx="48" cy="48" r="40"
                  fill="none"
                  stroke="url(#heroRingGrad)"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeDasharray={2 * Math.PI * 40}
                  strokeDashoffset={2 * Math.PI * 40 * (1 - 0.74)}
                  transform="rotate(-90 48 48)"
                  className="animate-score-fill"
                />
                <text x="48" y="44" textAnchor="middle" fill="var(--foreground)" fontSize="24" fontWeight="800" fontFamily="var(--font-mono), monospace">74</text>
                <text x="48" y="58" textAnchor="middle" fill="var(--muted-foreground)" fontSize="8" letterSpacing="0.12em" fontFamily="var(--font-mono), monospace">AES</text>
                <defs>
                  <linearGradient id="heroRingGrad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#0d9488" />
                    <stop offset="100%" stopColor="#06b6d4" />
                  </linearGradient>
                </defs>
              </svg>
            </div>

            {/* Right side info */}
            <div className="flex-1 min-w-0">
              <div className="text-[10px] readout uppercase tracking-[0.2em] text-[var(--muted-foreground)] mb-1.5">
                This Week
              </div>
              <div className="flex items-baseline gap-2 mb-2">
                <span className="text-lg font-bold text-[var(--foreground)]">+8 pts</span>
                <span className="text-[10px] readout text-[#10b981] flex items-center gap-0.5">
                  <TrendingUp className="w-2.5 h-2.5" /> improving
                </span>
              </div>
              {/* Mini trend sparkline */}
              <svg width={w / 2} height={h / 3} viewBox={`0 0 ${w} ${h}`} className="opacity-60">
                <defs>
                  <linearGradient id="sparkGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#0d9488" stopOpacity="0.3" />
                    <stop offset="100%" stopColor="#0d9488" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path d={areaD} fill="url(#sparkGrad)" />
                <path d={pathD} fill="none" stroke="#0d9488" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="animate-trace-line" />
              </svg>
            </div>
          </div>

          {/* Dimension bars */}
          <div className="space-y-2">
            {dimensions.map((d, i) => (
              <div key={d.short} className="flex items-center gap-2.5 animate-fade-in" style={{ animationDelay: `${400 + i * 80}ms` }}>
                <span className="text-[9px] readout text-[var(--muted-foreground)] w-10 text-right">{d.short}</span>
                <div className="flex-1 h-1.5 rounded-full bg-[var(--border)] overflow-hidden" style={{ opacity: 0.5 }}>
                  <div
                    className="h-full rounded-full animate-bar-grow"
                    style={{ width: `${d.score}%`, background: d.color, animationDelay: `${500 + i * 80}ms` }}
                  />
                </div>
                <span className="text-[10px] readout font-semibold" style={{ color: d.color, minWidth: 22, textAlign: "right" }}>{d.score}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Floating badges */}
      <div
        className="absolute -top-3 -right-3 frosted-pill px-2.5 py-1 rounded-lg text-[10px] readout flex items-center gap-1.5 animate-float"
        style={{ animationDelay: "1s", boxShadow: "0 8px 24px rgba(0,0,0,0.2)" }}
      >
        <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]" />
        <span className="text-[var(--muted-foreground)]">Scoring live</span>
      </div>
      <div
        className="absolute -bottom-2 -left-4 frosted-pill px-2.5 py-1 rounded-lg text-[10px] readout flex items-center gap-1.5 animate-float"
        style={{ animationDelay: "2.5s", animationDuration: "5s", boxShadow: "0 8px 24px rgba(0,0,0,0.2)" }}
      >
        <span className="w-1.5 h-1.5 rounded-full bg-[#f59e0b]" />
        <span className="text-[var(--muted-foreground)]">+12 pts this month</span>
      </div>
    </div>
  );
}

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
        style={{ background: "color-mix(in srgb, var(--background) 80%, transparent)", backdropFilter: "blur(16px)", WebkitBackdropFilter: "blur(16px)" }}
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
      <section className="relative pt-28 pb-16 md:pt-36 md:pb-24 overflow-hidden">
        {/* Ambient gradient orbs */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
          <div className="absolute top-[-20%] left-[10%] w-[600px] h-[600px] rounded-full bg-[#0d9488]/[0.06] blur-[120px]" />
          <div className="absolute top-[-10%] right-[15%] w-[500px] h-[500px] rounded-full bg-[#06b6d4]/[0.04] blur-[100px]" />
          <div className="absolute top-[30%] left-[50%] w-[400px] h-[400px] rounded-full bg-[#10b981]/[0.03] blur-[80px]" />
        </div>
        <div className="noise-overlay" />

        <div className="relative z-10 max-w-6xl mx-auto px-5">
          <div className="grid lg:grid-cols-2 gap-12 lg:gap-16 items-center">
            {/* Left: Copy */}
            <div className="animate-fade-in">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] tracking-wide text-[var(--muted-foreground)] mb-6 frosted-pill">
                <Sparkles className="w-3 h-3 text-[var(--primary)]" />
                Free Chrome extension — scores prompts on-device
              </div>

              <h1 className="text-4xl sm:text-5xl lg:text-[3.25rem] font-bold tracking-tight leading-[1.08] mb-5">
                Stop guessing how good<br className="hidden sm:block" />
                you are at AI.{" "}
                <span className="text-gradient">Start measuring.</span>
              </h1>

              <p className="text-base sm:text-lg text-[var(--muted-foreground)] leading-relaxed max-w-xl mb-8">
                Measurably scores every AI prompt across 6 dimensions — privately, on your
                device. Track your AI Effectiveness Score over time, get coaching tips, and
                prove your improvement with data.
              </p>

              <div className="flex flex-wrap items-center gap-3 mb-10">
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
              <div className="flex flex-wrap gap-6 sm:gap-8">
                {stats.map((s, i) => (
                  <div key={s.label} className="animate-fade-in" style={{ animationDelay: `${300 + i * 100}ms` }}>
                    <div className="readout text-xl font-bold" style={{ color: s.color }}>{s.value}</div>
                    <div className="text-[10px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mt-0.5">{s.label}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Right: Dashboard visual */}
            <div className="hidden lg:block">
              <HeroDashboardVisual />
            </div>
          </div>
        </div>
      </section>

      {/* ═══ LIVE SCORER ═══ */}
      <section id="try-it" className="py-20 md:py-28">
        <div className="max-w-6xl mx-auto px-5">
          <div className="text-center max-w-2xl mx-auto mb-12 animate-reveal-up">
            <div className="text-xs readout uppercase tracking-[0.25em] text-[var(--primary)] mb-3">
              Try It Now
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight mb-3">
              Score any prompt.{" "}
              <span className="text-gradient">Instantly.</span>
            </h2>
            <p className="text-sm text-[var(--muted-foreground)] max-w-lg mx-auto">
              Type or paste any AI prompt below. Scoring runs locally in your browser — nothing leaves this page.
            </p>
          </div>
          <LivePromptScorer />
        </div>
      </section>

      {/* ═══ PROBLEM ═══ */}
      <section className="py-20 md:py-28 relative">
        {/* Subtle dark overlay for contrast */}
        <div className="absolute inset-0 pointer-events-none" style={{ background: "linear-gradient(180deg, transparent 0%, var(--card) 20%, var(--card) 80%, transparent 100%)", opacity: 0.4 }} />

        <div className="relative max-w-6xl mx-auto px-5">
          <div className="text-center max-w-2xl mx-auto mb-14 animate-reveal-up">
            <div className="text-xs readout uppercase tracking-[0.25em] text-[#f59e0b] mb-3">
              The Problem
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight mb-4">
              Everyone uses AI. Nobody measures{" "}
              <span className="text-gradient">effectiveness.</span>
            </h2>
            <p className="text-sm text-[var(--muted-foreground)]">
              Without metrics, you can&apos;t improve. Without proof, you can&apos;t demonstrate fluency.
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-5">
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
                className="group relative rounded-2xl p-6 animate-reveal-up transition-all duration-300 hover:-translate-y-1"
                style={{
                  animationDelay: `${i * 120}ms`,
                  background: "var(--card)",
                  border: "1px solid var(--border)",
                }}
              >
                {/* Top accent line */}
                <div className="absolute top-0 left-6 right-6 h-px" style={{ background: `linear-gradient(90deg, transparent, ${p.accent}40, transparent)` }} />

                <div
                  className="w-11 h-11 rounded-xl flex items-center justify-center mb-4 transition-transform duration-300 group-hover:scale-110"
                  style={{ background: `${p.accent}12` }}
                >
                  <p.icon className="w-5 h-5" style={{ color: p.accent }} />
                </div>
                <h3 className="text-base font-semibold mb-2">{p.title}</h3>
                <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">{p.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ═══ HOW IT WORKS ═══ */}
      <section id="how-it-works" className="py-20 md:py-28">
        <div className="max-w-6xl mx-auto px-5">
          <div className="text-center max-w-2xl mx-auto mb-16 animate-reveal-up">
            <div className="text-xs readout uppercase tracking-[0.25em] text-[var(--primary)] mb-3">How It Works</div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Three steps to measurable AI fluency
            </h2>
          </div>

          <div className="relative max-w-4xl mx-auto">
            {/* Connector line (desktop only) */}
            <div className="hidden md:block absolute top-[52px] left-[16%] right-[16%] h-px" style={{ background: "linear-gradient(90deg, var(--border), var(--primary), var(--border))", opacity: 0.3 }} />

            <div className="grid md:grid-cols-3 gap-10">
              {steps.map((s, i) => (
                <div key={s.num} className="text-center animate-reveal-up" style={{ animationDelay: `${i * 150}ms` }}>
                  {/* Step circle */}
                  <div className="relative w-[104px] h-[104px] mx-auto mb-6">
                    {/* Outer glow ring */}
                    <div className="absolute inset-0 rounded-full animate-beacon" style={{ background: `${s.color}08`, animationDelay: `${i * 600}ms` }} />
                    {/* Middle ring */}
                    <div className="absolute inset-2 rounded-full" style={{ border: `1.5px solid ${s.color}20` }} />
                    {/* Inner circle */}
                    <div className="absolute inset-4 rounded-full bg-[var(--card)] border border-[var(--border)] flex items-center justify-center" style={{ boxShadow: `0 0 24px ${s.color}15` }}>
                      <s.icon className="w-6 h-6" style={{ color: s.color }} />
                    </div>
                    {/* Step number badge */}
                    <div
                      className="absolute -top-1 -right-1 w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold text-white readout"
                      style={{ background: `linear-gradient(135deg, ${s.color}, ${s.color}cc)`, boxShadow: `0 2px 8px ${s.color}40` }}
                    >
                      {s.num}
                    </div>
                  </div>
                  <h3 className="text-lg font-semibold mb-2">{s.title}</h3>
                  <p className="text-sm text-[var(--muted-foreground)] leading-relaxed max-w-xs mx-auto">{s.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ═══ FEATURES ═══ */}
      <section id="features" className="py-20 md:py-28 relative">
        <div className="absolute inset-0 pointer-events-none" style={{ background: "linear-gradient(180deg, transparent 0%, var(--card) 15%, var(--card) 85%, transparent 100%)", opacity: 0.3 }} />

        <div className="relative max-w-6xl mx-auto px-5">
          <div className="text-center max-w-2xl mx-auto mb-14 animate-reveal-up">
            <div className="text-xs readout uppercase tracking-[0.25em] text-[var(--primary)] mb-3">Features</div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight mb-3">
              Everything you need to{" "}
              <span className="text-gradient">master AI.</span>
            </h2>
            <p className="text-sm text-[var(--muted-foreground)] max-w-lg mx-auto">
              From real-time scoring to personalized coaching — built for people who take AI seriously.
            </p>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
            {features.map((f, i) => (
              <div
                key={f.title}
                className="group relative rounded-2xl p-6 transition-all duration-300 hover:-translate-y-1 animate-reveal-up"
                style={{
                  animationDelay: `${i * 80}ms`,
                  background: "var(--card)",
                  border: "1px solid var(--border)",
                }}
              >
                {/* Hover glow */}
                <div
                  className="absolute inset-0 rounded-2xl opacity-0 group-hover:opacity-100 transition-opacity duration-500 pointer-events-none"
                  style={{ boxShadow: `inset 0 0 60px ${f.accent}06, 0 8px 32px ${f.accent}08` }}
                />

                <div className="relative">
                  <div
                    className="w-11 h-11 rounded-xl flex items-center justify-center mb-4 transition-all duration-300 group-hover:scale-110"
                    style={{
                      background: `${f.accent}12`,
                      boxShadow: `0 0 0 0 ${f.accent}00`,
                    }}
                  >
                    <f.icon className="w-5 h-5" style={{ color: f.accent }} />
                  </div>
                  <h3 className="text-base font-semibold mb-2">{f.title}</h3>
                  <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">{f.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ═══ PRIVACY ═══ */}
      <section className="py-20 md:py-28">
        <div className="max-w-4xl mx-auto px-5">
          <div
            className="relative rounded-2xl p-8 md:p-12 overflow-hidden animate-reveal-up"
            style={{
              background: "var(--card)",
              border: "1px solid rgba(16,185,129,0.15)",
              boxShadow: "0 0 60px rgba(16,185,129,0.04)",
            }}
          >
            {/* Gradient top border */}
            <div className="absolute top-0 left-0 right-0 h-px" style={{ background: "linear-gradient(90deg, transparent, #10b981, #06b6d4, transparent)" }} />

            <div className="flex flex-col md:flex-row items-start gap-8">
              {/* Icon */}
              <div className="flex-shrink-0">
                <div
                  className="w-16 h-16 rounded-2xl flex items-center justify-center"
                  style={{ background: "rgba(16,185,129,0.08)", border: "1px solid rgba(16,185,129,0.12)" }}
                >
                  <Shield className="w-8 h-8 text-[#10b981]" style={{ filter: "drop-shadow(0 0 8px rgba(16,185,129,0.4))" }} />
                </div>
              </div>

              {/* Content */}
              <div className="flex-1">
                <h3 className="text-xl font-bold mb-3">Privacy-first. Always.</h3>
                <p className="text-[var(--muted-foreground)] text-sm leading-relaxed mb-6 max-w-2xl">
                  Your raw prompts are scored entirely on-device and never leave your machine. Only
                  numeric scores and anonymized metadata reach the cloud. We cannot read your prompts.
                </p>

                {/* Privacy flow diagram */}
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#10b981]/[0.06] border border-[#10b981]/10">
                    <Eye className="w-3.5 h-3.5 text-[#10b981]" />
                    <span className="text-xs readout text-[var(--muted-foreground)]">Your prompt</span>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-[var(--muted-foreground)] opacity-40" />
                  <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#10b981]/[0.06] border border-[#10b981]/10">
                    <Activity className="w-3.5 h-3.5 text-[#10b981]" />
                    <span className="text-xs readout text-[var(--muted-foreground)]">On-device scoring</span>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-[var(--muted-foreground)] opacity-40" />
                  <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#10b981]/[0.06] border border-[#10b981]/10">
                    <EyeOff className="w-3.5 h-3.5 text-[#10b981]" />
                    <span className="text-xs readout text-[var(--muted-foreground)]">Only scores sync</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ═══ FAQ ═══ */}
      <section id="faq" className="py-20 md:py-28">
        <div className="max-w-3xl mx-auto px-5">
          <div className="text-center mb-12 animate-reveal-up">
            <div className="text-xs readout uppercase tracking-[0.25em] text-[var(--primary)] mb-3">FAQ</div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">Common questions</h2>
          </div>
          <div className="space-y-3 animate-reveal-up" style={{ animationDelay: "100ms" }}>
            {[
              { q: "What is an AI Effectiveness Score (AES)?", a: "The AES is a composite metric from 0\u2013100 that measures how effectively you interact with AI tools across 6 research-backed dimensions: Specificity, Context Engineering, Task Decomposition, Iteration Quality, Token Efficiency, and Output Specification." },
              { q: "Is my prompt data private?", a: "Yes. All scoring happens on your device via the Chrome extension. Raw prompts never leave your machine. Only numeric scores and anonymized metadata sync to the cloud." },
              { q: "Which AI tools does Measurably support?", a: "ChatGPT, Claude, Gemini, Grok, DeepSeek, Perplexity, GitHub Copilot, Microsoft Copilot, and OpenAI Codex. The CLI also supports Claude Code and Cursor." },
              { q: "How is the score calculated?", a: "Each prompt is analyzed across 6 dimensions using heuristic pattern matching. The dimension scores are weighted and combined into a single AES. All scoring runs locally \u2014 you can see the exact methodology on our methodology page." },
              { q: "Is Measurably free?", a: "Yes \u2014 the free tier includes real-time scoring, dimension breakdown, 7-day history, and the Chrome extension. Pro and Team plans unlock unlimited history, coaching tips, data export, and team dashboards." },
            ].map((item, i) => (
              <details key={i} className="group rounded-xl overflow-hidden" style={{ background: "var(--card)", border: "1px solid var(--border)" }}>
                <summary className="flex items-center justify-between p-5 cursor-pointer list-none select-none text-sm font-medium text-[var(--foreground)] hover:text-[var(--primary)] transition-colors">
                  {item.q}
                  <ChevronRight className="h-4 w-4 text-[var(--muted-foreground)] transition-transform duration-200 group-open:rotate-90 shrink-0 ml-3" />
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

      {/* ═══ PRICING ═══ */}
      <section id="pricing" className="py-20 md:py-28 relative">
        <div className="absolute inset-0 pointer-events-none" style={{ background: "linear-gradient(180deg, transparent 0%, var(--card) 15%, var(--card) 85%, transparent 100%)", opacity: 0.3 }} />

        <div className="relative max-w-6xl mx-auto px-5">
          <div className="text-center max-w-2xl mx-auto mb-14 animate-reveal-up">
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
      <section className="relative py-20 md:py-28 overflow-hidden">
        <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
          <div className="absolute bottom-[-20%] left-[30%] w-[500px] h-[500px] rounded-full bg-[#0d9488]/[0.06] blur-[100px]" />
          <div className="absolute top-[10%] right-[20%] w-[300px] h-[300px] rounded-full bg-[#06b6d4]/[0.04] blur-[80px]" />
        </div>

        <div className="relative z-10 max-w-3xl mx-auto px-5 text-center animate-reveal-up">
          <div className="frosted-pill inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] tracking-wide text-[var(--muted-foreground)] mb-6">
            <Zap className="w-3 h-3 text-[#f59e0b]" />
            Free to start — no credit card required
          </div>
          <h2 className="text-3xl md:text-4xl font-bold tracking-tight mb-4">
            Stop guessing.{" "}
            <span className="text-gradient">Start measuring.</span>
          </h2>
          <p className="text-base text-[var(--muted-foreground)] mb-8 max-w-xl mx-auto">
            Get measurably better at AI — one prompt at a time.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link
              href="/auth"
              className="inline-flex items-center gap-2 px-7 py-3 rounded-xl bg-[var(--primary)] text-white font-medium hover:brightness-110 transition-all animate-pulse-glow"
            >
              Get Started Free <ArrowRight className="w-4 h-4" />
            </Link>
            <Link
              href="/demo"
              className="inline-flex items-center gap-2 px-7 py-3 rounded-xl border border-[var(--border)] text-[var(--foreground)] hover:border-[var(--muted-foreground)] transition-all"
            >
              Explore Demo
            </Link>
          </div>
        </div>
      </section>

      {/* ═══ FOOTER ═══ */}
      <footer className="border-t border-[var(--border)] py-12">
        <div className="max-w-6xl mx-auto px-5">
          <div className="flex flex-col md:flex-row items-center justify-between gap-6">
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
