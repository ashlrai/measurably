"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ArrowLeft,
  Check,
  Chrome,
  Download,
  Sparkles,
  Target,
  TrendingUp,
  Zap,
  Brain,
  BarChart3,
  Trophy,
  Calendar,
  Layers,
  ChevronRight,
  PartyPopper,
} from "lucide-react";

/* ────────────────────────────────────────────
   DATA
   ──────────────────────────────────────────── */

const STEP_COUNT = 4;

const dimensions = [
  { name: "Specificity", short: "SPEC", value: 82, color: "#0d9488" },
  { name: "Context", short: "CNTX", value: 68, color: "#14b8a6" },
  { name: "Decomposition", short: "DCMP", value: 75, color: "#99f6e4" },
  { name: "Iteration", short: "ITER", value: 59, color: "#5eead4" },
  { name: "Efficiency", short: "TOKN", value: 88, color: "#14b8a6" },
  { name: "Output Spec", short: "OUTP", value: 71, color: "#0d9488" },
];

const aiTools = [
  {
    id: "chatgpt",
    name: "ChatGPT",
    maker: "OpenAI",
    color: "#10b981",
    badgeClass: "tool-badge-chatgpt",
    icon: (
      <svg viewBox="0 0 24 24" className="w-6 h-6" fill="currentColor">
        <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.998 5.998 0 0 0-3.998 2.9 6.05 6.05 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071.005l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071-.006l4.83 2.788a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.658zM20.91 8.587l-.142-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.37 9.089V6.757a.072.072 0 0 1 .033-.062l4.83-2.787a4.495 4.495 0 0 1 6.677 4.679zM8.3 12.692l-2.02-1.164a.08.08 0 0 1-.038-.057V5.888a4.494 4.494 0 0 1 7.375-3.453l-.142.08L8.69 5.27a.79.79 0 0 0-.39.677zm1.095-2.365L12 8.652l2.605 1.504v3.009L12 14.667l-2.605-1.504z" />
      </svg>
    ),
  },
  {
    id: "claude",
    name: "Claude",
    maker: "Anthropic",
    color: "#f59e0b",
    badgeClass: "tool-badge-claude",
    icon: (
      <svg viewBox="0 0 24 24" className="w-6 h-6" fill="currentColor">
        <path d="M4.709 15.955l4.397-10.985c.335-.837 1.452-.837 1.787 0l4.398 10.985h-2.27L10.5 9.5l-2.52 6.455H4.709zm7.58-2.063l1.19 2.974h4.853c.93 0 1.384-1.108.726-1.77L14.29 10.33l-1.999 3.562z" />
      </svg>
    ),
  },
  {
    id: "gemini",
    name: "Gemini",
    maker: "Google",
    color: "#4285f4",
    badgeClass: "tool-badge-gemini",
    icon: (
      <svg viewBox="0 0 24 24" className="w-6 h-6" fill="currentColor">
        <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.94-.49-7-3.85-7-7.93s3.05-7.44 7-7.93v15.86zm2-15.86c1.03.13 2 .45 2.87.93H13v-.93zM13 7h5.24c.25.31.48.65.68 1H13V7zm0 3h6.74c.08.33.15.66.19 1H13v-1zm0 3h6.93c-.04.34-.11.67-.19 1H13v-1zm0 3h5.92c-.2.35-.43.69-.68 1H13v-1zm0 3h2.87c-.87.48-1.84.8-2.87.93V19z" />
      </svg>
    ),
  },
  {
    id: "grok",
    name: "Grok",
    maker: "xAI",
    color: "#1d9bf0",
    badgeClass: "tool-badge-grok",
    icon: (
      <svg viewBox="0 0 24 24" className="w-6 h-6" fill="currentColor">
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
      </svg>
    ),
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    maker: "DeepSeek AI",
    color: "#0066ff",
    badgeClass: "tool-badge-deepseek",
    icon: (
      <svg viewBox="0 0 24 24" className="w-6 h-6" fill="currentColor">
        <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" strokeWidth="1.5" stroke="currentColor" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    id: "perplexity",
    name: "Perplexity",
    maker: "Perplexity AI",
    color: "#20b2aa",
    badgeClass: "tool-badge-perplexity",
    icon: (
      <svg viewBox="0 0 24 24" className="w-6 h-6" fill="currentColor">
        <path d="M12 2L4 6v6l8 4 8-4V6l-8-4zm0 2.18L17.64 7 12 9.82 6.36 7 12 4.18zM5 8.18l6 3v5.64l-6-3V8.18zm8 8.64v-5.64l6-3v5.64l-6 3z" />
      </svg>
    ),
  },
];

const presetGoals = [
  {
    id: "improve-aes",
    icon: TrendingUp,
    title: "Improve AES by 10 points",
    desc: "Level up your overall AI effectiveness score",
    color: "#0d9488",
    timeframe: "This month",
  },
  {
    id: "daily-use",
    icon: Calendar,
    title: "Use AI every day",
    desc: "Build a daily habit of intentional AI usage",
    color: "#10b981",
    timeframe: "7-day streak",
  },
  {
    id: "try-tools",
    icon: Layers,
    title: "Try 3 different tools",
    desc: "Explore and compare AI tools to find your best fit",
    color: "#14b8a6",
    timeframe: "This week",
  },
  {
    id: "specificity",
    icon: Target,
    title: "Master Specificity",
    desc: "Reach 85+ on the Specificity dimension",
    color: "#22d3ee",
    timeframe: "2 weeks",
  },
  {
    id: "efficiency",
    icon: Zap,
    title: "Token Efficiency Pro",
    desc: "Achieve 90+ on Token Efficiency consistently",
    color: "#f59e0b",
    timeframe: "This month",
  },
  {
    id: "first-session",
    icon: Brain,
    title: "Complete 10 sessions",
    desc: "Get enough data for meaningful trend analysis",
    color: "#f59e0b",
    timeframe: "First week",
  },
];

/* ────────────────────────────────────────────
   ANIMATED AES RING COMPONENT
   ──────────────────────────────────────────── */

function AnimatedAESRing({ animate }: { animate: boolean }) {
  const [displayScore, setDisplayScore] = useState(0);
  const targetScore = 74;

  useEffect(() => {
    if (!animate) return;
    let frame: number;
    const duration = 2000;
    const start = performance.now();

    function tick(now: number) {
      const elapsed = now - start;
      const progress = Math.min(elapsed / duration, 1);
      // Ease out cubic
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayScore(Math.round(eased * targetScore));
      if (progress < 1) frame = requestAnimationFrame(tick);
    }

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [animate]);

  const circumference = 2 * Math.PI * 85;
  const fillPercent = displayScore / 100;
  const dashoffset = circumference * (1 - fillPercent);

  return (
    <div className="relative w-52 h-52 mx-auto score-ring-glow">
      <svg viewBox="0 0 200 200" className="w-full h-full">
        {/* Track */}
        <circle
          cx="100"
          cy="100"
          r="85"
          fill="none"
          stroke="rgba(255,255,255,0.04)"
          strokeWidth="6"
        />
        {/* Score arc */}
        <circle
          cx="100"
          cy="100"
          r="85"
          fill="none"
          stroke="url(#onboardScoreGrad)"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={animate ? dashoffset : circumference}
          transform="rotate(-90 100 100)"
          style={{ transition: "stroke-dashoffset 0.05s linear" }}
        />
        {/* Inner ring */}
        <circle
          cx="100"
          cy="100"
          r="72"
          fill="none"
          stroke="rgba(255,255,255,0.02)"
          strokeWidth="1.5"
        />
        {/* Score text */}
        <text
          x="100"
          y="92"
          textAnchor="middle"
          fill="var(--foreground)"
          fontSize="44"
          fontWeight="700"
          fontFamily="var(--font-sans)"
        >
          {displayScore}
        </text>
        <text
          x="100"
          y="115"
          textAnchor="middle"
          fill="var(--muted-foreground)"
          fontSize="10"
          letterSpacing="0.2em"
          fontFamily="var(--font-mono)"
        >
          AES SCORE
        </text>
        <defs>
          <linearGradient id="onboardScoreGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#0d9488" />
            <stop offset="50%" stopColor="#22d3ee" />
            <stop offset="100%" stopColor="#10b981" />
          </linearGradient>
        </defs>
      </svg>

      {/* Orbiting dimension labels */}
      <div
        className="absolute inset-0 animate-ring-rotate"
        style={{ animationDuration: "40s" }}
      >
        {dimensions.map((d, i) => {
          const angle = (i * 60 - 90) * (Math.PI / 180);
          const radius = 55;
          const x = 50 + radius * Math.cos(angle);
          const y = 50 + radius * Math.sin(angle);
          return (
            <div
              key={d.short}
              className="absolute frosted-pill px-1.5 py-0.5 rounded text-[8px] readout whitespace-nowrap"
              style={{
                left: `${x}%`,
                top: `${y}%`,
                transform: "translate(-50%, -50%)",
                color: d.color,
              }}
            >
              {d.short} {animate ? d.value : "--"}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ────────────────────────────────────────────
   CELEBRATION PARTICLES
   ──────────────────────────────────────────── */

const CELEBRATION_PARTICLES = Array.from({ length: 24 }, (_, i) => {
  const angle = (i / 24) * 360;
  // Deterministic pseudo-random based on index
  const seed1 = ((i * 7 + 13) % 24) / 24;
  const seed2 = ((i * 11 + 5) % 24) / 24;
  const seed3 = ((i * 3 + 17) % 24) / 24;
  const distance = 60 + seed1 * 100;
  const size = 4 + seed2 * 6;
  const colors = ["#0d9488", "#14b8a6", "#22d3ee", "#10b981", "#f59e0b", "#06b6d4"];
  const color = colors[i % colors.length];
  const delay = seed3 * 0.5;
  return { angle, distance, size, color, delay };
});

function CelebrationParticles() {
  const particles = CELEBRATION_PARTICLES;

  return (
    <div className="absolute inset-0 pointer-events-none overflow-hidden">
      {particles.map((p, i) => (
        <div
          key={i}
          className="absolute left-1/2 top-1/2 rounded-full"
          style={{
            width: p.size,
            height: p.size,
            background: p.color,
            animation: `confetti-burst 1.5s cubic-bezier(0.25, 0.46, 0.45, 0.94) ${p.delay}s both`,
            // Using CSS custom properties for the transform
            ["--confetti-x" as string]: `${Math.cos((p.angle * Math.PI) / 180) * p.distance}px`,
            ["--confetti-y" as string]: `${Math.sin((p.angle * Math.PI) / 180) * p.distance}px`,
          }}
        />
      ))}
      <style jsx>{`
        @keyframes confetti-burst {
          0% {
            transform: translate(-50%, -50%) scale(0);
            opacity: 1;
          }
          60% {
            transform: translate(
                calc(-50% + var(--confetti-x)),
                calc(-50% + var(--confetti-y))
              )
              scale(1);
            opacity: 1;
          }
          100% {
            transform: translate(
                calc(-50% + var(--confetti-x) * 1.2),
                calc(-50% + var(--confetti-y) * 1.2 + 40px)
              )
              scale(0);
            opacity: 0;
          }
        }
      `}</style>
    </div>
  );
}

/* ────────────────────────────────────────────
   MEASURABLY LOGO
   ──────────────────────────────────────────── */

function MeasurablyLogo() {
  return (
    <svg
      width="36"
      height="36"
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect width="32" height="32" rx="8" fill="url(#mg-onboard)" />
      <path
        d="M8 22V14l4-4 4 6 4-8 4 6v8"
        stroke="white"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="10" r="1.5" fill="rgba(255,255,255,0.6)" />
      <circle cx="20" cy="8" r="1.5" fill="rgba(255,255,255,0.6)" />
      <defs>
        <linearGradient id="mg-onboard" x1="0" y1="0" x2="32" y2="32">
          <stop stopColor="#0d9488" />
          <stop offset="1" stopColor="#06b6d4" />
        </linearGradient>
      </defs>
    </svg>
  );
}

/* ────────────────────────────────────────────
   MAIN ONBOARDING COMPONENT
   ──────────────────────────────────────────── */

export default function OnboardingPage() {
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState<"forward" | "backward">("forward");
  const [connectedTools, setConnectedTools] = useState<Set<string>>(new Set());
  const [selectedGoals, setSelectedGoals] = useState<Set<string>>(new Set());
  const [animateRing, setAnimateRing] = useState(false);
  const [showCelebration, setShowCelebration] = useState(false);
  const [transitioning, setTransitioning] = useState(false);

  // Trigger ring animation when step 0 is active
  useEffect(() => {
    if (step === 0) {
      const timer = setTimeout(() => setAnimateRing(true), 400);
      return () => clearTimeout(timer);
    }
  }, [step]);

  // Trigger celebration on final step
  useEffect(() => {
    if (step === 3) {
      const timer = setTimeout(() => setShowCelebration(true), 300);
      return () => clearTimeout(timer);
    }
    return () => setShowCelebration(false);
  }, [step]);

  const goTo = useCallback(
    (nextStep: number) => {
      if (transitioning) return;
      setDirection(nextStep > step ? "forward" : "backward");
      setTransitioning(true);
      // Brief delay for exit animation
      setTimeout(() => {
        setStep(nextStep);
        setTransitioning(false);
      }, 150);
    },
    [step, transitioning]
  );

  function toggleTool(id: string) {
    setConnectedTools((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleGoal(id: string) {
    setSelectedGoals((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const canProceed =
    step === 0 ||
    step === 1 || // tools are optional
    step === 2 || // goals are optional
    step === 3;

  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)] relative overflow-hidden">
      {/* Background atmosphere */}
      <div className="absolute inset-0 hero-atmos" />
      <div className="absolute inset-0 grid-pattern opacity-30" />

      {/* Floating particles */}
      <div
        className="absolute inset-0 overflow-hidden pointer-events-none"
        aria-hidden="true"
      >
        <div className="absolute top-1/4 left-[15%] w-1.5 h-1.5 rounded-full bg-[#0d9488]/30 animate-particle-1" />
        <div className="absolute top-1/3 right-[20%] w-1 h-1 rounded-full bg-[#22d3ee]/20 animate-particle-2" />
        <div className="absolute top-2/3 left-[60%] w-1.5 h-1.5 rounded-full bg-[#10b981]/20 animate-particle-3" />
        <div
          className="absolute top-[45%] left-[80%] w-1 h-1 rounded-full bg-[#14b8a6]/30 animate-particle-1"
          style={{ animationDelay: "4s" }}
        />
      </div>

      {/* Top bar with logo and progress */}
      <div className="relative z-20 flex items-center justify-between px-6 py-5 max-w-4xl mx-auto">
        <Link href="/" className="flex items-center gap-2.5">
          <MeasurablyLogo />
          <span className="text-lg font-semibold tracking-tight">
            Measurably
          </span>
        </Link>

        {/* Step indicator */}
        <div className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
          <span className="readout">
            {step + 1}/{STEP_COUNT}
          </span>
        </div>
      </div>

      {/* Progress bar */}
      <div className="relative z-20 max-w-4xl mx-auto px-6">
        <div className="h-1 rounded-full bg-white/[0.04] overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-700 ease-out"
            style={{
              width: `${((step + 1) / STEP_COUNT) * 100}%`,
              background:
                "linear-gradient(90deg, #0d9488, #22d3ee, #10b981)",
            }}
          />
        </div>
      </div>

      {/* Step content */}
      <div className="relative z-10 max-w-4xl mx-auto px-6 py-12">
        <div
          className={`transition-all duration-300 ${
            transitioning
              ? direction === "forward"
                ? "opacity-0 translate-x-8"
                : "opacity-0 -translate-x-8"
              : "opacity-100 translate-x-0"
          }`}
        >
          {/* ═══ STEP 1: WELCOME ═══ */}
          {step === 0 && (
            <div className="animate-fade-in">
              <div className="text-center mb-10">
                <div className="frosted-pill inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs tracking-wide text-[var(--muted-foreground)] mb-6">
                  <Sparkles className="w-3 h-3 text-[var(--primary)]" />
                  Welcome aboard
                </div>
                <h1 className="text-4xl sm:text-5xl font-bold tracking-tight mb-4">
                  Welcome to{" "}
                  <span className="text-gradient">Measurably</span>
                </h1>
                <p className="text-lg text-[var(--muted-foreground)] max-w-xl mx-auto leading-relaxed">
                  Your personal AI effectiveness tracker. Every prompt scored,
                  every improvement measured, every milestone celebrated.
                </p>
              </div>

              {/* AES Ring Demo */}
              <div className="mb-10">
                <AnimatedAESRing animate={animateRing} />
              </div>

              {/* Value props */}
              <div className="grid sm:grid-cols-3 gap-4 max-w-2xl mx-auto mb-10">
                {[
                  {
                    icon: BarChart3,
                    title: "Score Every Prompt",
                    desc: "6 research-backed dimensions analyzed in real time",
                  },
                  {
                    icon: TrendingUp,
                    title: "Track Progress",
                    desc: "Watch your AES climb with daily, weekly, and monthly trends",
                  },
                  {
                    icon: Brain,
                    title: "Get Smarter",
                    desc: "Personalized coaching tips after every interaction",
                  },
                ].map((v, i) => (
                  <div
                    key={v.title}
                    className="glass-card rounded-xl p-5 text-center animate-reveal-up"
                    style={{ animationDelay: `${600 + i * 150}ms` }}
                  >
                    <div className="w-10 h-10 rounded-lg bg-[var(--primary)]/10 flex items-center justify-center mx-auto mb-3">
                      <v.icon className="w-5 h-5 text-[var(--primary)]" />
                    </div>
                    <h3 className="text-sm font-semibold mb-1">{v.title}</h3>
                    <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">
                      {v.desc}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ═══ STEP 2: CONNECT TOOLS ═══ */}
          {step === 1 && (
            <div className="animate-fade-in">
              <div className="text-center mb-10">
                <div className="frosted-pill inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs tracking-wide text-[var(--muted-foreground)] mb-6">
                  <Layers className="w-3 h-3 text-[var(--primary)]" />
                  Step 2 of 4
                </div>
                <h1 className="text-3xl sm:text-4xl font-bold tracking-tight mb-4">
                  Connect Your{" "}
                  <span className="text-gradient">AI Tools</span>
                </h1>
                <p className="text-[var(--muted-foreground)] max-w-lg mx-auto leading-relaxed">
                  Select the AI tools you use. Our Chrome extension tracks your
                  interactions privately, scoring each prompt on-device.
                </p>
              </div>

              {/* Tool cards grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-w-2xl mx-auto mb-8">
                {aiTools.map((tool, i) => {
                  const connected = connectedTools.has(tool.id);
                  return (
                    <button
                      key={tool.id}
                      onClick={() => toggleTool(tool.id)}
                      className={`group relative gradient-border-card rounded-xl p-5 text-left transition-all duration-300 animate-reveal-up ${
                        connected
                          ? "ring-2 ring-[var(--primary)]/60 bg-[var(--primary)]/[0.06]"
                          : "hover:bg-white/[0.02]"
                      }`}
                      style={{ animationDelay: `${i * 80}ms` }}
                    >
                      {/* Check badge */}
                      {connected && (
                        <div className="absolute top-3 right-3 w-5 h-5 rounded-full bg-[var(--primary)] flex items-center justify-center animate-scale-in">
                          <Check className="w-3 h-3 text-white" />
                        </div>
                      )}

                      <div
                        className="w-10 h-10 rounded-lg flex items-center justify-center mb-3 transition-transform duration-300 group-hover:scale-110"
                        style={{ background: `${tool.color}15`, color: tool.color }}
                      >
                        {tool.icon}
                      </div>
                      <div className="text-sm font-semibold mb-0.5">
                        {tool.name}
                      </div>
                      <div className="text-[11px] text-[var(--muted-foreground)]">
                        {tool.maker}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Extension CTA */}
              <div className="max-w-2xl mx-auto">
                <div className="gradient-border-card rounded-xl p-6 flex flex-col sm:flex-row items-center gap-4 animate-reveal-up delay-500">
                  <div className="w-12 h-12 rounded-xl bg-[var(--primary)]/10 flex items-center justify-center flex-shrink-0">
                    <Chrome className="w-6 h-6 text-[var(--primary)]" />
                  </div>
                  <div className="flex-1 text-center sm:text-left">
                    <h3 className="text-sm font-semibold mb-1">
                      Download the Chrome Extension
                    </h3>
                    <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">
                      Required to track your AI interactions. Works silently in
                      the background. Privacy-first: prompts never leave your
                      device.
                    </p>
                  </div>
                  <button className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[var(--primary)] text-white text-sm font-medium hover:brightness-110 transition-all animate-pulse-glow flex-shrink-0">
                    <Download className="w-4 h-4" />
                    Download Extension
                  </button>
                </div>
              </div>

              {connectedTools.size > 0 && (
                <p className="text-center text-xs text-[var(--muted-foreground)] mt-4 animate-fade-in">
                  {connectedTools.size} tool{connectedTools.size !== 1 ? "s" : ""}{" "}
                  selected — you can always add more later in Settings
                </p>
              )}
            </div>
          )}

          {/* ═══ STEP 3: SET GOALS ═══ */}
          {step === 2 && (
            <div className="animate-fade-in">
              <div className="text-center mb-10">
                <div className="frosted-pill inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs tracking-wide text-[var(--muted-foreground)] mb-6">
                  <Target className="w-3 h-3 text-[var(--primary)]" />
                  Step 3 of 4
                </div>
                <h1 className="text-3xl sm:text-4xl font-bold tracking-tight mb-4">
                  Set Your{" "}
                  <span className="text-gradient">Goals</span>
                </h1>
                <p className="text-[var(--muted-foreground)] max-w-lg mx-auto leading-relaxed">
                  Pick the goals that matter to you. We&apos;ll track your
                  progress and celebrate your wins along the way.
                </p>
              </div>

              {/* Goal cards */}
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 max-w-3xl mx-auto mb-8">
                {presetGoals.map((goal, i) => {
                  const selected = selectedGoals.has(goal.id);
                  const Icon = goal.icon;
                  return (
                    <button
                      key={goal.id}
                      onClick={() => toggleGoal(goal.id)}
                      className={`group relative text-left rounded-xl p-5 transition-all duration-300 animate-reveal-up ${
                        selected
                          ? "ring-2 ring-[var(--primary)]/60 bg-[var(--primary)]/[0.06]"
                          : "glass-card hover:bg-white/[0.03]"
                      }`}
                      style={{ animationDelay: `${i * 80}ms` }}
                    >
                      {/* Check badge */}
                      {selected && (
                        <div className="absolute top-3 right-3 w-5 h-5 rounded-full bg-[var(--primary)] flex items-center justify-center animate-scale-in">
                          <Check className="w-3 h-3 text-white" />
                        </div>
                      )}

                      <div
                        className="w-10 h-10 rounded-lg flex items-center justify-center mb-3 transition-transform duration-300 group-hover:scale-110"
                        style={{ background: `${goal.color}15` }}
                      >
                        <Icon
                          className="w-5 h-5"
                          style={{ color: goal.color }}
                        />
                      </div>
                      <h3 className="text-sm font-semibold mb-1">
                        {goal.title}
                      </h3>
                      <p className="text-xs text-[var(--muted-foreground)] leading-relaxed mb-3">
                        {goal.desc}
                      </p>
                      <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.04] text-[10px] readout text-[var(--muted-foreground)]">
                        <Trophy className="w-2.5 h-2.5" />
                        {goal.timeframe}
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedGoals.size > 0 && (
                <p className="text-center text-xs text-[var(--muted-foreground)] animate-fade-in">
                  {selectedGoals.size} goal{selectedGoals.size !== 1 ? "s" : ""}{" "}
                  selected — you can adjust these anytime
                </p>
              )}
            </div>
          )}

          {/* ═══ STEP 4: ALL SET ═══ */}
          {step === 3 && (
            <div className="animate-fade-in">
              <div className="text-center mb-10 relative">
                {showCelebration && <CelebrationParticles />}

                <div className="relative z-10">
                  <div className="w-20 h-20 rounded-full bg-[var(--primary)]/10 flex items-center justify-center mx-auto mb-6 animate-scale-in">
                    <PartyPopper className="w-10 h-10 text-[var(--primary)]" />
                  </div>

                  <h1 className="text-4xl sm:text-5xl font-bold tracking-tight mb-4">
                    You&apos;re{" "}
                    <span className="text-gradient">All Set!</span>
                  </h1>
                  <p className="text-lg text-[var(--muted-foreground)] max-w-lg mx-auto leading-relaxed">
                    Your AI effectiveness journey starts now. Every prompt is an
                    opportunity to improve.
                  </p>
                </div>
              </div>

              {/* Profile summary card */}
              <div className="max-w-md mx-auto mb-10">
                <div className="gradient-border-card rounded-2xl p-8 animate-reveal-up delay-300">
                  {/* Mini score ring */}
                  <div className="flex items-center justify-center mb-6">
                    <div className="relative w-24 h-24">
                      <svg viewBox="0 0 200 200" className="w-full h-full">
                        <circle
                          cx="100"
                          cy="100"
                          r="85"
                          fill="none"
                          stroke="rgba(255,255,255,0.04)"
                          strokeWidth="8"
                        />
                        <circle
                          cx="100"
                          cy="100"
                          r="85"
                          fill="none"
                          stroke="url(#profileScoreGrad)"
                          strokeWidth="8"
                          strokeLinecap="round"
                          strokeDasharray={2 * Math.PI * 85}
                          strokeDashoffset={2 * Math.PI * 85 * 0.5}
                          transform="rotate(-90 100 100)"
                          className="animate-score-fill"
                        />
                        <text
                          x="100"
                          y="105"
                          textAnchor="middle"
                          fill="var(--foreground)"
                          fontSize="48"
                          fontWeight="700"
                        >
                          --
                        </text>
                        <defs>
                          <linearGradient
                            id="profileScoreGrad"
                            x1="0"
                            y1="0"
                            x2="1"
                            y2="1"
                          >
                            <stop offset="0%" stopColor="#0d9488" />
                            <stop offset="100%" stopColor="#10b981" />
                          </linearGradient>
                        </defs>
                      </svg>
                    </div>
                  </div>

                  <div className="text-center mb-6">
                    <div className="text-xs readout uppercase tracking-[0.2em] text-[var(--muted-foreground)] mb-1">
                      Your Profile
                    </div>
                    <div className="text-sm text-[var(--foreground)]">
                      Ready to start tracking
                    </div>
                  </div>

                  {/* Summary stats */}
                  <div className="space-y-3">
                    {connectedTools.size > 0 && (
                      <div className="flex items-center justify-between py-2 border-b border-white/[0.04]">
                        <span className="text-xs text-[var(--muted-foreground)]">
                          Connected Tools
                        </span>
                        <div className="flex items-center gap-1.5">
                          {Array.from(connectedTools).map((id) => {
                            const tool = aiTools.find((t) => t.id === id);
                            return tool ? (
                              <span
                                key={id}
                                className={`${tool.badgeClass} text-[10px] px-2 py-0.5 rounded-full font-medium readout`}
                              >
                                {tool.name}
                              </span>
                            ) : null;
                          })}
                        </div>
                      </div>
                    )}

                    {selectedGoals.size > 0 && (
                      <div className="flex items-center justify-between py-2 border-b border-white/[0.04]">
                        <span className="text-xs text-[var(--muted-foreground)]">
                          Active Goals
                        </span>
                        <span className="text-sm font-semibold text-[var(--primary)] readout">
                          {selectedGoals.size}
                        </span>
                      </div>
                    )}

                    <div className="flex items-center justify-between py-2">
                      <span className="text-xs text-[var(--muted-foreground)]">
                        Plan
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#10b981]">
                        <Sparkles className="w-3 h-3" />
                        Free
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Quick tips */}
              <div className="max-w-md mx-auto mb-8">
                <div className="text-xs readout uppercase tracking-[0.2em] text-[var(--muted-foreground)] text-center mb-4">
                  Quick Tips to Get Started
                </div>
                <div className="space-y-2">
                  {[
                    "Open ChatGPT, Claude, or any supported tool and start prompting",
                    "Check your dashboard after a few sessions to see your first AES score",
                    "Review your dimension breakdown to find areas for improvement",
                  ].map((tip, i) => (
                    <div
                      key={i}
                      className="flex items-start gap-3 glass-card rounded-lg px-4 py-3 animate-reveal-up"
                      style={{ animationDelay: `${600 + i * 100}ms` }}
                    >
                      <div className="w-5 h-5 rounded-full bg-[var(--primary)]/10 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <span className="text-[10px] font-bold text-[var(--primary)] readout">
                          {i + 1}
                        </span>
                      </div>
                      <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                        {tip}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Navigation buttons */}
        <div className="flex items-center justify-between mt-12 max-w-2xl mx-auto">
          {step > 0 ? (
            <button
              onClick={() => goTo(step - 1)}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-white/10 text-sm text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:border-white/20 transition-all"
            >
              <ArrowLeft className="w-4 h-4" />
              Back
            </button>
          ) : (
            <div />
          )}

          {step < STEP_COUNT - 1 ? (
            <button
              onClick={() => goTo(step + 1)}
              disabled={!canProceed}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-[var(--primary)] text-white text-sm font-medium hover:brightness-110 transition-all disabled:opacity-40 disabled:cursor-not-allowed animate-pulse-glow"
            >
              Continue
              <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 px-8 py-3 rounded-xl bg-gradient-to-r from-[#0d9488] to-[#06b6d4] text-white font-medium hover:shadow-lg hover:shadow-teal-500/25 hover:brightness-110 transition-all animate-pulse-glow"
            >
              Go to Dashboard
              <ChevronRight className="w-4 h-4" />
            </Link>
          )}
        </div>

        {/* Skip link */}
        {step < STEP_COUNT - 1 && (
          <div className="text-center mt-4">
            <button
              onClick={() => goTo(STEP_COUNT - 1)}
              className="text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
            >
              Skip to dashboard
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
