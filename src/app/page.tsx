import {
  Shield,
  Zap,
  TrendingUp,
  BarChart3,
  Brain,
  ArrowRight,
  Chrome,
  Eye,
  Lock,
  LineChart,
  ChevronRight,
  Star,
  Activity,
  Layers,
  MessageSquare,
  Code2,
} from "lucide-react";
import Link from "next/link";
import { PricingSection } from "@/components/pricing-section";
import { MobileNavToggle } from "@/components/mobile-nav";

/* ────────────────────────────────────────────
   DATA
   ──────────────────────────────────────────── */

const dimensions = [
  { name: "Specificity", short: "SPEC", value: 88, color: "#0d9488" },
  { name: "Context Engineering", short: "CNTX", value: 72, color: "#14b8a6" },
  { name: "Task Decomposition", short: "DCMP", value: 81, color: "#99f6e4" },
  { name: "Iteration Quality", short: "ITER", value: 65, color: "#5eead4" },
  { name: "Token Efficiency", short: "TOKN", value: 90, color: "#14b8a6" },
  { name: "Output Specification", short: "OUTP", value: 77, color: "#0d9488" },
];

const logos = [
  "Google",
  "Stripe",
  "Vercel",
  "Linear",
  "Notion",
  "Figma",
  "Shopify",
  "Datadog",
];

const steps = [
  {
    num: "01",
    icon: Chrome,
    title: "Install",
    desc: "Add the Chrome extension. It works silently with ChatGPT, Claude, Gemini, Grok, and more.",
  },
  {
    num: "02",
    icon: Brain,
    title: "Prompt",
    desc: "Use AI tools as you normally would. Every prompt is scored locally on 6 dimensions.",
  },
  {
    num: "03",
    icon: LineChart,
    title: "Improve",
    desc: "Watch your AES score climb. Get personalized coaching tips and weekly insights.",
  },
];

const features = [
  {
    icon: Activity,
    title: "Real-Time Scoring",
    desc: "Every prompt scored instantly across 6 research-backed dimensions. See your AES after each interaction.",
    accent: "#0d9488",
  },
  {
    icon: Lock,
    title: "Privacy-First Architecture",
    desc: "Raw prompts never leave your device. Only numeric scores and anonymized metadata reach the cloud.",
    accent: "#10b981",
  },
  {
    icon: Layers,
    title: "Cross-Tool Tracking",
    desc: "One dashboard for ChatGPT, Claude, Gemini, Grok, DeepSeek, Perplexity, Cursor, and Copilot. See which tool you're most effective with.",
    accent: "#14b8a6",
  },
  {
    icon: TrendingUp,
    title: "Trend Analysis",
    desc: "Track your AES over days, weeks, and months. Identify which dimensions improve fastest and where you plateau.",
    accent: "#22d3ee",
  },
  {
    icon: MessageSquare,
    title: "Coaching Tips",
    desc: "After each prompt, get actionable feedback: 'Add output format constraints to improve by ~15 points.'",
    accent: "#f59e0b",
  },
  {
    icon: Code2,
    title: "CLI & IDE Support",
    desc: "Track Claude Code, Codex, and Cursor sessions directly from your terminal and editor.",
    accent: "#ec4899",
  },
];

const testimonials = [
  {
    name: "Sarah Chen",
    role: "Staff Engineer, Fintech",
    quote:
      "I went from a 52 to a 78 AES in three weeks. The dimension breakdown showed me I was wasting tokens on vague context — now every prompt is surgical.",
    avatar: "SC",
  },
  {
    name: "Marcus Rivera",
    role: "Head of Operations",
    quote:
      "Finally, actual data for AI fluency reviews instead of 'they use ChatGPT sometimes.' The team dashboard changed how we onboard new hires and upskill our operations team.",
    avatar: "MR",
  },
  {
    name: "Anika Patel",
    role: "Marketing Director",
    quote:
      "The cross-tool view was eye-opening. My Claude prompts for campaign briefs score 20 points higher than my ChatGPT ones — turns out I was using completely different patterns for content creation.",
    avatar: "AP",
  },
];


const stats = [
  { value: "6", label: "Scoring Dimensions" },
  { value: "0ms", label: "Cloud Latency" },
  { value: "8+", label: "AI Tools Supported" },
  { value: "100%", label: "Private by Default" },
];

/* ────────────────────────────────────────────
   COMPONENT
   ──────────────────────────────────────────── */

