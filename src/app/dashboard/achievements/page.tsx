"use client";

import { useMemo } from "react";
import {
  Trophy,
  Flame,
  Star,
  Medal,
  Crown,
  Target,
  Zap,
  Shield,
  Award,
  TrendingUp,
  Sparkles,
  MessageSquare,
  Lock,
  Clock,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoBanner } from "@/components/ui/demo-banner";
import { useDashboardOverview } from "@/hooks/use-dashboard-data";
import {
  calculateStreak,
  getStreakMessage,
  checkAchievements,
  getWeeklyChallenges,
  calculateLevel,
  estimateTotalXp,
  TIER_COLORS,
  TIER_BG,
  TIER_BORDER,
  TIER_ORDER,
} from "@/lib/gamification";
import type {
  Achievement,
  AchievementTier,
  UserStats,
  Challenge,
  StreakData,
  LevelData,
} from "@/lib/gamification";
import {
  dailyMetrics as mockDailyMetrics,
  dimensionScores as mockDimensionScores,
} from "@/lib/mock-data";

// Map icon string names to Lucide components
const ICON_MAP: Record<string, React.ElementType> = {
  Trophy,
  Flame,
  Star,
  Medal,
  Crown,
  Target,
  Zap,
  Shield,
  Award,
  TrendingUp,
  Sparkles,
  MessageSquare,
};

function getIcon(name: string): React.ElementType {
  return ICON_MAP[name] ?? Star;
}

