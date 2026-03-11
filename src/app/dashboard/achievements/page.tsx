"use client";

import { useMemo, useState, useEffect, useCallback, useRef } from "react";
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
  CheckCircle,
  PartyPopper,
  X,
  Snowflake,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoBanner } from "@/components/ui/demo-banner";
import { useDashboardOverview } from "@/hooks/use-dashboard-data";
import { useLeaderboard } from "@/hooks/use-leaderboard";
import { usePersonalRecords } from "@/hooks/use-personal-records";
import { useAuth } from "@/components/auth-provider";
import { createBrowserClient } from "@/lib/supabase/client";
import {
  calculateStreak,
  getStreakMessage,
  checkAchievements,
  getWeeklyChallenges,
  calculateLevel,
  estimateTotalXp,
  mergeWithDbRecords,
  findNewUnlocks,
  TIER_COLORS,
  TIER_BG,
  TIER_ORDER,
} from "@/lib/gamification";
import type {
  Achievement,
  AchievementTier,
  AchievementRow,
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

/** Tier-specific glow box-shadows for unlocked achievement cards */
const TIER_GLOW: Record<AchievementTier, string> = {
  bronze: "0 0 20px rgba(205,127,50,0.2), 0 0 40px rgba(205,127,50,0.08)",
  silver: "0 0 20px rgba(192,192,192,0.2), 0 0 40px rgba(192,192,192,0.08)",
  gold: "0 0 20px rgba(255,215,0,0.25), 0 0 40px rgba(255,215,0,0.1)",
  platinum: "0 0 20px rgba(185,242,255,0.25), 0 0 40px rgba(185,242,255,0.1)",
};

/** Tier-specific solid border colors */
const TIER_BORDER_SOLID: Record<AchievementTier, string> = {
  bronze: "#CD7F32",
  silver: "#C0C0C0",
  gold: "#FFD700",
  platinum: "#B9F2FF",
};

// ---------------------------------------------------------------------------
// Celebration toast component
// ---------------------------------------------------------------------------

function CelebrationToast({
  achievement,
  onDismiss,
}: {
  achievement: Achievement;
  onDismiss: () => void;
}) {
  const Icon = ICON_MAP[achievement.icon] ?? Star;

  useEffect(() => {
    const timer = setTimeout(onDismiss, 5000);
    return () => clearTimeout(timer);
  }, [onDismiss]);

  return (
    <div
      className="fixed top-6 right-6 z-50 max-w-sm animate-fade-in"
      style={{
        animation: "celebrationSlideIn 0.5s cubic-bezier(0.22, 1, 0.36, 1)",
      }}
    >
      <div
        className="glass-card rounded-xl p-4 flex items-center gap-3"
        style={{
          borderWidth: "1.5px",
          borderStyle: "solid",
          borderColor: TIER_BORDER_SOLID[achievement.tier],
          boxShadow: `${TIER_GLOW[achievement.tier]}, 0 8px 32px rgba(0,0,0,0.3)`,
        }}
      >
        {/* Animated icon */}
        <div
          className={`h-12 w-12 rounded-lg flex items-center justify-center flex-shrink-0 ${TIER_BG[achievement.tier]}`}
          style={{
            animation: "celebrationPulse 1s ease-in-out infinite",
            boxShadow: `0 0 20px ${TIER_BORDER_SOLID[achievement.tier]}44`,
          }}
        >
          <Icon
            className={`h-6 w-6 ${TIER_COLORS[achievement.tier]}`}
            style={{
              filter: `drop-shadow(0 0 6px ${TIER_BORDER_SOLID[achievement.tier]}88)`,
            }}
          />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 mb-0.5">
            <PartyPopper className="h-3.5 w-3.5 text-yellow-400" />
            <span className="text-xs font-semibold text-yellow-400 uppercase tracking-wider">
              Achievement Unlocked!
            </span>
          </div>
          <p className="text-sm font-semibold text-[var(--foreground)] truncate">
            {achievement.name}
          </p>
          <p className="text-[10px] text-[var(--muted-foreground)] truncate">
            {achievement.description}
          </p>
        </div>
        <button
          onClick={onDismiss}
          className="flex-shrink-0 p-1 rounded-md hover:bg-[var(--secondary)] transition-colors"
        >
          <X className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
        </button>
      </div>

      {/* Inline keyframes for celebration animations */}
      <style jsx>{`
        @keyframes celebrationSlideIn {
          from {
            opacity: 0;
            transform: translateX(100%) scale(0.8);
          }
          to {
            opacity: 1;
            transform: translateX(0) scale(1);
          }
        }
        @keyframes celebrationPulse {
          0%,
          100% {
            transform: scale(1);
          }
          50% {
            transform: scale(1.1);
          }
        }
      `}</style>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function LevelCard({ level }: { level: LevelData }) {
  const progressPercent = Math.round((level.xp / level.xpToNext) * 100);
  return (
    <div className="relative rounded-xl overflow-hidden animate-fade-in">
      {/* Gradient background */}
      <div
        className="absolute inset-0 animate-gradient"
        style={{
          background:
            "linear-gradient(135deg, #0f766e, #0d9488, #0891b2, #0d9488)",
          backgroundSize: "200% 200%",
        }}
      />
      {/* Subtle noise overlay */}
      <div className="absolute inset-0 opacity-[0.04]" style={{
        backgroundImage: "url(\"data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noise'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noise)'/%3E%3C/svg%3E\")",
      }} />
      <div className="relative p-6">
        <div className="flex items-center gap-4 mb-4">
          {/* Level number with glow */}
          <div className="relative">
            <div
              className="h-16 w-16 rounded-xl flex items-center justify-center"
              style={{
                background: "rgba(255,255,255,0.15)",
                backdropFilter: "blur(8px)",
                boxShadow:
                  "0 0 30px rgba(255,255,255,0.2), inset 0 0 20px rgba(255,255,255,0.05)",
              }}
            >
              <span
                className="text-3xl font-black text-white"
                style={{
                  textShadow:
                    "0 0 20px rgba(255,255,255,0.6), 0 0 40px rgba(255,255,255,0.3)",
                }}
              >
                {level.level}
              </span>
            </div>
            {/* Sparkle accents */}
            <Sparkles
              className="absolute -top-1.5 -right-1.5 h-4 w-4 text-yellow-300 animate-float"
              style={{ filter: "drop-shadow(0 0 4px rgba(253,224,71,0.6))" }}
            />
          </div>
          <div>
            <h3 className="text-lg font-bold text-white">
              {level.title}
            </h3>
            <p className="text-xs text-white/60">
              Level {level.level} &middot; {level.totalXp.toLocaleString()} XP total
            </p>
          </div>
        </div>
        <div className="space-y-2">
          <div className="flex justify-between text-xs text-white/70">
            <span>{level.xp.toLocaleString()} XP</span>
            <span>{level.xpToNext.toLocaleString()} XP to next level</span>
          </div>
          <div
            className="h-3 rounded-full overflow-hidden"
            style={{ background: "rgba(255,255,255,0.15)" }}
          >
            <div
              className="h-full rounded-full animate-bar-grow"
              style={{
                width: `${progressPercent}%`,
                background:
                  "linear-gradient(90deg, #fbbf24, #f59e0b, #fbbf24)",
                boxShadow: "0 0 12px rgba(251,191,36,0.5)",
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function StreakCard({
  streak,
  message,
  onUseFreeze,
  freezeLoading,
  freezeSuccess,
}: {
  streak: StreakData;
  message: string;
  onUseFreeze?: () => void;
  freezeLoading?: boolean;
  freezeSuccess?: boolean;
}) {
  const isHot = streak.currentStreak >= 7;
  return (
    <div className="relative rounded-xl overflow-hidden animate-fade-in delay-100">
      {/* Warm gradient background */}
      <div
        className={`absolute inset-0 ${streak.isAtRisk ? "animate-gradient" : ""}`}
        style={{
          background: streak.isAtRisk
            ? "linear-gradient(135deg, #92400e, #b45309, #d97706, #b45309)"
            : isHot
            ? "linear-gradient(135deg, #c2410c, #ea580c, #f97316, #ea580c)"
            : "linear-gradient(135deg, #b45309, #d97706, #f59e0b, #d97706)",
          backgroundSize: "200% 200%",
        }}
      />
      <div className="relative p-6">
        <div className="flex items-center gap-4 mb-4">
          {/* Flame icon with glow */}
          <div
            className={`relative h-16 w-16 rounded-xl flex items-center justify-center ${
              streak.isAtRisk ? "animate-beacon" : ""
            }`}
            style={{
              background: "rgba(255,255,255,0.15)",
              backdropFilter: "blur(8px)",
              boxShadow: streak.isAtRisk
                ? "0 0 30px rgba(251,191,36,0.4), 0 0 60px rgba(251,191,36,0.15)"
                : "0 0 20px rgba(255,255,255,0.15)",
            }}
          >
            <Flame
              className="h-8 w-8 text-white"
              style={{
                filter: "drop-shadow(0 0 8px rgba(255,200,50,0.7))",
              }}
            />
          </div>
          <div>
            <div className="flex items-baseline gap-2">
              <span
                className="text-4xl font-black text-white"
                style={{
                  textShadow:
                    "0 0 20px rgba(255,255,255,0.5), 0 0 40px rgba(255,200,50,0.3)",
                }}
              >
                {streak.currentStreak}
              </span>
              <span className="text-sm font-medium text-white/70">
                day streak
              </span>
            </div>
            <p className="text-xs text-white/60">
              Best: {streak.longestStreak} days
              {streak.streakFreezesAvailable > 0 && (
                <span className="ml-2 text-cyan-200 flex items-center gap-1 inline-flex">
                  <Snowflake className="h-3 w-3" />
                  {streak.streakFreezesAvailable} freeze{streak.streakFreezesAvailable !== 1 ? "s" : ""} available
                </span>
              )}
              {streak.streakFreezesAvailable === 0 && streak.streakFreezes > 0 && (
                <span className="ml-2 text-white/40">
                  {streak.streakFreezesUsed}/{streak.streakFreezes} freezes used
                </span>
              )}
            </p>
          </div>
        </div>

        {/* Freeze success message */}
        {freezeSuccess && (
          <div
            className="mb-3 px-3 py-2 rounded-lg"
            style={{
              background: "rgba(6,182,212,0.15)",
              border: "1px solid rgba(6,182,212,0.4)",
            }}
          >
            <p className="text-xs font-medium text-cyan-200 flex items-center gap-1.5">
              <Snowflake className="h-3.5 w-3.5" />
              Streak freeze applied! Your streak is safe.
            </p>
          </div>
        )}

        {/* At risk warning with freeze option */}
        {streak.isAtRisk && !freezeSuccess && (
          <div
            className="mb-3 px-3 py-2 rounded-lg"
            style={{
              background: "rgba(0,0,0,0.2)",
              border: "1px solid rgba(251,191,36,0.3)",
            }}
          >
            <p className="text-xs font-medium text-yellow-200 flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5" />
              At risk! Score at least 1 prompt today to keep your streak!
            </p>
            {streak.streakFreezesAvailable > 0 && onUseFreeze && (
              <button
                onClick={onUseFreeze}
                disabled={freezeLoading}
                className="mt-2 px-3 py-1.5 rounded-lg text-xs font-medium text-cyan-100 flex items-center gap-1.5 transition-all hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50"
                style={{
                  background: "rgba(6,182,212,0.2)",
                  border: "1px solid rgba(6,182,212,0.4)",
                }}
              >
                <Snowflake className="h-3.5 w-3.5" />
                {freezeLoading ? "Applying..." : `Use Freeze (${streak.streakFreezesAvailable} left)`}
              </button>
            )}
            {streak.streakFreezesAvailable === 0 && (
              <p className="mt-1.5 text-[10px] text-white/40">
                Earn more freezes by building longer streaks (1 freeze per 7-day streak)
              </p>
            )}
          </div>
        )}
        <p className="text-sm text-white/70">{message}</p>
      </div>
    </div>
  );
}

function AchievementCard({
  achievement,
  index,
  isNew,
}: {
  achievement: Achievement;
  index: number;
  isNew?: boolean;
}) {
  const Icon = ICON_MAP[achievement.icon] ?? Star;
  const unlocked = achievement.progress >= 100;
  const delayClass =
    index < 3
      ? ["delay-100", "delay-200", "delay-300"][index]
      : index < 6
      ? ["delay-400", "delay-500", "delay-600"][index - 3]
      : "delay-700";

  return (
    <div
      className={`relative rounded-xl p-4 transition-all duration-300 animate-fade-in ${delayClass} ${
        unlocked ? "glass-card" : "bg-[var(--secondary)]/50 border border-[var(--border)]/50 opacity-60"
      }`}
      style={
        unlocked
          ? {
              borderWidth: "1.5px",
              borderStyle: "solid",
              borderColor: TIER_BORDER_SOLID[achievement.tier],
              boxShadow: isNew
                ? `${TIER_GLOW[achievement.tier]}, 0 0 60px ${TIER_BORDER_SOLID[achievement.tier]}33`
                : TIER_GLOW[achievement.tier],
              animation: isNew ? "newAchievementGlow 2s ease-in-out" : undefined,
            }
          : {}
      }
    >
      {/* Tier glow overlay for unlocked */}
      {unlocked && (
        <div
          className={`absolute inset-0 rounded-xl ${TIER_BG[achievement.tier]} opacity-20 pointer-events-none`}
        />
      )}

      {/* Lock overlay for locked */}
      {!unlocked && (
        <div className="absolute inset-0 rounded-xl pointer-events-none bg-[var(--background)]/30" />
      )}

      {/* "NEW" badge for freshly unlocked */}
      {isNew && unlocked && (
        <div className="absolute -top-2 -right-2 z-10">
          <span
            className="px-1.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider text-white"
            style={{
              background: `linear-gradient(135deg, ${TIER_BORDER_SOLID[achievement.tier]}, ${TIER_BORDER_SOLID[achievement.tier]}cc)`,
              boxShadow: `0 0 12px ${TIER_BORDER_SOLID[achievement.tier]}66`,
            }}
          >
            New!
          </span>
        </div>
      )}

      <div className="relative">
        <div className="flex items-center gap-3 mb-3">
          <div
            className={`h-10 w-10 rounded-lg flex items-center justify-center ${
              unlocked ? TIER_BG[achievement.tier] : "bg-[var(--secondary)]"
            }`}
            style={
              unlocked
                ? {
                    boxShadow: `0 0 12px ${TIER_BORDER_SOLID[achievement.tier]}33`,
                  }
                : {}
            }
          >
            {unlocked ? (
              <Icon
                className={`h-5 w-5 ${TIER_COLORS[achievement.tier]}`}
                style={{
                  filter: `drop-shadow(0 0 4px ${TIER_BORDER_SOLID[achievement.tier]}66)`,
                }}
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
            style={
              unlocked
                ? {
                    textShadow: `0 0 8px ${TIER_BORDER_SOLID[achievement.tier]}44`,
                  }
                : {}
            }
          >
            {achievement.tier}
          </span>
        </div>

        {/* Progress bar for in-progress */}
        {!unlocked && (
          <div className="space-y-1">
            <div className="h-1.5 rounded-full bg-[var(--secondary)] overflow-hidden">
              <div
                className="h-full rounded-full animate-bar-grow"
                style={{
                  width: `${achievement.progress}%`,
                  background: `linear-gradient(90deg, ${TIER_BORDER_SOLID[achievement.tier]}99, ${TIER_BORDER_SOLID[achievement.tier]})`,
                  opacity: 0.6,
                }}
              />
            </div>
            <p className="text-[10px] text-[var(--muted-foreground)]">
              {achievement.progress}% &middot; {achievement.requirement}
            </p>
          </div>
        )}

        {/* Unlocked badge */}
        {unlocked && (
          <p
            className="text-[10px] font-medium flex items-center gap-1"
            style={{ color: TIER_BORDER_SOLID[achievement.tier] }}
          >
            <CheckCircle
              className="h-3 w-3"
              style={{
                filter: `drop-shadow(0 0 3px ${TIER_BORDER_SOLID[achievement.tier]}66)`,
              }}
            />
            Unlocked
            {achievement.unlockedAt && (
              <span className="text-[var(--muted-foreground)] ml-1">
                {new Date(achievement.unlockedAt).toLocaleDateString()}
              </span>
            )}
          </p>
        )}
      </div>
    </div>
  );
}

function ChallengeCard({
  challenge,
  index,
}: {
  challenge: Challenge;
  index: number;
}) {
  const progressPercent = Math.round(
    (challenge.current / challenge.target) * 100
  );
  const complete = challenge.current >= challenge.target;
  const [now] = useState(() => Date.now());
  const deadline = new Date(challenge.deadline);
  const daysLeft = Math.max(
    0,
    Math.ceil(
      (deadline.getTime() - now) / (1000 * 60 * 60 * 24)
    )
  );
  const delayClass = ["delay-100", "delay-200", "delay-300"][index] ?? "delay-400";

  return (
    <div
      className={`glass-card rounded-xl p-5 animate-fade-in ${delayClass} relative overflow-hidden`}
      style={
        complete
          ? {
              borderColor: "rgba(16,185,129,0.25)",
              boxShadow: "0 0 20px rgba(16,185,129,0.08)",
            }
          : {}
      }
    >
      {/* Green tint overlay for completed */}
      {complete && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{ background: "rgba(16,185,129,0.04)" }}
        />
      )}

      {/* Checkmark overlay for completed */}
      {complete && (
        <div className="absolute top-3 right-3">
          <CheckCircle
            className="h-5 w-5 text-emerald-400"
            style={{ filter: "drop-shadow(0 0 6px rgba(16,185,129,0.5))" }}
          />
        </div>
      )}

      <div className="relative">
        <div className="flex items-start justify-between mb-3">
          <div className="flex-1">
            <h4 className="text-sm font-semibold text-[var(--foreground)]">
              {challenge.name}
            </h4>
            <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
              {challenge.description}
            </p>
          </div>
          <span
            className={`text-[10px] font-medium px-2 py-0.5 rounded-full ml-2 whitespace-nowrap ${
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
              className="h-full rounded-full animate-bar-grow"
              style={{
                width: `${Math.min(100, progressPercent)}%`,
                background: complete
                  ? "linear-gradient(90deg, #10b981, #34d399)"
                  : "linear-gradient(90deg, #0d9488, #14b8a6, #06b6d4)",
                boxShadow: complete
                  ? "0 0 8px rgba(16,185,129,0.4)"
                  : "0 0 8px rgba(13,148,136,0.3)",
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Section header with readout-style label */
function SectionHeader({
  icon: Icon,
  iconColor,
  label,
  count,
}: {
  icon: React.ElementType;
  iconColor: string;
  label: string;
  count?: number;
}) {
  return (
    <h2 className="text-lg font-semibold text-[var(--foreground)] mb-4 flex items-center gap-2">
      <Icon className={`h-5 w-5 ${iconColor}`} />
      <span className="readout uppercase tracking-wider text-sm">
        {label}
      </span>
      {count !== undefined && (
        <span className="text-xs font-normal text-[var(--muted-foreground)] ml-1">
          ({count})
        </span>
      )}
    </h2>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

export default function AchievementsPage() {
  const { data, loading, isDemo } = useDashboardOverview();
  const { user } = useAuth();
  const { userEntry: leaderboardEntry } = useLeaderboard();
  const { records: personalRecords } = usePersonalRecords();

  // DB-persisted achievement records
  const [dbRows, setDbRows] = useState<AchievementRow[]>([]);
  const [dbLoaded, setDbLoaded] = useState(false);

  // Streak freeze state
  const [streakFreezesUsed, setStreakFreezesUsed] = useState(0);
  const [freezeLoading, setFreezeLoading] = useState(false);
  const [freezeSuccess, setFreezeSuccess] = useState(false);

  // Celebration queue for newly unlocked achievements
  const [celebrationQueue, setCelebrationQueue] = useState<Achievement[]>([]);
  const [currentCelebration, setCurrentCelebration] = useState<Achievement | null>(null);

  // Track which achievement IDs were newly saved this session
  const [newlyUnlockedIds, setNewlyUnlockedIds] = useState<Set<string>>(new Set());

  // Ref to prevent double-saving
  const savingRef = useRef(false);

  // Load persisted achievements from DB on mount
  useEffect(() => {
    if (!user || isDemo) {
      queueMicrotask(() => setDbLoaded(true));
      return;
    }

    const supabase = createBrowserClient();
    supabase
      .from("achievements")
      .select("*")
      .eq("user_id", user.id)
      .then((res: { data: Record<string, unknown>[] | null; error: unknown }) => {
        if (!res.error && res.data) {
          setDbRows(res.data as unknown as AchievementRow[]);
        }
        setDbLoaded(true);
      });
  }, [user, isDemo]);

  // Load streak_freezes_used from users table
  useEffect(() => {
    if (!user || isDemo) return;

    const supabase = createBrowserClient();
    supabase
      .from("users")
      .select("streak_freezes_used")
      .eq("id", user.id)
      .single()
      .then((res: { data: Record<string, unknown> | null; error: unknown }) => {
        if (!res.error && res.data) {
          setStreakFreezesUsed(
            (res.data as { streak_freezes_used?: number }).streak_freezes_used ?? 0
          );
        }
      });
  }, [user, isDemo]);

  // Compute achievements from stats
  const { streak, streakMessage, level, computedAchievements, challenges, stats } =
    useMemo(() => {
      const metrics = isDemo
        ? mockDailyMetrics
        : data.trendData.map((t) => ({
            date: t.date,
            avgPes: t.value,
            promptCount: 10,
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
        })),
        streakFreezesUsed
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

      // Derive distinct tools from recent interactions
      const toolsUsed = Array.from(
        new Set(data.recentInteractions.map((i) => i.tool))
      );

      // Map personal records to the shape expected by UserStats
      const mappedPRs = personalRecords.map((pr) => ({
        dimension: pr.dimension,
        score: pr.recordScore,
        setAt: pr.setAt,
      }));

      // Compute suggestion stats from interactions (suggestion_accepted field if available)
      const totalSuggestionsAccepted = data.recentInteractions.filter(
        (i) => (i as Record<string, unknown>).suggestionAccepted
      ).length;

      const stats: UserStats = {
        currentStreak: streak.currentStreak,
        longestStreak: streak.longestStreak,
        totalPrompts,
        currentPes: pesValues[pesValues.length - 1] ?? 0,
        highestPes,
        dimensionScores: dimScores,
        pesImprovement30d: Math.round(last7Avg - first7Avg),
        pesImprovementTotal: Math.round(last7Avg - first7Avg),
        toolsUsed: toolsUsed.length > 0 ? toolsUsed : ["chatgpt", "claude"],
        hasPerfect100: highestPes >= 100,
        personalRecords: mappedPRs,
        suggestionAcceptanceRate: 0,
        totalSuggestionsAccepted,
        leaderboardRank: leaderboardEntry?.rank ?? null,
        leaderboardPercentile: leaderboardEntry?.percentile ?? null,
      };

      const totalXp = estimateTotalXp(
        metrics.map((m) => ({ avgPes: m.avgPes, promptCount: m.promptCount })),
        streak.currentStreak
      );
      const level = calculateLevel(totalXp);
      const computedAchievements = checkAchievements(stats);
      const challenges = getWeeklyChallenges(stats);

      return { streak, streakMessage, level, computedAchievements, challenges, stats };
    }, [data, isDemo, leaderboardEntry, personalRecords, streakFreezesUsed]);

  // Merge computed achievements with DB records
  const achievements = useMemo(() => {
    if (!dbLoaded) return computedAchievements;
    return mergeWithDbRecords(computedAchievements, dbRows);
  }, [computedAchievements, dbRows, dbLoaded]);

  // Persist newly unlocked achievements to DB
  useEffect(() => {
    if (!dbLoaded || !user || isDemo || savingRef.current) return;

    const newUnlocks = findNewUnlocks(achievements, dbRows);
    if (newUnlocks.length === 0) return;

    savingRef.current = true;

    const supabase = createBrowserClient();
    const inserts = newUnlocks.map((a) => ({
      user_id: user.id,
      achievement_id: a.id,
      progress: 100,
    }));

    supabase
      .from("achievements")
      .upsert(inserts as never[], { onConflict: "user_id,achievement_id" })
      .select()
      .then((res: { data: Record<string, unknown>[] | null; error: unknown }) => {
        const rows = res.data as unknown as AchievementRow[] | null;
        const error = res.error;
        if (!error && rows) {
          setDbRows((prev) => [...prev, ...rows]);
          // Show celebration for each new unlock
          setCelebrationQueue(newUnlocks);
          setNewlyUnlockedIds(new Set(newUnlocks.map((a) => a.id)));
        }
        savingRef.current = false;
      });
  }, [achievements, dbRows, dbLoaded, user, isDemo]);

  // Process celebration queue one at a time
  useEffect(() => {
    if (currentCelebration || celebrationQueue.length === 0) return;
    const timer = setTimeout(() => {
      const [next, ...rest] = celebrationQueue;
      setCurrentCelebration(next);
      setCelebrationQueue(rest);
    }, 0);
    return () => clearTimeout(timer);
  }, [celebrationQueue, currentCelebration]);

  const dismissCelebration = useCallback(() => {
    setCurrentCelebration(null);
  }, []);

  // Handle using a streak freeze
  const handleUseFreeze = useCallback(async () => {
    if (!user || freezeLoading || streak.streakFreezesAvailable <= 0) return;

    const confirmed = window.confirm(
      `Use 1 streak freeze to protect your ${streak.currentStreak}-day streak? You have ${streak.streakFreezesAvailable} freeze${streak.streakFreezesAvailable !== 1 ? "s" : ""} available.`
    );
    if (!confirmed) return;

    setFreezeLoading(true);
    try {
      const supabase = createBrowserClient();
      const newUsed = streakFreezesUsed + 1;
      const { error } = await (supabase.from("users") as any)
        .update({ streak_freezes_used: newUsed })
        .eq("id", user.id);

      if (error) {
        console.error("Failed to use streak freeze:", error);
        return;
      }

      setStreakFreezesUsed(newUsed);
      setFreezeSuccess(true);
      // Auto-dismiss success message after 5 seconds
      setTimeout(() => setFreezeSuccess(false), 5000);
    } catch (err) {
      console.error("Failed to use streak freeze:", err);
    } finally {
      setFreezeLoading(false);
    }
  }, [user, freezeLoading, streak.streakFreezesAvailable, streak.currentStreak, streakFreezesUsed]);

  // Separate unlocked vs locked, sort by tier
  const unlockedAchievements = achievements
    .filter((a) => a.progress >= 100)
    .sort((a, b) => TIER_ORDER[b.tier] - TIER_ORDER[a.tier]);
  const lockedAchievements = achievements
    .filter((a) => a.progress < 100)
    .sort((a, b) => b.progress - a.progress);

  if (loading || !dbLoaded) {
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
      {/* Celebration toast */}
      {currentCelebration && (
        <CelebrationToast
          achievement={currentCelebration}
          onDismiss={dismissCelebration}
        />
      )}

      {/* Inline keyframes for new achievement glow */}
      <style jsx>{`
        @keyframes newAchievementGlow {
          0% {
            box-shadow: 0 0 20px rgba(255, 215, 0, 0.4),
              0 0 60px rgba(255, 215, 0, 0.2);
          }
          50% {
            box-shadow: 0 0 40px rgba(255, 215, 0, 0.6),
              0 0 80px rgba(255, 215, 0, 0.3);
          }
          100% {
            box-shadow: 0 0 20px rgba(255, 215, 0, 0.4),
              0 0 60px rgba(255, 215, 0, 0.2);
          }
        }
      `}</style>

      {/* Page header */}
      <div className="animate-fade-in">
        <div className="flex items-center gap-3">
          <div className="relative">
            <Trophy
              className="h-7 w-7 text-yellow-400"
              style={{ filter: "drop-shadow(0 0 8px rgba(250,204,21,0.4))" }}
            />
          </div>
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
        <StreakCard
          streak={streak}
          message={streakMessage}
          onUseFreeze={!isDemo ? handleUseFreeze : undefined}
          freezeLoading={freezeLoading}
          freezeSuccess={freezeSuccess}
        />
      </div>

      {/* Weekly Challenges */}
      <section className="animate-fade-in delay-200">
        <SectionHeader
          icon={Target}
          iconColor="text-[var(--primary)]"
          label="Weekly Challenges"
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {challenges.map((c, i) => (
            <ChallengeCard key={c.id} challenge={c} index={i} />
          ))}
        </div>
      </section>

      {/* Unlocked Achievements */}
      {unlockedAchievements.length > 0 && (
        <section className="animate-fade-in delay-300">
          <SectionHeader
            icon={Award}
            iconColor="text-yellow-400"
            label="Unlocked"
            count={unlockedAchievements.length}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {unlockedAchievements.map((a, i) => (
              <AchievementCard
                key={a.id}
                achievement={a}
                index={i}
                isNew={newlyUnlockedIds.has(a.id)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Locked / In Progress Achievements */}
      <section className="animate-fade-in delay-400">
        <SectionHeader
          icon={Lock}
          iconColor="text-[var(--muted-foreground)]"
          label="In Progress"
          count={lockedAchievements.length}
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {lockedAchievements.map((a, i) => (
            <AchievementCard key={a.id} achievement={a} index={i} />
          ))}
        </div>
      </section>

      {/* Stats footer */}
      <div className="glass-card rounded-xl p-4 flex flex-wrap items-center gap-6 text-xs text-[var(--muted-foreground)] animate-fade-in delay-500">
        <span className="flex items-center gap-1.5">
          <span className="lumi-dot" />
          Total prompts: <strong className="text-[var(--foreground)]">{stats.totalPrompts}</strong>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="lumi-dot" />
          Highest AES: <strong className="text-[var(--foreground)]">{stats.highestPes}</strong>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="lumi-dot" />
          Tools used: <strong className="text-[var(--foreground)]">{stats.toolsUsed.length}</strong>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="lumi-dot" />
          30-day improvement: <strong className="text-emerald-400">+{stats.pesImprovement30d}</strong>
        </span>
      </div>
    </div>
  );
}
