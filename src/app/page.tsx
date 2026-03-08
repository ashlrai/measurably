import {
  Shield,
  Zap,
  TrendingUp,
  BarChart3,
  Brain,
  Target,
  ArrowRight,
  Check,
  Chrome,
  Eye,
  Lock,
  Sparkles,
  LineChart,
  FileText,
  ChevronRight,
  Star,
  Users,
} from "lucide-react";

/* ---------- data ---------- */

const dimensions = [
  { name: "Specificity", angle: 0, value: 0.88, color: "#6366f1" },
  { name: "Context Engineering", angle: 60, value: 0.72, color: "#818cf8" },
  { name: "Task Decomposition", angle: 120, value: 0.81, color: "#a5b4fc" },
  { name: "Iteration Quality", angle: 180, value: 0.65, color: "#c7d2fe" },
  { name: "Token Efficiency", angle: 240, value: 0.9, color: "#818cf8" },
  { name: "Output Specification", angle: 300, value: 0.77, color: "#6366f1" },
];

const socialProof = [
  "Google",
  "Meta",
  "Stripe",
  "Vercel",
  "Linear",
  "Notion",
  "Figma",
  "Shopify",
];

const painPoints = [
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
    desc: "Every other professional skill has coaching & metrics. Prompting? You're flying blind -- repeating the same mistakes.",
  },
];

const steps = [
  {
    num: "01",
    title: "Install the extension",
    desc: "One click in the Chrome Web Store. Works with ChatGPT and Claude -- your workflow stays exactly the same.",
    icon: Chrome,
  },
  {
    num: "02",
    title: "Prompt as usual",
    desc: "PromptTrackr silently analyzes your prompts on-device. Nothing is sent to our servers. Ever.",
    icon: Brain,
  },
  {
    num: "03",
    title: "Watch your score climb",
    desc: "See your PES trend upward as you internalize better prompting patterns across all six dimensions.",
    icon: TrendingUp,
  },
];

const features = [
  {
    icon: Lock,
    title: "Privacy-first architecture",
    desc: "Prompts are scored locally. Your data never leaves your device -- zero cloud processing of prompt content.",
    accent: "from-indigo-500 to-purple-500",
    accentColor: "rgba(99, 102, 241, 0.15)",
  },
  {
    icon: Zap,
    title: "Real-time scoring",
    desc: "Get your Prompt Effectiveness Score instantly after every interaction. No waiting, no batch processing.",
    accent: "from-amber-500 to-orange-500",
    accentColor: "rgba(245, 158, 11, 0.15)",
  },
  {
    icon: LineChart,
    title: "Weekly insights",
    desc: "Personalized reports showing which dimensions improved, which regressed, and exactly what to focus on next.",
    accent: "from-emerald-500 to-teal-500",
    accentColor: "rgba(16, 185, 129, 0.15)",
  },
  {
    icon: Chrome,
    title: "Every AI tool you use",
    desc: "ChatGPT, Claude, Claude Code, Codex CLI, Copilot, Cursor -- browser, terminal, and IDE. One unified dashboard.",
    accent: "from-blue-500 to-cyan-500",
    accentColor: "rgba(59, 130, 246, 0.15)",
  },
  {
    icon: Target,
    title: "Streaks, levels & achievements",
    desc: "Stay motivated with daily streaks, an XP system (Novice to Prompt Legend), 20+ unlockable badges, and weekly challenges.",
    accent: "from-rose-500 to-pink-500",
    accentColor: "rgba(244, 63, 94, 0.15)",
  },
  {
    icon: FileText,
    title: "Performance reports",
    desc: "Generate polished AI fluency reports for performance reviews, job applications, or team benchmarking.",
    accent: "from-violet-500 to-fuchsia-500",
    accentColor: "rgba(139, 92, 246, 0.15)",
  },
];

