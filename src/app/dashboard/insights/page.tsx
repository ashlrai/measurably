"use client";

import { Suspense, useMemo } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import {
  Lightbulb,
  TrendingUp,
  TrendingDown,
  Minus,
  Trophy,
  Target,
  Users,
  Sparkles,
  GraduationCap,
  BookTemplate,
  ArrowUp,
  AlertTriangle,
  CheckCircle2,
  Circle,
  Route,
  ChevronRight,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoBanner } from "@/components/ui/demo-banner";
import {
  useInsights,
  useDashboardOverview,
} from "@/hooks/use-dashboard-data";
import { UpgradeGate } from "@/components/upgrade-gate";
import { FadeIn } from "@/components/ui/fade-in";
import WeeklyReport from "@/components/weekly-report";
import { getTopCoachingTips, getDimensionCoachingTips } from "@/lib/coaching/tips";
import type { PromptScore, DimensionKey } from "@/lib/scoring/types";
import { dimensionScores as mockDimensionScores } from "@/lib/mock-data";
import type { DimensionScores } from "@/lib/mock-data";
import { TabNav } from "@/components/ui/tab-nav";
import { TemplatesContent } from "./templates-content";

// ---------------------------------------------------------------------------
// Convert flat DimensionScores → PromptScore shape for coaching API
// ---------------------------------------------------------------------------

const DIMENSION_LABELS: Record<DimensionKey, string> = {
  specificity: "Specificity",
  contextEngineering: "Context Engineering",
  taskDecomposition: "Task Decomposition",
  iterationQuality: "Iteration Quality",
  tokenEfficiency: "Token Efficiency",
  outputSpecification: "Output Specification",
};

