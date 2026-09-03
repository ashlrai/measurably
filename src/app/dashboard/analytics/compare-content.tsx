"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import {
  ArrowUp,
  Trophy,
  TrendingUp,
  Zap,
  Target,
  Crown,
  Flame,
  ChevronRight,
  BarChart3,
  Star,
  Activity,
  Gauge,
  GitCompare,
  Plus,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { createBrowserClient } from "@/lib/supabase/client";
import { getCommunityAggregates, getCurrentAES, getToolBreakdown, getMonthlyImprovement } from "@/lib/supabase/queries";
import { ToolBadge } from "@/components/tool-badge";
import { FadeIn } from "@/components/ui/fade-in";
import type { DimensionComparison, DimensionComparisonRow } from "@/lib/scoring/types";

// ── Dimension config ────────────────────────────────────────────────────────
const dimensionConfig = [
  { key: "specificity", label: "Specificity", icon: Target },
  { key: "contextEngineering", label: "Context Engineering", icon: Zap },
  { key: "taskDecomposition", label: "Task Decomposition", icon: BarChart3 },
  { key: "iterationQuality", label: "Iteration Quality", icon: TrendingUp },
  { key: "tokenEfficiency", label: "Token Efficiency", icon: Flame },
  { key: "outputSpecification", label: "Output Specification", icon: Star },
];


// ── Mock data (fallback when < 10 community users) ──────────────────────────
const mockData = {
  userAES: 68,
  userPercentile: 85,
  communityAvgAES: 52,
  top10AES: 78,
  top1AES: 92,
  dimensions: [
    { key: "specificity", userScore: 74, communityAvg: 55, top10: 82 },
    { key: "contextEngineering", userScore: 68, communityAvg: 48, top10: 76 },
    { key: "taskDecomposition", userScore: 55, communityAvg: 42, top10: 74 },
    { key: "iterationQuality", userScore: 42, communityAvg: 45, top10: 72 },
    { key: "tokenEfficiency", userScore: 71, communityAvg: 58, top10: 84 },
    { key: "outputSpecification", userScore: 63, communityAvg: 50, top10: 78 },
  ],
  toolMastery: [
    { key: "chatgpt", label: "ChatGPT", userAES: 62, communityAES: 54 },
    { key: "claude", label: "Claude", userAES: 72, communityAES: 58 },
    { key: "gemini", label: "Gemini", userAES: 58, communityAES: 49 },
    { key: "grok", label: "Grok", userAES: 54, communityAES: 46 },
  ],
};

// ── Helpers ─────────────────────────────────────────────────────────────────
function deltaLabel(user: number, avg: number) {
  const diff = user - avg;
  if (diff > 0) return { text: `+${diff} above avg`, positive: true };
  if (diff < 0) return { text: `${diff} below avg`, positive: false };
  return { text: "At average", positive: true };
}

function barWidth(score: number) {
  return `${Math.min(100, Math.max(4, score))}%`;
}

function toolLabel(key: string) {
  const labels: Record<string, string> = {
    chatgpt: "ChatGPT",
    claude: "Claude",
    gemini: "Gemini",
    grok: "Grok",
    deepseek: "DeepSeek",
    perplexity: "Perplexity",
  };
  return labels[key] ?? key.charAt(0).toUpperCase() + key.slice(1);
}

