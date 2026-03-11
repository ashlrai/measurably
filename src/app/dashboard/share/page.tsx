"use client";

import { useState, useMemo, useEffect } from "react";
import { BarChart3, Trophy, Flame, TrendingUp, Medal } from "lucide-react";
import ShareScoreCard from "@/components/share-score-card";
import type { ShareCardType } from "@/components/share-score-card";
import { useDashboardOverview, useAnalytics } from "@/hooks/use-dashboard-data";
import { usePersonalRecords } from "@/hooks/use-personal-records";
import { useAuth } from "@/components/auth-provider";
import { createBrowserClient } from "@/lib/supabase/client";
import {
  calculateStreak,
  getNextMilestone,
  checkAchievements,
  mergeWithDbRecords,
  getTotalAchievementCount,
} from "@/lib/gamification";
import type { Achievement, AchievementRow, UserStats } from "@/lib/gamification";
import {
  dimensionScores as mockDimensionScores,
  dailyMetrics as mockDailyMetrics,
} from "@/lib/mock-data";

/* ── Tab config ─────────────────────────────────────────────── */

const TABS: { id: ShareCardType; label: string; icon: React.ElementType }[] = [
  { id: "score", label: "Score", icon: BarChart3 },
  { id: "achievement", label: "Achievement", icon: Trophy },
  { id: "streak", label: "Streak", icon: Flame },
  { id: "improvement", label: "Improvement", icon: TrendingUp },
  { id: "pr", label: "Personal Record", icon: Medal },
];

/* ── Page ───────────────────────────────────────────────────── */