function buildPromptScoreFromDimensions(
  dims: Record<string, number>,
): PromptScore {
  const dimensions = {} as PromptScore["dimensions"];
  for (const key of Object.keys(dims) as DimensionKey[]) {
    dimensions[key] = {
      name: DIMENSION_LABELS[key] ?? key,
      score: dims[key],
      feedback: "",
      tips: [],
    };
  }
  const scores = Object.values(dims);
  const overall =
    scores.length > 0
      ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
      : 0;
  return {
    overall,
    dimensions,
    promptLength: 0,
    estimatedTokens: 0,
    timestamp: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Dynamic Featured Insight
// ---------------------------------------------------------------------------

const FEATURED_INSIGHT_COPY: Record<string, { title: string; body: (score: number) => string }> = {
  specificity: {
    title: "Specificity is Your Superpower",
    body: (score) => `Your Specificity score of ${score} puts you ahead of most users. To amplify this, pair it with clear Output Specification — defining exactly what format you want alongside your precise requests consistently produces the highest AES scores.`,
  },
  contextEngineering: {
    title: "Context is Your Edge",
    body: (score) => `You're excelling at Context Engineering (${score}). Build on this by adding Task Decomposition — breaking complex requests into numbered steps with your rich context background multiplies AI accuracy significantly.`,
  },
  taskDecomposition: {
    title: "Structured Thinking Pays Off",
    body: (score) => `Your Task Decomposition score of ${score} is a real strength. To take it further, focus on Output Specification — telling the AI exactly what format you want for each step unlocks even sharper, more usable responses.`,
  },
  iterationQuality: {
    title: "Iteration Quality Drives Growth",
    body: (score) => `Strong Iteration Quality (${score}) means your follow-up prompts are effective. Combine this with better Specificity in your opening prompt and you'll need fewer rounds to reach the answer you want.`,
  },
  tokenEfficiency: {
    title: "Lean Prompts, Strong Results",
    body: (score) => `Your Token Efficiency score of ${score} shows you write tight, focused prompts. Adding a bit more Context Engineering — one sentence of role or goal framing — often boosts output quality without ballooning length.`,
  },
  outputSpecification: {
    title: "Output Clarity is a Real Advantage",
    body: (score) => `Scoring ${score} on Output Specification means the AI knows exactly what to deliver. Pair this with stronger Task Decomposition — numbering or bullet-pointing your sub-goals — for consistently structured, actionable responses.`,
  },
};

function buildFeaturedInsight(dims: Record<string, number>): { title: string; body: string; bestDim: string; bestScore: number } | null {
  const entries = Object.entries(dims).filter(([, v]) => v > 0);
  if (entries.length === 0) return null;
  const [bestKey, bestScore] = entries.sort(([, a], [, b]) => b - a)[0];
  const copy = FEATURED_INSIGHT_COPY[bestKey];
  if (!copy) return null;
  return { title: copy.title, body: copy.body(bestScore), bestDim: bestKey, bestScore };
}

function PercentileBar({ percentile }: { percentile: number }) {
  const barColor =
    percentile >= 70
      ? "linear-gradient(90deg, #34d399, #10b981, #059669)"
      : percentile >= 50
      ? "linear-gradient(90deg, #14b8a6, #0d9488, #0f766e)"
      : "linear-gradient(90deg, #fbbf24, #f59e0b, #d97706)";

  return (
    <div className="w-full h-2.5 rounded-full bg-[var(--secondary)] overflow-hidden">
      <div
        className="h-full rounded-full transition-all duration-1000"
        style={{ width: `${Math.round(percentile)}%`, background: barColor }}
      />
    </div>
  );
}

function TrendIcon({ trend }: { trend: "up" | "down" | "stable" }) {
  if (trend === "up")
    return <TrendingUp className="h-4 w-4 text-emerald-400" />;
  if (trend === "down")
    return <TrendingDown className="h-4 w-4 text-red-400" />;
  return <Minus className="h-4 w-4 text-[var(--muted-foreground)]" />;
}

function SectionLabel({
  icon: Icon,
  iconColorClass,
  iconBgClass,
  title,
  subtitle,
}: {
  icon: React.ComponentType<{ className?: string }>;
  iconColorClass: string;
  iconBgClass: string;
  title: string;
  subtitle?: string;
}) {
  return (
    <div className="mb-5">
      <div className="flex items-center gap-2.5 mb-1">
        <div
          className={`h-7 w-7 rounded-lg flex items-center justify-center ${iconBgClass}`}
        >
          <Icon className={`h-4 w-4 ${iconColorClass}`} />
        </div>
        <h2 className="text-sm font-bold text-[var(--foreground)] tracking-tight">
          {title}
        </h2>
      </div>
      {subtitle && (
        <p className="text-xs text-[var(--muted-foreground)] ml-[38px]">
          {subtitle}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Skeleton
// ---------------------------------------------------------------------------

function InsightSkeleton() {
  return (
    <div className="space-y-6">
      <div className="glass-card rounded-xl p-6">
        <div className="flex items-center gap-3 mb-4">
          <Skeleton className="h-10 w-10" />
          <div>
            <Skeleton className="h-5 w-56 mb-1" />
            <Skeleton className="h-3 w-40" />
          </div>
        </div>
        <Skeleton className="h-16 w-full" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="glass-card rounded-xl p-6">
          <Skeleton className="h-4 w-36 mb-4" />
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full mb-3" />
          ))}
        </div>
        <div className="glass-card rounded-xl p-6">
          <Skeleton className="h-4 w-44 mb-4" />
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-20 w-full mb-3" />
          ))}
        </div>
      </div>
      <div className="glass-card rounded-xl p-6">
        <Skeleton className="h-4 w-32 mb-5" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
      </div>
    </div>
  );
}

// Computed once at module load — day-of-year used to rotate coaching tips
// so returning users see fresh advice without a DB call.
const DAY_OF_YEAR = Math.floor(
  (Date.now() - new Date(new Date().getFullYear(), 0, 0).getTime()) / 86400000
);

// ---------------------------------------------------------------------------
// Coaching section
// ---------------------------------------------------------------------------

function PriorityBadge({ priority }: { priority: "high" | "medium" | "low" }) {
  const config = {
    high: {
      icon: AlertTriangle,
      bg: "bg-red-500/10",
      border: "border-red-500/20",
      text: "text-red-400",
      label: "High Priority",
      dot: "bg-red-400",
    },
    medium: {
      icon: Circle,
      bg: "bg-amber-500/10",
      border: "border-amber-500/20",
      text: "text-amber-400",
      label: "Medium Priority",
      dot: "bg-amber-400",
    },
    low: {
      icon: CheckCircle2,
      bg: "bg-cyan-500/10",
      border: "border-cyan-500/20",
      text: "text-cyan-400",
      label: "Quick Win",
      dot: "bg-cyan-400",
    },
  }[priority];

  return (
    <span
      className={`inline-flex items-center gap-1.5 text-[10px] font-semibold px-2.5 py-1 rounded-full border ${config.bg} ${config.border} ${config.text}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${config.dot}`} />
      {config.label}
    </span>
  );
}

