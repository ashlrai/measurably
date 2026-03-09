"use client";

import { useState, useEffect } from "react";
import { Zap, Star, Gift, Clock, CheckCircle2, Sparkles } from "lucide-react";
import type { DailyChallenge } from "@/lib/gamification/challenges";
import { getTodayChallenge } from "@/lib/gamification/challenges";

type DailyChallengeCardProps = {
  /** Override the challenge (defaults to today's deterministic pick) */
  challenge?: DailyChallenge;
  /** Current progress toward the challenge target (0-100 scale matching targetScore) */
  currentProgress?: number;
};

const DIMENSION_LABELS: Record<string, string> = {
  specificity: "Specificity",
  contextEngineering: "Context Engineering",
  taskDecomposition: "Task Decomposition",
  iterationQuality: "Iteration Quality",
  tokenEfficiency: "Token Efficiency",
  outputSpecification: "Output Specification",
  overall: "Overall",
};

export default function DailyChallengeCard({
  challenge,
  currentProgress = 0,
}: DailyChallengeCardProps) {
  const ch = challenge ?? getTodayChallenge();
  const progressPercent = Math.min(100, Math.round((currentProgress / ch.targetScore) * 100));
  const completed = currentProgress >= ch.targetScore;

  // Countdown timer state
  const [timeLeft, setTimeLeft] = useState("");

  useEffect(() => {
    function updateTimer() {
      const now = new Date();
      const endOfDay = new Date(now);
      endOfDay.setHours(23, 59, 59, 999);
      const diffMs = endOfDay.getTime() - now.getTime();

      if (diffMs <= 0) {
        setTimeLeft("Resetting...");
        return;
      }

      const hours = Math.floor(diffMs / (1000 * 60 * 60));
      const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
      setTimeLeft(`${hours}h ${minutes}m`);
    }

    updateTimer();
    const interval = setInterval(updateTimer, 60_000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div
      className={`glass-card rounded-xl p-5 border shadow-xl transition-all duration-300 relative overflow-hidden ${
        completed
          ? "border-emerald-500/40 ring-1 ring-emerald-500/20 shadow-emerald-500/10"
          : "border-indigo-500/20 hover:border-indigo-500/30 shadow-indigo-500/5"
      }`}
    >
      {/* Background glow */}
      {completed ? (
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute inset-0 bg-gradient-to-br from-emerald-500/10 via-transparent to-emerald-500/5" />
          <div className="absolute top-2 right-3 animate-float">
            <Sparkles className="w-5 h-5 text-emerald-400/40" />
          </div>
          <div className="absolute bottom-3 left-4 animate-float delay-300">
            <Sparkles className="w-4 h-4 text-emerald-400/25" />
          </div>
        </div>
      ) : (
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute inset-0 bg-gradient-to-br from-indigo-500/5 via-transparent to-violet-500/3" />
        </div>
      )}

      {/* Header: badge + timer */}
      <div className="flex items-center justify-between mb-3 relative z-10">
        <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium bg-indigo-500/15 text-indigo-400 border border-indigo-500/25">
          <Zap className="w-3.5 h-3.5" />
          Daily Challenge
        </span>

        <div className="flex items-center gap-3">
          {/* Difficulty stars */}
          <span className="inline-flex items-center gap-0.5">
            {Array.from({ length: 3 }, (_, i) => (
              <Star
                key={i}
                className={`w-3 h-3 ${
                  i < ch.difficulty
                    ? "text-amber-400 fill-amber-400"
                    : "text-white/15"
                }`}
              />
            ))}
          </span>

          {/* Timer or completion check */}
          {completed ? (
            <span className="inline-flex items-center gap-1 text-emerald-400 text-xs font-semibold">
              <CheckCircle2 className="w-4 h-4" />
              Complete
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-xs text-white/40">
              <Clock className="w-3 h-3" />
              {timeLeft ? `Resets in ${timeLeft}` : ""}
            </span>
          )}
        </div>
      </div>

      {/* Title + description */}
      <h3
        className={`text-sm font-semibold mb-1 relative z-10 ${
          completed ? "text-emerald-300" : "text-white"
        }`}
      >
        {ch.title}
      </h3>
      <p className="text-xs text-white/50 mb-1 relative z-10 leading-relaxed">
        {ch.description}
      </p>
      <p className="text-[11px] text-indigo-400/60 mb-4 relative z-10">
        {DIMENSION_LABELS[ch.dimension] ?? ch.dimension} &middot; Target: {ch.targetScore}+
      </p>

      {/* Animated progress bar */}
      <div className="relative z-10 mb-3">
        <div className="flex items-center justify-between text-xs mb-1.5">
          <span className="text-white/60">
            {currentProgress} / {ch.targetScore}
          </span>
          <span
            className={`font-semibold ${
              completed ? "text-emerald-400" : "text-indigo-400"
            }`}
          >
            {progressPercent}%
          </span>
        </div>
        <div className="h-2 rounded-full bg-white/10 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-1000 ease-out ${
              completed
                ? "bg-gradient-to-r from-emerald-500 to-emerald-400"
                : "bg-gradient-to-r from-indigo-500 via-violet-500 to-indigo-400"
            }`}
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>

      {/* Reward preview */}
      <div className="flex items-center justify-between relative z-10">
        <span className="inline-flex items-center gap-1 text-xs text-amber-400/80">
          <Gift className="w-3.5 h-3.5" />
          {ch.reward}
        </span>
      </div>
    </div>
  );
}
