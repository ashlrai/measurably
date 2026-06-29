"use client";

import { Trophy, Crown, Star, Medal, Clock, ChevronRight, Flame } from "lucide-react";
import { FadeIn } from "@/components/ui/fade-in";
import { Skeleton } from "@/components/ui/skeleton";
import type { SeasonSummary, SeasonTier, TierReward } from "@/lib/leaderboard/seasons";
import { TIER_THRESHOLDS, DEFAULT_TIER_BADGES } from "@/lib/leaderboard/seasons";

// ---------------------------------------------------------------------------
// Tier display helpers
// ---------------------------------------------------------------------------

const TIER_ICONS: Record<SeasonTier, React.ElementType> = {
  platinum: Crown,
  gold: Trophy,
  silver: Star,
  bronze: Medal,
};

const TIER_COLORS: Record<SeasonTier, string> = {
  platinum: "text-cyan-300",
  gold: "text-yellow-400",
  silver: "text-slate-300",
  bronze: "text-amber-600",
};

const TIER_BG: Record<SeasonTier, string> = {
  platinum: "bg-cyan-300/10 border-cyan-300/20",
  gold: "bg-yellow-400/10 border-yellow-400/20",
  silver: "bg-slate-300/10 border-slate-300/20",
  bronze: "bg-amber-600/10 border-amber-600/20",
};

const TIER_LABELS: Record<SeasonTier, string> = {
  platinum: "Platinum",
  gold: "Gold",
  silver: "Silver",
  bronze: "Bronze",
};

const TIERS: SeasonTier[] = ["platinum", "gold", "silver", "bronze"];

// ---------------------------------------------------------------------------
// Countdown helpers
// ---------------------------------------------------------------------------

function pluralize(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function countdownLabel(endDate: string): string {
  const end = new Date(endDate + "T23:59:59Z");
  const now = Date.now();
  const diffMs = end.getTime() - now;
  if (diffMs <= 0) return "Season ended";

  const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diffMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));

  if (days > 0) return `${pluralize(days, "day")} left`;
  return `${pluralize(hours, "hour")} left`;
}

// ---------------------------------------------------------------------------
// Reward preview rows
// ---------------------------------------------------------------------------

