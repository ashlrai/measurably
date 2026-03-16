"use client";

import { Clock, MessageSquare, ChevronRight, Inbox, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useSubscriptionTier } from "@/hooks/use-subscription-tier";
import ScoreBadge from "@/components/ui/score-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoBanner } from "@/components/ui/demo-banner";
import { useSessions } from "@/hooks/use-dashboard-data";
import { dimensionLabels } from "@/lib/mock-data";
import type { DimensionScores } from "@/lib/mock-data";
import { Sparkline } from "@/components/ui/sparkline";
import { FadeIn } from "@/components/ui/fade-in";

const dimFillClass: Record<keyof DimensionScores, string> = {
  specificity: "fill-specificity",
  contextEngineering: "fill-context",
  taskDecomposition: "fill-decomposition",
  iterationQuality: "fill-iteration",
  tokenEfficiency: "fill-efficiency",
  outputSpecification: "fill-output",
};

import { ToolBadge, TOOL_META } from "@/components/tool-badge";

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
  return date.toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
}

function isRelativeDate(dateStr: string) {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const todayStr = today.toISOString().split("T")[0];
  const yesterdayStr = yesterday.toISOString().split("T")[0];
  return dateStr === todayStr || dateStr === yesterdayStr;
}

function SessionSkeleton() {
  return (
    <div className="glass-card rounded-xl p-5">
      <div className="flex items-center gap-4">
        <Skeleton className="h-7 w-20" />
        <div className="flex-1">
          <Skeleton className="h-4 w-36 mb-2" />
          <Skeleton className="h-3 w-48" />
        </div>
        <Skeleton className="h-6 w-[80px]" />
      </div>
    </div>
  );
}

function EmptyState() {
  return (
    <FadeIn className="sessions-empty">
      <div className="sessions-empty-icon">
        <Inbox className="h-8 w-8 text-[var(--primary-light)]" />
      </div>
      <h3 className="text-lg font-semibold text-[var(--foreground)] mb-2">
        No sessions yet
      </h3>
      <p className="text-sm text-[var(--muted-foreground)] max-w-sm mx-auto">
        Start using any supported AI tool (ChatGPT, Claude, Gemini, Grok, and more) with the extension installed, and your
        interaction history will appear here.
      </p>
    </FadeIn>
  );
}