export default function SharePage() {
  const [activeTab, setActiveTab] = useState<ShareCardType>("score");
  const [selectedAchievementId, setSelectedAchievementId] = useState<string | null>(null);
  const [selectedPRDimension, setSelectedPRDimension] = useState<string | null>(null);
  const { user } = useAuth();
  const { data: overviewData, isDemo: isOverviewDemo } = useDashboardOverview();
  const { data: analyticsData } = useAnalytics();
  const { records: personalRecords } = usePersonalRecords();

  // ---------------------------------------------------------------------------
  // Derive real user name from auth
  // ---------------------------------------------------------------------------
  const userName = useMemo(() => {
    if (!user) return "Anonymous";
    const meta = user.user_metadata;
    if (meta?.full_name) return meta.full_name as string;
    if (meta?.name) return meta.name as string;
    if (user.email) return user.email.split("@")[0];
    return "Anonymous";
  }, [user]);

  // ---------------------------------------------------------------------------
  // Streak data
  // ---------------------------------------------------------------------------
  const streakData = useMemo(() => {
    const metrics = isOverviewDemo
      ? mockDailyMetrics
      : analyticsData.dailyMetrics;
    return calculateStreak(metrics);
  }, [isOverviewDemo, analyticsData.dailyMetrics]);

  const streakMilestone = useMemo(() => {
    if (streakData.currentStreak >= 100) return "AI Sage";
    if (streakData.currentStreak >= 60) return "Transcendent";
    if (streakData.currentStreak >= 30) return "Legendary";
    if (streakData.currentStreak >= 14) return "Unstoppable";
    if (streakData.currentStreak >= 7) return "On Fire";
    if (streakData.currentStreak >= 3) return "Warming Up";
    const next = getNextMilestone(streakData.currentStreak);
    return next?.name || undefined;
  }, [streakData.currentStreak]);

  // ---------------------------------------------------------------------------
  // Achievements
  // ---------------------------------------------------------------------------
  const [achievements, setAchievements] = useState<Achievement[]>([]);
  const [totalAchievements] = useState(getTotalAchievementCount());

  useEffect(() => {
    async function loadAchievements() {
      const dims = isOverviewDemo
        ? mockDimensionScores
        : overviewData.dimensionScores;

      const userStats: UserStats = {
        currentStreak: streakData.currentStreak,
        longestStreak: streakData.longestStreak,
        totalPrompts: overviewData.todayMetrics.totalPrompts,
        currentPes: overviewData.todayMetrics.pesScore,
        highestPes: overviewData.todayMetrics.pesScore,
        dimensionScores: dims,
        pesImprovement30d: overviewData.todayMetrics.weekOverWeekChange,
        pesImprovementTotal: overviewData.todayMetrics.weekOverWeekChange,
        toolsUsed: Object.keys(analyticsData.toolComparison),
        hasPerfect100: overviewData.todayMetrics.pesScore === 100,
        personalRecords: personalRecords.map((r) => ({
          dimension: r.dimension,
          score: r.recordScore,
          setAt: r.setAt,
        })),
        suggestionAcceptanceRate: 0,
        totalSuggestionsAccepted: 0,
        leaderboardRank: null,
        leaderboardPercentile: null,
      };

      const computed = checkAchievements(userStats);

      if (user) {
        try {
          const supabase = createBrowserClient();
          const { data: dbRows } = await supabase
            .from("achievements" as string)
            .select("*")
            .eq("user_id", user.id);

          if (dbRows && dbRows.length > 0) {
            const merged = mergeWithDbRecords(
              computed,
              dbRows as unknown as AchievementRow[]
            );
            setAchievements(merged);
            return;
          }
        } catch {
          // Fall through to computed
        }
      }

      setAchievements(computed);
    }

    loadAchievements();
  }, [user, overviewData, analyticsData, personalRecords, streakData, isOverviewDemo]);

  // ---------------------------------------------------------------------------
  // Derived card data
  // ---------------------------------------------------------------------------

  const score = overviewData.todayMetrics.pesScore;
  const dimensions = isOverviewDemo
    ? mockDimensionScores
    : overviewData.dimensionScores;

  const toolBreakdown = useMemo(() => {
    const result: Record<string, number> = {};
    for (const [tool, info] of Object.entries(analyticsData.toolComparison)) {
      if (info && typeof info === "object" && "avgPes" in info) {
        result[tool] = (info as { avgPes: number }).avgPes;
      }
    }
    return Object.keys(result).length > 0 ? result : undefined;
  }, [analyticsData.toolComparison]);

  // Unlocked achievements sorted by tier
  const unlockedAchievements = useMemo(() => {
    const tierOrder = { platinum: 4, gold: 3, silver: 2, bronze: 1 };
    return achievements
      .filter((a) => a.unlockedAt)
      .sort((a, b) => {
        const tierDiff = (tierOrder[b.tier] || 0) - (tierOrder[a.tier] || 0);
        if (tierDiff !== 0) return tierDiff;
        return new Date(b.unlockedAt!).getTime() - new Date(a.unlockedAt!).getTime();
      });
  }, [achievements]);

  // Selected or best achievement
  const selectedAchievement = useMemo(() => {
    if (unlockedAchievements.length === 0) return null;
    if (selectedAchievementId) {
      return unlockedAchievements.find((a) => a.id === selectedAchievementId) || unlockedAchievements[0];
    }
    return unlockedAchievements[0];
  }, [unlockedAchievements, selectedAchievementId]);

  const unlockedCount = unlockedAchievements.length;

  // Improvement data
  const improvementData = useMemo(() => {
    const trend = overviewData.trendData;
    if (trend.length < 4) {
      return { currentScore: score, previousScore: Math.max(0, score - 7), period: "This Month" };
    }
    const mid = Math.floor(trend.length / 2);
    const firstHalf = trend.slice(0, mid);
    const secondHalf = trend.slice(mid);
    const prevAvg =
      firstHalf.length > 0
        ? Math.round(firstHalf.reduce((s, d) => s + d.value, 0) / firstHalf.length)
        : score;
    const currAvg =
      secondHalf.length > 0
        ? Math.round(secondHalf.reduce((s, d) => s + d.value, 0) / secondHalf.length)
        : score;
    return { currentScore: currAvg, previousScore: prevAvg, period: "This Month" };
  }, [overviewData.trendData, score]);

  // Selected or best PR
  const selectedPR = useMemo(() => {
    if (personalRecords.length === 0) return null;
    if (selectedPRDimension) {
      return personalRecords.find((r) => r.dimension === selectedPRDimension) || personalRecords[0];
    }
    return personalRecords.reduce((best, r) =>
      r.recordScore > best.recordScore ? r : best
    );
  }, [personalRecords, selectedPRDimension]);

  // Auto-select defaults when tab changes
  useEffect(() => {
    if (activeTab === "achievement" && !selectedAchievementId && unlockedAchievements.length > 0) {
      setSelectedAchievementId(unlockedAchievements[0].id);
    }
    if (activeTab === "pr" && !selectedPRDimension && personalRecords.length > 0) {
      const best = personalRecords.reduce((b, r) => (r.recordScore > b.recordScore ? r : b));
      setSelectedPRDimension(best.dimension);
    }
  }, [activeTab, selectedAchievementId, selectedPRDimension, unlockedAchievements, personalRecords]);

  return (
    <div className="space-y-8 pb-20 lg:pb-0">
      {/* Header */}
      <div className="animate-fade-in">
        <p className="readout text-[10px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mb-2 opacity-60">
          Share
        </p>
        <h1 className="text-2xl font-bold text-[var(--foreground)]">Share Your Progress</h1>
        <p className="text-sm text-[var(--muted-foreground)] mt-1">
          Create shareable cards to show off your AI effectiveness
        </p>
      </div>

      {/* Tab bar */}
      <div className="animate-fade-in delay-100">
        <div className="flex gap-1 p-1 rounded-xl bg-[var(--card)] border border-[var(--border)] overflow-x-auto">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all duration-200 whitespace-nowrap
                  ${
                    isActive
                      ? "bg-[var(--primary)]/15 text-[var(--primary)] ring-1 ring-[var(--primary)]/25"
                      : "text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--muted)]/50"
                  }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Selector pills (for achievement and PR tabs) */}
      {activeTab === "achievement" && unlockedAchievements.length > 1 && (
        <div className="animate-fade-in delay-150">
          <p className="readout text-[9px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mb-3 text-center opacity-60">
            Select Achievement to Share
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            {unlockedAchievements.slice(0, 8).map((a) => (
              <button
                key={a.id}
                onClick={() => setSelectedAchievementId(a.id)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-all duration-200 cursor-pointer
                  ${
                    a.id === selectedAchievement?.id
                      ? "bg-[var(--primary)]/15 border-[var(--primary)]/30 text-[var(--primary)]"
                      : "bg-[var(--card)] border-[var(--border)] text-[var(--muted-foreground)] hover:border-[var(--primary)]/20"
                  }`}
              >
                {a.tier === "platinum"
                  ? "👑"
                  : a.tier === "gold"
                  ? "🏆"
                  : a.tier === "silver"
                  ? "⭐"
                  : "🎯"}{" "}
                {a.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {activeTab === "pr" && personalRecords.length > 1 && (
        <div className="animate-fade-in delay-150">
          <p className="readout text-[9px] uppercase tracking-[0.15em] text-[var(--muted-foreground)] mb-3 text-center opacity-60">
            Select Record to Share
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            {personalRecords.map((r) => (
              <button
                key={r.dimension}
                onClick={() => setSelectedPRDimension(r.dimension)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-all duration-200 cursor-pointer
                  ${
                    r.dimension === selectedPR?.dimension
                      ? "bg-[var(--primary)]/15 border-[var(--primary)]/30 text-[var(--primary)]"
                      : "bg-[var(--card)] border-[var(--border)] text-[var(--muted-foreground)] hover:border-[var(--primary)]/20"
                  }`}
              >
                {r.dimension}: {r.recordScore}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Card */}
      <div className="flex justify-center animate-fade-in delay-200">
        {activeTab === "score" && (
          <ShareScoreCard
            cardType="score"
            score={score}
            dimensions={dimensions}
            userName={userName}
            toolBreakdown={toolBreakdown}
          />
        )}

        {activeTab === "achievement" && selectedAchievement && (
          <ShareScoreCard
            cardType="achievement"
            userName={userName}
            achievementName={selectedAchievement.name}
            achievementDescription={selectedAchievement.description}
            achievementIcon={selectedAchievement.icon}
            achievementTier={selectedAchievement.tier}
            totalUnlocked={unlockedCount}
            totalAchievements={totalAchievements}
          />
        )}

        {activeTab === "achievement" && !selectedAchievement && (
          <EmptyState
            icon={<Trophy className="h-12 w-12 text-[var(--muted-foreground)] opacity-30" />}
            message="No achievements unlocked yet. Keep using AI tools to earn your first badge."
          />
        )}

        {activeTab === "streak" && (
          <ShareScoreCard
            cardType="streak"
            userName={userName}
            currentStreak={streakData.currentStreak}
            longestStreak={streakData.longestStreak}
            milestone={streakMilestone}
            isAtRisk={streakData.isAtRisk}
          />
        )}

        {activeTab === "improvement" && (
          <ShareScoreCard
            cardType="improvement"
            userName={userName}
            currentScore={improvementData.currentScore}
            previousScore={improvementData.previousScore}
            period={improvementData.period}
          />
        )}

        {activeTab === "pr" && selectedPR && (
          <ShareScoreCard
            cardType="pr"
            userName={userName}
            dimension={selectedPR.dimension}
            recordScore={selectedPR.recordScore}
            previousRecord={selectedPR.previousRecord}
            tool={selectedPR.tool}
          />
        )}

        {activeTab === "pr" && !selectedPR && (
          <EmptyState
            icon={<Medal className="h-12 w-12 text-[var(--muted-foreground)] opacity-30" />}
            message="No personal records set yet. Score more prompts to set your first PR."
          />
        )}
      </div>
    </div>
  );
}

/* ── Empty state ─────────────────────────────────────────────── */

function EmptyState({ icon, message }: { icon: React.ReactNode; message: string }) {
  return (
    <div className="flex flex-col items-center gap-4 py-16 text-center">
      {icon}
      <p className="text-sm text-[var(--muted-foreground)]">{message}</p>
    </div>
  );
}
