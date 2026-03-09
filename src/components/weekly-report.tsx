"use client";

import {
  TrendingUp,
  TrendingDown,
  Minus,
  Flame,
  Trophy,
  Zap,
  BarChart3,
  Share2,
  Calendar,
  ArrowUpRight,
  ArrowDownRight,
  Star,
} from "lucide-react";
import { useState, useRef, useCallback } from "react";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface WeeklyReportProps {
  weekStart?: string;
  weekEnd?: string;
  avgPES?: number;
  pesChange?: number;
  totalPrompts?: number;
  bestDay?: string;
  bestScore?: number;
  streakDays?: number;
  dimensionChanges?: {
    name: string;
    thisWeek: number;
    lastWeek: number;
    delta: number;
    trend: "up" | "down" | "stable";
  }[];
  weeklyTrend?: { week: string; avgPes: number }[];
  achievements?: string[];
  headline?: string;
  motivationalMessage?: string;
}

// ---------------------------------------------------------------------------
// Mock data for default rendering
// ---------------------------------------------------------------------------

const defaultWeeklyTrend = [
  { week: "Feb 9", avgPes: 52 },
  { week: "Feb 16", avgPes: 58 },
  { week: "Feb 23", avgPes: 61 },
  { week: "Mar 1", avgPes: 68 },
];

const defaultDimensionChanges = [
  { name: "Specificity", thisWeek: 74, lastWeek: 66, delta: 8, trend: "up" as const },
  { name: "Context", thisWeek: 68, lastWeek: 64, delta: 4, trend: "up" as const },
  { name: "Constraints", thisWeek: 55, lastWeek: 58, delta: -3, trend: "down" as const },
  { name: "Examples", thisWeek: 42, lastWeek: 38, delta: 4, trend: "up" as const },
  { name: "Role Framing", thisWeek: 71, lastWeek: 65, delta: 6, trend: "up" as const },
  { name: "Output Format", thisWeek: 63, lastWeek: 61, delta: 2, trend: "stable" as const },
];

const defaultAchievements = [
  "7-Day Streak",
  "AES 80+ on 3 prompts",
  "Top 30% Specificity",
];

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function MiniTrendChart({ data }: { data: { week: string; avgPes: number }[] }) {
  if (data.length < 2) return null;

  const width = 200;
  const height = 60;
  const padding = 8;
  const chartW = width - padding * 2;
  const chartH = height - padding * 2;

  const values = data.map((d) => d.avgPes);
  const min = Math.max(0, Math.min(...values) - 10);
  const max = Math.min(100, Math.max(...values) + 10);
  const range = max - min || 1;

  const points = data.map((d, i) => ({
    x: padding + (i / (data.length - 1)) * chartW,
    y: padding + chartH - ((d.avgPes - min) / range) * chartH,
  }));

  const linePath = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");

  const areaPath = `${linePath} L${points[points.length - 1].x.toFixed(1)},${(padding + chartH).toFixed(1)} L${padding},${(padding + chartH).toFixed(1)} Z`;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-full">
      <defs>
        <linearGradient id="weeklyTrendGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#818cf8" stopOpacity={0.4} />
          <stop offset="100%" stopColor="#818cf8" stopOpacity={0.05} />
        </linearGradient>
      </defs>
      <path d={areaPath} fill="url(#weeklyTrendGrad)" />
      <path
        d={linePath}
        fill="none"
        stroke="#818cf8"
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {points.map((p, i) => (
        <circle
          key={i}
          cx={p.x}
          cy={p.y}
          r={3}
          fill={i === points.length - 1 ? "#818cf8" : "#6366f1"}
          stroke="rgba(17,17,27,0.8)"
          strokeWidth={2}
        />
      ))}
      {/* X labels */}
      {data.map((d, i) => (
        <text
          key={i}
          x={points[i].x}
          y={height - 1}
          textAnchor="middle"
          className="fill-white/40 text-[7px]"
        >
          {d.week}
        </text>
      ))}
    </svg>
  );
}

