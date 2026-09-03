"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Trophy,
  Medal,
  Crown,
  ChevronUp,
  Shield,
  Star,
  Zap,
  TrendingUp,
  TrendingDown,
  Minus,
  ChevronRight,
  Sparkles,
  Award,
  Target,
  BarChart3,
  Flame,
  Users,
} from "lucide-react";
import { FadeIn } from "@/components/ui/fade-in";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoBanner } from "@/components/ui/demo-banner";
import ScoreBadge from "@/components/ui/score-badge";
import { Sparkline } from "@/components/ui/sparkline";
import { useLeaderboard, usePercentiles } from "@/hooks/use-leaderboard";
import type { LeaderboardEntry, LeaderboardDimensionFilter, LeaderboardPeriodFilter } from "@/hooks/use-leaderboard";
import { usePersonalRecords } from "@/hooks/use-personal-records";
import type { PersonalRecord } from "@/hooks/use-personal-records";

// ---------------------------------------------------------------------------
// Dimension icon mapping
// ---------------------------------------------------------------------------

const DIMENSION_ICONS: Record<string, React.ElementType> = {
  Overall: Trophy,
  Specificity: Target,
  "Context Engineering": Zap,
  "Task Decomposition": BarChart3,
  "Iteration Quality": TrendingUp,
  "Token Efficiency": Flame,
  "Output Specification": Star,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function scoreColor(score: number): string {
  if (score >= 86) return "text-emerald-400";
  if (score >= 71) return "text-green-400";
  if (score >= 51) return "text-yellow-400";
  if (score >= 31) return "text-orange-400";
  return "text-red-400";
}

function toolLabel(key: string): string {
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

function isRecentPR(setAt: string): boolean {
  const diff = Date.now() - new Date(setAt).getTime();
  return diff < 7 * 24 * 60 * 60 * 1000;
}

function relativeDate(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  return new Date(iso).toLocaleDateString();
}

// ---------------------------------------------------------------------------
// Period Toggle
// ---------------------------------------------------------------------------

const PERIOD_LABELS: Record<LeaderboardPeriodFilter, string> = {
  "1d":      "Today",
  "7d":      "7 Days",
  "30d":     "30 Days",
  alltime:   "All Time",
  current:   "This Week",
  prev:      "Last Week",
};

function PeriodToggle({
  value,
  onChange,
}: {
  value: LeaderboardPeriodFilter;
  onChange: (v: LeaderboardPeriodFilter) => void;
}) {
  const periods: LeaderboardPeriodFilter[] = ["1d", "7d", "30d", "alltime", "current", "prev"];
  return (
    <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[var(--secondary)]">
      {periods.map((p) => (
        <button
          key={p}
          onClick={() => onChange(p)}
          className={`px-3 py-1.5 rounded-md text-xs font-medium transition-all duration-200 ${
            value === p
              ? "bg-[var(--primary)] text-white shadow-sm"
              : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          }`}
        >
          {PERIOD_LABELS[p]}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dimension Filter Tabs
// ---------------------------------------------------------------------------

const DIMENSION_LABELS: Record<LeaderboardDimensionFilter, string> = {
  overall:              "Overall",
  specificity:          "Specificity",
  contextEngineering:   "Context",
  taskDecomposition:    "Decomposition",
  iterationQuality:     "Iteration",
  tokenEfficiency:      "Efficiency",
  outputSpecification:  "Output",
};

const DIMENSION_FILTER_LIST: LeaderboardDimensionFilter[] = [
  "overall",
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
];

function DimensionFilterTabs({
  value,
  onChange,
}: {
  value: LeaderboardDimensionFilter;
  onChange: (v: LeaderboardDimensionFilter) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {DIMENSION_FILTER_LIST.map((dim) => {
        const Icon = DIMENSION_ICONS[DIMENSION_LABELS[dim]] ?? Trophy;
        const active = value === dim;
        return (
          <button
            key={dim}
            onClick={() => onChange(dim)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all duration-200 border ${
              active
                ? "bg-[var(--primary)] text-white border-[var(--primary)] shadow-sm"
                : "bg-[var(--secondary)] text-[var(--muted-foreground)] border-transparent hover:border-[var(--primary)]/30 hover:text-[var(--foreground)]"
            }`}
          >
            <Icon className="h-3 w-3" />
            {DIMENSION_LABELS[dim]}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Momentum Badge
// ---------------------------------------------------------------------------

function MomentumBadge({ score }: { score: number | undefined }) {
  if (!score || score <= 0) return null;
  // "Hot" threshold: momentum score in top tier (arbitrary display threshold)
  const isHot = score >= 200;
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
        isHot
          ? "text-orange-400 bg-orange-400/10"
          : "text-amber-400 bg-amber-400/10"
      }`}
      title={`Momentum score: ${score.toFixed(1)}`}
    >
      <Flame className="h-2.5 w-2.5" />
      {isHot ? "Hot" : "Rising"}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Privacy Banner
// ---------------------------------------------------------------------------

function PrivacyBanner({ handle }: { handle: string }) {
  return (
    <FadeIn className="rounded-xl border border-[var(--primary)]/15 bg-[var(--primary)]/5 p-4 flex items-center gap-3">
      <Shield className="h-5 w-5 text-[var(--primary)] flex-shrink-0" />
      <p className="text-sm text-[var(--muted-foreground)]">
        Entries use account-linked pseudonymous handles. Your handle:{" "}
        <span className="font-semibold text-[var(--foreground)]">{handle}</span>.
        Raw prompts are not shown on the leaderboard.
      </p>
    </FadeIn>
  );
}

// ---------------------------------------------------------------------------
// Podium
// ---------------------------------------------------------------------------

const PODIUM_COLORS = {
  1: {
    border: "#FFD700",
    bg: "rgba(255, 215, 0, 0.1)",
    glow: "0 0 24px rgba(255, 215, 0, 0.2)",
    icon: Crown,
    iconColor: "text-yellow-400",
  },
  2: {
    border: "#C0C0C0",
    bg: "rgba(192, 192, 192, 0.08)",
    glow: "0 0 20px rgba(192, 192, 192, 0.15)",
    icon: Medal,
    iconColor: "text-gray-300",
  },
  3: {
    border: "#CD7F32",
    bg: "rgba(205, 127, 50, 0.08)",
    glow: "0 0 20px rgba(205, 127, 50, 0.15)",
    icon: Medal,
    iconColor: "text-amber-600",
  },
} as const;

function PodiumCard({
  entry,
  position,
  onBoost,
  boosted,
}: {
  entry: LeaderboardEntry;
  position: 1 | 2 | 3;
  onBoost: () => void;
  boosted: boolean;
}) {
  const config = PODIUM_COLORS[position];
  const Icon = config.icon;
  const isFirst = position === 1;

  return (
    <FadeIn delay={position}>
      <div
        className={`relative glass-card rounded-2xl p-5 flex flex-col items-center text-center transition-transform duration-300 hover:scale-[1.02] ${
          isFirst ? "lg:-mt-4 lg:py-7" : ""
        }`}
        style={{
          borderWidth: "1.5px",
          borderStyle: "solid",
          borderColor: config.border,
          boxShadow: config.glow,
        }}
      >
      {/* Rank badge */}
      <div
        className="absolute -top-3 left-1/2 -translate-x-1/2 w-8 h-8 rounded-full flex items-center justify-center"
        style={{
          background: config.bg,
          border: `2px solid ${config.border}`,
          boxShadow: `0 0 12px ${config.border}44`,
        }}
      >
        <Icon
          className={`h-4 w-4 ${config.iconColor}`}
          style={{ filter: `drop-shadow(0 0 4px ${config.border}88)` }}
        />
      </div>

      {/* Handle */}
      <p className="text-sm font-bold text-[var(--foreground)] mt-4 mb-1">
        {entry.handle}
      </p>

      {/* Score */}
      <div className="mb-2">
        <span
          className={`text-3xl font-black readout ${scoreColor(entry.avgAes)}`}
          style={{ textShadow: `0 0 12px ${config.border}44` }}
        >
          {entry.avgAes}
        </span>
        <span className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider block">
          AES
        </span>
      </div>

      {/* Stats row */}
      <div className="flex items-center gap-4 text-xs text-[var(--muted-foreground)]">
        <span className="flex items-center gap-1">
          <Zap className="h-3 w-3" />
          {entry.promptCount}
        </span>
        <span className="flex items-center gap-1">
          <ChevronUp className="h-3 w-3" />
          {entry.boostCount}
        </span>
      </div>

      {/* Momentum badge */}
      <div className="mt-1">
        <MomentumBadge score={entry.momentumScore} />
      </div>

      {/* Boost button */}
      <button
        onClick={onBoost}
        disabled={boosted || entry.isCurrentUser}
        className={`mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-200 ${
          boosted || entry.isCurrentUser
            ? "bg-[var(--secondary)] text-[var(--muted-foreground)] cursor-not-allowed"
            : "bg-[var(--primary)]/10 text-[var(--primary)] hover:bg-[var(--primary)]/20 hover:scale-105"
        }`}
      >
        <ChevronUp className="h-3.5 w-3.5" />
        {boosted ? "Boosted" : "Boost"}
      </button>
      </div>
    </FadeIn>
  );
}

function LeaderboardPodium({
  entries,
  onBoost,
  boostedIds,
}: {
  entries: LeaderboardEntry[];
  onBoost: (entryId: string) => void;
  boostedIds: Set<string>;
}) {
  const top3 = entries.slice(0, 3);
  if (top3.length < 3) return null;

  // Display order: 2nd, 1st, 3rd
  const displayOrder = [top3[1], top3[0], top3[2]];
  const positions = [2, 1, 3] as const;

  return (
    <FadeIn delay={1}>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
        {displayOrder.map((entry, i) => (
          <PodiumCard
            key={entry.id}
            entry={entry}
            position={positions[i]}
            onBoost={() => onBoost(entry.id)}
            boosted={boostedIds.has(entry.id)}
          />
        ))}
      </div>
    </FadeIn>
  );
}

// ---------------------------------------------------------------------------
// Leaderboard Table
// ---------------------------------------------------------------------------

function DimensionTooltip({ dims }: { dims: Record<string, number> }) {
  const dimNames: Record<string, string> = {
    specificity: "Specificity",
    contextEngineering: "Context",
    taskDecomposition: "Decomposition",
    iterationQuality: "Iteration",
    tokenEfficiency: "Efficiency",
    outputSpecification: "Output",
  };

  return (
    <FadeIn className="absolute top-full left-1/2 -translate-x-1/2 mt-2 z-40 w-56 p-3 rounded-xl glass-card shadow-xl border border-[var(--border)]">
      <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider mb-2 font-semibold">
        Dimensions
      </p>
      <div className="space-y-1.5">
        {Object.entries(dims).map(([key, val]) => (
          <div key={key} className="flex items-center gap-2">
            <span className="text-[10px] text-[var(--muted-foreground)] w-20 truncate">
              {dimNames[key] ?? key}
            </span>
            <div className="flex-1 h-1.5 rounded-full bg-[var(--secondary)] overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-teal-600 to-teal-400"
                style={{ width: `${Math.min(100, val)}%` }}
              />
            </div>
            <span className={`text-[10px] font-semibold readout ${scoreColor(val)}`}>
              {val}
            </span>
          </div>
        ))}
      </div>
    </FadeIn>
  );
}

function LeaderboardRow({
  entry,
  onBoost,
  boosted,
}: {
  entry: LeaderboardEntry;
  onBoost: () => void;
  boosted: boolean;
}) {
  const [showDims, setShowDims] = useState(false);
  const isTopTenPercent = entry.percentile >= 90;

  return (
    <tr
      className={`table-row-hover group relative ${
        entry.isCurrentUser
          ? "bg-[var(--primary)]/5 border-l-2 border-l-[var(--primary)]"
          : ""
      }`}
      onMouseEnter={() => setShowDims(true)}
      onMouseLeave={() => setShowDims(false)}
    >
      {/* Rank */}
      <td className="py-3 px-4 text-sm font-semibold">
        <div className="flex items-center gap-2">
          {entry.rank <= 3 ? (
            <span
              className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold"
              style={{
                background:
                  entry.rank === 1
                    ? "rgba(255, 215, 0, 0.15)"
                    : entry.rank === 2
                    ? "rgba(192, 192, 192, 0.12)"
                    : "rgba(205, 127, 50, 0.12)",
                color:
                  entry.rank === 1
                    ? "#FFD700"
                    : entry.rank === 2
                    ? "#C0C0C0"
                    : "#CD7F32",
                border: `1px solid ${
                  entry.rank === 1
                    ? "rgba(255, 215, 0, 0.3)"
                    : entry.rank === 2
                    ? "rgba(192, 192, 192, 0.2)"
                    : "rgba(205, 127, 50, 0.2)"
                }`,
              }}
            >
              {entry.rank}
            </span>
          ) : (
            <span className="w-7 text-center text-[var(--muted-foreground)] readout">
              {entry.rank}
            </span>
          )}
          {isTopTenPercent && entry.rank > 3 && (
            <Star className="h-3 w-3 text-amber-400" style={{ filter: "drop-shadow(0 0 3px rgba(245,158,11,0.5))" }} />
          )}
        </div>
      </td>

      {/* Handle */}
      <td className="py-3 px-4">
        <div className="flex items-center gap-2 relative">
          <div className="flex flex-col gap-0.5">
            <span
              className={`text-sm font-medium ${
                entry.isCurrentUser ? "text-[var(--primary)] font-semibold" : "text-[var(--foreground)]"
              }`}
            >
              {entry.handle}
              {entry.isCurrentUser && (
                <span className="ml-1.5 text-[10px] font-semibold text-[var(--primary)] bg-[var(--primary)]/10 px-1.5 py-0.5 rounded-full">
                  You
                </span>
              )}
            </span>
            <MomentumBadge score={entry.momentumScore} />
          </div>
          {/* Dimension tooltip */}
          {showDims && Object.keys(entry.dimensionSnapshot).length > 0 && (
            <DimensionTooltip dims={entry.dimensionSnapshot} />
          )}
        </div>
      </td>

      {/* AES */}
      <td className="py-3 px-4">
        <ScoreBadge score={entry.avgAes} size="sm" />
      </td>

      {/* Prompts */}
      <td className="py-3 px-4 text-sm text-[var(--muted-foreground)] readout hidden sm:table-cell">
        {entry.promptCount}
      </td>

      {/* Boosts */}
      <td className="py-3 px-4 text-sm text-[var(--muted-foreground)] hidden md:table-cell">
        <span className="flex items-center gap-1">
          <ChevronUp className="h-3.5 w-3.5" />
          {entry.boostCount}
        </span>
      </td>

      {/* Action */}
      <td className="py-3 px-4">
        <button
          onClick={onBoost}
          disabled={boosted || entry.isCurrentUser}
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold transition-all duration-200 ${
            boosted || entry.isCurrentUser
              ? "bg-[var(--secondary)] text-[var(--muted-foreground)] cursor-not-allowed"
              : "bg-[var(--primary)]/10 text-[var(--primary)] hover:bg-[var(--primary)]/20"
          }`}
        >
          <ChevronUp className="h-3 w-3" />
          {boosted ? "Done" : "Boost"}
        </button>
      </td>
    </tr>
  );
}

function LeaderboardTable({
  entries,
  onBoost,
  boostedIds,
}: {
  entries: LeaderboardEntry[];
  onBoost: (entryId: string) => void;
  boostedIds: Set<string>;
}) {
  // Skip top 3 since they're in the podium
  const tableEntries = entries.slice(3);

  if (tableEntries.length === 0) return null;

  return (
    <FadeIn delay={3}>
      <div className="glass-card rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-[var(--border)]">
                <th className="text-left py-3 px-4 text-[10px] uppercase tracking-wider text-[var(--muted-foreground)] font-semibold">
                  Rank
                </th>
                <th className="text-left py-3 px-4 text-[10px] uppercase tracking-wider text-[var(--muted-foreground)] font-semibold">
                  Handle
                </th>
                <th className="text-left py-3 px-4 text-[10px] uppercase tracking-wider text-[var(--muted-foreground)] font-semibold">
                  AES
                </th>
                <th className="text-left py-3 px-4 text-[10px] uppercase tracking-wider text-[var(--muted-foreground)] font-semibold hidden sm:table-cell">
                  Prompts
                </th>
                <th className="text-left py-3 px-4 text-[10px] uppercase tracking-wider text-[var(--muted-foreground)] font-semibold hidden md:table-cell">
                  Boosts
                </th>
                <th className="text-left py-3 px-4 text-[10px] uppercase tracking-wider text-[var(--muted-foreground)] font-semibold">
                  Action
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {tableEntries.map((entry) => (
                <LeaderboardRow
                  key={entry.id}
                  entry={entry}
                  onBoost={() => onBoost(entry.id)}
                  boosted={boostedIds.has(entry.id)}
                />
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </FadeIn>
  );
}

// ---------------------------------------------------------------------------
// User Rank Card
// ---------------------------------------------------------------------------

function UserRankCard({ entry, total }: { entry: LeaderboardEntry; total: number }) {
  const percentileWidth = `${Math.min(100, Math.max(2, entry.percentile))}%`;

  return (
    <FadeIn delay={4}>
      <div className="gradient-border-card glow-effect p-6">
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-6">
          {/* Rank display */}
          <div className="flex items-center gap-4">
            <div
              className="h-16 w-16 rounded-xl flex items-center justify-center"
              style={{
                background: "linear-gradient(135deg, rgba(13,148,136,0.15), rgba(6,182,212,0.1))",
                border: "1px solid rgba(13,148,136,0.2)",
                boxShadow: "0 0 20px rgba(13,148,136,0.1)",
              }}
            >
              <span className="text-2xl font-black text-gradient readout">
                #{entry.rank}
              </span>
            </div>
            <div>
              <p className="text-lg font-bold text-[var(--foreground)]">
                You are <span className="text-gradient">#{entry.rank}</span> out of {total}
              </p>
              <p className="text-sm text-[var(--muted-foreground)]">
                Top {100 - entry.percentile}% of all participants
              </p>
            </div>
          </div>

          {/* Stats */}
          <div className="flex items-center gap-6 sm:ml-auto">
            <div className="text-center">
              <p className="text-2xl font-bold text-[var(--foreground)] readout">{entry.avgAes}</p>
              <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider">Avg AES</p>
            </div>
            <div className="text-center">
              <p className="text-2xl font-bold text-[var(--foreground)] readout">{entry.promptCount}</p>
              <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider">Prompts</p>
            </div>
          </div>
        </div>

        {/* Percentile bar */}
        <div className="mt-5 space-y-2">
          <div className="flex justify-between text-xs text-[var(--muted-foreground)]">
            <span>Percentile position</span>
            <span className="readout text-[var(--primary)]">{entry.percentile}th</span>
          </div>
          <div className="h-3 rounded-full bg-[var(--secondary)] overflow-hidden">
            <div
              className="h-full rounded-full animate-bar-grow"
              style={{
                width: percentileWidth,
                background: "linear-gradient(90deg, #0d9488, #14b8a6, #06b6d4)",
                boxShadow: "0 0 8px rgba(13,148,136,0.4)",
              }}
            />
          </div>
        </div>

        {/* CTA */}
        <div className="mt-4 flex items-center gap-3">
          <Link
            href="/dashboard/insights"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--primary)] text-white text-sm font-semibold hover:bg-[var(--primary-dark)] transition-colors"
          >
            Improve Your Rank
            <ChevronRight className="h-4 w-4" />
          </Link>
          <Link
            href="/dashboard/analytics"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--secondary)] text-[var(--foreground)] text-sm font-medium hover:bg-[var(--secondary)]/80 transition-colors"
          >
            View Analytics
          </Link>
        </div>
      </div>
    </FadeIn>
  );
}

// ---------------------------------------------------------------------------
// Percentile Panel
// ---------------------------------------------------------------------------

const DIMENSION_KEYS = [
  { key: "specificity",         label: "Specificity",     histKey: "specificity" },
  { key: "contextEngineering",  label: "Context Eng.",    histKey: "contextEngineering" },
  { key: "taskDecomposition",   label: "Task Decomp.",    histKey: "taskDecomposition" },
  { key: "iterationQuality",    label: "Iteration",       histKey: "iterationQuality" },
  { key: "tokenEfficiency",     label: "Token Eff.",      histKey: "tokenEfficiency" },
  { key: "outputSpecification", label: "Output Spec.",    histKey: "outputSpecification" },
] as const;

type DimKey = typeof DIMENSION_KEYS[number]["key"];

function MovementBadge({ direction, delta }: { direction: "up" | "down" | "flat" | "new"; delta: number }) {
  if (direction === "new") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider text-[var(--primary)] bg-[var(--primary)]/10">
        New
      </span>
    );
  }
  if (direction === "up") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold text-emerald-400 bg-emerald-400/10">
        <TrendingUp className="h-2.5 w-2.5" />
        +{delta}
      </span>
    );
  }
  if (direction === "down") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold text-red-400 bg-red-400/10">
        <TrendingDown className="h-2.5 w-2.5" />
        {delta}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold text-[var(--muted-foreground)] bg-[var(--secondary)]">
      <Minus className="h-2.5 w-2.5" />
      No change
    </span>
  );
}

function percentileLabel(pct: number): string {
  if (pct >= 99) return "Top 1%";
  if (pct >= 95) return "Top 5%";
  if (pct >= 90) return "Top 10%";
  if (pct >= 75) return "Top 25%";
  if (pct >= 50) return "Top 50%";
  return `Bottom ${100 - pct}%`;
}

function percentileColor(pct: number): string {
  if (pct >= 90) return "text-emerald-400";
  if (pct >= 75) return "text-green-400";
  if (pct >= 50) return "text-yellow-400";
  if (pct >= 25) return "text-orange-400";
  return "text-red-400";
}

function DimensionPercentileRow({
  label,
  value,
  sparkData,
}: {
  label: string;
  value: number;
  sparkData: number[];
}) {
  return (
    <div className="flex items-center gap-3">
      <span className="text-xs text-[var(--muted-foreground)] w-24 truncate flex-shrink-0">{label}</span>
      <div className="flex-1 h-1.5 rounded-full bg-[var(--secondary)] overflow-hidden">
        <div
          className="h-full rounded-full bg-gradient-to-r from-teal-600 to-teal-400 transition-all duration-700"
          style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
        />
      </div>
      <span className={`text-xs font-bold readout w-14 text-right flex-shrink-0 ${percentileColor(value)}`}>
        {percentileLabel(value)}
      </span>
      <div className="flex-shrink-0">
        <Sparkline data={sparkData.length >= 2 ? sparkData : [value, value]} width={64} height={20} />
      </div>
    </div>
  );
}

function PercentilePanel() {
  const { current, history, isLoading } = usePercentiles(8);

  if (isLoading) {
    return (
      <FadeIn delay={5}>
        <div className="glass-card rounded-2xl p-6 space-y-3">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-12 w-full" />
          <div className="space-y-2">
            {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-6 w-full" />)}
          </div>
        </div>
      </FadeIn>
    );
  }

  if (!current) {
    return (
      <FadeIn delay={5}>
        <div className="glass-card rounded-2xl p-6 text-center text-sm text-[var(--muted-foreground)]">
          <Users className="h-8 w-8 mx-auto mb-2 opacity-40" />
          <p>Complete more prompts to unlock your peer percentile ranking.</p>
        </div>
      </FadeIn>
    );
  }

  // Extract sparkline data per dimension from history
  const sparkFor = (dimKey: DimKey): number[] =>
    history.map((w) => w.dimensions[dimKey] ?? 0);
  const overallSpark = history.map((w) => w.overall);

  return (
    <FadeIn delay={5}>
      <div className="glass-card rounded-2xl p-6 space-y-5">
        {/* Header */}
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-[var(--foreground)] flex items-center gap-2">
            <Users className="h-5 w-5 text-[var(--primary)]" />
            <span className="readout uppercase tracking-wider text-sm">Peer Percentile Ranking</span>
          </h2>
          <MovementBadge direction={current.movement.overall} delta={current.movement.delta} />
        </div>

        {/* Overall hero */}
        <div
          className="rounded-xl p-4 flex items-center gap-5"
          style={{
            background: "linear-gradient(135deg, rgba(13,148,136,0.08), rgba(6,182,212,0.05))",
            border: "1px solid rgba(13,148,136,0.2)",
          }}
        >
          <div className="text-center flex-shrink-0">
            <p className={`text-4xl font-black readout ${percentileColor(current.overall)}`}>
              {current.overall}
              <span className="text-lg align-top mt-1 font-bold">th</span>
            </p>
            <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider">
              Overall Percentile
            </p>
          </div>

          <div className="flex-1">
            <p className={`text-base font-semibold ${percentileColor(current.overall)}`}>
              {percentileLabel(current.overall)}
            </p>
            <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
              You outperform {current.overall}% of all participants
              {current.rank ? ` · Rank #${current.rank}` : ""}
            </p>
            {overallSpark.length >= 2 && (
              <div className="mt-2">
                <Sparkline data={overallSpark} width={120} height={28} color="#14b8a6" />
              </div>
            )}
          </div>
        </div>

        {/* Per-dimension leaderboards */}
        <div>
          <p className="text-[10px] uppercase tracking-wider text-[var(--muted-foreground)] font-semibold mb-3">
            Dimension Rankings
          </p>
          <div className="space-y-3">
            {DIMENSION_KEYS.map(({ key, label, histKey }) => (
              <DimensionPercentileRow
                key={key}
                label={label}
                value={current.dimensions[key] ?? 0}
                sparkData={sparkFor(histKey as DimKey)}
              />
            ))}
          </div>
        </div>

        {/* Pro upsell hint */}
        <p className="text-[11px] text-[var(--muted-foreground)] border-t border-[var(--border)] pt-3">
          <span className="font-semibold text-[var(--primary)]">Pro tip:</span> Improve your{" "}
          <span className="font-medium text-[var(--foreground)]">
            {DIMENSION_KEYS.reduce((worst, d) =>
              (current.dimensions[d.key] ?? 0) < (current.dimensions[worst.key] ?? 0) ? d : worst
            ).label}
          </span>{" "}
          score to climb the leaderboard.
        </p>
      </div>
    </FadeIn>
  );
}

// ---------------------------------------------------------------------------
// Personal Records
// ---------------------------------------------------------------------------

function PRCard({ record, index }: { record: PersonalRecord; index: number }) {
  const recent = isRecentPR(record.setAt);
  const Icon = DIMENSION_ICONS[record.dimension] ?? Star;
  const improvement =
    record.previousRecord !== null ? record.recordScore - record.previousRecord : null;

  const fadeDelay = Math.min(index + 1, 7);

  return (
    <FadeIn delay={fadeDelay}>
      <div
        className="glass-card rounded-xl p-4 relative overflow-hidden transition-all duration-300 hover:scale-[1.02]"
        style={
          recent
            ? {
                borderColor: "rgba(255, 215, 0, 0.25)",
                boxShadow: "0 0 20px rgba(255, 215, 0, 0.08)",
              }
            : {}
        }
      >
      {/* Recent PR badge */}
      {recent && (
        <div className="absolute top-2 right-2">
          <span
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider text-yellow-400 bg-yellow-400/10"
            style={{ boxShadow: "0 0 8px rgba(255, 215, 0, 0.2)" }}
          >
            <Sparkles className="h-2.5 w-2.5" />
            New PR!
          </span>
        </div>
      )}

      {/* Recent glow overlay */}
      {recent && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{ background: "rgba(255, 215, 0, 0.02)" }}
        />
      )}

      <div className="relative">
        <div className="flex items-center gap-3 mb-3">
          <div
            className="h-9 w-9 rounded-lg flex items-center justify-center bg-[var(--primary)]/10"
            style={{ boxShadow: "0 0 8px rgba(13, 148, 136, 0.15)" }}
          >
            <Icon className="h-4.5 w-4.5 text-[var(--primary)]" />
          </div>
          <div className="flex-1 min-w-0">
            <h4 className="text-sm font-semibold text-[var(--foreground)] truncate">
              {record.dimension}
            </h4>
            <p className="text-[10px] text-[var(--muted-foreground)]">
              {relativeDate(record.setAt)}
              {record.tool && (
                <span className="ml-1.5">
                  via {toolLabel(record.tool)}
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-end justify-between">
          <div>
            <span className={`text-2xl font-black readout ${scoreColor(record.recordScore)}`}>
              {record.recordScore}
            </span>
            <span className="text-[10px] text-[var(--muted-foreground)] ml-1">/ 100</span>
          </div>
          {improvement !== null && improvement > 0 && (
            <span className="text-xs font-semibold text-emerald-400 flex items-center gap-0.5">
              <TrendingUp className="h-3 w-3" />
              +{improvement}
            </span>
          )}
        </div>
      </div>
      </div>
    </FadeIn>
  );
}

function PersonalRecordsSection({ records }: { records: PersonalRecord[] }) {
  return (
    <FadeIn delay={5}>
      <h2 className="text-lg font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
        <Award
          className="h-5 w-5 text-amber-400"
          style={{ filter: "drop-shadow(0 0 4px rgba(245,158,11,0.4))" }}
        />
        <span className="readout uppercase tracking-wider text-sm">Personal Records</span>
        <span className="text-xs font-normal text-[var(--muted-foreground)] ml-1">
          ({records.length})
        </span>
      </h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        {records.map((r, i) => (
          <PRCard key={r.dimension} record={r} index={i} />
        ))}
      </div>
    </FadeIn>
  );
}

// ---------------------------------------------------------------------------
// Main Content
// ---------------------------------------------------------------------------

export function LeaderboardContent() {
  const [period, setPeriod] = useState<LeaderboardPeriodFilter>("current");
  const [dimension, setDimension] = useState<LeaderboardDimensionFilter>("overall");
  const {
    entries,
    userEntry,
    isLoading,
    isDemo,
    boostEntry,
    boostedIds,
  } = useLeaderboard({ period, dimension });
  const { records, isLoading: prLoading } = usePersonalRecords();

  if (isLoading || prLoading) {
    return (
      <div className="max-w-6xl mx-auto space-y-6">
        <Skeleton className="h-12 w-60" />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Skeleton className="h-48" />
          <Skeleton className="h-56" />
          <Skeleton className="h-48" />
        </div>
        <Skeleton className="h-64" />
        <Skeleton className="h-40" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      </div>
    );
  }

  const userHandle = userEntry?.handle ?? "Anonymous";

  return (
    <div className="max-w-6xl mx-auto space-y-8">
      {/* Controls: dimension filter + period toggle */}
      <FadeIn>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <DimensionFilterTabs value={dimension} onChange={setDimension} />
          <PeriodToggle value={period} onChange={setPeriod} />
        </div>
      </FadeIn>

      {/* Demo banner */}
      {isDemo && <DemoBanner />}

      {/* Privacy banner */}
      <PrivacyBanner handle={userHandle} />

      {/* Podium: Top 3 */}
      <LeaderboardPodium
        entries={entries}
        onBoost={boostEntry}
        boostedIds={boostedIds}
      />

      {/* Full table */}
      <LeaderboardTable
        entries={entries}
        onBoost={boostEntry}
        boostedIds={boostedIds}
      />

      {/* User rank card */}
      {userEntry && (
        <UserRankCard entry={userEntry} total={entries.length} />
      )}

      {/* Peer Percentile Ranking Panel */}
      <PercentilePanel />

      {/* Personal Records */}
      <PersonalRecordsSection records={records} />

      {/* Stats footer */}
      <FadeIn delay={7} className="glass-card rounded-xl p-4 flex flex-wrap items-center gap-6 text-xs text-[var(--muted-foreground)]">
        <span className="flex items-center gap-1.5">
          <span className="lumi-dot" />
          Participants: <strong className="text-[var(--foreground)]">{entries.length}</strong>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="lumi-dot" />
          Avg AES:{" "}
          <strong className="text-[var(--foreground)]">
            {entries.length > 0
              ? Math.round(entries.reduce((s, e) => s + e.avgAes, 0) / entries.length)
              : 0}
          </strong>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="lumi-dot" />
          Total boosts:{" "}
          <strong className="text-[var(--foreground)]">
            {entries.reduce((s, e) => s + e.boostCount, 0)}
          </strong>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="lumi-dot" />
          Period: <strong className="text-[var(--foreground)]">{PERIOD_LABELS[period]}</strong>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="lumi-dot" />
          Dimension: <strong className="text-[var(--foreground)]">{DIMENSION_LABELS[dimension]}</strong>
        </span>
      </FadeIn>
    </div>
  );
}