// ---------------------------------------------------------------------------
// Build mock UserStats from demo data
// ---------------------------------------------------------------------------
function buildMockUserStats(): UserStats {
  const totalPrompts = mockDailyMetrics.reduce(
    (sum, d) => sum + d.promptCount,
    0
  );
  const pesValues = mockDailyMetrics.map((d) => d.avgPes);
  const highestPes = Math.max(...pesValues);
  const first7Avg =
    pesValues.slice(0, 7).reduce((a, b) => a + b, 0) / 7;
  const last7Avg =
    pesValues.slice(-7).reduce((a, b) => a + b, 0) / 7;

  return {
    currentStreak: 5,
    longestStreak: 12,
    totalPrompts,
    currentPes: pesValues[pesValues.length - 1],
    highestPes,
    dimensionScores: mockDimensionScores,
    pesImprovement30d: Math.round(last7Avg - first7Avg),
    pesImprovementTotal: Math.round(last7Avg - first7Avg),
    toolsUsed: ["chatgpt", "claude"],
    hasPerfect100: false,
  };
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function LevelCard({ level }: { level: LevelData }) {
  const progressPercent = Math.round((level.xp / level.xpToNext) * 100);
  return (
    <div className="glass-card rounded-xl p-6 animate-fade-in">
      <div className="flex items-center gap-4 mb-4">
        <div className="h-14 w-14 rounded-xl bg-gradient-to-br from-[var(--primary)] to-[var(--primary-dark)] flex items-center justify-center">
          <span className="text-2xl font-bold text-white">{level.level}</span>
        </div>
        <div>
          <h3 className="text-lg font-bold text-[var(--foreground)]">
            {level.title}
          </h3>
          <p className="text-xs text-[var(--muted-foreground)]">
            Level {level.level} &middot; {level.totalXp.toLocaleString()} XP
          </p>
        </div>
      </div>
      <div className="space-y-2">
        <div className="flex justify-between text-xs text-[var(--muted-foreground)]">
          <span>{level.xp.toLocaleString()} XP</span>
          <span>{level.xpToNext.toLocaleString()} XP to next</span>
        </div>
        <div className="h-3 rounded-full bg-[var(--secondary)] overflow-hidden">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[var(--primary)] to-[var(--primary-dark)] transition-all duration-700"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>
    </div>
  );
}

function StreakCard({
  streak,
  message,
}: {
  streak: StreakData;
  message: string;
}) {
  return (
    <div className="glass-card rounded-xl p-6 animate-fade-in">
      <div className="flex items-center gap-4 mb-4">
        <div
          className={`h-14 w-14 rounded-xl flex items-center justify-center ${
            streak.isAtRisk
              ? "bg-amber-500/15"
              : streak.currentStreak >= 7
              ? "bg-orange-500/15"
              : "bg-emerald-500/15"
          }`}
        >
          <Flame
            className={`h-7 w-7 ${
              streak.isAtRisk
                ? "text-amber-400"
                : streak.currentStreak >= 7
                ? "text-orange-400"
                : "text-emerald-400"
            }`}
          />
        </div>
        <div>
          <div className="flex items-baseline gap-2">
            <span className="text-3xl font-bold text-[var(--foreground)]">
              {streak.currentStreak}
            </span>
            <span className="text-sm text-[var(--muted-foreground)]">
              day streak
            </span>
          </div>
          <p className="text-xs text-[var(--muted-foreground)]">
            Best: {streak.longestStreak} days
            {streak.streakFreezes > 0 && (
              <span className="ml-2 text-cyan-400">
                {streak.streakFreezes} freeze{streak.streakFreezes !== 1 ? "s" : ""}
              </span>
            )}
          </p>
        </div>
      </div>
      {streak.isAtRisk && (
        <div className="mb-3 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/20">
          <p className="text-xs font-medium text-amber-400 flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5" />
            At risk! Score 5 prompts today to keep your streak.
          </p>
        </div>
      )}
      <p className="text-sm text-[var(--muted-foreground)]">{message}</p>
    </div>
  );
}

function AchievementCard({ achievement }: { achievement: Achievement }) {
  const Icon = getIcon(achievement.icon);
  const unlocked = achievement.progress >= 100;

  return (
    <div
      className={`relative glass-card rounded-xl p-4 transition-all duration-300 ${
        unlocked ? "animate-fade-in" : "opacity-60"
      } border ${unlocked ? TIER_BORDER[achievement.tier] : "border-transparent"}`}
    >
      {/* Tier glow for unlocked */}
      {unlocked && (
        <div
          className={`absolute inset-0 rounded-xl ${TIER_BG[achievement.tier]} opacity-30`}
        />
      )}
      <div className="relative">
        <div className="flex items-center gap-3 mb-3">
          <div
            className={`h-10 w-10 rounded-lg flex items-center justify-center ${
              unlocked ? TIER_BG[achievement.tier] : "bg-[var(--secondary)]"
            }`}
          >
            {unlocked ? (
              <Icon
                className={`h-5 w-5 ${TIER_COLORS[achievement.tier]}`}
              />
            ) : (
              <Lock className="h-4 w-4 text-[var(--muted-foreground)]" />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <h4
              className={`text-sm font-semibold truncate ${
                unlocked
                  ? "text-[var(--foreground)]"
                  : "text-[var(--muted-foreground)]"
              }`}
            >
              {achievement.name}
            </h4>
            <p className="text-[10px] text-[var(--muted-foreground)] truncate">
              {achievement.description}
            </p>
          </div>
          <span
            className={`text-[10px] font-bold uppercase tracking-wider ${
              TIER_COLORS[achievement.tier]
            }`}
          >
            {achievement.tier}
          </span>
        </div>
        {/* Progress bar */}
        {!unlocked && (
          <div className="space-y-1">
            <div className="h-1.5 rounded-full bg-[var(--secondary)] overflow-hidden">
              <div
                className="h-full rounded-full bg-[var(--primary)]/60 transition-all duration-500"
                style={{ width: `${achievement.progress}%` }}
              />
            </div>
            <p className="text-[10px] text-[var(--muted-foreground)]">
              {achievement.progress}% &middot; {achievement.requirement}
            </p>
          </div>
        )}
        {unlocked && (
          <p className="text-[10px] text-emerald-400 font-medium flex items-center gap-1">
            <Sparkles className="h-3 w-3" />
            Unlocked
          </p>
        )}
      </div>
    </div>
  );
}

function ChallengeCard({ challenge }: { challenge: Challenge }) {
  const progressPercent = Math.round(
    (challenge.current / challenge.target) * 100
  );
  const complete = challenge.current >= challenge.target;
  const deadline = new Date(challenge.deadline);
  const daysLeft = Math.max(
    0,
    Math.ceil(
      (deadline.getTime() - Date.now()) / (1000 * 60 * 60 * 24)
    )
  );

  return (
    <div className="glass-card rounded-xl p-5 animate-fade-in">
      <div className="flex items-start justify-between mb-3">
        <div>
          <h4 className="text-sm font-semibold text-[var(--foreground)]">
            {challenge.name}
          </h4>
          <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
            {challenge.description}
          </p>
        </div>
        <span
          className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${
            complete
              ? "bg-emerald-500/15 text-emerald-400"
              : "bg-[var(--secondary)] text-[var(--muted-foreground)]"
          }`}
        >
          {complete ? "Complete!" : `${daysLeft}d left`}
        </span>
      </div>
      <div className="space-y-1.5">
        <div className="flex justify-between text-xs text-[var(--muted-foreground)]">
          <span>
            {challenge.current} / {challenge.target}
          </span>
          <span className="text-[var(--primary)]">{challenge.reward}</span>
        </div>
        <div className="h-2 rounded-full bg-[var(--secondary)] overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-500 ${
              complete
                ? "bg-emerald-500"
                : "bg-gradient-to-r from-[var(--primary)] to-[var(--primary-dark)]"
            }`}
            style={{ width: `${Math.min(100, progressPercent)}%` }}
          />
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

export default function AchievementsPage() {
  const { data, loading, isDemo } = useDashboardOverview();

  const { streak, streakMessage, level, achievements, challenges, stats } =
    useMemo(() => {
      // Build user stats from dashboard data or mock
      const metrics = isDemo
        ? mockDailyMetrics
        : data.trendData.map((t, i) => ({
            date: t.date,
            avgPes: t.value,
            promptCount: 10, // approximate when real data
            tokenUsage: 0,
            costEstimate: 0,
          }));

      const dimScores = isDemo
        ? mockDimensionScores
        : data.dimensionScores;

      const streak = calculateStreak(
        metrics.map((m) => ({
          date: m.date,
          avgPes: m.avgPes,
          promptCount: m.promptCount,
          tokenUsage: 0,
          costEstimate: 0,
        }))
      );
      const streakMessage = getStreakMessage(streak);

      const totalPrompts = metrics.reduce(
        (sum, d) => sum + d.promptCount,
        0
      );
      const pesValues = metrics.map((m) => m.avgPes);
      const highestPes = Math.max(...pesValues, 0);
      const first7Avg =
        pesValues.length >= 7
          ? pesValues.slice(0, 7).reduce((a, b) => a + b, 0) / 7
          : pesValues[0] ?? 0;
      const last7Avg =
        pesValues.length >= 7
          ? pesValues.slice(-7).reduce((a, b) => a + b, 0) / 7
          : pesValues[pesValues.length - 1] ?? 0;

      const stats: UserStats = {
        currentStreak: streak.currentStreak,
        longestStreak: streak.longestStreak,
        totalPrompts,
        currentPes: pesValues[pesValues.length - 1] ?? 0,
        highestPes,
        dimensionScores: dimScores,
        pesImprovement30d: Math.round(last7Avg - first7Avg),
        pesImprovementTotal: Math.round(last7Avg - first7Avg),
        toolsUsed: ["chatgpt", "claude"],
        hasPerfect100: highestPes >= 100,
      };

      const totalXp = estimateTotalXp(
        metrics.map((m) => ({ avgPes: m.avgPes, promptCount: m.promptCount })),
        streak.currentStreak
      );
      const level = calculateLevel(totalXp);
      const achievements = checkAchievements(stats);
      const challenges = getWeeklyChallenges(stats);

      return { streak, streakMessage, level, achievements, challenges, stats };
    }, [data, isDemo]);

  // Separate unlocked vs locked, sort by tier
  const unlockedAchievements = achievements
    .filter((a) => a.progress >= 100)
    .sort((a, b) => TIER_ORDER[b.tier] - TIER_ORDER[a.tier]);
  const lockedAchievements = achievements
    .filter((a) => a.progress < 100)
    .sort((a, b) => b.progress - a.progress);

  if (loading) {
    return (
      <div className="space-y-6 pb-20 lg:pb-0">
        <div>
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-4 w-72 mt-2" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
        </div>
        <Skeleton className="h-6 w-32" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-20 lg:pb-0">
      {/* Page header */}
      <div>
        <div className="flex items-center gap-3">
          <Trophy className="h-7 w-7 text-[var(--primary)]" />
          <h1 className="text-2xl font-bold text-[var(--foreground)]">
            Achievements
          </h1>
        </div>
        <p className="text-sm text-[var(--muted-foreground)] mt-1">
          Track your progress, earn badges, and level up your prompt engineering
          skills.
        </p>
      </div>

      {isDemo && <DemoBanner />}

      {/* Level + Streak row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <LevelCard level={level} />
        <StreakCard streak={streak} message={streakMessage} />
      </div>

      {/* Weekly Challenges */}
      <section>
        <h2 className="text-lg font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
          <Target className="h-5 w-5 text-[var(--primary)]" />
          Weekly Challenges
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {challenges.map((c) => (
            <ChallengeCard key={c.id} challenge={c} />
          ))}
        </div>
      </section>

      {/* Unlocked Achievements */}
      {unlockedAchievements.length > 0 && (
        <section>
          <h2 className="text-lg font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
            <Award className="h-5 w-5 text-yellow-400" />
            Unlocked ({unlockedAchievements.length})
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {unlockedAchievements.map((a) => (
              <AchievementCard key={a.id} achievement={a} />
            ))}
          </div>
        </section>
      )}

      {/* Locked Achievements */}
      <section>
        <h2 className="text-lg font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
          <Lock className="h-5 w-5 text-[var(--muted-foreground)]" />
          In Progress ({lockedAchievements.length})
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {lockedAchievements.map((a) => (
            <AchievementCard key={a.id} achievement={a} />
          ))}
        </div>
      </section>

      {/* Stats footer */}
      <div className="glass-card rounded-xl p-4 flex flex-wrap items-center gap-6 text-xs text-[var(--muted-foreground)]">
        <span>
          Total prompts: <strong className="text-[var(--foreground)]">{stats.totalPrompts}</strong>
        </span>
        <span>
          Highest PES: <strong className="text-[var(--foreground)]">{stats.highestPes}</strong>
        </span>
        <span>
          Tools used: <strong className="text-[var(--foreground)]">{stats.toolsUsed.length}</strong>
        </span>
        <span>
          30-day improvement: <strong className="text-emerald-400">+{stats.pesImprovement30d}</strong>
        </span>
      </div>
    </div>
  );
}
