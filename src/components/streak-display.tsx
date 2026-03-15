"use client";

import { useMemo } from "react";
import { Flame, Trophy, ChevronRight } from "lucide-react";
import type { StreakData } from "@/lib/gamification/streaks";
import { getNextMilestone, getStreakReward } from "@/lib/gamification/streaks";

type StreakDisplayProps = {
  streak: StreakData;
};

export default function StreakDisplay({ streak }: StreakDisplayProps) {
  const nextMilestone = useMemo(
    () => getNextMilestone(streak.currentStreak),
    [streak.currentStreak]
  );
  const reward = useMemo(
    () => getStreakReward(streak.currentStreak),
    [streak.currentStreak]
  );

  // Last 7 days from streak history (most recent 7 entries)
  const last7Days = useMemo(() => {
    const history = streak.streakHistory;
    if (history.length === 0) {
      // Fallback: generate 7 empty days
      const days: { date: string; active: boolean }[] = [];
      const today = new Date();
      for (let i = 6; i >= 0; i--) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        days.push({ date: d.toISOString().split("T")[0], active: false });
      }
      return days;
    }
    return history.slice(-7).map((entry) => ({
      date: entry.date,
      active: entry.promptCount > 0,
    }));
  }, [streak.streakHistory]);

  const daysToNextMilestone = nextMilestone
    ? nextMilestone.days - streak.currentStreak
    : 0;

  const isActive = streak.currentStreak > 0;

  return (
    <div className="streak-display glass-card rounded-xl p-5 border border-white/10 shadow-xl shadow-orange-500/5 transition-all duration-300 hover:border-orange-500/20 relative overflow-hidden">
      {/* Warm gradient background */}
      <div className="absolute inset-0 pointer-events-none">
        <div
          className={`absolute inset-0 transition-opacity duration-500 ${
            isActive ? "opacity-100" : "opacity-30"
          } bg-gradient-to-br from-amber-500/8 via-transparent to-orange-500/5`}
        />
      </div>

      {/* Top section: flame icon + streak count */}
      <div className="flex items-center gap-3 mb-4 relative z-10">
        <div
          className={`relative flex items-center justify-center w-12 h-12 rounded-xl ${
            isActive
              ? "bg-gradient-to-br from-amber-500/20 to-orange-500/20 border border-amber-500/30"
              : "bg-white/5 border border-white/10"
          }`}
        >
          <Flame
            className={`w-6 h-6 ${
              isActive ? "text-amber-400" : "text-white/30"
            }`}
            fill={isActive ? "currentColor" : "none"}
          />
          {/* Fire animation glow */}
          {isActive && streak.currentStreak >= 7 && (
            <div className="absolute inset-0 rounded-xl animate-pulse-glow" style={{
              boxShadow: "0 0 20px rgba(245, 158, 11, 0.3), 0 0 40px rgba(245, 158, 11, 0.1)",
            }} />
          )}
        </div>

        <div className="flex-1">
          <div className="flex items-baseline gap-1.5">
            <span
              className={`text-2xl font-bold tabular-nums ${
                isActive ? "text-amber-400" : "text-white/40"
              }`}
            >
              {streak.currentStreak}
            </span>
            <span className="text-sm text-white/50">
              day{streak.currentStreak !== 1 ? "s" : ""}
            </span>
          </div>
          <p className="text-xs text-white/40">
            {streak.isAtRisk && streak.currentStreak > 0
              ? "Streak at risk — score a prompt today!"
              : streak.currentStreak === 0
              ? "Start your streak today"
              : `${streak.currentStreak}-day streak`}
          </p>
        </div>

        {/* Multiplier badge */}
        {reward.multiplier > 1 && (
          <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold bg-amber-500/15 text-amber-400 border border-amber-500/25">
            {reward.multiplier}x XP
          </span>
        )}
      </div>

      {/* Mini calendar: last 7 days */}
      <div className="relative z-10 mb-4">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[11px] text-white/40 uppercase tracking-wider font-medium">
            Last 7 days
          </span>
          <span className="text-[11px] text-white/30">
            Best: {streak.longestStreak}d
          </span>
        </div>
        <div className="flex items-center gap-2 justify-between">
          {last7Days.map((day, i) => {
            const dayLabel = new Date(day.date + "T12:00:00").toLocaleDateString(
              "en-US",
              { weekday: "narrow" }
            );
            const isToday = i === last7Days.length - 1;
            return (
              <div
                key={day.date}
                className="flex flex-col items-center gap-1.5"
              >
                <span className="text-[10px] text-white/30">{dayLabel}</span>
                <div
                  className={`w-5 h-5 rounded-full flex items-center justify-center transition-all duration-300 ${
                    day.active
                      ? "bg-gradient-to-br from-amber-400 to-orange-500 shadow-sm shadow-amber-500/30"
                      : isToday && streak.isAtRisk
                      ? "border-2 border-dashed border-amber-500/40 bg-transparent"
                      : "bg-white/8 border border-white/10"
                  }`}
                >
                  {day.active && (
                    <Flame className="w-2.5 h-2.5 text-white" fill="currentColor" />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Next milestone preview */}
      {nextMilestone && (
        <div className="relative z-10 flex items-center gap-3 rounded-lg bg-white/4 border border-white/6 px-3 py-2.5">
          <Trophy className="w-4 h-4 text-amber-400/70 shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-xs text-white/70 font-medium truncate">
              {daysToNextMilestone} more day{daysToNextMilestone !== 1 ? "s" : ""} to &ldquo;{nextMilestone.name}&rdquo;
            </p>
            <p className="text-[11px] text-white/35 truncate">
              {nextMilestone.description}
            </p>
          </div>
          <ChevronRight className="w-3.5 h-3.5 text-white/20 shrink-0" />
        </div>
      )}

      {/* All milestones reached */}
      {!nextMilestone && streak.currentStreak >= 100 && (
        <div className="relative z-10 flex items-center gap-3 rounded-lg bg-amber-500/10 border border-amber-500/20 px-3 py-2.5">
          <Trophy className="w-4 h-4 text-amber-400 shrink-0" />
          <p className="text-xs text-amber-300 font-medium">
            All milestones achieved — AI Sage status!
          </p>
        </div>
      )}
    </div>
  );
}
