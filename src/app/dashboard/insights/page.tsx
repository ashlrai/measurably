"use client";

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
  ArrowRight,
  AlertTriangle,
  CheckCircle2,
  Circle,
} from "lucide-react";
import ScoreBadge from "@/components/ui/score-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoBanner } from "@/components/ui/demo-banner";
import { useInsights } from "@/hooks/use-dashboard-data";
import WeeklyReport from "@/components/weekly-report";
import { generateCoachingTips } from "@/lib/insights/generator";
import { dimensionScores as mockDimensionScores } from "@/lib/mock-data";

function PercentileBar({ percentile }: { percentile: number }) {
  return (
    <div className="w-full h-2 rounded-full bg-[var(--secondary)] overflow-hidden">
      <div
        className="h-full rounded-full bg-gradient-to-r from-[var(--primary)] to-[var(--primary-light)] transition-all duration-1000"
        style={{ width: `${percentile}%` }}
      />
    </div>
  );
}

function TrendIcon({ trend }: { trend: "up" | "down" | "stable" }) {
  if (trend === "up") return <TrendingUp className="h-4 w-4 text-emerald-400" />;
  if (trend === "down") return <TrendingDown className="h-4 w-4 text-red-400" />;
  return <Minus className="h-4 w-4 text-[var(--muted-foreground)]" />;
}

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

// ---------------------------------------------------------------------------
// Coaching section
// ---------------------------------------------------------------------------

function PriorityIcon({ priority }: { priority: "high" | "medium" | "low" }) {
  if (priority === "high") {
    return <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />;
  }
  if (priority === "medium") {
    return <Circle className="h-4 w-4 text-[var(--primary)] shrink-0" />;
  }
  return <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />;
}