function scoreBarGradient(score: number): string {
  if (score < 30) return "linear-gradient(90deg, #ef4444, #f59e0b)";
  if (score < 50) return "linear-gradient(90deg, #f59e0b, #eab308)";
  if (score < 70) return "linear-gradient(90deg, #eab308, #84cc16)";
  return "linear-gradient(90deg, #22c55e, #10b981)";
}

function CoachingSection({
  dimensionScores,
  isDemo,
}: {
  dimensionScores: DimensionScores;
  isDemo: boolean;
}) {
  // Use real dimension data when available, fall back to mock for demo users
  const scores = isDemo ? mockDimensionScores : dimensionScores;
  const promptScore = buildPromptScoreFromDimensions(scores);
  const allTips = getTopCoachingTips(promptScore, 6);

  // Rotate tips by day-of-year so returning users see fresh coaching advice.
  const tips = useMemo(
    () => allTips.length > 0
      ? allTips.map((_, i, arr) => arr[(i + DAY_OF_YEAR) % arr.length])
      : allTips,
    [allTips]
  );

  if (tips.length === 0) {
    return (
      <FadeIn className="glass-card rounded-xl p-6">
        <SectionLabel
          icon={GraduationCap}
          iconColorClass="text-emerald-400"
          iconBgClass="bg-emerald-500/10"
          title="Coaching"
        />
        <p className="text-sm text-[var(--muted-foreground)]">
          All your dimensions are above 80 -- you&apos;re in great shape!
          Keep refining and experimenting with advanced techniques.
        </p>
      </FadeIn>
    );
  }

  return (
    <FadeIn>
      <SectionLabel
        icon={GraduationCap}
        iconColorClass="text-[var(--primary)]"
        iconBgClass="bg-[var(--primary)]/10"
        title="Dimension Coaching"
        subtitle="Targeted tips for your weakest dimensions, ranked by potential impact"
      />

      <div className="space-y-3">
        {tips.map((tip, idx) => (
          <div
            key={tip.dimension}
            className="glass-card rounded-xl p-5 hover:border-[var(--primary)]/30 transition-all duration-300"
            style={{ animationDelay: `${idx * 100}ms` }}
          >
            <div className="flex items-start gap-4">
              {/* Priority icon area */}
              <div
                className={`shrink-0 h-9 w-9 rounded-lg flex items-center justify-center ${
                  tip.priority === "high"
                    ? "bg-red-500/10"
                    : tip.priority === "medium"
                    ? "bg-amber-500/10"
                    : "bg-cyan-500/10"
                }`}
              >
                {tip.priority === "high" ? (
                  <AlertTriangle className="h-4.5 w-4.5 text-red-400" />
                ) : tip.priority === "medium" ? (
                  <Circle className="h-4.5 w-4.5 text-amber-400" />
                ) : (
                  <CheckCircle2 className="h-4.5 w-4.5 text-cyan-400" />
                )}
              </div>

              <div className="flex-1 min-w-0">
                {/* Title row */}
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span className="text-sm font-bold text-[var(--foreground)]">
                      {tip.dimension}
                    </span>
                    <PriorityBadge priority={tip.priority} />
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-xs font-semibold text-[var(--foreground)]">
                      {tip.currentScore}
                    </span>
                    <span className="text-[10px] text-[var(--muted-foreground)]">
                      / 100
                    </span>
                  </div>
                </div>

                {/* Score bar with gradient fill */}
                <div className="w-full h-2 rounded-full bg-[var(--secondary)] overflow-hidden mb-3">
                  <div
                    className="h-full rounded-full transition-all duration-700"
                    style={{
                      width: `${tip.currentScore}%`,
                      background: scoreBarGradient(tip.currentScore),
                    }}
                  />
                </div>

                {/* Tip text */}
                <p className="text-xs text-[var(--muted-foreground)] leading-relaxed mb-3">
                  {tip.tip}
                </p>

                {/* Potential gain */}
                <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/15">
                  <ArrowUp className="h-3 w-3 text-emerald-400" />
                  <span className="text-[11px] text-emerald-400 font-semibold">
                    Potential gain: +{tip.potentialGain} points
                  </span>
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </FadeIn>
  );
}

// ---------------------------------------------------------------------------
// Learning Path section
// ---------------------------------------------------------------------------

const DIMENSION_WEIGHTS: Record<DimensionKey, number> = {
  specificity: 0.20,
  contextEngineering: 0.20,
  outputSpecification: 0.20,
  taskDecomposition: 0.15,
  tokenEfficiency: 0.15,
  iterationQuality: 0.10,
};

const DIMENSION_ICONS: Record<DimensionKey, string> = {
  specificity: "\uD83D\uDD0D",
  contextEngineering: "\uD83D\uDCCB",
  outputSpecification: "\uD83C\uDFAF",
  taskDecomposition: "\uD83E\uDDE9",
  tokenEfficiency: "\u26A1",
  iterationQuality: "\uD83D\uDD04",
};

interface LearningStep {
  dimensionKey: DimensionKey;
  label: string;
  icon: string;
  currentScore: number;
  targetScore: number;
  estimatedGain: number;
  tips: string[];
}

function buildLearningPath(
  dims: Record<string, number>,
): { steps: LearningStep[]; currentAES: number; projectedAES: number } {
  // Calculate current weighted AES
  const currentAES = Math.round(
    Object.entries(DIMENSION_WEIGHTS).reduce(
      (sum, [key, weight]) => sum + (dims[key as DimensionKey] ?? 50) * weight,
      0,
    ),
  );

  // Sort dimensions by score ascending, pick weakest 3
  const sorted = (Object.keys(DIMENSION_WEIGHTS) as DimensionKey[])
    .map((key) => ({
      key,
      score: dims[key] ?? 50,
      weight: DIMENSION_WEIGHTS[key],
    }))
    .sort((a, b) => a.score - b.score)
    .slice(0, 3);

  // Build a PromptScore so we can pull coaching tips
  const promptScore = buildPromptScoreFromDimensions(dims);

  let totalGain = 0;
  const steps: LearningStep[] = sorted.map((dim) => {
    // Target: move up ~15 points, capped at 100
    const targetScore = Math.min(100, dim.score + 15);
    const scoreDelta = targetScore - dim.score;
    const estimatedGain = Math.round(scoreDelta * dim.weight * 10) / 10;
    totalGain += estimatedGain;

    // Get 2 coaching tips for this dimension
    const allDimTips = getDimensionCoachingTips(promptScore, dim.key);
    const tipTexts = allDimTips.slice(0, 2).map((t) => t.tip);

    return {
      dimensionKey: dim.key,
      label: DIMENSION_LABELS[dim.key],
      icon: DIMENSION_ICONS[dim.key],
      currentScore: dim.score,
      targetScore,
      estimatedGain,
      tips: tipTexts,
    };
  });

  return {
    steps,
    currentAES,
    projectedAES: Math.round((currentAES + totalGain) * 10) / 10,
  };
}

function LearningPathSection({
  dimensionScores,
  isDemo,
}: {
  dimensionScores: DimensionScores;
  isDemo: boolean;
}) {
  const scores = isDemo ? mockDimensionScores : dimensionScores;
  const { steps, currentAES, projectedAES } = buildLearningPath(scores);
  const totalGain = Math.round((projectedAES - currentAES) * 10) / 10;

  if (steps.length === 0) return null;

  return (
      <FadeIn>
        <SectionLabel
          icon={Route}
          iconColorClass="text-cyan-400"
          iconBgClass="bg-cyan-500/10"
          title="Your Learning Path"
          subtitle="A personalized roadmap based on your weakest dimensions"
        />

        {/* Steps */}
        <div className="relative space-y-4">
          {/* Vertical connector line */}
          <div className="absolute left-[22px] top-8 bottom-24 w-0.5 bg-gradient-to-b from-[var(--primary)]/40 via-[var(--primary)]/20 to-transparent hidden sm:block" />

          {steps.map((step, idx) => {
            const progress = step.targetScore > 0
              ? Math.round((step.currentScore / step.targetScore) * 100)
              : 0;
            return (
              <div
                key={step.dimensionKey}
                className="glass-card rounded-xl p-5 hover:border-[var(--primary)]/30 transition-all duration-300 relative"
                style={{ animationDelay: `${idx * 120}ms` }}
              >
                <div className="flex items-start gap-4">
                  {/* Step number */}
                  <div className="shrink-0 relative z-10">
                    <div className="h-11 w-11 rounded-xl bg-gradient-to-br from-[var(--primary)] to-cyan-500 flex items-center justify-center text-white text-sm font-bold shadow-lg shadow-teal-500/20">
                      {idx + 1}
                    </div>
                  </div>

                  <div className="flex-1 min-w-0">
                    {/* Header */}
                    <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-base">{step.icon}</span>
                        <h3 className="text-sm font-bold text-[var(--foreground)]">
                          {idx === 0
                            ? "Master"
                            : idx === 1
                            ? "Improve"
                            : "Sharpen"}{" "}
                          {step.label}
                        </h3>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-[var(--foreground)]">
                          {step.currentScore}
                        </span>
                        <ChevronRight className="h-3 w-3 text-[var(--muted-foreground)]" />
                        <span className="text-xs font-semibold text-[var(--primary)]">
                          {step.targetScore}
                        </span>
                      </div>
                    </div>

                    {/* Progress bar: current → target */}
                    <div className="relative w-full h-2 rounded-full bg-[var(--secondary)] overflow-hidden mb-3">
                      <div
                        className="absolute inset-y-0 left-0 rounded-full transition-all duration-700"
                        style={{
                          width: `${step.currentScore}%`,
                          background: scoreBarGradient(step.currentScore),
                        }}
                      />
                      {/* Target marker */}
                      <div
                        className="absolute top-0 bottom-0 w-0.5 bg-[var(--primary)]"
                        style={{ left: `${step.targetScore}%` }}
                      >
                        <div className="absolute -top-0.5 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-[var(--primary)]" />
                      </div>
                    </div>

                    {/* Insight line */}
                    <p className="text-xs text-[var(--muted-foreground)] mb-3 leading-relaxed">
                      {step.currentScore < 50
                        ? `Focusing on ${step.label.toLowerCase()} is your biggest lever for AES improvement`
                        : step.currentScore < 70
                        ? `Pushing ${step.label.toLowerCase()} to ${step.targetScore} will unlock noticeable gains`
                        : `Fine-tuning ${step.label.toLowerCase()} will round out your overall score`}
                    </p>

                    {/* Tips */}
                    <div className="space-y-2 mb-3">
                      {step.tips.map((tip, tipIdx) => (
                        <div
                          key={tipIdx}
                          className="flex items-start gap-2 bg-[var(--secondary)]/30 rounded-lg p-3 border border-[var(--border)]/50"
                        >
                          <span className="shrink-0 mt-0.5 h-4 w-4 rounded-full bg-[var(--primary)]/10 flex items-center justify-center">
                            <span className="h-1.5 w-1.5 rounded-full bg-[var(--primary)]" />
                          </span>
                          <span className="text-xs text-[var(--foreground)] leading-relaxed">
                            {tip}
                          </span>
                        </div>
                      ))}
                    </div>

                    {/* Estimated gain badge */}
                    <div className="flex items-center justify-between">
                      <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/15">
                        <ArrowUp className="h-3 w-3 text-emerald-400" />
                        <span className="text-[11px] text-emerald-400 font-semibold">
                          Estimated AES gain: +{step.estimatedGain} points
                        </span>
                      </div>
                      <span className="text-[10px] text-[var(--muted-foreground)]">
                        {progress}% to target
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}

          {/* Projected total */}
          <div className="gradient-border-card p-5">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-emerald-500/10 flex items-center justify-center">
                  <TrendingUp className="h-5 w-5 text-emerald-400" />
                </div>
                <div>
                  <p className="text-xs text-[var(--muted-foreground)] font-medium uppercase tracking-wider">
                    Projected AES after completing path
                  </p>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="text-lg font-bold text-[var(--foreground)]">
                      {currentAES}
                    </span>
                    <ChevronRight className="h-4 w-4 text-[var(--muted-foreground)]" />
                    <span className="text-lg font-bold text-gradient">
                      {Math.round(projectedAES)}
                    </span>
                    <span className="text-sm font-semibold text-emerald-400">
                      (+{totalGain > 0 ? totalGain.toFixed(1) : "0"} points)
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </FadeIn>
  );
}

// ---------------------------------------------------------------------------
// Coaching Tips tab content
// ---------------------------------------------------------------------------

function CoachingTipsContent() {
  const { data, loading, isDemo } = useInsights();
  const { data: overviewData, isDemo: overviewIsDemo } =
    useDashboardOverview();
  const { weeklyInsight } = data;
  const featuredInsight = useMemo(
    () => buildFeaturedInsight(overviewIsDemo ? (mockDimensionScores as Record<string, number>) : (overviewData.dimensionScores as Record<string, number>)),
    [overviewData.dimensionScores, overviewIsDemo]
  );

  if (loading) return <InsightSkeleton />;

  return (
    <>
      {isDemo && <DemoBanner />}

      {/* Weekly Report Card -- hero section */}
      <WeeklyReport />

      {/* Coaching Section */}
      <CoachingSection
        dimensionScores={overviewData.dimensionScores}
        isDemo={overviewIsDemo}
      />

      {/* Learning Path Section */}
      <LearningPathSection
        dimensionScores={overviewData.dimensionScores}
        isDemo={overviewIsDemo}
      />

      {/* Weekly Report Summary */}
      <FadeIn delay={1} className="glass-card rounded-xl p-6">
        <div className="flex items-center gap-3 mb-4">
          <div className="h-10 w-10 rounded-lg bg-amber-500/10 flex items-center justify-center">
            <Sparkles className="h-5 w-5 text-amber-400" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[var(--foreground)] tracking-tight">
              Weekly AI Effectiveness Report
            </h2>
            <p className="text-xs text-[var(--muted-foreground)]">
              {(() => {
                const now = new Date();
                const day = now.getDay();
                const start = new Date(now);
                start.setDate(now.getDate() - (day === 0 ? 6 : day - 1));
                const end = new Date(start);
                end.setDate(start.getDate() + 6);
                const fmt = (d: Date) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
                return `Week of ${fmt(start)} - ${fmt(end)}`;
              })()}
            </p>
          </div>
        </div>
        <p className="text-sm text-[var(--foreground)] leading-relaxed bg-[var(--secondary)]/30 rounded-lg p-4 border border-[var(--border)]/50">
          {weeklyInsight.summary}
        </p>
      </FadeIn>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Top Patterns */}
        <FadeIn delay={2} className="glass-card rounded-xl p-6">
          <SectionLabel
            icon={Trophy}
            iconColorClass="text-amber-400"
            iconBgClass="bg-amber-500/10"
            title="Your Top Patterns"
            subtitle="Things you consistently do well"
          />
          <ul className="space-y-3">
            {weeklyInsight.topPatterns.map((pattern, i) => {
              const colors = [
                "bg-emerald-500 text-white",
                "bg-cyan-500 text-white",
                "bg-cyan-500 text-white",
                "bg-amber-500 text-white",
                "bg-rose-500 text-white",
              ];
              return (
                <li
                  key={i}
                  className="flex items-start gap-3 bg-[var(--secondary)]/30 rounded-lg p-3 border border-[var(--border)]/50 hover:border-[var(--primary)]/20 transition-colors"
                >
                  <span
                    className={`shrink-0 h-6 w-6 rounded-full flex items-center justify-center text-[10px] font-bold ${
                      colors[i % colors.length]
                    }`}
                  >
                    {i + 1}
                  </span>
                  <span className="text-sm text-[var(--foreground)] leading-relaxed">
                    {pattern}
                  </span>
                </li>
              );
            })}
          </ul>
        </FadeIn>

        {/* Growth Opportunities */}
        <FadeIn delay={3} className="glass-card rounded-xl p-6">
          <SectionLabel
            icon={Target}
            iconColorClass="text-[var(--primary)]"
            iconBgClass="bg-[var(--primary)]/10"
            title="Growth Opportunities"
            subtitle="Where you can improve with specific tips"
          />
          <div className="space-y-4">
            {weeklyInsight.growthOpportunities.map((opp) => (
              <div
                key={opp.area}
                className="bg-[var(--secondary)]/30 rounded-lg p-4 border border-[var(--border)]/50 hover:border-[var(--primary)]/20 transition-colors"
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-semibold text-[var(--foreground)]">
                    {opp.area}
                  </span>
                  <span className="text-xs font-medium text-[var(--primary)]">
                    {opp.percentile}th percentile
                  </span>
                </div>
                <PercentileBar percentile={opp.percentile} />
                <p className="text-xs text-[var(--muted-foreground)] mt-2 leading-relaxed">
                  {opp.tip}
                </p>
              </div>
            ))}
          </div>
        </FadeIn>
      </div>

      {/* Comparative Stats */}
      <FadeIn delay={4} className="glass-card rounded-xl p-6">
        <SectionLabel
          icon={Users}
          iconColorClass="text-[var(--primary)]"
          iconBgClass="bg-[var(--primary)]/10"
          title="How You Compare"
          subtitle="Your ranking among all Measurably users"
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {weeklyInsight.comparisons.map((comp) => (
            <div
              key={comp.dimension}
              className="bg-[var(--secondary)]/30 rounded-xl p-4 border border-[var(--border)]/50 hover:border-[var(--primary)]/20 transition-all duration-300"
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-semibold text-[var(--foreground)]">
                  {comp.dimension}
                </span>
                <div
                  className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                    comp.trend === "up"
                      ? "bg-emerald-500/10 text-emerald-400"
                      : comp.trend === "down"
                      ? "bg-red-500/10 text-red-400"
                      : "bg-[var(--secondary)] text-[var(--muted-foreground)]"
                  }`}
                >
                  <TrendIcon trend={comp.trend} />
                  {comp.trend === "up"
                    ? "Rising"
                    : comp.trend === "down"
                    ? "Falling"
                    : "Steady"}
                </div>
              </div>

              <PercentileBar percentile={comp.percentile} />

              <div className="mt-2">
                {comp.percentile >= 70 ? (
                  <p className="text-xs">
                    <span className="text-emerald-400 font-semibold">
                      Better than {comp.percentile}% of users
                    </span>
                    {" "}
                    <span className="text-[var(--muted-foreground)]">
                      -- Top {100 - comp.percentile}%
                    </span>
                  </p>
                ) : comp.percentile >= 50 ? (
                  <p className="text-xs text-[var(--foreground)]">
                    Better than {comp.percentile}% of users
                  </p>
                ) : (
                  <p className="text-xs text-[var(--muted-foreground)]">
                    {comp.percentile}th percentile -- room to grow
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      </FadeIn>

      {/* Featured Insight -- gradient border + pulse glow */}
      {featuredInsight && (
        <FadeIn delay={5} className="gradient-border-card animate-pulse-glow p-6">
          <div className="flex items-start gap-4">
            <div className="shrink-0 h-11 w-11 rounded-xl bg-amber-500/10 flex items-center justify-center">
              <Lightbulb className="h-6 w-6 text-amber-400" />
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-[var(--muted-foreground)] font-semibold mb-1">
                Featured Insight
              </p>
              <h3 className="text-sm font-bold text-[var(--foreground)] mb-2">
                {featuredInsight.title}
              </h3>
              <p className="text-sm text-[var(--foreground)]/80 leading-relaxed">
                {featuredInsight.body}
              </p>
            </div>
          </div>
        </FadeIn>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Tab definitions
// ---------------------------------------------------------------------------

const INSIGHTS_TABS = [
  { key: "coaching", label: "Coaching Tips", icon: GraduationCap },
  { key: "templates", label: "Templates", icon: BookTemplate },
];

// ---------------------------------------------------------------------------
// Inner component (uses useSearchParams, needs Suspense boundary)
// ---------------------------------------------------------------------------

function InsightsPageInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const activeTab = searchParams.get("tab") || "coaching";

  const handleTabChange = (key: string) => {
    router.replace(`/dashboard/insights?tab=${key}`, { scroll: false });
  };

  return (
    <UpgradeGate feature="coaching" featureLabel="AI Coaching Insights">
      <div className="space-y-8 pb-20 lg:pb-0">
        {/* Page header */}
        <FadeIn>
          <h1 className="text-2xl font-bold text-[var(--foreground)] tracking-tight">
            Insights
          </h1>
          <p className="text-sm text-[var(--muted-foreground)] mt-1">
            Personalized tips, coaching, and community templates
          </p>
        </FadeIn>

        {/* Tab navigation */}
        <TabNav
          tabs={INSIGHTS_TABS}
          activeTab={activeTab}
          onChange={handleTabChange}
        />

        {/* Tab content */}
        {activeTab === "coaching" ? (
          <CoachingTipsContent />
        ) : (
          <TemplatesContent />
        )}
      </div>
    </UpgradeGate>
  );
}

// ---------------------------------------------------------------------------
// Main page (Suspense wrapper for useSearchParams)
// ---------------------------------------------------------------------------

export default function InsightsPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-8 pb-20 lg:pb-0">
          <div>
            <Skeleton className="h-8 w-32" />
            <Skeleton className="h-4 w-64 mt-2" />
          </div>
          <Skeleton className="h-10 w-full max-w-sm" />
          <InsightSkeleton />
        </div>
      }
    >
      <InsightsPageInner />
    </Suspense>
  );
}
