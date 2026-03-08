"use client";

import { Clock, MessageSquare, ChevronDown } from "lucide-react";
import ScoreBadge from "@/components/ui/score-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoBanner } from "@/components/ui/demo-banner";
import { useSessions } from "@/hooks/use-dashboard-data";
import { dimensionLabels } from "@/lib/mock-data";
import type { DimensionScores } from "@/lib/mock-data";

function ToolIcon({ tool }: { tool: "chatgpt" | "claude" }) {
  return (
    <span
      className={`inline-flex items-center justify-center h-7 w-7 rounded-md text-xs font-bold ${
        tool === "chatgpt"
          ? "bg-emerald-500/15 text-emerald-400"
          : "bg-orange-500/15 text-orange-400"
      }`}
    >
      {tool === "chatgpt" ? "GPT" : "C"}
    </span>
  );
}

function MiniSparkline({ scores }: { scores: DimensionScores }) {
  const keys = Object.keys(dimensionLabels) as (keyof DimensionScores)[];
  const values = keys.map((k) => scores[k]);
  const max = 100;
  const w = 80;
  const h = 24;
  const points = values
    .map((v, i) => `${(i / (values.length - 1)) * w},${h - (v / max) * h}`)
    .join(" ");

  return (
    <svg width={w} height={h} className="inline-block">
      <polyline
        points={points}
        fill="none"
        stroke="#818cf8"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// Group sessions by date
function groupByDate(sessionList: { date: string }[]) {
  const groups: Record<string, typeof sessionList> = {};
  for (const s of sessionList) {
    if (!groups[s.date]) groups[s.date] = [];
    groups[s.date].push(s);
  }
  return Object.entries(groups).sort(([a], [b]) => b.localeCompare(a));
}

function formatDate(dateStr: string) {
  const date = new Date(dateStr + "T12:00:00");
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);

  if (dateStr === today.toISOString().split("T")[0]) return "Today";
  if (dateStr === yesterday.toISOString().split("T")[0]) return "Yesterday";
  return date.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
}

function SessionSkeleton() {
  return (
    <div className="glass-card rounded-xl p-5">
      <div className="flex items-center gap-4">
        <Skeleton className="h-7 w-7" />
        <div className="flex-1">
          <Skeleton className="h-4 w-36 mb-2" />
          <Skeleton className="h-3 w-48" />
        </div>
        <Skeleton className="h-6 w-[80px]" />
      </div>
    </div>
  );
}

export default function SessionsPage() {
  const { data, loading, isDemo } = useSessions();
  const { sessions } = data;
  const grouped = groupByDate(sessions);

  return (
    <div className="space-y-6 pb-20 lg:pb-0">
      {/* Page header */}
      <div>
        <h1 className="text-2xl font-bold text-[var(--foreground)]">Sessions</h1>
        <p className="text-sm text-[var(--muted-foreground)] mt-1">
          Your recent AI interaction sessions
        </p>
      </div>

      {isDemo && !loading && <DemoBanner />}

      {loading ? (
        <div className="space-y-6">
          <div>
            <Skeleton className="h-3 w-20 mb-3" />
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <SessionSkeleton key={i} />
              ))}
            </div>
          </div>
          <div>
            <Skeleton className="h-3 w-24 mb-3" />
            <div className="space-y-3">
              <SessionSkeleton />
              <SessionSkeleton />
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Session groups */}
          {grouped.map(([date, daySessions]) => (
            <div key={date}>
              <h2 className="text-xs font-semibold text-[var(--muted-foreground)] uppercase tracking-wider mb-3">
                {formatDate(date)}
              </h2>
              <div className="space-y-3">
                {(daySessions as typeof sessions).map((session) => (
                  <details key={session.id} className="glass-card rounded-xl animate-fade-in group">
                    <summary className="flex items-center gap-4 p-5 cursor-pointer list-none">
                      <ToolIcon tool={session.tool} />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-[var(--foreground)]">
                            {session.tool === "chatgpt" ? "ChatGPT" : "Claude"} Session
                          </span>
                          <ScoreBadge score={session.avgPes} size="sm" />
                        </div>
                        <div className="flex items-center gap-3 mt-1 text-xs text-[var(--muted-foreground)]">
                          <span className="flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {session.startTime} - {session.endTime}
                          </span>
                          <span className="flex items-center gap-1">
                            <MessageSquare className="h-3 w-3" />
                            {session.promptCount} prompts
                          </span>
                        </div>
                      </div>
                      <div className="hidden sm:flex items-center gap-3">
                        <MiniSparkline scores={session.dimensions} />
                      </div>
                      <ChevronDown className="h-4 w-4 text-[var(--muted-foreground)] transition-transform group-open:rotate-180 shrink-0" />
                    </summary>

                    {/* Expanded: individual interactions */}
                    <div className="px-5 pb-5 pt-0 border-t border-[var(--border)]/50">
                      <div className="grid grid-cols-6 gap-2 mt-4 mb-4">
                        {(Object.keys(dimensionLabels) as (keyof DimensionScores)[]).map((key) => (
                          <div key={key} className="text-center">
                            <p className="text-[10px] text-[var(--muted-foreground)]">
                              {dimensionLabels[key]}
                            </p>
                            <p className="text-sm font-bold text-[var(--foreground)]">
                              {session.dimensions[key]}
                            </p>
                          </div>
                        ))}
                      </div>
                      <div className="space-y-2">
                        {session.interactions.map((interaction) => (
                          <div
                            key={interaction.id}
                            className="flex items-center gap-3 py-2 px-3 rounded-lg bg-[var(--secondary)]/30 text-sm"
                          >
                            <span className="text-xs text-[var(--muted-foreground)] w-12 shrink-0">
                              {interaction.time}
                            </span>
                            <ScoreBadge score={interaction.pesScore} size="sm" />
                            <span className="text-xs text-[var(--foreground)] truncate flex-1">
                              {interaction.topDimension}
                            </span>
                            <span className="text-[10px] text-[var(--muted-foreground)] hidden md:inline truncate max-w-[200px]">
                              {interaction.tip}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </details>
                ))}
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