function CoachingSection() {
  // Generate coaching tips based on mock dimension scores
  // In production, these come from real user data
  const tips = generateCoachingTips(mockDimensionScores);

  if (tips.length === 0) {
    return (
      <div className="glass-card rounded-xl p-6 animate-fade-in">
        <div className="flex items-center gap-2 mb-4">
          <GraduationCap className="h-4.5 w-4.5 text-emerald-400" />
          <h2 className="text-sm font-semibold text-[var(--foreground)]">
            Coaching
          </h2>
        </div>
        <p className="text-sm text-[var(--muted-foreground)]">
          All your dimensions are above 80 -- you&apos;re in great shape!
          Keep refining and experimenting with advanced techniques.
        </p>
      </div>
    );
  }

  return (
    <div className="glass-card rounded-xl p-6 animate-fade-in">
      <div className="flex items-center gap-2 mb-1">
        <GraduationCap className="h-4.5 w-4.5 text-[var(--primary)]" />
        <h2 className="text-sm font-semibold text-[var(--foreground)]">
          Dimension Coaching
        </h2>
      </div>
      <p className="text-xs text-[var(--muted-foreground)] mb-4">
        Targeted tips for your weakest dimensions, ranked by potential impact
      </p>

      <div className="space-y-3">
        {tips.map((tip) => (
          <div
            key={tip.dimension}
            className="bg-[var(--secondary)]/30 rounded-lg p-4 border border-[var(--border)]/50 hover:border-[var(--primary)]/30 transition-colors"
          >
            <div className="flex items-start gap-3">
              <PriorityIcon priority={tip.priority} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-[var(--foreground)]">
                      {tip.dimension}
                    </span>
                    <span
                      className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full ${
                        tip.priority === "high"
                          ? "bg-amber-500/10 text-amber-400"
                          : tip.priority === "medium"
                          ? "bg-[var(--primary)]/10 text-[var(--primary)]"
                          : "bg-emerald-500/10 text-emerald-400"
                      }`}
                    >
                      {tip.priority === "high"
                        ? "High Impact"
                        : tip.priority === "medium"
                        ? "Medium Impact"
                        : "Quick Win"}
                    </span>
                  </div>
                  <span className="text-xs text-[var(--muted-foreground)]">
                    Score: {tip.currentScore}
                  </span>
                </div>

                {/* Score bar */}
                <div className="w-full h-1.5 rounded-full bg-[var(--secondary)] overflow-hidden mb-2">
                  <div
                    className="h-full rounded-full transition-all duration-700"
                    style={{
                      width: `${tip.currentScore}%`,
                      background:
                        tip.currentScore < 40
                          ? "linear-gradient(90deg, #f59e0b, #d97706)"
                          : tip.currentScore < 60
                          ? "linear-gradient(90deg, #818cf8, #6366f1)"
                          : "linear-gradient(90deg, #34d399, #10b981)",
                    }}
                  />
                </div>

                <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">
                  {tip.tip}
                </p>

                <div className="flex items-center gap-1.5 mt-2">
                  <ArrowRight className="h-3 w-3 text-emerald-400" />
                  <span className="text-[11px] text-emerald-400 font-medium">
                    Potential gain: +{tip.potentialGain} points
                  </span>
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

export default function InsightsPage() {
  const { data, loading, isDemo } = useInsights();
  const { weeklyInsight } = data;

  return (
    <div className="space-y-6 pb-20 lg:pb-0">
      {/* Page header */}
      <div>
        <h1 className="text-2xl font-bold text-[var(--foreground)]">Insights</h1>
        <p className="text-sm text-[var(--muted-foreground)] mt-1">
          Personalized tips and comparative analysis
        </p>
      </div>

      {isDemo && !loading && <DemoBanner />}

      {loading ? (
        <InsightSkeleton />
      ) : (
        <>
          {/* Weekly Report Card -- hero section */}
          <WeeklyReport />

          {/* Coaching Section */}
          <CoachingSection />

          {/* Weekly Report Summary */}
          <div className="glass-card rounded-xl p-6 animate-fade-in">
            <div className="flex items-center gap-3 mb-4">
              <div className="h-10 w-10 rounded-lg bg-amber-500/10 flex items-center justify-center">
                <Sparkles className="h-5 w-5 text-amber-400" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-[var(--foreground)]">
                  Weekly AI Effectiveness Report
                </h2>
                <p className="text-xs text-[var(--muted-foreground)]">
                  Week of March 1 - March 7, 2026
                </p>
              </div>
            </div>
            <p className="text-sm text-[var(--foreground)] leading-relaxed bg-[var(--secondary)]/30 rounded-lg p-4">
              {weeklyInsight.summary}
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Top Patterns */}
            <div className="glass-card rounded-xl p-6 animate-fade-in">
              <div className="flex items-center gap-2 mb-4">
                <Trophy className="h-4.5 w-4.5 text-amber-400" />
                <h2 className="text-sm font-semibold text-[var(--foreground)]">Your Top Patterns</h2>
              </div>
              <p className="text-xs text-[var(--muted-foreground)] mb-4">
                Things you consistently do well
              </p>
              <ul className="space-y-3">
                {weeklyInsight.topPatterns.map((pattern, i) => (
                  <li key={i} className="flex items-start gap-3">
                    <span className="shrink-0 h-6 w-6 rounded-full bg-emerald-500/10 flex items-center justify-center text-[10px] font-bold text-emerald-400">
                      {i + 1}
                    </span>
                    <span className="text-sm text-[var(--foreground)] leading-relaxed">{pattern}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Growth Opportunities */}
            <div className="glass-card rounded-xl p-6 animate-fade-in">
              <div className="flex items-center gap-2 mb-4">
                <Target className="h-4.5 w-4.5 text-[var(--primary)]" />
                <h2 className="text-sm font-semibold text-[var(--foreground)]">Growth Opportunities</h2>
              </div>
              <p className="text-xs text-[var(--muted-foreground)] mb-4">
                Where you can improve with specific tips
              </p>
              <div className="space-y-4">
                {weeklyInsight.growthOpportunities.map((opp) => (
                  <div key={opp.area} className="bg-[var(--secondary)]/30 rounded-lg p-4">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm font-semibold text-[var(--foreground)]">{opp.area}</span>
                      <span className="text-xs text-[var(--muted-foreground)]">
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
            </div>
          </div>

          {/* Comparative Stats */}
          <div className="glass-card rounded-xl p-6 animate-fade-in">
            <div className="flex items-center gap-2 mb-4">
              <Users className="h-4.5 w-4.5 text-[var(--primary)]" />
              <h2 className="text-sm font-semibold text-[var(--foreground)]">
                How You Compare
              </h2>
            </div>
            <p className="text-xs text-[var(--muted-foreground)] mb-5">
              Your ranking among all PromptTrackr users
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {weeklyInsight.comparisons.map((comp) => (
                <div
                  key={comp.dimension}
                  className="bg-[var(--secondary)]/30 rounded-lg p-4 flex items-center gap-4"
                >
                  <div className="flex-1">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-sm font-medium text-[var(--foreground)]">
                        {comp.dimension}
                      </span>
                      <TrendIcon trend={comp.trend} />
                    </div>
                    <PercentileBar percentile={comp.percentile} />
                    <p className="text-xs text-[var(--muted-foreground)] mt-1.5">
                      {comp.percentile >= 70 ? (
                        <span className="text-emerald-400 font-medium">
                          Top {100 - comp.percentile}% of users
                        </span>
                      ) : comp.percentile >= 50 ? (
                        <span>Top {100 - comp.percentile}% of users</span>
                      ) : (
                        <span>
                          {comp.percentile}th percentile — room to grow
                        </span>
                      )}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Highlight card */}
          <div className="glass-card rounded-xl p-6 animate-pulse-glow">
            <div className="flex items-center gap-3">
              <Lightbulb className="h-6 w-6 text-amber-400 shrink-0" />
              <div>
                <h3 className="text-sm font-semibold text-[var(--foreground)]">
                  Featured Insight
                </h3>
                <p className="text-sm text-[var(--foreground)] mt-1 leading-relaxed">
                  You&apos;re in the{" "}
                  <span className="font-bold text-[var(--primary)]">top 30%</span> of PromptTrackr
                  users for Specificity. Users who also rank highly in Examples see an average PES
                  boost of <span className="font-bold text-emerald-400">+18 points</span>. Try
                  including one concrete example in your next 5 prompts.
                </p>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