const pricing = [
  {
    name: "Free",
    price: "$0",
    period: "forever",
    desc: "Get started and see your score.",
    features: [
      "Prompt Effectiveness Score",
      "Last-7-day trend",
      "Basic dimension breakdown",
      "ChatGPT + Claude support",
      "Streaks & achievements",
      "Claude Code CLI tracking",
    ],
    cta: "Get Started",
    highlighted: false,
  },
  {
    name: "Pro",
    price: "$12",
    period: "/mo",
    desc: "For individuals serious about AI fluency.",
    features: [
      "Everything in Free",
      "Full history & analytics",
      "AI-powered coaching tips",
      "Codex CLI + Copilot + Cursor",
      "Exportable PDF reports",
      "Weekly insight emails",
      "XP multipliers & challenges",
    ],
    cta: "Start Pro Trial",
    highlighted: true,
  },
  {
    name: "Team",
    price: "$20",
    period: "/user/mo",
    desc: "Benchmark and uplift your whole team.",
    features: [
      "Everything in Pro",
      "Team leaderboard",
      "Manager dashboard",
      "Anonymized benchmarks",
      "Slack integration",
      "Priority support",
    ],
    cta: "Start Team Trial",
    highlighted: false,
  },
  {
    name: "Enterprise",
    price: "$40",
    period: "/user/mo",
    desc: "For orgs building an AI-fluent workforce.",
    features: [
      "Everything in Team",
      "SSO / SAML",
      "Custom scoring rubrics",
      "API access",
      "Dedicated CSM",
      "SLA guarantee",
      "On-prem option",
    ],
    cta: "Contact Sales",
    highlighted: false,
  },
];

const testimonials = [
  {
    quote: "PromptTrackr helped me realize I was underselling context in every prompt. My PES jumped 15 points in two weeks.",
    name: "Sarah Chen",
    role: "Staff Engineer, Series B Startup",
    score: 91,
  },
  {
    quote: "I attached my AI fluency report to my promo packet. My manager said it was the most concrete AI evidence she'd seen.",
    name: "Marcus Rivera",
    role: "Senior PM, Fortune 500",
    score: 84,
  },
  {
    quote: "Our team's average PES went from 62 to 78 in a month. The competitive leaderboard is surprisingly motivating.",
    name: "Priya Sharma",
    role: "Engineering Manager",
    score: 87,
  },
];

const footerLinks = {
  Product: ["Features", "Pricing", "Chrome Extension", "Roadmap", "Changelog"],
  Company: ["About", "Blog", "Careers", "Press"],
  Resources: ["Documentation", "API Reference", "Privacy Policy", "Terms of Service"],
  Community: ["Twitter / X", "Discord", "GitHub", "Newsletter"],
};

/* ---------- helpers ---------- */

function radarPoints(dims: typeof dimensions, radius: number, cx: number, cy: number) {
  return dims
    .map((d) => {
      const a = ((d.angle - 90) * Math.PI) / 180;
      const r = radius * d.value;
      return `${cx + r * Math.cos(a)},${cy + r * Math.sin(a)}`;
    })
    .join(" ");
}

/* ---------- component ---------- */

