"use client";

import Link from "next/link";
import {
  ArrowUp,
  ArrowDown,
  Trophy,
  TrendingUp,
  Zap,
  Target,
  Crown,
  Users,
  Flame,
  ChevronRight,
  BarChart3,
  Star,
} from "lucide-react";

// ── Mock user scores (matches mock-data.ts patterns) ──────────────────────────
const userAES = 68;
const userPercentile = 85; // top 15%
const lastMonthPercentile = 75; // was top 25%

const communityBenchmarks = {
  avgAES: 52,
  top10: 78,
  top1: 92,
};

const dimensions = [
  { key: "specificity", label: "Specificity", userScore: 74, communityAvg: 55, top10: 82, icon: Target },
  { key: "context", label: "Context Engineering", userScore: 68, communityAvg: 48, top10: 76, icon: Zap },
  { key: "decomposition", label: "Task Decomposition", userScore: 55, communityAvg: 42, top10: 74, icon: BarChart3 },
  { key: "iteration", label: "Iteration Quality", userScore: 42, communityAvg: 45, top10: 72, icon: TrendingUp },
  { key: "efficiency", label: "Token Efficiency", userScore: 71, communityAvg: 58, top10: 84, icon: Flame },
  { key: "output", label: "Output Specification", userScore: 63, communityAvg: 50, top10: 78, icon: Star },
];

const toolMastery = [
  { key: "chatgpt", label: "ChatGPT", userAES: 62, communityAES: 54, percentile: 92, callout: "Power User" },
  { key: "claude", label: "Claude", userAES: 72, communityAES: 58, percentile: 88, callout: "Expert" },
  { key: "gemini", label: "Gemini", userAES: 58, communityAES: 49, percentile: 78, callout: "Advanced" },
  { key: "grok", label: "Grok", userAES: 54, communityAES: 46, percentile: 72, callout: "Rising" },
];

const toolBadgeClasses: Record<string, string> = {
  chatgpt: "tool-badge-chatgpt",
  claude: "tool-badge-claude",
  gemini: "tool-badge-gemini",
  grok: "tool-badge-grok",
};

// ── Helpers ───────────────────────────────────────────────────────────────────
function deltaLabel(user: number, avg: number) {
  const diff = user - avg;
  if (diff > 0) return { text: `+${diff} above avg`, positive: true };
  if (diff < 0) return { text: `${diff} below avg`, positive: false };
  return { text: "At average", positive: true };
}

function barWidth(score: number) {
  return `${Math.min(100, Math.max(4, score))}%`;
}

// ── Animated percentile ring (SVG) ───────────────────────────────────────────
function PercentileRing({ percentile }: { percentile: number }) {
  const radius = 88;
  const circumference = 2 * Math.PI * radius;
  const fillPercent = percentile / 100;
  const offset = circumference * (1 - fillPercent);

  return (
    <div className="relative w-52 h-52 mx-auto">
      {/* Outer decorative ring */}
      <div className="absolute inset-0 rounded-full animate-ring-rotate opacity-20">
        <svg viewBox="0 0 200 200" className="w-full h-full">
          <defs>
            <linearGradient id="ring-deco" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#6366f1" />
              <stop offset="50%" stopColor="#a855f7" />
              <stop offset="100%" stopColor="#10b981" />
            </linearGradient>
          </defs>
          <circle
            cx="100" cy="100" r="96"
            fill="none"
            stroke="url(#ring-deco)"
            strokeWidth="1"
            strokeDasharray="8 12"
          />
        </svg>
      </div>

      {/* Main ring */}
      <svg viewBox="0 0 200 200" className="w-full h-full -rotate-90 score-ring-glow">
        <defs>
          <linearGradient id="ring-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#6366f1" />
            <stop offset="100%" stopColor="#818cf8" />
          </linearGradient>
        </defs>
        {/* Track */}
        <circle
          cx="100" cy="100" r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.06)"
          strokeWidth="8"
        />
        {/* Fill */}
        <circle
          cx="100" cy="100" r={radius}
          fill="none"
          stroke="url(#ring-grad)"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className="animate-score-fill"
          style={{ transition: "stroke-dashoffset 2s cubic-bezier(0.16, 1, 0.3, 1)" }}
        />
      </svg>

      {/* Center content */}
      <div className="absolute inset-0 flex flex-col items-center justify-center animate-score-count">
        <span className="text-xs font-medium text-[var(--muted-foreground)] uppercase tracking-widest mb-1">
          Top
        </span>
        <span className="text-5xl font-bold text-gradient leading-none">
          {100 - percentile}%
        </span>
        <div className="mt-2 flex items-center gap-1 text-emerald-400 text-sm font-medium">
          <Crown className="h-3.5 w-3.5" />
          <span>of all users</span>
        </div>
      </div>
    </div>
  );
}