// ── Animated percentile ring (SVG) ──────────────────────────────────────────
function PercentileRing({ percentile }: { percentile: number }) {
  const radius = 88;
  const circumference = 2 * Math.PI * radius;
  const fillPercent = percentile / 100;
  const offset = circumference * (1 - fillPercent);

  return (
    <div className="relative w-52 h-52 mx-auto">
      <div className="absolute inset-0 rounded-full animate-ring-rotate opacity-20">
        <svg viewBox="0 0 200 200" className="w-full h-full">
          <defs>
            <linearGradient id="ring-deco" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#0d9488" />
              <stop offset="50%" stopColor="#06b6d4" />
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

      <svg viewBox="0 0 200 200" className="w-full h-full -rotate-90 score-ring-glow">
        <defs>
          <linearGradient id="ring-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#0d9488" />
            <stop offset="100%" stopColor="#14b8a6" />
          </linearGradient>
        </defs>
        <circle
          cx="100" cy="100" r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.06)"
          strokeWidth="8"
        />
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

// ── Weekly Benchmark Component ──────────────────────────────────────────────
function WeeklyBenchmark({
  userAES,
  communityAvgAES,
  top10AES,
  dimensions,
  monthlyImprovement,
  communityMonthlyImprovement,
  hasEnoughData,
}: {
  userAES: number;
  communityAvgAES: number;
  top10AES: number;
  dimensions: { key: string; userScore: number; communityAvg: number; top10: number }[];
  monthlyImprovement: number;
  communityMonthlyImprovement: number;
  hasEnoughData: boolean;
}) {
  const communityAvg = communityAvgAES;

  const improvementPercentile = hasEnoughData && communityMonthlyImprovement !== 0
    ? Math.min(99, Math.max(1, Math.round(50 + (monthlyImprovement - communityMonthlyImprovement) * 5)))
    : 50;

  function dimColor(user: number, avg: number): { bg: string; text: string; label: string } {
    const diff = user - avg;
    if (diff >= 10) return { bg: "bg-emerald-500/10", text: "text-emerald-400", label: "Above" };
    if (diff >= -5) return { bg: "bg-amber-500/10", text: "text-amber-400", label: "Close" };
    return { bg: "bg-red-500/10", text: "text-red-400", label: "Below" };
  }

  return (
    <FadeIn delay={1} className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-[var(--foreground)]">Weekly Benchmark</h2>
        <p className="text-sm text-[var(--muted-foreground)] mt-1">
          Your performance this week compared to the community
        </p>
      </div>

      {/* AES comparison bar */}
      <div className="glass-card glow-effect rounded-2xl p-6">
        <div className="flex items-center gap-2.5 mb-5">
          <div className="w-8 h-8 rounded-lg bg-[var(--primary)]/10 flex items-center justify-center">
            <Gauge className="h-4 w-4 text-[var(--primary)]" />
          </div>
          <h3 className="text-sm font-bold text-[var(--foreground)]">AES This Week</h3>
        </div>

        {/* Score cards row */}
        <div className="grid grid-cols-3 gap-3 mb-5">
          {[
            { label: "Your AES", value: userAES, accent: true },
            { label: "Community Avg", value: communityAvg, accent: false },
            { label: "Top 10%", value: top10AES, accent: false },
          ].map((item) => (
            <div
              key={item.label}
              className={`rounded-xl p-4 text-center border ${
                item.accent
                  ? "bg-[var(--primary)]/5 border-[var(--primary)]/20"
                  : "bg-[var(--secondary)]/30 border-[var(--border)]/50"
              }`}
            >
              <p
                className={`text-2xl font-bold readout leading-none ${
                  item.accent ? "text-gradient" : "text-[var(--foreground)]"
                }`}
              >
                {item.value}
              </p>
              <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider mt-1.5">
                {item.label}
              </p>
            </div>
          ))}
        </div>

        {/* Visual comparison bar */}
        <div className="space-y-2">
          <div className="relative h-4 bg-[var(--secondary)] rounded-full overflow-hidden">
            {/* User bar */}
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-teal-600 to-teal-400 animate-bar-grow z-10"
              style={{ width: barWidth(userAES) }}
            />
            {/* Community avg marker */}
            <div
              className="absolute top-0 bottom-0 w-0.5 bg-amber-400 z-20"
              style={{ left: barWidth(communityAvg) }}
            >
              <div className="absolute -top-2 left-1/2 -translate-x-1/2 text-[8px] text-amber-400 font-semibold whitespace-nowrap">
                Avg
              </div>
            </div>
            {/* Top 10% marker */}
            <div
              className="absolute top-0 bottom-0 w-0.5 bg-emerald-400 z-20"
              style={{ left: barWidth(top10AES) }}
            >
              <div className="absolute -top-2 left-1/2 -translate-x-1/2 text-[8px] text-emerald-400 font-semibold whitespace-nowrap">
                Top 10%
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between text-[10px] text-[var(--muted-foreground)]">
            <span>0</span>
            <span>100</span>
          </div>
        </div>
      </div>

      {/* Per-dimension comparison */}
      <div className="glass-card glow-effect rounded-2xl p-6">
        <div className="flex items-center gap-2.5 mb-5">
          <div className="w-8 h-8 rounded-lg bg-cyan-500/10 flex items-center justify-center">
            <BarChart3 className="h-4 w-4 text-cyan-400" />
          </div>
          <h3 className="text-sm font-bold text-[var(--foreground)]">
            Dimension vs Community Average
          </h3>
        </div>

        <div className="space-y-3">
          {dimensions.map((dim) => {
            const config = dimensionConfig.find((dc) => dc.key === dim.key);
            const label = config?.label ?? dim.key;
            const color = dimColor(dim.userScore, dim.communityAvg);
            const diff = dim.userScore - dim.communityAvg;
            return (
              <div
                key={dim.key}
                className="flex items-center gap-3 bg-[var(--secondary)]/20 rounded-lg p-3 border border-[var(--border)]/50"
              >
                <span className="text-xs font-semibold text-[var(--foreground)] w-36 shrink-0 truncate">
                  {label}
                </span>
                <div className="flex-1 relative h-2 bg-[var(--secondary)] rounded-full overflow-hidden">
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-teal-600 to-teal-400"
                    style={{ width: `${Math.min(100, dim.userScore)}%` }}
                  />
                  {/* Community avg marker */}
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-slate-400 z-10"
                    style={{ left: `${Math.min(100, dim.communityAvg)}%` }}
                  >
                    <div className="absolute -top-0.5 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-slate-400" />
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs font-bold text-[var(--foreground)] w-6 text-right">
                    {dim.userScore}
                  </span>
                  <span
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${color.bg} ${color.text}`}
                  >
                    {diff >= 0 ? "+" : ""}
                    {diff}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-4 mt-4 text-[10px] text-[var(--muted-foreground)]">
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-1.5 rounded-full bg-teal-500" /> Your score
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-slate-400" /> Community avg
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-2 h-2 rounded-full bg-emerald-500/10 border border-emerald-400/40" /> Above avg
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-2 h-2 rounded-full bg-amber-500/10 border border-amber-400/40" /> Near avg
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-2 h-2 rounded-full bg-red-500/10 border border-red-400/40" /> Below avg
          </span>
        </div>
      </div>

      {/* Improvement velocity */}
      <div className="glass-card glow-effect rounded-2xl p-6">
        <div className="flex items-center gap-2.5 mb-5">
          <div className="w-8 h-8 rounded-lg bg-emerald-500/10 flex items-center justify-center">
            <Activity className="h-4 w-4 text-emerald-400" />
          </div>
          <h3 className="text-sm font-bold text-[var(--foreground)]">
            Improvement Velocity
          </h3>
        </div>

        {!hasEnoughData ? (
          <div className="text-center py-6">
            <p className="text-sm text-[var(--muted-foreground)]">
              Insufficient data — need at least 14 days of history to calculate improvement velocity.
            </p>
          </div>
        ) : (
        <>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {/* Your monthly improvement */}
          <div className="rounded-xl bg-[var(--secondary)]/30 border border-[var(--border)]/50 p-4 text-center">
            <div className="flex items-center justify-center gap-1.5 mb-2">
              <ArrowUp className="h-4 w-4 text-emerald-400" />
              <span className="text-2xl font-bold text-[var(--foreground)] readout">
                +{monthlyImprovement}
              </span>
            </div>
            <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider">
              Your monthly gain
            </p>
          </div>

          {/* Community monthly improvement */}
          <div className="rounded-xl bg-[var(--secondary)]/30 border border-[var(--border)]/50 p-4 text-center">
            <div className="flex items-center justify-center gap-1.5 mb-2">
              <ArrowUp className="h-4 w-4 text-[var(--muted-foreground)]" />
              <span className="text-2xl font-bold text-[var(--foreground)] readout">
                +{communityMonthlyImprovement}
              </span>
            </div>
            <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider">
              Community avg gain
            </p>
          </div>

          {/* Percentile */}
          <div className="rounded-xl bg-emerald-500/5 border border-emerald-500/15 p-4 text-center">
            <div className="flex items-center justify-center gap-1.5 mb-2">
              <TrendingUp className="h-4 w-4 text-emerald-400" />
              <span className="text-2xl font-bold text-gradient readout">
                {improvementPercentile}%
              </span>
            </div>
            <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider">
              Faster than
            </p>
          </div>
        </div>

        <p className="text-xs text-[var(--muted-foreground)] mt-4 leading-relaxed text-center">
          You improved{" "}
          <span className="font-semibold text-[var(--foreground)]">
            {monthlyImprovement} points
          </span>{" "}
          this month. Community average improvement:{" "}
          <span className="font-semibold text-[var(--foreground)]">
            {communityMonthlyImprovement} points
          </span>
          .{" "}
          {monthlyImprovement > communityMonthlyImprovement ? (
            <span className="text-emerald-400 font-semibold">
              You&apos;re improving faster than {improvementPercentile}% of users!
            </span>
          ) : (
            <span className="text-amber-400 font-semibold">
              Keep going -- consistency is key to climbing the ranks.
            </span>
          )}
        </p>
        </>
        )}
      </div>
    </FadeIn>
  );
}

// ── Dimension labels ─────────────────────────────────────────────────────────
const DIM_LABELS: Record<string, string> = {
  specificity: "Specificity",
  contextEngineering: "Context Engineering",
  taskDecomposition: "Task Decomposition",
  iterationQuality: "Iteration Quality",
  tokenEfficiency: "Token Efficiency",
  outputSpecification: "Output Specification",
};

// Colour palette for prompt slots (up to 10)
const SLOT_COLORS = [
  "#14b8a6", // teal
  "#6366f1", // indigo
  "#f59e0b", // amber
  "#ec4899", // pink
  "#10b981", // emerald
  "#8b5cf6", // violet
  "#ef4444", // red
  "#06b6d4", // cyan
  "#84cc16", // lime
  "#f97316", // orange
];

// ── Radar-style score display for a single dimension row ─────────────────────
function DimCompareRow({
  row,
  promptCount,
}: {
  row: DimensionComparisonRow;
  promptCount: number;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-[var(--foreground)]">
          {DIM_LABELS[row.dimension] ?? row.dimension}
        </span>
        <span className="text-[10px] text-[var(--muted-foreground)]">
          spread {row.spread}
        </span>
      </div>
      <div className="flex flex-col gap-1">
        {row.scores.map((score, i) => (
          <div key={i} className="flex items-center gap-2">
            <span
              className="text-[10px] font-bold w-4 shrink-0"
              style={{ color: SLOT_COLORS[i % SLOT_COLORS.length] }}
            >
              {String.fromCharCode(65 + i)}
            </span>
            <div className="flex-1 h-2 rounded-full bg-[var(--secondary)] overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${Math.max(2, score)}%`,
                  background: SLOT_COLORS[i % SLOT_COLORS.length],
                  opacity: i === row.best ? 1 : 0.65,
                }}
              />
            </div>
            <span className="text-xs font-bold text-[var(--foreground)] w-7 text-right">
              {score}
            </span>
            <span
              className={`text-[10px] font-semibold w-8 text-right ${
                row.deltas[i] > 0
                  ? "text-emerald-400"
                  : row.deltas[i] < 0
                  ? "text-red-400"
                  : "text-[var(--muted-foreground)]"
              }`}
            >
              {i === 0 ? "base" : row.deltas[i] > 0 ? `+${row.deltas[i]}` : row.deltas[i]}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Multi-Prompt Diff Engine ──────────────────────────────────────────────────
function PromptDiffEngine() {
  const [slots, setSlots] = useState<string[]>(["", ""]);
  const [result, setResult] = useState<DimensionComparison | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addSlot = useCallback(() => {
    if (slots.length < 10) setSlots((s) => [...s, ""]);
  }, [slots.length]);

  const removeSlot = useCallback((idx: number) => {
    setSlots((s) => s.filter((_, i) => i !== idx));
    setResult(null);
    setError(null);
  }, []);

  const updateSlot = useCallback((idx: number, value: string) => {
    setSlots((s) => s.map((v, i) => (i === idx ? value : v)));
    setResult(null);
    setError(null);
  }, []);

  const runComparison = useCallback(async () => {
    const filled = slots.filter((s) => s.trim().length > 0);
    if (filled.length < 2) {
      setError("Enter at least 2 non-empty prompts to compare.");
      return;
    }
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/analytics/compare-dimensions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompts: filled }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Comparison failed.");
      } else {
        setResult(json as DimensionComparison);
      }
    } catch {
      setError("Network error — please try again.");
    } finally {
      setLoading(false);
    }
  }, [slots]);

  const filledCount = slots.filter((s) => s.trim().length > 0).length;

  return (
    <FadeIn delay={11} className="space-y-4">
      <div>
        <div className="flex items-center gap-2.5 mb-1">
          <div className="w-8 h-8 rounded-lg bg-indigo-500/10 flex items-center justify-center">
            <GitCompare className="h-4 w-4 text-indigo-400" />
          </div>
          <h2 className="text-xl font-bold text-[var(--foreground)]">
            Multi-Prompt Diff Engine
          </h2>
        </div>
        <p className="text-sm text-[var(--muted-foreground)] ml-10">
          Compare 2–10 prompts side-by-side across all six scoring dimensions.
          Useful for reviewing prompt evolution between agent iterations. When
          you press Compare, the text is processed transiently by this service
          and is not persisted as analytics or history.
        </p>
      </div>

      {/* Prompt input slots */}
      <div className="glass-card glow-effect rounded-2xl p-6 space-y-3">
        {slots.map((value, i) => (
          <div key={i} className="flex items-start gap-2">
            {/* Slot label */}
            <span
              className="mt-2.5 text-xs font-bold w-5 text-center shrink-0"
              style={{ color: SLOT_COLORS[i % SLOT_COLORS.length] }}
            >
              {String.fromCharCode(65 + i)}
            </span>
            <textarea
              className="flex-1 rounded-xl bg-[var(--secondary)]/40 border border-[var(--border)] text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] px-3 py-2 resize-none focus:outline-none focus:ring-1 focus:ring-[var(--primary)]/60 transition-colors"
              rows={3}
              placeholder={`Prompt ${String.fromCharCode(65 + i)}…`}
              value={value}
              onChange={(e) => updateSlot(i, e.target.value)}
              maxLength={10000}
            />
            {slots.length > 2 && (
              <button
                onClick={() => removeSlot(i)}
                className="mt-2.5 p-1.5 rounded-lg text-[var(--muted-foreground)] hover:text-red-400 hover:bg-red-400/10 transition-colors"
                title="Remove prompt"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        ))}

        <div className="flex items-center justify-between pt-2">
          {slots.length < 10 ? (
            <button
              onClick={addSlot}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              Add prompt ({slots.length}/10)
            </button>
          ) : (
            <span className="text-xs text-[var(--muted-foreground)]">Maximum 10 prompts</span>
          )}

          <button
            onClick={runComparison}
            disabled={loading || filledCount < 2}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Comparing…
              </>
            ) : (
              <>
                <GitCompare className="h-4 w-4" />
                Compare
              </>
            )}
          </button>
        </div>

        {error && (
          <div className="flex items-center gap-2 text-sm text-red-400 bg-red-400/5 border border-red-400/20 rounded-lg px-3 py-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </div>
        )}
      </div>

      {/* Results */}
      {result && (
        <div className="space-y-4">
          {/* De-dup notice */}
          {result.duplicatesRemoved > 0 && (
            <div className="flex items-center gap-2 text-xs text-amber-400 bg-amber-400/5 border border-amber-400/20 rounded-lg px-3 py-2">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              {result.duplicatesRemoved} duplicate prompt{result.duplicatesRemoved > 1 ? "s" : ""} removed before scoring.
            </div>
          )}

          {/* Overall scores header */}
          <div className="glass-card glow-effect rounded-2xl p-6">
            <div className="flex items-center gap-2.5 mb-5">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-bold text-[var(--foreground)]">Overall AES</h3>
              <span className="text-xs text-[var(--muted-foreground)]">
                — Prompt {String.fromCharCode(65 + result.bestOverallIndex)} wins
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {result.overallScores.map((score, i) => (
                <div
                  key={i}
                  className={`rounded-xl p-4 text-center border ${
                    i === result.bestOverallIndex
                      ? "bg-indigo-500/10 border-indigo-500/30"
                      : "bg-[var(--secondary)]/30 border-[var(--border)]/50"
                  }`}
                >
                  <p
                    className="text-2xl font-bold readout leading-none"
                    style={{ color: SLOT_COLORS[i % SLOT_COLORS.length] }}
                  >
                    {score}
                  </p>
                  <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider mt-1.5">
                    Prompt {String.fromCharCode(65 + i)}
                    {i === result.bestOverallIndex && (
                      <span className="ml-1 text-indigo-400">★</span>
                    )}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Per-dimension matrix */}
          <div className="glass-card glow-effect rounded-2xl p-6">
            <div className="flex items-center gap-2.5 mb-5">
              <BarChart3 className="h-4 w-4 text-teal-400" />
              <h3 className="text-sm font-bold text-[var(--foreground)]">Dimension Matrix</h3>
              <span className="text-xs text-[var(--muted-foreground)]">
                Prompt A is baseline (delta = 0)
              </span>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {result.dimensionMatrix.map((row) => (
                <DimCompareRow key={row.dimension} row={row} promptCount={result.prompts.length} />
              ))}
            </div>
          </div>

          {/* Keyword diff highlights */}
          {result.keywordDiffs.some((d) => d.uniqueSignals.length > 0) && (
            <div className="glass-card glow-effect rounded-2xl p-6">
              <div className="flex items-center gap-2.5 mb-4">
                <Zap className="h-4 w-4 text-amber-400" />
                <h3 className="text-sm font-bold text-[var(--foreground)]">
                  Unique Specificity Signals
                </h3>
              </div>
              <p className="text-xs text-[var(--muted-foreground)] mb-4">
                Keywords or technical terms present in one prompt but not the others.
              </p>
              <div className="space-y-3">
                {result.keywordDiffs.map((diff) =>
                  diff.uniqueSignals.length > 0 ? (
                    <div key={diff.promptIndex} className="flex items-start gap-3">
                      <span
                        className="text-xs font-bold mt-0.5 shrink-0"
                        style={{ color: SLOT_COLORS[diff.promptIndex % SLOT_COLORS.length] }}
                      >
                        {String.fromCharCode(65 + diff.promptIndex)}
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {diff.uniqueSignals.slice(0, 12).map((sig) => (
                          <span
                            key={sig}
                            className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/20"
                          >
                            {sig}
                          </span>
                        ))}
                        {diff.uniqueSignals.length > 12 && (
                          <span className="text-[10px] text-[var(--muted-foreground)]">
                            +{diff.uniqueSignals.length - 12} more
                          </span>
                        )}
                      </div>
                    </div>
                  ) : null
                )}
              </div>
            </div>
          )}

          {/* Pattern heuristics */}
          {result.patternHeuristics.length > 0 && (
            <div className="glass-card glow-effect rounded-2xl p-6">
              <div className="flex items-center gap-2.5 mb-4">
                <Target className="h-4 w-4 text-emerald-400" />
                <h3 className="text-sm font-bold text-[var(--foreground)]">
                  Pattern Heuristics
                </h3>
              </div>
              <p className="text-xs text-[var(--muted-foreground)] mb-4">
                Structural patterns detected in each prompt that influence scoring.
              </p>
              <div className="space-y-2">
                {result.patternHeuristics.map((h, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-3 text-xs rounded-lg bg-[var(--secondary)]/20 border border-[var(--border)]/40 px-3 py-2"
                  >
                    <span
                      className="font-bold shrink-0"
                      style={{ color: SLOT_COLORS[h.promptIndex % SLOT_COLORS.length] }}
                    >
                      {String.fromCharCode(65 + h.promptIndex)}
                    </span>
                    <code className="text-teal-300 shrink-0">{h.pattern}</code>
                    <span className="text-[var(--muted-foreground)] truncate">{h.description}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </FadeIn>
  );
}

// ── Exported Content Component ──────────────────────────────────────────────
export function CompareContent() {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [isDemo, setIsDemo] = useState(false);

  const [userAES, setUserAES] = useState(mockData.userAES);
  const [userPercentile, setUserPercentile] = useState(mockData.userPercentile);
  const [communityAvgAES, setCommunityAvgAES] = useState(mockData.communityAvgAES);
  const [top10AES, setTop10AES] = useState(mockData.top10AES);
  const [top1AES, setTop1AES] = useState(mockData.top1AES);
  const [dimensions, setDimensions] = useState(mockData.dimensions);
  const [tools, setTools] = useState(mockData.toolMastery);
  const [monthlyImprovement, setMonthlyImprovement] = useState(0);
  const [communityMonthlyImprovement, setCommunityMonthlyImprovement] = useState(0);
  const [hasEnoughData, setHasEnoughData] = useState(false);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      setIsDemo(true);
      return;
    }

    async function fetchData() {
      try {
        const supabase = createBrowserClient();

        const [communityData, aesData, toolData] = await Promise.all([
          getCommunityAggregates(supabase, user!.id, 30),
          getCurrentAES(supabase, user!.id),
          getToolBreakdown(supabase, user!.id, 30),
        ]);

        // Fetch real monthly improvement
        const improvementData = await getMonthlyImprovement(supabase, user!.id);
        if (improvementData) {
          setMonthlyImprovement(improvementData.userImprovement);
          setCommunityMonthlyImprovement(improvementData.communityImprovement);
          setHasEnoughData(true);
        }

        if (!communityData) {
          // < 10 users — fall back to mock
          setIsDemo(true);
          if (aesData.pesScore !== null) {
            setUserAES(aesData.pesScore);
          }
          setLoading(false);
          return;
        }

        setUserAES(communityData.userAES);
        setUserPercentile(communityData.userPercentile);
        setCommunityAvgAES(communityData.communityAvgAES);
        setTop10AES(communityData.top10AES);
        setTop1AES(communityData.top1AES);

        // Build dimension data
        const userDimAvgs: Record<string, number> = {};
        if (toolData.dimensionTrends) {
          for (const [dim, points] of Object.entries(toolData.dimensionTrends)) {
            if (points.length > 0) {
              userDimAvgs[dim] = Math.round(
                points.reduce((s, p) => s + p.value, 0) / points.length
              );
            }
          }
        }

        const realDims = dimensionConfig.map((dc) => ({
          key: dc.key,
          userScore: userDimAvgs[dc.key] ?? 50,
          communityAvg: communityData.dimensionAverages[dc.key] ?? 50,
          top10: communityData.dimensionTop10[dc.key] ?? 75,
        }));
        setDimensions(realDims);

        // Build tool mastery data
        const realTools = Object.entries(toolData.toolStats).map(([key, stats]) => ({
          key,
          label: toolLabel(key),
          userAES: stats.avgPes,
          communityAES: communityData.toolAverages[key] ?? 50,
        }));
        if (realTools.length > 0) {
          setTools(realTools);
        }

        setIsDemo(false);
      } catch (err) {
        console.error("Compare page data error:", err);
        setIsDemo(true);
      } finally {
        setLoading(false);
      }
    }

    fetchData();
  }, [user]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="text-[var(--muted-foreground)]">Loading community data...</div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-10 pb-24">
      {/* Demo banner */}
      {isDemo && (
        <div className="rounded-xl border border-amber-400/20 bg-amber-400/5 p-4 text-center">
          <p className="text-sm text-amber-400">
            Community benchmarks are sample data — real comparisons unlock with 10+ active users.
          </p>
        </div>
      )}

      {/* HERO: YOUR STANDING */}
      <FadeIn>
        <div className="gradient-border-card glow-effect p-8 lg:p-10">
          <div className="flex flex-col lg:flex-row items-center gap-8 lg:gap-12">
            <PercentileRing percentile={userPercentile} />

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
                puts you{" "}
                {userAES > communityAvgAES ? "above" : "near"} the community average of{" "}
                <span className="font-semibold text-[var(--foreground)]">{communityAvgAES}</span>.
              </p>

              <div className="flex items-center justify-center lg:justify-start gap-2 text-emerald-400 text-sm font-medium">
                <ArrowUp className="h-4 w-4" />
                <span>Top {100 - userPercentile}% of all users</span>
              </div>

              <div className="flex items-center justify-center lg:justify-start gap-6 pt-2">
                {[
                  { label: "Community Avg", value: communityAvgAES },
                  { label: "Top 10%", value: top10AES },
                  { label: "Top 1%", value: top1AES },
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
      </FadeIn>

      {/* WEEKLY BENCHMARK */}
      <WeeklyBenchmark
        userAES={userAES}
        communityAvgAES={communityAvgAES}
        top10AES={top10AES}
        dimensions={dimensions}
        monthlyImprovement={monthlyImprovement}
        communityMonthlyImprovement={communityMonthlyImprovement}
        hasEnoughData={hasEnoughData}
      />

      {/* DIMENSION COMPARISON GRID */}
      <FadeIn delay={2}>
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-xl font-bold text-[var(--foreground)]">Dimension Breakdown</h2>
            <p className="text-sm text-[var(--muted-foreground)] mt-1">
              How you stack up across all six scoring dimensions
            </p>
          </div>
          <div className="hidden sm:flex items-center gap-4 text-xs text-[var(--muted-foreground)]">
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-1.5 rounded-full bg-teal-500" /> You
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
            const config = dimensionConfig.find((dc) => dc.key === dim.key);
            const Icon = config?.icon ?? Target;
            const label = config?.label ?? dim.key;
            const delta = deltaLabel(dim.userScore, dim.communityAvg);
            return (
              <FadeIn
                key={dim.key}
                className="glass-card glow-effect rounded-2xl p-5"
                delay={3 + i}
              >
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-[var(--primary)]/10 flex items-center justify-center">
                      <Icon className="h-4 w-4 text-[var(--primary)]" />
                    </div>
                    <span className="text-sm font-semibold text-[var(--foreground)]">
                      {label}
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

                <div className="space-y-2">
                  <div className="relative h-2.5 bg-[var(--secondary)] rounded-full overflow-hidden">
                    <div
                      className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-teal-600 to-teal-400 animate-bar-grow"
                      style={{
                        width: barWidth(dim.userScore),
                        animationDelay: `${400 + i * 100}ms`,
                      }}
                    />
                    <div
                      className="absolute top-0 bottom-0 w-0.5 bg-emerald-400 z-10"
                      style={{ left: barWidth(dim.top10) }}
                    >
                      <div className="absolute -top-1 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    </div>
                  </div>
                  <div className="relative h-1.5 bg-[var(--secondary)] rounded-full overflow-hidden">
                    <div
                      className="absolute inset-y-0 left-0 rounded-full bg-slate-600 animate-bar-grow"
                      style={{
                        width: barWidth(dim.communityAvg),
                        animationDelay: `${500 + i * 100}ms`,
                      }}
                    />
                  </div>
                </div>
              </FadeIn>
            );
          })}
        </div>
      </FadeIn>

      {/* TOOL MASTERY */}
      <FadeIn delay={4}>
        <div className="mb-6">
          <h2 className="text-xl font-bold text-[var(--foreground)]">Tool Mastery</h2>
          <p className="text-sm text-[var(--muted-foreground)] mt-1">
            Your effectiveness across AI tools compared to the community
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {tools.map((tool, i) => {
            const diff = tool.userAES - tool.communityAES;
            return (
              <FadeIn
                key={tool.key}
                className="gradient-border-card glow-effect p-5"
                delay={5 + i}
              >
                <div className="flex items-center justify-between mb-4">
                  <ToolBadge tool={tool.key} />
                </div>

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

                <div className="relative h-2 bg-[var(--secondary)] rounded-full overflow-hidden mb-3">
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-teal-600 to-teal-400 animate-bar-grow"
                    style={{
                      width: barWidth(tool.userAES),
                      animationDelay: `${600 + i * 100}ms`,
                    }}
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <Crown className="h-3.5 w-3.5 text-amber-400" />
                  <span className="text-xs font-medium text-[var(--foreground)]">
                    {tool.label}
                  </span>
                  <span className={`text-xs font-semibold ml-auto ${diff >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                    {diff >= 0 ? "+" : ""}{diff}
                  </span>
                </div>
              </FadeIn>
            );
          })}
        </div>
      </FadeIn>

      {/* MULTI-PROMPT DIFF ENGINE */}
      <PromptDiffEngine />

      {/* CTA */}
      <FadeIn delay={10}>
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
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[var(--secondary)] border border-[var(--border)] text-[var(--foreground)] text-sm font-medium hover:bg-[var(--secondary)]/80 transition-colors"
            >
              Review Sessions
            </Link>
          </div>
        </div>
      </FadeIn>
    </div>
  );
}