const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebApplication",
      "@id": "https://measurably.dev/#application",
      name: "Measurably",
      url: "https://measurably.dev",
      description:
        "AI effectiveness tracking tool that scores every AI interaction across 6 research-backed dimensions. Track your AI Effectiveness Score (AES) over time with privacy-first, on-device analysis.",
      applicationCategory: "ProductivityApplication",
      operatingSystem: "Web, Chrome",
      browserRequirements: "Requires Chrome browser for extension",
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "USD",
        description: "Free tier with core tracking features",
      },
      featureList: [
        "Real-time prompt scoring across 6 dimensions",
        "Privacy-first on-device analysis",
        "Cross-tool tracking (ChatGPT, Claude, Gemini, Grok, DeepSeek, Perplexity)",
        "AI Effectiveness Score (AES) trending",
        "Personalized coaching tips",
        "Weekly insight reports",
      ],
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
      sameAs: ["https://github.com/Ashlar-inc/prompt-trackr"],
      contactPoint: {
        "@type": "ContactPoint",
        email: "support@ashlr.ai",
        contactType: "customer support",
      },
    },
    {
      "@type": "WebSite",
      "@id": "https://measurably.dev/#website",
      url: "https://measurably.dev",
      name: "Measurably",
      publisher: { "@id": "https://measurably.dev/#organization" },
    },
    {
      "@type": "FAQPage",
      "@id": "https://measurably.dev/#faq",
      mainEntity: [
        {
          "@type": "Question",
          name: "What is an AI Effectiveness Score (AES)?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "The AI Effectiveness Score (AES) is a composite metric that measures how effectively you interact with AI tools across 6 research-backed dimensions: Specificity, Context Engineering, Task Decomposition, Iteration Quality, Token Efficiency, and Output Specification. Scores range from 0-100.",
          },
        },
        {
          "@type": "Question",
          name: "Is my prompt data private?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Yes. Measurably uses a privacy-first architecture where all prompt scoring happens entirely on your device. Raw prompts never leave your machine. Only numeric scores and anonymized metadata are synced to the cloud.",
          },
        },
        {
          "@type": "Question",
          name: "Which AI tools does Measurably support?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Measurably tracks interactions with ChatGPT, Claude, Gemini, Grok, DeepSeek, and Perplexity through a Chrome extension that scores prompts in real-time.",
          },
        },
        {
          "@type": "Question",
          name: "How does Measurably differ from other AI productivity tools?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Measurably is the only tool that quantifies your AI interaction quality with a standardized score. While other tools track usage volume or cost, Measurably measures effectiveness across 6 skill dimensions and provides personalized coaching to improve.",
          },
        },
        {
          "@type": "Question",
          name: "Is Measurably free?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Yes, Measurably offers a free tier with core tracking features including real-time scoring, dimension breakdown, and basic trend analysis. Pro and Team plans unlock advanced analytics, coaching, and team dashboards.",
          },
        },
      ],
    },
  ],
};

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)] overflow-x-hidden">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />
      {/* ═══ NAV ═══ */}
      <nav className="fixed top-0 inset-x-0 z-50 border-b border-[var(--border)]"
           style={{ background: "color-mix(in srgb, var(--background) 80%, transparent)", backdropFilter: "blur(16px)" }}>
        <div className="max-w-7xl mx-auto flex items-center justify-between px-4 sm:px-6 h-16">
          <Link href="/" className="flex items-center gap-2.5">
            <svg width="28" height="28" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
              <rect width="32" height="32" rx="8" fill="url(#mg)"/>
              <path d="M8 22V14l4-4 4 6 4-8 4 6v8" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
              <circle cx="12" cy="10" r="1.5" fill="rgba(255,255,255,0.6)"/>
              <circle cx="20" cy="8" r="1.5" fill="rgba(255,255,255,0.6)"/>
              <defs><linearGradient id="mg" x1="0" y1="0" x2="32" y2="32"><stop stopColor="#0d9488"/><stop offset="1" stopColor="#06b6d4"/></linearGradient></defs>
            </svg>
            <span className="text-lg font-semibold tracking-tight">
              Measurably
            </span>
          </Link>
          <div className="hidden md:flex items-center gap-8 text-sm text-[var(--muted-foreground)]">
            <a href="#how-it-works" className="hover:text-[var(--foreground)] transition-colors">
              How It Works
            </a>
            <a href="#features" className="hover:text-[var(--foreground)] transition-colors">
              Features
            </a>
            <a href="#faq" className="hover:text-[var(--foreground)] transition-colors">
              FAQ
            </a>
            <a href="#pricing" className="hover:text-[var(--foreground)] transition-colors">
              Pricing
            </a>
          </div>
          <div className="flex items-center gap-3">
            <Link
              href="/auth"
              className="hidden sm:inline-flex text-sm text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
            >
              Sign in
            </Link>
            <Link
              href="/auth"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--primary)] text-white text-sm font-medium hover:brightness-110 transition-all"
            >
              Get Started
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
            <MobileNavToggle />
          </div>
        </div>
      </nav>

      {/* ═══ HERO ═══ */}
      <section className="relative pt-32 pb-24 md:pt-44 md:pb-36 hero-atmos grid-pattern noise-overlay">
        {/* Floating particles */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
          <div className="absolute top-1/4 left-[15%] w-1.5 h-1.5 rounded-full bg-[#0d9488]/40 animate-particle-1" />
          <div className="absolute top-1/3 right-[20%] w-1 h-1 rounded-full bg-[#22d3ee]/30 animate-particle-2" />
          <div className="absolute top-2/3 left-[60%] w-1.5 h-1.5 rounded-full bg-[#10b981]/30 animate-particle-3" />
          <div className="absolute top-[45%] left-[80%] w-1 h-1 rounded-full bg-[#14b8a6]/40 animate-particle-1" style={{ animationDelay: "4s" }} />
          <div className="absolute top-[55%] left-[10%] w-1 h-1 rounded-full bg-[#0d9488]/25 animate-particle-2" style={{ animationDelay: "7s" }} />
        </div>

        <div className="relative z-10 max-w-7xl mx-auto px-6">
          <div className="grid lg:grid-cols-2 gap-16 items-center">
            {/* Left — Copy */}
            <div className="animate-fade-in">
              <div className="frosted-pill inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs tracking-wide text-[var(--muted-foreground)] mb-6">
                <div className="lumi-dot" />
                Now tracking ChatGPT, Claude, Gemini, Grok &amp; more
              </div>

              <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight leading-[1.08] mb-6">
                Measure your{" "}
                <span className="text-gradient">AI fluency.</span>
                <br />
                Prove your{" "}
                <span className="text-gradient">improvement.</span>
              </h1>

              <p className="text-lg text-[var(--muted-foreground)] leading-relaxed max-w-xl mb-8">
                Measurably scores every AI interaction across 6 research-backed
                dimensions — privately, instantly, on-device. Track your AI
                Effectiveness Score over time and become measurably better.
              </p>

              <div className="flex flex-wrap items-center gap-4 mb-12">
                <Link
                  href="/auth"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[var(--primary)] text-white font-medium hover:brightness-110 transition-all animate-pulse-glow"
                >
                  Start Tracking — Free
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <Link
                  href="/demo"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-xl border border-white/10 text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:border-white/20 transition-all"
                >
                  Try Demo
                  <ChevronRight className="w-4 h-4" />
                </Link>
              </div>

              {/* Quick stats strip */}
              <div className="flex flex-wrap gap-6">
                {stats.map((s) => (
                  <div key={s.label} className="text-center">
                    <div className="readout text-2xl font-bold text-[var(--foreground)] animate-count-up">
                      {s.value}
                    </div>
                    <div className="text-[10px] uppercase tracking-widest text-[var(--muted-foreground)] mt-0.5">
                      {s.label}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Right — Score Ring Visualization */}
            <div className="relative flex items-center justify-center animate-fade-in delay-300">
              {/* Outer glow */}
              <div className="absolute w-72 h-72 rounded-full bg-[#0d9488]/[0.06] blur-3xl animate-beacon" />

              {/* Score Ring SVG */}
              <div className="relative w-64 h-64 md:w-80 md:h-80 score-ring-glow">
                <svg viewBox="0 0 200 200" className="w-full h-full">
                  {/* Track */}
                  <circle
                    cx="100" cy="100" r="85"
                    fill="none"
                    stroke="rgba(255,255,255,0.04)"
                    strokeWidth="6"
                  />
                  {/* Score arc */}
                  <circle
                    cx="100" cy="100" r="85"
                    fill="none"
                    stroke="url(#scoreGrad)"
                    strokeWidth="6"
                    strokeLinecap="round"
                    strokeDasharray="534"
                    strokeDashoffset="134"
                    transform="rotate(-90 100 100)"
                    className="animate-score-fill"
                    style={{ strokeDashoffset: 134 }}
                  />
                  {/* Inner track */}
                  <circle
                    cx="100" cy="100" r="72"
                    fill="none"
                    stroke="rgba(255,255,255,0.02)"
                    strokeWidth="2"
                  />
                  {/* Score text */}
                  <text x="100" y="92" textAnchor="middle" className="animate-score-count"
                        fill="var(--foreground)" fontSize="42" fontWeight="700"
                        fontFamily="var(--font-sans)">
                    78
                  </text>
                  <text x="100" y="115" textAnchor="middle"
                        fill="var(--muted-foreground)" fontSize="10"
                        letterSpacing="0.2em" fontFamily="var(--font-mono)">
                    AES SCORE
                  </text>
                  <defs>
                    <linearGradient id="scoreGrad" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0%" stopColor="#0d9488" />
                      <stop offset="50%" stopColor="#22d3ee" />
                      <stop offset="100%" stopColor="#10b981" />
                    </linearGradient>
                  </defs>
                </svg>

                {/* Orbiting dimension badges */}
                <div className="absolute inset-0 animate-ring-rotate" style={{ animationDuration: "35s" }}>
                  {dimensions.map((d, i) => {
                    const angle = (i * 60 - 90) * (Math.PI / 180);
                    const radius = 52; // percentage from center
                    const x = 50 + radius * Math.cos(angle);
                    const y = 50 + radius * Math.sin(angle);
                    return (
                      <div
                        key={d.short}
                        className="absolute frosted-pill px-2 py-0.5 rounded text-[9px] readout whitespace-nowrap"
                        style={{
                          left: `${x}%`,
                          top: `${y}%`,
                          transform: "translate(-50%, -50%)",
                          color: d.color,
                          animationDelay: `${i * 200}ms`,
                        }}
                      >
                        {d.short} {d.value}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ═══ SOCIAL PROOF MARQUEE ═══ */}
      <section className="border-y border-white/[0.04] py-6 overflow-hidden bg-[var(--card)]/30">
        <div className="flex items-center gap-4 max-w-7xl mx-auto px-6 mb-3">
          <span className="text-[10px] uppercase tracking-[0.2em] text-[var(--muted-foreground)]">
            Trusted by teams at
          </span>
          <div className="flex-1 h-px bg-gradient-to-r from-white/[0.06] to-transparent" />
        </div>
        <div className="relative">
          <div className="flex animate-marquee" style={{ width: "max-content" }}>
            {[...logos, ...logos].map((name, i) => (
              <div
                key={`${name}-${i}`}
                className="flex items-center gap-2 px-8 text-[var(--muted-foreground)]/50 text-sm font-medium"
              >
                <div className="w-5 h-5 rounded bg-white/[0.04] flex items-center justify-center text-[8px] font-bold">
                  {name[0]}
                </div>
                {name}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ═══ PROBLEM SECTION ═══ */}
      <section className="py-24 md:py-32">
        <div className="max-w-7xl mx-auto px-6">
          <div className="text-center max-w-2xl mx-auto mb-16 animate-reveal-up">
            <div className="text-xs readout uppercase tracking-[0.25em] text-[var(--primary)] mb-4">
              The Problem
            </div>
            <h2 className="text-3xl md:text-4xl font-bold tracking-tight mb-4">
              Everyone uses AI. Nobody measures how{" "}
              <span className="text-gradient">effectively.</span>
            </h2>
            <p className="text-[var(--muted-foreground)] leading-relaxed">
              Organizations are measuring AI effectiveness — but there&apos;s no way to
              quantify it. You&apos;re flying blind.
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-6">
            {[
              {
                icon: Eye,
                title: "Invisible skill gaps",
                desc: "You write hundreds of prompts a week but have zero visibility into what separates your best from your worst.",
              },
              {
                icon: BarChart3,
                title: "No way to prove fluency",
                desc: "Hiring managers ask about AI skills. You have anecdotes, not data. Good luck quantifying 'I'm good at ChatGPT.'",
              },
              {
                icon: TrendingUp,
                title: "Improvement without feedback",
                desc: "Every other professional skill has coaching & metrics. Prompting? You're repeating the same mistakes.",
              },
            ].map((p, i) => (
              <div
                key={p.title}
                className="gradient-border-card p-8 animate-reveal-up"
                style={{ animationDelay: `${i * 150}ms` }}
              >
                <div className="w-10 h-10 rounded-lg bg-[var(--primary)]/10 flex items-center justify-center mb-5">
                  <p.icon className="w-5 h-5 text-[var(--primary)]" />
                </div>
                <h3 className="text-lg font-semibold mb-2">{p.title}</h3>
                <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                  {p.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ═══ HOW IT WORKS ═══ */}
      <section id="how-it-works" className="py-24 md:py-32 bg-[var(--card)]/40">
        <div className="max-w-7xl mx-auto px-6">
          <div className="text-center max-w-2xl mx-auto mb-20 animate-reveal-up">
            <div className="text-xs readout uppercase tracking-[0.25em] text-[var(--primary)] mb-4">
              How It Works
            </div>
            <h2 className="text-3xl md:text-4xl font-bold tracking-tight">
              Three steps to measurable AI fluency
            </h2>
          </div>

          <div className="relative grid md:grid-cols-3 gap-8">
            {/* Connecting line (desktop only) */}
            <div className="hidden md:block absolute top-16 left-[20%] right-[20%] h-px" aria-hidden="true">
              <svg className="w-full h-8" viewBox="0 0 600 8" fill="none" preserveAspectRatio="none">
                <line
                  x1="0" y1="4" x2="600" y2="4"
                  stroke="url(#lineGrad)"
                  strokeWidth="1"
                  strokeDasharray="600"
                  className="animate-trace-line"
                />
                <defs>
                  <linearGradient id="lineGrad">
                    <stop offset="0%" stopColor="#0d9488" stopOpacity="0.5" />
                    <stop offset="50%" stopColor="#22d3ee" stopOpacity="0.3" />
                    <stop offset="100%" stopColor="#10b981" stopOpacity="0.5" />
                  </linearGradient>
                </defs>
              </svg>
            </div>

            {steps.map((s, i) => (
              <div
                key={s.num}
                className="relative text-center animate-reveal-up"
                style={{ animationDelay: `${i * 200}ms` }}
              >
                {/* Step circle */}
                <div className="relative w-20 h-20 mx-auto mb-6">
                  <div className="absolute inset-0 rounded-full bg-[var(--primary)]/[0.08] animate-beacon" style={{ animationDelay: `${i * 800}ms` }} />
                  <div className="absolute inset-2 rounded-full bg-[var(--card)] border border-white/[0.06] flex items-center justify-center">
                    <s.icon className="w-7 h-7 text-[var(--primary)]" />
                  </div>
                  <div className="absolute -top-1 -right-1 w-6 h-6 rounded-full bg-[var(--primary)] flex items-center justify-center text-[10px] font-bold text-white readout">
                    {s.num}
                  </div>
                </div>
                <h3 className="text-xl font-semibold mb-2">{s.title}</h3>
                <p className="text-sm text-[var(--muted-foreground)] leading-relaxed max-w-xs mx-auto">
                  {s.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ═══ DIMENSION DEEP-DIVE ═══ */}
      <section className="py-24 md:py-32">
        <div className="max-w-7xl mx-auto px-6">
          <div className="grid lg:grid-cols-2 gap-16 items-center">
            {/* Left — Dimension bars */}
            <div className="animate-reveal-up">
              <div className="glass-card rounded-2xl p-8 border border-white/[0.04]">
                <div className="flex items-center justify-between mb-8">
                  <div className="readout text-xs uppercase tracking-[0.2em] text-[var(--muted-foreground)]">
                    Dimension Breakdown
                  </div>
                  <div className="readout text-xs text-[var(--primary)]">
                    Week 12
                  </div>
                </div>
                <div className="space-y-5">
                  {dimensions.map((d, i) => (
                    <div key={d.name}>
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-sm text-[var(--foreground)]">{d.name}</span>
                        <span className="readout text-sm font-semibold" style={{ color: d.color }}>
                          {d.value}
                        </span>
                      </div>
                      <div className="w-full h-1 rounded-full bg-white/[0.04] overflow-hidden">
                        <div
                          className="h-full rounded-full animate-bar-grow"
                          style={{
                            width: `${d.value}%`,
                            background: `linear-gradient(90deg, ${d.color}, ${d.color}88)`,
                            animationDelay: `${i * 100 + 200}ms`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-8 pt-6 border-t border-white/[0.04] flex items-center justify-between">
                  <div>
                    <div className="text-xs text-[var(--muted-foreground)]">Overall AES</div>
                    <div className="text-2xl font-bold text-gradient readout">78</div>
                  </div>
                  <div className="flex items-center gap-1.5 text-[#10b981] text-sm font-medium">
                    <TrendingUp className="w-4 h-4" />
                    +12 this month
                  </div>
                </div>
              </div>
            </div>

            {/* Right — Copy */}
            <div className="animate-reveal-up delay-200">
              <div className="text-xs readout uppercase tracking-[0.25em] text-[var(--primary)] mb-4">
                Six Dimensions
              </div>
              <h2 className="text-3xl md:text-4xl font-bold tracking-tight mb-6">
                Not a single score.{" "}
                <span className="text-gradient">A complete profile.</span>
              </h2>
              <p className="text-[var(--muted-foreground)] leading-relaxed mb-6">
                Your AES isn&apos;t a black box. It&apos;s built from six research-backed dimensions
                that capture what separates expert AI users from novices. Each dimension is
                independently tracked so you know exactly where to improve.
              </p>
              <div className="space-y-4">
                {[
                  { label: "Specificity", desc: "How precise and unambiguous are your requests?" },
                  { label: "Context Engineering", desc: "Do you provide the right information upfront?" },
                  { label: "Task Decomposition", desc: "Do you break complex work into logical steps?" },
                ].map((item) => (
                  <div key={item.label} className="flex items-start gap-3">
                    <div className="mt-1 lumi-dot flex-shrink-0" />
                    <div>
                      <div className="text-sm font-medium">{item.label}</div>
                      <div className="text-xs text-[var(--muted-foreground)]">{item.desc}</div>
                    </div>
                  </div>
                ))}
              </div>
              <Link
                href="/demo"
                className="inline-flex items-center gap-2 mt-8 text-sm text-[var(--primary)] hover:text-[var(--primary-light)] transition-colors"
              >
                See full breakdown in demo
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* ═══ FEATURES ═══ */}
      <section id="features" className="py-24 md:py-32 bg-[var(--card)]/40">
        <div className="max-w-7xl mx-auto px-6">
          <div className="text-center max-w-2xl mx-auto mb-16 animate-reveal-up">
            <div className="text-xs readout uppercase tracking-[0.25em] text-[var(--primary)] mb-4">
              Features
            </div>
            <h2 className="text-3xl md:text-4xl font-bold tracking-tight mb-4">
              Everything you need to{" "}
              <span className="text-gradient">master AI.</span>
            </h2>
            <p className="text-[var(--muted-foreground)]">
              Built for professionals who want to get measurably better at working with AI tools.
            </p>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {features.map((f, i) => (
              <div
                key={f.title}
                className="feature-card gradient-border-card p-7 rounded-2xl animate-reveal-up"
                style={{ animationDelay: `${i * 100}ms` }}
              >
                <div
                  className="w-10 h-10 rounded-lg flex items-center justify-center mb-5"
                  style={{ background: `${f.accent}15` }}
                >
                  <f.icon className="w-5 h-5" style={{ color: f.accent }} />
                </div>
                <h3 className="text-lg font-semibold mb-2">{f.title}</h3>
                <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                  {f.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ═══ PRIVACY BANNER ═══ */}
      <section className="py-16 border-y border-white/[0.04]">
        <div className="max-w-5xl mx-auto px-6 flex flex-col md:flex-row items-center gap-8 text-center md:text-left">
          <div className="w-16 h-16 rounded-2xl bg-[#10b981]/10 flex items-center justify-center flex-shrink-0">
            <Shield className="w-8 h-8 text-[#10b981]" />
          </div>
          <div>
            <h3 className="text-xl font-bold mb-1.5">
              Privacy-first. Always.
            </h3>
            <p className="text-[var(--muted-foreground)] text-sm leading-relaxed max-w-2xl">
              Your raw prompts are scored entirely on-device and never leave your machine. Only
              numeric scores and anonymized metadata reach the cloud. No one — not even us —
              can read your prompts. Period.
            </p>
          </div>
          <div className="flex gap-4 flex-shrink-0">
            <div className="frosted-pill px-3 py-1.5 rounded-lg text-xs readout text-[var(--muted-foreground)]">
              <Lock className="w-3 h-3 inline-block mr-1.5 text-[#10b981]" />
              On-Device
            </div>
            <div className="frosted-pill px-3 py-1.5 rounded-lg text-xs readout text-[var(--muted-foreground)]">
              <Shield className="w-3 h-3 inline-block mr-1.5 text-[#10b981]" />
              Zero-Knowledge
            </div>
          </div>
        </div>
      </section>

      {/* ═══ TESTIMONIALS ═══ */}
      <section className="py-24 md:py-32">
        <div className="max-w-7xl mx-auto px-6">
          <div className="text-center max-w-2xl mx-auto mb-16 animate-reveal-up">
            <div className="text-xs readout uppercase tracking-[0.25em] text-[var(--primary)] mb-4">
              What Users Say
            </div>
            <h2 className="text-3xl md:text-4xl font-bold tracking-tight">
              Real results from real professionals.
            </h2>
          </div>

          <div className="grid md:grid-cols-3 gap-6">
            {testimonials.map((t, i) => (
              <div
                key={t.name}
                className="glass-card testimonial-accent rounded-2xl p-8 animate-reveal-up"
                style={{ animationDelay: `${i * 150}ms` }}
              >
                {/* Stars */}
                <div className="flex gap-0.5 mb-4">
                  {[...Array(5)].map((_, j) => (
                    <Star
                      key={j}
                      className="w-3.5 h-3.5 fill-[#f59e0b] text-[#f59e0b]"
                    />
                  ))}
                </div>
                <p className="text-sm leading-relaxed text-[var(--foreground)] mb-6">
                  &ldquo;{t.quote}&rdquo;
                </p>
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-[var(--primary)]/10 flex items-center justify-center text-xs font-bold text-[var(--primary)] readout">
                    {t.avatar}
                  </div>
                  <div>
                    <div className="text-sm font-medium">{t.name}</div>
                    <div className="text-xs text-[var(--muted-foreground)]">{t.role}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ═══ FAQ ═══ */}
      <section id="faq" className="py-24 md:py-32">
        <div className="max-w-3xl mx-auto px-6">
          <div className="text-center mb-12 animate-reveal-up">
            <div className="text-xs readout uppercase tracking-[0.25em] text-[var(--primary)] mb-4">
              FAQ
            </div>
            <h2 className="text-3xl md:text-4xl font-bold tracking-tight">
              Common questions
            </h2>
          </div>
          <div className="space-y-4 animate-reveal-up" style={{ animationDelay: "150ms" }}>
            {[
              {
                q: "What is an AI Effectiveness Score (AES)?",
                a: "The AI Effectiveness Score is a composite metric from 0-100 that measures how effectively you interact with AI tools across 6 research-backed dimensions: Specificity, Context Engineering, Task Decomposition, Iteration Quality, Token Efficiency, and Output Specification.",
              },
              {
                q: "Is my prompt data private?",
                a: "Yes. Measurably uses a privacy-first architecture where all prompt scoring happens entirely on your device via the Chrome extension. Raw prompts never leave your machine. Only numeric scores and anonymized metadata are synced to the cloud.",
              },
              {
                q: "Which AI tools does Measurably support?",
                a: "Measurably tracks interactions with ChatGPT, Claude, Gemini, Grok, DeepSeek, and Perplexity through a Chrome extension that scores prompts in real-time.",
              },
              {
                q: "How does Measurably differ from other AI productivity tools?",
                a: "Measurably is the only tool that quantifies your AI interaction quality with a standardized score. While other tools track usage volume or cost, Measurably measures effectiveness across 6 skill dimensions and provides personalized coaching to improve.",
              },
              {
                q: "Is Measurably free?",
                a: "Yes — the free tier includes real-time scoring, dimension breakdown, 7-day history, and the Chrome extension. Pro and Team plans unlock advanced analytics, unlimited history, coaching tips, data export, and team dashboards.",
              },
            ].map((item, i) => (
              <details
                key={i}
                className="glass-card rounded-xl group overflow-hidden"
              >
                <summary className="flex items-center justify-between p-5 cursor-pointer list-none select-none text-sm font-medium text-[var(--foreground)]">
                  {item.q}
                  <ChevronRight className="h-4 w-4 text-[var(--muted-foreground)] transition-transform duration-200 group-open:rotate-90 shrink-0 ml-4" />
                </summary>
                <div className="px-5 pb-5 pt-0">
                  <p className="text-sm text-[var(--muted-foreground)] leading-relaxed border-t border-[var(--border)]/40 pt-4">
                    {item.a}
                  </p>
                </div>
              </details>
            ))}
          </div>
          <div className="text-center mt-8">
            <Link href="/methodology" className="text-sm text-[var(--primary)] hover:underline">
              Learn more about our scoring methodology &rarr;
            </Link>
          </div>
        </div>
      </section>

      {/* ═══ PRICING ═══ */}
      <section id="pricing" className="py-24 md:py-32 bg-[var(--card)]/40">
        <div className="max-w-7xl mx-auto px-6">
          <div className="text-center max-w-2xl mx-auto mb-16 animate-reveal-up">
            <div className="text-xs readout uppercase tracking-[0.25em] text-[var(--primary)] mb-4">
              Pricing
            </div>
            <h2 className="text-3xl md:text-4xl font-bold tracking-tight mb-4">
              Start free. Scale when you&apos;re ready.
            </h2>
            <p className="text-[var(--muted-foreground)]">
              No credit card required. Start tracking your AI effectiveness today.
            </p>
          </div>

          <PricingSection />
        </div>
      </section>

      {/* ═══ FINAL CTA ═══ */}
      <section className="relative py-24 md:py-32 overflow-hidden">
        {/* Background effect */}
        <div className="absolute inset-0 hero-atmos" aria-hidden="true" />
        <div className="absolute inset-0 grid-pattern" aria-hidden="true" />

        <div className="relative z-10 max-w-3xl mx-auto px-6 text-center animate-reveal-up">
          <div className="frosted-pill inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs tracking-wide text-[var(--muted-foreground)] mb-6">
            <Zap className="w-3 h-3 text-[#f59e0b]" />
            Free to start — no credit card required
          </div>
          <h2 className="text-3xl md:text-5xl font-bold tracking-tight mb-6">
            Stop guessing.{" "}
            <span className="text-gradient">Start measuring.</span>
          </h2>
          <p className="text-lg text-[var(--muted-foreground)] mb-8 max-w-xl mx-auto">
            Join thousands of professionals who are getting measurably better at AI —
            one prompt at a time.
          </p>
          <div className="flex flex-wrap justify-center gap-4">
            <Link
              href="/auth"
              className="inline-flex items-center gap-2 px-8 py-3.5 rounded-xl bg-[var(--primary)] text-white font-medium text-lg hover:brightness-110 transition-all animate-pulse-glow"
            >
              Get Started Free
              <ArrowRight className="w-5 h-5" />
            </Link>
            <Link
              href="/demo"
              className="inline-flex items-center gap-2 px-8 py-3.5 rounded-xl border border-white/10 text-[var(--foreground)] hover:border-white/20 transition-all text-lg"
            >
              Explore Demo
            </Link>
          </div>
        </div>
      </section>

      {/* ═══ FOOTER ═══ */}
      <footer className="border-t border-white/[0.04] py-12">
        <div className="max-w-7xl mx-auto px-6">
          <div className="flex flex-col md:flex-row items-center justify-between gap-6">
            <div className="flex items-center gap-2.5">
              <svg width="24" height="24" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect width="32" height="32" rx="8" fill="url(#mg-footer)"/>
                <path d="M8 22V14l4-4 4 6 4-8 4 6v8" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
                <circle cx="12" cy="10" r="1.5" fill="rgba(255,255,255,0.6)"/>
                <circle cx="20" cy="8" r="1.5" fill="rgba(255,255,255,0.6)"/>
                <defs><linearGradient id="mg-footer" x1="0" y1="0" x2="32" y2="32"><stop stopColor="#0d9488"/><stop offset="1" stopColor="#06b6d4"/></linearGradient></defs>
              </svg>
              <span className="text-sm font-semibold">
                Measurably
              </span>
            </div>
            <div className="flex items-center gap-6 text-xs text-[var(--muted-foreground)]">
              <a href="/privacy" className="hover:text-[var(--foreground)] transition-colors">
                Privacy
              </a>
              <a href="/terms" className="hover:text-[var(--foreground)] transition-colors">
                Terms
              </a>
              <a href="/methodology" className="hover:text-[var(--foreground)] transition-colors">
                Methodology
              </a>
              <a href="https://github.com/Ashlar-inc/prompt-trackr" target="_blank" rel="noopener noreferrer" className="hover:text-[var(--foreground)] transition-colors">
                GitHub
              </a>
            </div>
            <div className="text-xs text-[var(--muted-foreground)]">
              &copy; 2026 Measurably. All rights reserved.
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