// ── Page Component ───────────────────────────────────────────────────────────
export default function ComparePage() {
  return (
    <div className="max-w-6xl mx-auto space-y-10 pb-24">
      {/* ═══ HERO: YOUR STANDING ═══ */}
      <section className="animate-fade-in">
        <div className="gradient-border-card glow-effect p-8 lg:p-10">
          <div className="flex flex-col lg:flex-row items-center gap-8 lg:gap-12">
            {/* Ring */}
            <PercentileRing percentile={userPercentile} />

            {/* Text */}
            <div className="flex-1 text-center lg:text-left space-y-4">
              <div className="inline-flex items-center gap-2 frosted-pill px-4 py-1.5 rounded-full text-xs font-medium text-[var(--primary-light)] mb-2">
                <Trophy className="h-3.5 w-3.5" />
                Community Benchmark
              </div>
              <h1 className="text-3xl lg:text-4xl font-bold text-[var(--foreground)]">
                You&apos;re better than{" "}
                <span className="text-gradient">{userPercentile}%</span> of
                Measurably users
              </h1>
              <p className="text-[var(--muted-foreground)] text-lg">
                Your AES of{" "}
                <span className="font-semibold text-[var(--foreground)]">{userAES}</span>{" "}
                puts you well above the community average of{" "}
                <span className="font-semibold text-[var(--foreground)]">{communityBenchmarks.avgAES}</span>.
              </p>

              {/* Trend callout */}
              <div className="flex items-center justify-center lg:justify-start gap-2 text-emerald-400 text-sm font-medium">
                <ArrowUp className="h-4 w-4" />
                <span>
                  Up from Top {100 - lastMonthPercentile}% last month
                </span>
              </div>

              {/* Mini benchmarks */}
              <div className="flex items-center justify-center lg:justify-start gap-6 pt-2">
                {[
                  { label: "Community Avg", value: communityBenchmarks.avgAES },
                  { label: "Top 10%", value: communityBenchmarks.top10 },
                  { label: "Top 1%", value: communityBenchmarks.top1 },
                ].map((b) => (
                  <div key={b.label} className="text-center">
                    <p className="text-2xl font-bold text-[var(--foreground)] readout">{b.value}</p>
                    <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider">{b.label}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ═══ DIMENSION COMPARISON GRID ═══ */}
      <section className="animate-fade-in delay-200">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-xl font-bold text-[var(--foreground)]">Dimension Breakdown</h2>
            <p className="text-sm text-[var(--muted-foreground)] mt-1">
              How you stack up across all six scoring dimensions
            </p>
          </div>
          <div className="hidden sm:flex items-center gap-4 text-xs text-[var(--muted-foreground)]">
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-1.5 rounded-full bg-indigo-500" /> You
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-1.5 rounded-full bg-slate-600" /> Community
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-emerald-400" /> Top 10%
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {dimensions.map((dim, i) => {
            const delta = deltaLabel(dim.userScore, dim.communityAvg);
            const Icon = dim.icon;
            return (
              <div
                key={dim.key}
                className={`glass-card glow-effect rounded-2xl p-5 animate-fade-in`}
                style={{ animationDelay: `${200 + i * 80}ms` }}
              >
                {/* Header */}
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-[var(--primary)]/10 flex items-center justify-center">
                      <Icon className="h-4 w-4 text-[var(--primary)]" />
                    </div>
                    <span className="text-sm font-semibold text-[var(--foreground)]">
                      {dim.label}
                    </span>
                  </div>
                  <span
                    className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                      delta.positive
                        ? "text-emerald-400 bg-emerald-400/10"
                        : "text-red-400 bg-red-400/10"
                    }`}
                  >
                    {delta.text}
                  </span>
                </div>

                {/* Score row */}
                <div className="flex items-end gap-4 mb-4">
                  <div>
                    <p className="text-3xl font-bold text-[var(--foreground)] readout leading-none">
                      {dim.userScore}
                    </p>
                    <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider mt-1">
                      Your Score
                    </p>
                  </div>
                  <div className="text-center">
                    <p className="text-lg font-semibold text-[var(--muted-foreground)] readout leading-none">
                      {dim.communityAvg}
                    </p>
                    <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider mt-1">
                      Avg
                    </p>
                  </div>
                  <div className="text-center">
                    <p className="text-lg font-semibold text-emerald-400 readout leading-none">
                      {dim.top10}
                    </p>
                    <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider mt-1">
                      Top 10%
                    </p>
                  </div>
                </div>

                {/* Visual bars */}
                <div className="space-y-2">
                  {/* User bar */}
                  <div className="relative h-2.5 bg-white/[0.04] rounded-full overflow-hidden">
                    <div
                      className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-indigo-600 to-indigo-400 animate-bar-grow"
                      style={{
                        width: barWidth(dim.userScore),
                        animationDelay: `${400 + i * 100}ms`,
                      }}
                    />
                    {/* Top 10% marker line */}
                    <div
                      className="absolute top-0 bottom-0 w-0.5 bg-emerald-400 z-10"
                      style={{ left: barWidth(dim.top10) }}
                    >
                      <div className="absolute -top-1 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    </div>
                  </div>
                  {/* Community bar */}
                  <div className="relative h-1.5 bg-white/[0.04] rounded-full overflow-hidden">
                    <div
                      className="absolute inset-y-0 left-0 rounded-full bg-slate-600 animate-bar-grow"
                      style={{
                        width: barWidth(dim.communityAvg),
                        animationDelay: `${500 + i * 100}ms`,
                      }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* ═══ TOOL MASTERY ═══ */}
      <section className="animate-fade-in delay-400">
        <div className="mb-6">
          <h2 className="text-xl font-bold text-[var(--foreground)]">Tool Mastery</h2>
          <p className="text-sm text-[var(--muted-foreground)] mt-1">
            Your effectiveness across AI tools compared to the community
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {toolMastery.map((tool, i) => {
            const diff = tool.userAES - tool.communityAES;
            return (
              <div
                key={tool.key}
                className="gradient-border-card glow-effect p-5 animate-fade-in"
                style={{ animationDelay: `${500 + i * 100}ms` }}
              >
                {/* Tool badge */}
                <div className="flex items-center justify-between mb-4">
                  <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${toolBadgeClasses[tool.key]}`}>
                    {tool.label}
                  </span>
                  <span className="text-xs text-[var(--muted-foreground)]">
                    Top {100 - tool.percentile}%
                  </span>
                </div>

                {/* Score comparison */}
                <div className="flex items-end gap-3 mb-3">
                  <div>
                    <p className="text-3xl font-bold text-[var(--foreground)] readout leading-none">
                      {tool.userAES}
                    </p>
                    <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider mt-1">
                      Your AES
                    </p>
                  </div>
                  <div className="pb-1">
                    <span className="text-sm text-[var(--muted-foreground)]">vs</span>
                  </div>
                  <div>
                    <p className="text-lg font-semibold text-[var(--muted-foreground)] readout leading-none">
                      {tool.communityAES}
                    </p>
                    <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider mt-1">
                      Avg
                    </p>
                  </div>
                </div>

                {/* Bar */}
                <div className="relative h-2 bg-white/[0.04] rounded-full overflow-hidden mb-3">
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-indigo-600 to-indigo-400 animate-bar-grow"
                    style={{
                      width: barWidth(tool.userAES),
                      animationDelay: `${600 + i * 100}ms`,
                    }}
                  />
                </div>

                {/* Callout */}
                <div className="flex items-center gap-1.5">
                  <Crown className="h-3.5 w-3.5 text-amber-400" />
                  <span className="text-xs font-medium text-[var(--foreground)]">
                    {tool.label} {tool.callout}
                  </span>
                  <span className="text-xs text-emerald-400 font-semibold ml-auto">
                    +{diff}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* ═══ IMPROVEMENT VELOCITY ═══ */}
      <section className="animate-fade-in delay-600">
        <div className="mb-6">
          <h2 className="text-xl font-bold text-[var(--foreground)]">Improvement Velocity</h2>
          <p className="text-sm text-[var(--muted-foreground)] mt-1">
            How fast you&apos;re improving compared to the community
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Your velocity */}
          <div className="gradient-border-card glow-effect p-6 animate-fade-in delay-700">
            <div className="flex items-center gap-3 mb-5">
              <div className="w-10 h-10 rounded-xl bg-indigo-500/10 flex items-center justify-center">
                <TrendingUp className="h-5 w-5 text-indigo-400" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[var(--foreground)]">Your Growth</p>
                <p className="text-xs text-[var(--muted-foreground)]">This month</p>
              </div>
            </div>

            <div className="flex items-end gap-2 mb-2">
              <span className="text-5xl font-bold text-gradient readout leading-none">+18%</span>
              <span className="text-sm text-[var(--muted-foreground)] pb-1">AES improvement</span>
            </div>

            {/* Progress bar */}
            <div className="relative h-3 bg-white/[0.04] rounded-full overflow-hidden mt-4">
              <div
                className="absolute inset-y-0 left-0 rounded-full animate-bar-grow delay-800"
                style={{
                  width: "72%",
                  background: "linear-gradient(90deg, #6366f1, #818cf8, #a855f7)",
                }}
              />
            </div>
            <div className="flex justify-between text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider mt-2">
              <span>Start: AES 56</span>
              <span>Now: AES 68</span>
              <span>Goal: AES 78</span>
            </div>
          </div>

          {/* Community comparison */}
          <div className="glass-card glow-effect rounded-2xl p-6 animate-fade-in delay-800">
            <div className="flex items-center gap-3 mb-5">
              <div className="w-10 h-10 rounded-xl bg-slate-500/10 flex items-center justify-center">
                <Users className="h-5 w-5 text-slate-400" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[var(--foreground)]">Community Average</p>
                <p className="text-xs text-[var(--muted-foreground)]">This month</p>
              </div>
            </div>

            <div className="flex items-end gap-2 mb-2">
              <span className="text-5xl font-bold text-[var(--muted-foreground)] readout leading-none">+6%</span>
              <span className="text-sm text-[var(--muted-foreground)] pb-1">AES improvement</span>
            </div>

            {/* Progress bar */}
            <div className="relative h-3 bg-white/[0.04] rounded-full overflow-hidden mt-4">
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-slate-600 animate-bar-grow delay-1000"
                style={{ width: "28%" }}
              />
            </div>
            <div className="flex justify-between text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider mt-2">
              <span>Start: AES 49</span>
              <span>Now: AES 52</span>
              <span>Goal: AES 60</span>
            </div>

            {/* Comparison callout */}
            <div className="mt-5 p-3 rounded-xl bg-emerald-400/5 border border-emerald-400/10">
              <div className="flex items-center gap-2">
                <Flame className="h-4 w-4 text-emerald-400 shrink-0" />
                <p className="text-xs text-emerald-400 font-medium">
                  You&apos;re improving <span className="font-bold">3x faster</span> than the average user this month
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ═══ CTA ═══ */}
      <section className="animate-fade-in delay-1000">
        <div className="gradient-border-card p-6 text-center">
          <p className="text-sm text-[var(--muted-foreground)] mb-3">
            Keep pushing your scores to climb the ranks
          </p>
          <div className="flex items-center justify-center gap-4">
            <Link
              href="/dashboard/insights"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[var(--primary)] text-white text-sm font-semibold hover:bg-[var(--primary-dark)] transition-colors"
            >
              View Insights
              <ChevronRight className="h-4 w-4" />
            </Link>
            <Link
              href="/dashboard/sessions"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.08] text-[var(--foreground)] text-sm font-medium hover:bg-white/[0.08] transition-colors"
            >
              Review Sessions
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