function DimensionRow({
  name,
  thisWeek,
  delta,
  trend,
}: {
  name: string;
  thisWeek: number;
  delta: number;
  trend: "up" | "down" | "stable";
}) {
  return (
    <div className="flex items-center justify-between py-1.5">
      <div className="flex items-center gap-2 flex-1 min-w-0">
        <span className="text-xs text-white/80 truncate">{name}</span>
      </div>
      <div className="flex items-center gap-3">
        {/* Score bar */}
        <div className="w-20 h-1.5 rounded-full bg-white/10 overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-700"
            style={{
              width: `${thisWeek}%`,
              background:
                thisWeek >= 70
                  ? "linear-gradient(90deg, #34d399, #10b981)"
                  : thisWeek >= 50
                  ? "linear-gradient(90deg, #818cf8, #6366f1)"
                  : "linear-gradient(90deg, #f59e0b, #d97706)",
            }}
          />
        </div>
        <span className="text-xs font-semibold text-white/90 w-7 text-right">
          {thisWeek}
        </span>
        {/* Delta */}
        <span
          className={`text-[10px] font-medium w-8 text-right ${
            trend === "up"
              ? "text-emerald-400"
              : trend === "down"
              ? "text-red-400"
              : "text-white/40"
          }`}
        >
          {delta > 0 ? "+" : ""}
          {delta}
        </span>
        {/* Arrow */}
        {trend === "up" ? (
          <ArrowUpRight className="h-3 w-3 text-emerald-400" />
        ) : trend === "down" ? (
          <ArrowDownRight className="h-3 w-3 text-red-400" />
        ) : (
          <Minus className="h-3 w-3 text-white/30" />
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export default function WeeklyReport({
  weekStart = "Mar 3",
  weekEnd = "Mar 8, 2026",
  avgPES = 68,
  pesChange = 7,
  totalPrompts = 47,
  bestDay = "Thursday",
  bestScore = 82,
  streakDays = 12,
  dimensionChanges = defaultDimensionChanges,
  weeklyTrend = defaultWeeklyTrend,
  achievements = defaultAchievements,
  headline = "Your AES jumped 7 points this week — your best improvement yet!",
  motivationalMessage = "Real progress! Keep this momentum and you'll be in the top tier soon.",
}: WeeklyReportProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  const pesDirection = pesChange >= 0 ? "up" : "down";

  const handleShare = useCallback(async () => {
    // Try to use the clipboard API with a canvas screenshot,
    // fallback to copying text summary
    try {
      const text = [
        `Measurably Weekly Report: ${weekStart} - ${weekEnd}`,
        `Average AES: ${avgPES} (${pesChange >= 0 ? "+" : ""}${pesChange})`,
        `Total Prompts: ${totalPrompts}`,
        `Streak: ${streakDays} days`,
        `Best Day: ${bestDay} (AES ${bestScore})`,
        "",
        "Dimensions:",
        ...dimensionChanges.map(
          (d) =>
            `  ${d.name}: ${d.thisWeek} (${d.delta >= 0 ? "+" : ""}${d.delta})`
        ),
        "",
        achievements.length > 0
          ? `Achievements: ${achievements.join(", ")}`
          : "",
        "",
        "Track your AI effectiveness at measurably.dev",
      ]
        .filter(Boolean)
        .join("\n");

      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API not available
    }
  }, [
    weekStart,
    weekEnd,
    avgPES,
    pesChange,
    totalPrompts,
    streakDays,
    bestDay,
    bestScore,
    dimensionChanges,
    achievements,
  ]);

  return (
    <div
      ref={cardRef}
      className="relative overflow-hidden rounded-2xl animate-fade-in noise-overlay"
      style={{
        background:
          "linear-gradient(135deg, rgba(99,102,241,0.18) 0%, rgba(17,17,27,0.95) 35%, rgba(17,17,27,0.98) 100%)",
        border: "1px solid rgba(99,102,241,0.25)",
      }}
    >
      {/* Grid pattern overlay */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(129,140,248,0.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(129,140,248,0.04) 1px, transparent 1px)",
          backgroundSize: "40px 40px",
        }}
      />
      {/* Background decorative elements */}
      <div
        className="absolute top-0 right-0 w-80 h-80 opacity-15 pointer-events-none"
        style={{
          background:
            "radial-gradient(circle, rgba(99,102,241,0.4) 0%, transparent 70%)",
        }}
      />
      <div
        className="absolute bottom-0 left-0 w-56 h-56 opacity-8 pointer-events-none"
        style={{
          background:
            "radial-gradient(circle, rgba(52,211,153,0.4) 0%, transparent 70%)",
        }}
      />
      <div
        className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 opacity-5 pointer-events-none"
        style={{
          background:
            "radial-gradient(circle, rgba(168,85,247,0.3) 0%, transparent 60%)",
        }}
      />

      {/* Content */}
      <div className="relative z-10 p-6">
        {/* Header */}
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-[#6366f1]/20 flex items-center justify-center">
              <BarChart3 className="h-5 w-5 text-[#818cf8]" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">
                Weekly Report Card
              </h2>
              <div className="flex items-center gap-1.5 text-xs text-white/50">
                <Calendar className="h-3 w-3" />
                <span>
                  {weekStart} - {weekEnd}
                </span>
              </div>
            </div>
          </div>
          <button
            onClick={handleShare}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-[#6366f1]/20 hover:bg-[#6366f1]/35 border border-[#6366f1]/30 hover:border-[#6366f1]/50 text-xs font-semibold text-white/90 hover:text-white transition-all duration-300 hover:scale-105 hover:shadow-lg hover:shadow-[#6366f1]/20"
          >
            <Share2 className="h-4 w-4" />
            {copied ? "Copied!" : "Share Report"}
          </button>
        </div>

        {/* Headline */}
        <p className="text-sm text-white/90 leading-relaxed mb-5 bg-white/5 rounded-lg px-4 py-3 border border-white/5">
          {headline}
        </p>

        {/* Key metrics row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
          {/* Avg AES */}
          <div className="rounded-xl p-3 bg-white/8 border border-white/10 backdrop-blur-sm">
            <p className="text-[10px] uppercase tracking-wider text-white/40 mb-1">
              Avg AES
            </p>
            <div className="flex items-end gap-1.5">
              <span className="text-2xl font-bold text-white">{avgPES}</span>
              <span
                className={`text-xs font-semibold mb-0.5 flex items-center gap-0.5 ${
                  pesDirection === "up" ? "text-emerald-400" : "text-red-400"
                }`}
              >
                {pesDirection === "up" ? (
                  <TrendingUp className="h-3 w-3" />
                ) : (
                  <TrendingDown className="h-3 w-3" />
                )}
                {pesChange >= 0 ? "+" : ""}
                {pesChange}
              </span>
            </div>
          </div>

          {/* Total Prompts */}
          <div className="rounded-xl p-3 bg-white/8 border border-white/10 backdrop-blur-sm">
            <p className="text-[10px] uppercase tracking-wider text-white/40 mb-1">
              Prompts
            </p>
            <div className="flex items-end gap-1.5">
              <span className="text-2xl font-bold text-white">
                {totalPrompts}
              </span>
              <Zap className="h-4 w-4 text-amber-400 mb-1" />
            </div>
          </div>

          {/* Best Day */}
          <div className="rounded-xl p-3 bg-white/8 border border-white/10 backdrop-blur-sm">
            <p className="text-[10px] uppercase tracking-wider text-white/40 mb-1">
              Best Day
            </p>
            <div className="flex items-end gap-1.5">
              <span className="text-lg font-bold text-white truncate">
                {bestDay}
              </span>
              <span className="text-xs text-emerald-400 font-semibold mb-0.5">
                {bestScore}
              </span>
            </div>
          </div>

          {/* Streak */}
          <div className="rounded-xl p-3 bg-white/8 border border-white/10 backdrop-blur-sm">
            <p className="text-[10px] uppercase tracking-wider text-white/40 mb-1">
              Streak
            </p>
            <div className="flex items-end gap-1.5">
              <span className="text-2xl font-bold text-white">
                {streakDays}
              </span>
              <Flame className="h-4 w-4 text-orange-400 mb-1" />
              <span className="text-xs text-white/40 mb-0.5">days</span>
            </div>
          </div>
        </div>

        {/* Two-column layout: Trend chart + Dimensions */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-5">
          {/* Mini trend chart */}
          <div className="bg-white/8 rounded-xl p-4 border border-white/10 backdrop-blur-sm">
            <p className="text-[10px] uppercase tracking-wider text-white/40 mb-3">
              4-Week AES Trend
            </p>
            <div className="h-16">
              <MiniTrendChart data={weeklyTrend} />
            </div>
          </div>

          {/* Dimension changes */}
          <div className="bg-white/8 rounded-xl p-4 border border-white/10 backdrop-blur-sm">
            <p className="text-[10px] uppercase tracking-wider text-white/40 mb-2">
              Dimensions
            </p>
            <div className="space-y-0">
              {dimensionChanges.map((dim) => (
                <DimensionRow
                  key={dim.name}
                  name={dim.name}
                  thisWeek={dim.thisWeek}
                  delta={dim.delta}
                  trend={dim.trend}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Achievements */}
        {achievements.length > 0 && (
          <div className="mb-5">
            <p className="text-[10px] uppercase tracking-wider text-white/40 mb-2.5">
              Achievements Unlocked
            </p>
            <div className="flex flex-wrap gap-2">
              {achievements.map((ach) => (
                <div
                  key={ach}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-500/10 border border-amber-500/20"
                >
                  <Trophy className="h-3 w-3 text-amber-400" />
                  <span className="text-xs font-medium text-amber-300">
                    {ach}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Motivational message */}
        <div className="flex items-center gap-3 bg-[#6366f1]/10 rounded-lg px-4 py-3 border border-[#6366f1]/20 mb-4">
          <Star className="h-4 w-4 text-[#818cf8] shrink-0" />
          <p className="text-xs text-white/80 leading-relaxed">
            {motivationalMessage}
          </p>
        </div>

        {/* Branding footer */}
        <div className="flex items-center justify-between pt-3 border-t border-white/5">
          <div className="flex items-center gap-2">
            <div className="h-5 w-5 rounded bg-[#6366f1] flex items-center justify-center">
              <Zap className="h-3 w-3 text-white" />
            </div>
            <span className="text-xs font-semibold text-white/60">
              Measurably
            </span>
          </div>
          <span className="text-[10px] text-white/30">
            measurably.dev
          </span>
        </div>
      </div>
    </div>
  );
}