export default function SessionsPage() {
  const { data, loading, isDemo } = useSessions();
  const { sessions } = data;
  const grouped = groupByDate(sessions);

  return (
    <div className="space-y-8 pb-20 lg:pb-0">
      {/* Page header */}
      <FadeIn>
        <p className="readout text-[10px] uppercase tracking-[0.2em] text-[var(--primary-light)] mb-1">
          Session History
        </p>
        <h1 className="text-2xl font-bold text-[var(--foreground)]">
          Sessions
        </h1>
        <p className="text-sm text-[var(--muted-foreground)] mt-1">
          Your AI interaction history
        </p>
      </FadeIn>

      {isDemo && !loading && <DemoBanner />}

      {loading ? (
        <div className="space-y-8">
          <div>
            <Skeleton className="h-3 w-20 mb-4" />
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <SessionSkeleton key={i} />
              ))}
            </div>
          </div>
          <div>
            <Skeleton className="h-3 w-24 mb-4" />
            <div className="space-y-3">
              <SessionSkeleton />
              <SessionSkeleton />
            </div>
          </div>
        </div>
      ) : sessions.length === 0 ? (
        <EmptyState />
      ) : (
        <>
          {grouped.map(([date, daySessions], groupIdx) => (
            <FadeIn
              key={date}
              delay={groupIdx}
            >
              {/* Date group header */}
              <div className="date-group-header mb-4">
                <span className="lumi-dot shrink-0" />
                <h2
                  className={`text-xs font-semibold uppercase tracking-wider ${
                    isRelativeDate(date)
                      ? "text-[var(--primary-light)]"
                      : "text-[var(--muted-foreground)]"
                  }`}
                >
                  {formatDate(date)}
                </h2>
              </div>

              <div className="space-y-3">
                {(daySessions as typeof sessions).map((session, cardIdx) => (
                  <details
                    key={session.id}
                    className="session-card glass-card"
                    style={{ animationDelay: `${groupIdx * 100 + cardIdx * 60}ms` }}
                  >
                    <summary className="flex items-center gap-4 p-5">
                      {/* Chevron */}
                      <ChevronRight className="chevron-icon h-4 w-4 text-[var(--muted-foreground)] shrink-0" />

                      {/* Tool badge */}
                      <ToolBadge tool={session.tool} />

                      {/* Session info */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2.5">
                          <span className="text-sm font-medium text-[var(--foreground)]">
                            {TOOL_META[session.tool]?.label || session.tool}{" "}
                            Session
                          </span>
                        </div>
                        <div className="flex items-center gap-3 mt-1 text-xs text-[var(--muted-foreground)]">
                          <span className="flex items-center gap-1 readout">
                            <Clock className="h-3 w-3" />
                            {session.startTime} - {session.endTime}
                          </span>
                          <span className="flex items-center gap-1">
                            <MessageSquare className="h-3 w-3" />
                            {session.promptCount} prompts
                          </span>
                        </div>
                      </div>

                      {/* Sparkline (desktop) */}
                      <div className="hidden sm:flex items-center gap-3">
                        <Sparkline data={Object.keys(dimensionLabels).map(k => session.dimensions?.[k as keyof DimensionScores] ?? 0)} />
                      </div>

                      {/* Score badge */}
                      <ScoreBadge score={session.avgPes} size="md" />
                    </summary>

                    {/* Expanded content */}
                    <div className="session-content px-5 pb-5 pt-0 border-t border-[var(--border)]/40">
                      {/* 6-dimension score grid with bars */}
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 mt-4 mb-5">
                        {(
                          Object.keys(dimensionLabels) as (keyof DimensionScores)[]
                        ).map((key) => (
                          <div key={key}>
                            <div className="flex items-center justify-between mb-1">
                              <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider">
                                {dimensionLabels[key]}
                              </p>
                              <p className="readout text-xs font-bold text-[var(--foreground)]">
                                {session.dimensions?.[key] ?? 0}
                              </p>
                            </div>
                            <div className="dim-score-bar">
                              <div
                                className={`dim-score-bar-fill ${dimFillClass[key]}`}
                                style={{
                                  width: `${session.dimensions?.[key] ?? 0}%`,
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Interaction rows */}
                      <div className="space-y-1.5">
                        <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider mb-2">
                          Individual Interactions
                        </p>
                        {session.interactions.map((interaction) => (
                          <details
                            key={interaction.id}
                            className="group"
                          >
                            <summary className="interaction-row flex items-center gap-3 py-2.5 px-3 text-sm cursor-pointer list-none hover:bg-[var(--primary)]/[0.03] transition-colors">
                              <span className="readout text-[11px] text-[var(--muted-foreground)] w-12 shrink-0">
                                {interaction.time}
                              </span>
                              <ScoreBadge
                                score={interaction.pesScore}
                                size="sm"
                              />
                              {interaction.scoringMethod === "llm" && (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-teal-500/10 text-teal-400 ring-1 ring-teal-500/20 shrink-0">
                                  AI
                                </span>
                              )}
                              <span className="text-xs font-medium text-[var(--foreground)] truncate flex-1">
                                {interaction.rawPrompt
                                  ? interaction.rawPrompt.slice(0, 80) + (interaction.rawPrompt.length > 80 ? "…" : "")
                                  : interaction.topDimension}
                              </span>
                              {interaction.rawPrompt && (
                                <ChevronRight className="h-3 w-3 text-[var(--muted-foreground)] shrink-0 transition-transform group-open:rotate-90" />
                              )}
                            </summary>
                            {interaction.rawPrompt && (
                              <div className="px-3 pb-3 pt-1">
                                <p className="text-xs text-[var(--foreground)] font-mono bg-[var(--secondary)]/30 rounded-lg p-3 border border-[var(--border)]/40 whitespace-pre-wrap break-words leading-relaxed">
                                  {interaction.rawPrompt}
                                </p>
                              </div>
                            )}
                          </details>
                        ))}
                      </div>
                    </div>
                  </details>
                ))}
              </div>
            </FadeIn>
          ))}
          <SessionsUpgradeNudge />
        </>
      )}
    </div>
  );
}

function SessionsUpgradeNudge() {
  const { tier, loading } = useSubscriptionTier();

  if (loading || tier !== "free") return null;

  return (
    <FadeIn className="text-center py-4">
      <Link
        href="/dashboard/settings"
        className="inline-flex items-center gap-1.5 text-xs text-[var(--muted-foreground)] hover:text-[var(--primary)] transition-colors"
      >
        <ArrowUpRight className="h-3.5 w-3.5" />
        Export your session data and unlock unlimited history with Pro
      </Link>
    </FadeIn>
  );
}
