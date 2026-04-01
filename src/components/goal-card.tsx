"use client";

import { Target, CalendarDays, Trophy, Gift, CheckCircle2, AlertTriangle } from "lucide-react";
import type { Goal } from "@/lib/gamification/goals";
import { checkGoalCompletion } from "@/lib/gamification/goals";

const TYPE_CONFIG: Record<
  Goal["type"],
  { icon: typeof Target; label: string; accent: string; bg: string; border: string }
> = {
  daily: {
    icon: Target,
    label: "Daily",
    accent: "text-sky-400",
    bg: "bg-sky-500/15",
    border: "border-sky-500/30",
  },
  weekly: {
    icon: CalendarDays,
    label: "Weekly",
    accent: "text-teal-400",
    bg: "bg-teal-500/15",
    border: "border-teal-500/30",
  },
  milestone: {
    icon: Trophy,
    label: "Milestone",
    accent: "text-amber-400",
    bg: "bg-amber-500/15",
    border: "border-amber-500/30",
  },
};

type GoalCardProps = {
  goal: Goal;
};

export default function GoalCard({ goal }: GoalCardProps) {
  const completed = checkGoalCompletion(goal);
  const progress = Math.round((goal.current / goal.target) * 100);
  const config = TYPE_CONFIG[goal.type];
  const Icon = config.icon;
  const isOverdue = !completed && goal.deadline && new Date(goal.deadline) < new Date();

  return (
    <div
      className={`goal-card glass-card rounded-xl p-5 border shadow-xl shadow-teal-500/5 transition-all duration-300 relative overflow-hidden ${
        completed
          ? "border-emerald-500/40 ring-1 ring-emerald-500/20"
          : isOverdue
          ? "border-red-500/40 ring-1 ring-red-500/20"
          : `border-white/10 hover:border-white/20`
      }`}
    >
      {/* Overdue background tint */}
      {isOverdue && (
        <div className="absolute inset-0 bg-red-500/5 pointer-events-none" />
      )}

      {/* Completion shimmer effect */}
      {completed && (
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute inset-0 bg-gradient-to-r from-emerald-500/0 via-emerald-500/10 to-emerald-500/0 animate-pulse" />
          <div className="absolute top-1 right-2 text-emerald-400/30 text-4xl select-none">
            *
          </div>
          <div className="absolute top-3 right-8 text-emerald-400/20 text-2xl select-none">
            *
          </div>
          <div className="absolute bottom-2 right-4 text-emerald-400/15 text-3xl select-none">
            *
          </div>
        </div>
      )}

      {/* Header: type badge + completion check */}
      <div className="flex items-center justify-between mb-3 relative z-10">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${config.bg} ${config.accent} ${config.border} border`}
        >
          <Icon className="w-3.5 h-3.5" />
          {config.label}
        </span>

        {completed && (
          <span className="inline-flex items-center gap-1 text-emerald-400 text-xs font-semibold">
            <CheckCircle2 className="w-4 h-4" />
            Done
          </span>
        )}
      </div>

      {/* Title + description */}
      <h3
        className={`text-sm font-semibold mb-1 relative z-10 ${
          completed ? "text-emerald-300" : "text-white"
        }`}
      >
        {goal.title}
      </h3>
      <p className="text-xs text-white/50 mb-4 relative z-10 leading-relaxed">
        {goal.description}
      </p>

      {/* Progress bar */}
      <div className="relative z-10 mb-3">
        <div className="flex items-center justify-between text-xs mb-1.5">
          <span className="text-white/60">
            {goal.current} / {goal.target} {goal.unit}
          </span>
          <span className={`font-semibold ${completed ? "text-emerald-400" : "text-white/80"}`}>
            {progress}%
          </span>
        </div>
        <div className="h-2 rounded-full bg-white/10 overflow-hidden">
          <div
            className={`h-full rounded-full animate-bar-grow ${
              completed
                ? "bg-gradient-to-r from-emerald-500 to-emerald-400"
                : isOverdue
                ? "bg-gradient-to-r from-red-500 to-amber-500 opacity-70"
                : "bg-gradient-to-r from-teal-500 to-cyan-500"
            }`}
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>

      {/* Footer: reward + deadline */}
      <div className="flex items-center justify-between relative z-10">
        {goal.reward && (
          <span className={`inline-flex items-center gap-1 text-xs font-medium ${
            completed ? "text-emerald-400" : "text-amber-400/80"
          }`}>
            <Gift className="w-3.5 h-3.5" />
            {completed ? `${goal.reward} earned!` : goal.reward}
          </span>
        )}

        {goal.deadline && !completed && (
          <span className={`text-[11px] inline-flex items-center gap-1 ${
            isOverdue ? "text-red-400 font-medium" : "text-white/40"
          }`}>
            {isOverdue && <AlertTriangle className="w-3 h-3" />}
            {formatDeadline(goal.deadline)}
          </span>
        )}
      </div>
    </div>
  );
}

/** Format an ISO deadline into a human-readable relative label */
function formatDeadline(iso: string): string {
  const deadline = new Date(iso);
  const now = new Date();
  const diffMs = deadline.getTime() - now.getTime();

  if (diffMs < 0) return "Overdue";
  if (diffMs < 60 * 60 * 1000) return "Due soon";
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  if (diffHours < 24) return `${diffHours}h left`;
  const diffDays = Math.ceil(diffHours / 24);
  return `${diffDays}d left`;
}