function RewardRow({
  tier,
  xp,
  threshold,
  isEarned,
}: {
  tier: SeasonTier;
  xp: number;
  threshold: number;
  isEarned: boolean;
}) {
  const Icon = TIER_ICONS[tier];
  return (
    <div
      className={`flex items-center gap-3 px-3 py-2 rounded-lg border transition-all ${
        isEarned
          ? TIER_BG[tier] + " opacity-100"
          : "border-[var(--border)] opacity-60"
      }`}
    >
      <Icon className={`h-4 w-4 flex-shrink-0 ${TIER_COLORS[tier]}`} />
      <div className="flex-1 min-w-0">
        <p className={`text-xs font-semibold ${TIER_COLORS[tier]}`}>
          {TIER_LABELS[tier]}
          {isEarned && (
            <span className="ml-1.5 text-[10px] bg-emerald-500/20 text-emerald-400 px-1.5 py-0.5 rounded-full">
              Earned
            </span>
          )}
        </p>
        <p className="text-[10px] text-[var(--muted-foreground)]">Top {100 - threshold}%</p>
      </div>
      <div className="text-right flex-shrink-0">
        <p className="text-xs font-bold text-[var(--foreground)]">+{xp} XP</p>
        <p className="text-[10px] text-[var(--muted-foreground)]">badge</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Season Info Card
// ---------------------------------------------------------------------------

interface SeasonInfoCardProps {
  season: SeasonSummary | null;
  isLoading?: boolean;
}

export function SeasonInfoCard({ season, isLoading = false }: SeasonInfoCardProps) {
  if (isLoading) {
    return (
      <FadeIn>
        <div className="glass-card rounded-2xl p-5 space-y-3">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-16 w-full" />
          <div className="space-y-2">
            {TIERS.map((t) => <Skeleton key={t} className="h-10 w-full" />)}
          </div>
        </div>
      </FadeIn>
    );
  }

  if (!season) {
    return (
      <FadeIn>
        <div className="glass-card rounded-2xl p-5 text-center text-sm text-[var(--muted-foreground)]">
          <Trophy className="h-8 w-8 mx-auto mb-2 opacity-40" />
          <p>No active season. Check back soon!</p>
        </div>
      </FadeIn>
    );
  }

  const isActive = season.status === "active";
  const earnedTier = season.tier;

  return (
    <FadeIn>
      <div
        className="glass-card rounded-2xl p-5 space-y-4"
        style={{
          border: "1px solid rgba(13,148,136,0.2)",
          boxShadow: "0 0 20px rgba(13,148,136,0.05)",
        }}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] uppercase tracking-wider text-[var(--muted-foreground)] font-semibold mb-1">
              Current Season
            </p>
            <h3 className="text-base font-bold text-[var(--foreground)]">{season.name}</h3>
            <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
              {season.start_date} — {season.end_date}
            </p>
          </div>
          {isActive && (
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-orange-400/10 border border-orange-400/20 flex-shrink-0">
              <Clock className="h-3.5 w-3.5 text-orange-400" />
              <span className="text-xs font-semibold text-orange-400">
                {countdownLabel(season.end_date)}
              </span>
            </div>
          )}
        </div>

        {/* User rank + tier (if ranked) */}
        {season.user_rank !== null && (
          <div
            className={`rounded-xl p-3 flex items-center gap-4 border ${
              earnedTier ? TIER_BG[earnedTier] : "bg-[var(--secondary)] border-[var(--border)]"
            }`}
          >
            <div className="text-center flex-shrink-0">
              <p className="text-2xl font-black readout text-[var(--foreground)]">
                #{season.user_rank}
              </p>
              <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider">
                Rank
              </p>
            </div>
            {earnedTier && (
              <div className="flex items-center gap-2">
                {(() => {
                  const Icon = TIER_ICONS[earnedTier];
                  return (
                    <Icon className={`h-6 w-6 ${TIER_COLORS[earnedTier]}`} />
                  );
                })()}
                <div>
                  <p className={`text-sm font-bold ${TIER_COLORS[earnedTier]}`}>
                    {TIER_LABELS[earnedTier]} Tier
                  </p>
                  <p className="text-[10px] text-[var(--muted-foreground)]">
                    Top {100 - TIER_THRESHOLDS[earnedTier]}% this season
                  </p>
                </div>
              </div>
            )}
            {!earnedTier && (
              <p className="text-xs text-[var(--muted-foreground)]">
                Reach top 25% to earn a tier reward
              </p>
            )}
          </div>
        )}

        {/* Rewards preview */}
        <div>
          <p className="text-[10px] uppercase tracking-wider text-[var(--muted-foreground)] font-semibold mb-2">
            Seasonal Rewards
          </p>
          <div className="space-y-1.5">
            {TIERS.map((tier) => (
              <RewardRow
                key={tier}
                tier={tier}
                xp={season.rewards_earned.find((r) => r.badge_id.includes(tier))
                  ? season.rewards_earned.find((r) => r.badge_id.includes(tier))!.xp_awarded
                  : (DEFAULT_TIER_BADGES[tier] ? [500, 200, 100, 50][TIERS.indexOf(tier)] : 0)}
                threshold={TIER_THRESHOLDS[tier]}
                isEarned={season.rewards_earned.some((r) => r.badge_id.includes(tier))}
              />
            ))}
          </div>
        </div>

        {/* Next season countdown */}
        {season.next_season && (
          <div className="flex items-center gap-2 text-xs text-[var(--muted-foreground)] border-t border-[var(--border)] pt-3">
            <Flame className="h-3.5 w-3.5 text-[var(--primary)]" />
            <span>
              Next season starts in{" "}
              <span className="font-semibold text-[var(--foreground)]">
                {pluralize(season.next_season.days_until_start, "day")}
              </span>{" "}
              ({season.next_season.start_date})
            </span>
            <ChevronRight className="h-3.5 w-3.5 ml-auto" />
          </div>
        )}
      </div>
    </FadeIn>
  );
}

// ---------------------------------------------------------------------------
// Season History Card (compact, for archived seasons)
// ---------------------------------------------------------------------------

interface SeasonHistoryCardProps {
  season: SeasonSummary;
}

export function SeasonHistoryCard({ season }: SeasonHistoryCardProps) {
  const earnedTier = season.tier;
  const tierReward = season.rewards_earned[0];

  return (
    <div
      className={`rounded-xl p-3 border transition-all hover:scale-[1.01] ${
        earnedTier ? TIER_BG[earnedTier] : "bg-[var(--secondary)] border-[var(--border)]"
      }`}
    >
      <div className="flex items-center gap-3">
        {earnedTier ? (
          (() => {
            const Icon = TIER_ICONS[earnedTier];
            return <Icon className={`h-5 w-5 flex-shrink-0 ${TIER_COLORS[earnedTier]}`} />;
          })()
        ) : (
          <Trophy className="h-5 w-5 flex-shrink-0 text-[var(--muted-foreground)] opacity-40" />
        )}
        <div className="flex-1 min-w-0">
          <p className="text-xs font-semibold text-[var(--foreground)] truncate">{season.name}</p>
          <p className="text-[10px] text-[var(--muted-foreground)]">
            {season.start_date} — {season.end_date}
          </p>
        </div>
        <div className="text-right flex-shrink-0">
          {season.user_rank !== null && (
            <p className="text-xs font-bold readout text-[var(--foreground)]">
              #{season.user_rank}
            </p>
          )}
          {tierReward && (
            <p className="text-[10px] text-emerald-400">+{tierReward.xp_awarded} XP</p>
          )}
          {!earnedTier && (
            <p className="text-[10px] text-[var(--muted-foreground)]">No rank</p>
          )}
        </div>
      </div>
    </div>
  );
}