export default function Home() {
  const radarCx = 150;
  const radarCy = 150;
  const radarR = 120;

  return (
    <div className="noise-overlay min-h-screen bg-background text-foreground">
      {/* ===== NAV ===== */}
      <nav className="fixed top-0 right-0 left-0 z-50 border-b border-border/40 bg-background/70 backdrop-blur-2xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <a href="#" className="flex items-center gap-2.5 text-lg font-bold tracking-tight">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-primary-dark text-primary-foreground shadow-md shadow-primary/20">
              <Sparkles className="h-4 w-4" />
            </div>
            PromptTrackr
          </a>
          <div className="hidden items-center gap-8 text-sm font-medium text-muted-foreground md:flex">
            <a href="#problem" className="transition-colors duration-200 hover:text-foreground">Problem</a>
            <a href="#how" className="transition-colors duration-200 hover:text-foreground">How It Works</a>
            <a href="#features" className="transition-colors duration-200 hover:text-foreground">Features</a>
            <a href="#pricing" className="transition-colors duration-200 hover:text-foreground">Pricing</a>
          </div>
          <a
            href="#cta"
            className="hidden items-center gap-1.5 rounded-full bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground shadow-lg shadow-primary/20 transition-all duration-200 hover:shadow-xl hover:shadow-primary/30 hover:brightness-110 sm:inline-flex"
          >
            Get Extension
            <ChevronRight className="h-3.5 w-3.5" />
          </a>
        </div>
      </nav>

      {/* ===== HERO ===== */}
      <section className="relative overflow-hidden pt-16">
        {/* Animated gradient background */}
        <div
          className="hero-gradient-bg animate-gradient pointer-events-none absolute inset-0"
          aria-hidden="true"
        />
        <div className="grid-pattern pointer-events-none absolute inset-0 opacity-60" aria-hidden="true" />

        {/* Floating particles */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          <div className="animate-particle-1 absolute top-1/4 left-[15%] h-2 w-2 rounded-full bg-primary/30 blur-[1px]" />
          <div className="animate-particle-2 absolute top-1/3 left-[75%] h-1.5 w-1.5 rounded-full bg-purple-400/25 blur-[1px]" />
          <div className="animate-particle-3 absolute top-1/2 left-[45%] h-2.5 w-2.5 rounded-full bg-accent/20 blur-[1px]" />
          <div className="animate-particle-1 absolute top-[60%] left-[85%] h-1.5 w-1.5 rounded-full bg-primary/20 blur-[1px]" style={{ animationDelay: "4s" }} />
          <div className="animate-particle-2 absolute top-[20%] left-[55%] h-2 w-2 rounded-full bg-violet-400/20 blur-[1px]" style={{ animationDelay: "7s" }} />
          <div className="animate-particle-3 absolute top-[70%] left-[25%] h-1.5 w-1.5 rounded-full bg-accent/15 blur-[1px]" style={{ animationDelay: "3s" }} />
        </div>

        <div className="relative mx-auto flex max-w-7xl flex-col items-center gap-16 px-4 pb-20 pt-20 sm:px-6 sm:pt-28 lg:flex-row lg:gap-24 lg:px-8 lg:pt-36 lg:pb-28">
          {/* left copy */}
          <div className="flex max-w-2xl flex-1 flex-col items-center text-center lg:items-start lg:text-left">
            <div className="mb-8 inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/5 px-4 py-1.5 text-xs font-semibold uppercase tracking-wider text-primary backdrop-blur-sm">
              <Sparkles className="h-3.5 w-3.5" /> Now in beta — Free to use
            </div>
            <h1 className="text-5xl font-extrabold leading-[1.05] tracking-tight sm:text-6xl lg:text-[4.5rem]">
              Know Your{" "}
              <span className="text-gradient">
                Prompt Score
              </span>
            </h1>
            <p className="mt-7 max-w-xl text-lg leading-relaxed text-secondary-foreground sm:text-xl">
              The first tool that measures how effectively you use AI. Track your
              Prompt Effectiveness Score across six dimensions, improve over
              time, and{" "}
              <span className="font-semibold text-foreground">prove your AI fluency with data</span>.
            </p>
            <div className="mt-10 flex flex-col gap-4 sm:flex-row">
              <a
                href="#cta"
                className="group inline-flex items-center justify-center gap-2 rounded-full bg-primary px-8 py-4 text-base font-semibold text-primary-foreground shadow-lg shadow-primary/25 transition-all duration-200 hover:shadow-xl hover:shadow-primary/35 hover:brightness-110"
              >
                <Chrome className="h-5 w-5" />
                Install Free Extension
                <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" />
              </a>
              <a
                href="#how"
                className="inline-flex items-center justify-center gap-2 rounded-full border border-border/60 bg-card/60 px-8 py-4 text-base font-semibold text-foreground backdrop-blur-sm transition-all duration-200 hover:border-primary/30 hover:bg-card"
              >
                See How It Works
              </a>
            </div>

            {/* Social proof row */}
            <div className="mt-12 flex items-center gap-3 text-xs text-muted-foreground">
              <div className="flex -space-x-2">
                {[...Array(4)].map((_, i) => (
                  <div
                    key={i}
                    className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-background bg-gradient-to-br from-primary/80 to-primary-light/80 text-[10px] font-bold text-primary-foreground"
                  >
                    {["S", "M", "A", "J"][i]}
                  </div>
                ))}
              </div>
              <div className="flex items-center gap-1">
                {[...Array(5)].map((_, i) => (
                  <Star key={i} className="h-3 w-3 fill-amber-400 text-amber-400" />
                ))}
              </div>
              <span>Loved by 2,400+ engineers</span>
            </div>
          </div>

          {/* right — PES score ring (larger) */}
          <div className="relative flex shrink-0 items-center justify-center">
            {/* Outer orbital ring */}
            <div className="animate-ring-rotate absolute h-[22rem] w-[22rem] rounded-full border border-primary/10 sm:h-[26rem] sm:w-[26rem]">
              <div className="absolute -top-1 left-1/2 h-2 w-2 -translate-x-1/2 rounded-full bg-primary/40" />
              <div className="absolute -bottom-1 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-accent/30" />
              <div className="absolute top-1/2 -left-1 h-1.5 w-1.5 -translate-y-1/2 rounded-full bg-purple-400/30" />
            </div>

            {/* outer glow */}
            <div className="absolute h-80 w-80 rounded-full bg-primary/10 blur-[80px] sm:h-96 sm:w-96" />
            <div className="absolute h-48 w-48 rounded-full bg-accent/5 blur-[60px]" />

            <div className="animate-pulse-glow relative flex h-72 w-72 flex-col items-center justify-center rounded-full border border-border/40 bg-card/70 shadow-2xl backdrop-blur-2xl sm:h-80 sm:w-80">
              {/* SVG ring */}
              <svg
                className="absolute inset-0 h-full w-full -rotate-90"
                viewBox="0 0 320 320"
              >
                {/* track */}
                <circle
                  cx="160"
                  cy="160"
                  r="148"
                  fill="none"
                  stroke="currentColor"
                  className="text-border/50"
                  strokeWidth="4"
                />
                {/* secondary track ring */}
                <circle
                  cx="160"
                  cy="160"
                  r="140"
                  fill="none"
                  stroke="currentColor"
                  className="text-border/20"
                  strokeWidth="1"
                />
                {/* filled arc — 78/100 = 78% of circumference */}
                <circle
                  cx="160"
                  cy="160"
                  r="148"
                  fill="none"
                  stroke="url(#score-gradient)"
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeDasharray="929.9"
                  strokeDashoffset="204.6"
                  className="animate-score-fill"
                />
                <defs>
                  <linearGradient id="score-gradient" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#6366f1" />
                    <stop offset="40%" stopColor="#818cf8" />
                    <stop offset="70%" stopColor="#a855f7" />
                    <stop offset="100%" stopColor="#10b981" />
                  </linearGradient>
                </defs>
              </svg>

              <span className="animate-score-count text-7xl font-extrabold tracking-tighter text-foreground sm:text-8xl">
                78
              </span>
              <span className="mt-1 text-sm font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                PES Score
              </span>
              <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-accent/10 px-2.5 py-0.5 text-xs font-semibold text-accent">
                <TrendingUp className="h-3 w-3" /> +4 this week
              </span>
            </div>

            {/* Dimension mini-badges floating around the ring */}
            <div className="absolute -top-2 right-8 animate-float rounded-lg border border-border/40 bg-card/80 px-2.5 py-1 text-[10px] font-semibold text-primary shadow-lg backdrop-blur-sm sm:right-12">
              Specificity: 88
            </div>
            <div className="absolute -bottom-1 left-4 animate-float rounded-lg border border-border/40 bg-card/80 px-2.5 py-1 text-[10px] font-semibold text-accent shadow-lg backdrop-blur-sm sm:left-8" style={{ animationDelay: "1s" }}>
              Efficiency: 90
            </div>
            <div className="absolute top-16 -right-4 animate-float rounded-lg border border-border/40 bg-card/80 px-2.5 py-1 text-[10px] font-semibold text-purple-400 shadow-lg backdrop-blur-sm sm:-right-2" style={{ animationDelay: "2s" }}>
              Decomposition: 81
            </div>
          </div>
        </div>

        {/* dimension pills row */}
        <div className="relative mx-auto mb-8 flex max-w-4xl flex-wrap justify-center gap-2 px-4">
          {dimensions.map((d) => (
            <span
              key={d.name}
              className="rounded-full border border-border/50 bg-card/50 px-3.5 py-1.5 text-xs font-medium text-muted-foreground backdrop-blur-sm transition-colors duration-200 hover:border-primary/30 hover:text-primary"
            >
              {d.name}
              <span className="ml-1.5 font-mono text-primary/70">{Math.round(d.value * 100)}</span>
            </span>
          ))}
        </div>
      </section>

      {/* ===== SOCIAL PROOF ===== */}
      <section className="relative border-t border-border/30">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-16 lg:px-8">
          <p className="mb-8 text-center text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">
            Trusted by engineers at
          </p>
          <div className="flex flex-wrap items-center justify-center gap-x-12 gap-y-4 sm:gap-x-16">
            {socialProof.map((company) => (
              <span
                key={company}
                className="text-base font-semibold tracking-wide text-muted-foreground/50 transition-colors duration-300 hover:text-muted-foreground sm:text-lg"
              >
                {company}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* ===== PROBLEM ===== */}
      <section id="problem" className="relative border-t border-border/30 bg-secondary/20">
        <div className="mx-auto max-w-7xl px-4 py-24 sm:px-6 sm:py-32 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold uppercase tracking-[0.2em] text-primary">
              The problem
            </p>
            <h2 className="mt-4 text-3xl font-bold tracking-tight sm:text-4xl lg:text-5xl">
              Companies evaluate AI fluency.
              <br className="hidden sm:block" />{" "}
              <span className="text-muted-foreground">
                You can&rsquo;t measure what you don&rsquo;t track.
              </span>
            </h2>
          </div>

          <div className="mx-auto mt-16 grid max-w-5xl gap-6 md:grid-cols-3 lg:gap-8">
            {painPoints.map((p, i) => (
              <div
                key={p.title}
                className="gradient-border-card glow-effect group rounded-2xl p-8 transition-all duration-300 hover:-translate-y-1.5"
              >
                <div className="mb-5 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary transition-all duration-300 group-hover:bg-primary group-hover:text-primary-foreground group-hover:shadow-lg group-hover:shadow-primary/20">
                  <p.icon className="h-6 w-6" />
                </div>
                <h3 className="text-lg font-bold">{p.title}</h3>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                  {p.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ===== HOW IT WORKS ===== */}
      <section id="how" className="relative overflow-hidden border-t border-border/30">
        {/* subtle gradient */}
        <div
          className="pointer-events-none absolute inset-0"
          aria-hidden="true"
          style={{
            background:
              "radial-gradient(ellipse 70% 50% at 50% 100%, rgba(99,102,241,0.06) 0%, transparent 70%)",
          }}
        />

        <div className="relative mx-auto max-w-7xl px-4 py-24 sm:px-6 sm:py-32 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold uppercase tracking-[0.2em] text-primary">
              How it works
            </p>
            <h2 className="mt-4 text-3xl font-bold tracking-tight sm:text-4xl lg:text-5xl">
              Three steps to{" "}
              <span className="text-gradient">measurable AI fluency</span>
            </h2>
          </div>

          {/* steps with connecting flow */}
          <div className="mx-auto mt-20 grid max-w-5xl gap-8 md:grid-cols-3 md:gap-0">
            {steps.map((s, i) => (
              <div key={s.num} className="relative flex flex-col items-center text-center md:px-6">
                {/* Connector arrow between steps (desktop only) */}
                {i < steps.length - 1 && (
                  <div className="absolute top-14 right-0 z-10 hidden translate-x-1/2 items-center md:flex">
                    <div className="h-px w-16 bg-gradient-to-r from-primary/40 to-primary/10 lg:w-24" />
                    <ChevronRight className="h-4 w-4 -ml-1 text-primary/40" />
                  </div>
                )}

                {/* Step icon container */}
                <div className="gradient-border-card relative mb-8 flex h-28 w-28 items-center justify-center rounded-2xl shadow-xl transition-all duration-300 hover:shadow-2xl hover:shadow-primary/10">
                  <s.icon className="h-12 w-12 text-primary" />
                  <span className="absolute -top-3 -right-3 flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-primary to-primary-dark text-xs font-bold text-primary-foreground shadow-lg shadow-primary/30">
                    {s.num}
                  </span>
                </div>

                {/* Mobile-only connector */}
                {i < steps.length - 1 && (
                  <div className="mb-4 flex flex-col items-center md:hidden">
                    <div className="h-8 w-px bg-gradient-to-b from-primary/30 to-transparent" />
                  </div>
                )}

                <h3 className="text-lg font-bold">{s.title}</h3>
                <p className="mt-3 max-w-xs text-sm leading-relaxed text-muted-foreground">
                  {s.desc}
                </p>
              </div>
            ))}
          </div>

          {/* radar / hex chart */}
          <div className="mx-auto mt-24 max-w-xl">
            <div className="gradient-border-card animate-float rounded-3xl p-8 shadow-2xl sm:p-10">
              <h3 className="mb-8 text-center text-xs font-bold uppercase tracking-[0.2em] text-muted-foreground">
                Your Six Scoring Dimensions
              </h3>
              <svg
                viewBox="0 0 300 300"
                className="mx-auto w-full max-w-xs"
                aria-label="Radar chart showing the six PES scoring dimensions"
              >
                {/* grid rings */}
                {[0.25, 0.5, 0.75, 1].map((scale) => (
                  <polygon
                    key={scale}
                    points={dimensions
                      .map((d) => {
                        const a = ((d.angle - 90) * Math.PI) / 180;
                        const r = radarR * scale;
                        return `${radarCx + r * Math.cos(a)},${radarCy + r * Math.sin(a)}`;
                      })
                      .join(" ")}
                    fill="none"
                    stroke="currentColor"
                    className="text-border/60"
                    strokeWidth="1"
                  />
                ))}
                {/* axis lines */}
                {dimensions.map((d) => {
                  const a = ((d.angle - 90) * Math.PI) / 180;
                  return (
                    <line
                      key={d.name}
                      x1={radarCx}
                      y1={radarCy}
                      x2={radarCx + radarR * Math.cos(a)}
                      y2={radarCy + radarR * Math.sin(a)}
                      stroke="currentColor"
                      className="text-border/40"
                      strokeWidth="1"
                    />
                  );
                })}
                {/* filled area */}
                <polygon
                  points={radarPoints(dimensions, radarR, radarCx, radarCy)}
                  fill="url(#radar-fill)"
                  stroke="url(#radar-stroke)"
                  strokeWidth="2"
                  className="animate-radar-pulse"
                />
                {/* dots */}
                {dimensions.map((d) => {
                  const a = ((d.angle - 90) * Math.PI) / 180;
                  const r = radarR * d.value;
                  return (
                    <circle
                      key={d.name}
                      cx={radarCx + r * Math.cos(a)}
                      cy={radarCy + r * Math.sin(a)}
                      r="5"
                      fill={d.color}
                      stroke="#fff"
                      strokeWidth="2"
                      className="drop-shadow-sm"
                    />
                  );
                })}
                {/* labels */}
                {dimensions.map((d) => {
                  const a = ((d.angle - 90) * Math.PI) / 180;
                  const lr = radarR + 28;
                  const x = radarCx + lr * Math.cos(a);
                  const y = radarCy + lr * Math.sin(a);
                  return (
                    <text
                      key={d.name}
                      x={x}
                      y={y}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      className="fill-muted-foreground text-[8px] font-medium"
                    >
                      {d.name.length > 14
                        ? d.name.split(" ").map((word, i, arr) => (
                            <tspan key={i} x={x} dy={i === 0 ? 0 : 10}>
                              {word}{i < arr.length - 1 ? "" : ""}
                            </tspan>
                          ))
                        : d.name}
                    </text>
                  );
                })}
                <defs>
                  <linearGradient id="radar-fill" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="rgba(99,102,241,0.25)" />
                    <stop offset="100%" stopColor="rgba(16,185,129,0.15)" />
                  </linearGradient>
                  <linearGradient id="radar-stroke" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#6366f1" />
                    <stop offset="100%" stopColor="#10b981" />
                  </linearGradient>
                </defs>
              </svg>

              {/* dimension values bar */}
              <div className="mt-8 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
                {dimensions.map((d) => (
                  <div key={d.name} className="group flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-foreground">{d.name}</span>
                    <span
                      className="shrink-0 rounded-full px-2.5 py-0.5 font-mono font-bold"
                      style={{
                        background: `${d.color}18`,
                        color: d.color,
                      }}
                    >
                      {Math.round(d.value * 100)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ===== FEATURES ===== */}
      <section id="features" className="relative border-t border-border/30 bg-secondary/20">
        <div className="mx-auto max-w-7xl px-4 py-24 sm:px-6 sm:py-32 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold uppercase tracking-[0.2em] text-primary">
              Features
            </p>
            <h2 className="mt-4 text-3xl font-bold tracking-tight sm:text-4xl lg:text-5xl">
              Everything you need to{" "}
              <span className="text-gradient">master AI prompting</span>
            </h2>
            <p className="mt-4 text-base text-muted-foreground sm:text-lg">
              From real-time scoring to exportable reports, PromptTrackr gives you the full stack for AI skill development.
            </p>
          </div>

          <div className="mx-auto mt-16 grid max-w-6xl gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {features.map((f) => (
              <div
                key={f.title}
                className="gradient-border-card glow-effect group relative overflow-hidden rounded-2xl p-8 transition-all duration-300 hover:-translate-y-1.5"
              >
                {/* Hover gradient overlay */}
                <div
                  className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-500 group-hover:opacity-100"
                  style={{
                    background: `radial-gradient(ellipse 80% 60% at 50% 0%, ${f.accentColor} 0%, transparent 70%)`,
                  }}
                />
                {/* top gradient bar */}
                <div
                  className={`absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r ${f.accent} opacity-0 transition-all duration-300 group-hover:h-1 group-hover:opacity-100`}
                />
                <div className="relative">
                  <div className={`mb-5 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br ${f.accent} text-white shadow-lg opacity-80 transition-all duration-300 group-hover:opacity-100 group-hover:scale-110`}>
                    <f.icon className="h-6 w-6" />
                  </div>
                  <h3 className="text-lg font-bold">{f.title}</h3>
                  <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                    {f.desc}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ===== TESTIMONIALS ===== */}
      <section className="relative border-t border-border/30">
        <div
          className="pointer-events-none absolute inset-0"
          aria-hidden="true"
          style={{
            background:
              "radial-gradient(ellipse 60% 40% at 30% 50%, rgba(99,102,241,0.05) 0%, transparent 60%)",
          }}
        />
        <div className="relative mx-auto max-w-7xl px-4 py-24 sm:px-6 sm:py-32 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold uppercase tracking-[0.2em] text-primary">
              What people are saying
            </p>
            <h2 className="mt-4 text-3xl font-bold tracking-tight sm:text-4xl">
              Engineers love their scores
            </h2>
          </div>

          <div className="mx-auto mt-16 grid max-w-6xl gap-6 md:grid-cols-3">
            {testimonials.map((t) => (
              <div
                key={t.name}
                className="gradient-border-card glow-effect group flex flex-col rounded-2xl p-8 transition-all duration-300 hover:-translate-y-1"
              >
                <div className="mb-4 flex items-center gap-1">
                  {[...Array(5)].map((_, i) => (
                    <Star key={i} className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                  ))}
                </div>
                <p className="flex-1 text-sm leading-relaxed text-foreground/80">
                  &ldquo;{t.quote}&rdquo;
                </p>
                <div className="mt-6 flex items-center justify-between border-t border-border/50 pt-5">
                  <div>
                    <p className="text-sm font-semibold">{t.name}</p>
                    <p className="text-xs text-muted-foreground">{t.role}</p>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-bold text-primary">
                    <span>PES {t.score}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ===== PRICING ===== */}
      <section id="pricing" className="relative border-t border-border/30 bg-secondary/20">
        <div
          className="pointer-events-none absolute inset-0"
          aria-hidden="true"
          style={{
            background:
              "radial-gradient(ellipse 60% 40% at 50% 0%, rgba(99,102,241,0.07) 0%, transparent 60%)",
          }}
        />
        <div className="relative mx-auto max-w-7xl px-4 py-24 sm:px-6 sm:py-32 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold uppercase tracking-[0.2em] text-primary">
              Pricing
            </p>
            <h2 className="mt-4 text-3xl font-bold tracking-tight sm:text-4xl lg:text-5xl">
              Start free.{" "}
              <span className="text-muted-foreground">Scale when you&rsquo;re ready.</span>
            </h2>
            <p className="mt-4 text-base text-muted-foreground">
              No credit card required. Upgrade or cancel anytime.
            </p>
          </div>

          <div className="mx-auto mt-16 grid max-w-6xl gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {pricing.map((p) => (
              <div
                key={p.name}
                className={`relative flex flex-col rounded-2xl border p-8 transition-all duration-300 hover:-translate-y-1.5 ${
                  p.highlighted
                    ? "pricing-highlight border-primary/40 bg-card shadow-2xl shadow-primary/10"
                    : "border-border/50 bg-card hover:shadow-xl hover:shadow-primary/5"
                }`}
              >
                {p.highlighted && (
                  <div className="absolute -top-3.5 left-1/2 -translate-x-1/2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-primary to-primary-dark px-4 py-1 text-xs font-bold text-primary-foreground shadow-lg shadow-primary/30">
                      <Sparkles className="h-3 w-3" />
                      Most Popular
                    </span>
                  </div>
                )}
                <h3 className="text-lg font-bold">{p.name}</h3>
                <div className="mt-5 flex items-baseline gap-1">
                  <span className={`text-4xl font-extrabold tracking-tight ${p.highlighted ? "text-gradient" : ""}`}>
                    {p.price}
                  </span>
                  <span className="text-sm text-muted-foreground">{p.period}</span>
                </div>
                <p className="mt-3 text-sm text-muted-foreground">{p.desc}</p>
                <ul className="mt-8 flex flex-1 flex-col gap-3">
                  {p.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2.5 text-sm">
                      <Check className={`mt-0.5 h-4 w-4 shrink-0 ${p.highlighted ? "text-primary" : "text-accent"}`} />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
                <a
                  href="#cta"
                  className={`mt-8 inline-flex items-center justify-center gap-1.5 rounded-full px-6 py-3.5 text-sm font-semibold transition-all duration-200 ${
                    p.highlighted
                      ? "bg-primary text-primary-foreground shadow-lg shadow-primary/25 hover:shadow-xl hover:shadow-primary/35 hover:brightness-110"
                      : "border border-border/60 bg-card text-foreground hover:border-primary/30 hover:bg-secondary"
                  }`}
                >
                  {p.cta}
                  <ArrowRight className="h-3.5 w-3.5" />
                </a>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ===== FINAL CTA ===== */}
      <section
        id="cta"
        className="relative overflow-hidden border-t border-border/30"
      >
        <div
          className="pointer-events-none absolute inset-0"
          aria-hidden="true"
          style={{
            background:
              "radial-gradient(ellipse 80% 70% at 50% 100%, rgba(99,102,241,0.15) 0%, transparent 60%), radial-gradient(ellipse 50% 50% at 80% 80%, rgba(16,185,129,0.08) 0%, transparent 60%), radial-gradient(ellipse 50% 50% at 20% 60%, rgba(168,85,247,0.06) 0%, transparent 60%)",
          }}
        />
        <div className="grid-pattern pointer-events-none absolute inset-0 opacity-40" aria-hidden="true" />

        <div className="relative mx-auto flex max-w-3xl flex-col items-center px-4 py-28 text-center sm:px-6 sm:py-36 lg:px-8">
          <div className="mb-8 inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-primary/20 to-accent/10 text-primary shadow-lg shadow-primary/10 backdrop-blur-sm">
            <Shield className="h-8 w-8" />
          </div>
          <h2 className="text-4xl font-extrabold tracking-tight sm:text-5xl lg:text-6xl">
            Ready to know your{" "}
            <br className="hidden sm:block" />
            <span className="text-gradient">
              Prompt Score
            </span>
            ?
          </h2>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground sm:text-xl">
            Join thousands of professionals who are turning AI usage into a
            measurable, improvable skill. Install in seconds.
          </p>
          <div className="mt-10 flex flex-col gap-4 sm:flex-row">
            <a
              href="#"
              className="group inline-flex items-center justify-center gap-2 rounded-full bg-primary px-10 py-4.5 text-base font-semibold text-primary-foreground shadow-xl shadow-primary/25 transition-all duration-200 hover:shadow-2xl hover:shadow-primary/35 hover:brightness-110"
            >
              <Chrome className="h-5 w-5" />
              Install Chrome Extension
              <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" />
            </a>
            <a
              href="#"
              className="inline-flex items-center justify-center gap-2 rounded-full border border-border/60 bg-card/60 px-10 py-4.5 text-base font-semibold text-foreground backdrop-blur-sm transition-all duration-200 hover:border-primary/30 hover:bg-card"
            >
              Talk to Sales
            </a>
          </div>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-4 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Check className="h-3.5 w-3.5 text-accent" />
              No credit card required
            </span>
            <span className="flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 text-accent" />
              Prompts never leave your device
            </span>
            <span className="flex items-center gap-1.5">
              <Check className="h-3.5 w-3.5 text-accent" />
              Uninstall anytime
            </span>
          </div>
        </div>
      </section>

      {/* ===== FOOTER ===== */}
      <footer className="border-t border-border/30 bg-secondary/10">
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
          <div className="grid gap-12 sm:grid-cols-2 lg:grid-cols-5">
            {/* brand */}
            <div className="lg:col-span-1">
              <a href="#" className="flex items-center gap-2.5 text-lg font-bold">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-primary-dark text-primary-foreground shadow-md shadow-primary/20">
                  <Sparkles className="h-4 w-4" />
                </div>
                PromptTrackr
              </a>
              <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
                Strava for AI usage. Measure, improve, and prove your prompting skills.
              </p>
              <div className="mt-5 flex items-center gap-1">
                {[...Array(5)].map((_, i) => (
                  <Star key={i} className="h-3 w-3 fill-amber-400 text-amber-400" />
                ))}
                <span className="ml-2 text-xs text-muted-foreground">4.9/5 from 400+ reviews</span>
              </div>
            </div>
            {/* link columns */}
            {Object.entries(footerLinks).map(([heading, links]) => (
              <div key={heading}>
                <h4 className="mb-4 text-xs font-bold uppercase tracking-[0.15em] text-muted-foreground">
                  {heading}
                </h4>
                <ul className="flex flex-col gap-2.5">
                  {links.map((link) => (
                    <li key={link}>
                      <a
                        href="#"
                        className="text-sm text-foreground/60 transition-colors duration-200 hover:text-foreground"
                      >
                        {link}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <div className="mt-12 flex flex-col items-center justify-between gap-4 border-t border-border/50 pt-8 sm:flex-row">
            <p className="text-xs text-muted-foreground">
              &copy; {new Date().getFullYear()} PromptTrackr. All rights reserved.
            </p>
            <div className="flex gap-6 text-xs text-muted-foreground">
              <a href="#" className="transition-colors duration-200 hover:text-foreground">Privacy</a>
              <a href="#" className="transition-colors duration-200 hover:text-foreground">Terms</a>
              <a href="#" className="transition-colors duration-200 hover:text-foreground">Cookies</a>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
