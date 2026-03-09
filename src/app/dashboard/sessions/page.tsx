"use client";

import { Clock, MessageSquare, ChevronRight, Inbox } from "lucide-react";
import ScoreBadge from "@/components/ui/score-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoBanner } from "@/components/ui/demo-banner";
import { useSessions } from "@/hooks/use-dashboard-data";
import { dimensionLabels } from "@/lib/mock-data";
import type { DimensionScores } from "@/lib/mock-data";

const dimFillClass: Record<keyof DimensionScores, string> = {
  specificity: "fill-specificity",
  contextEngineering: "fill-context",
  taskDecomposition: "fill-decomposition",
  iterationQuality: "fill-iteration",
  tokenEfficiency: "fill-efficiency",
  outputSpecification: "fill-output",
};

const TOOL_CONFIG: Record<string, { label: string; className: string; dot: string }> = {
  chatgpt: { label: "ChatGPT", className: "tool-badge-chatgpt", dot: "#10b981" },
  claude: { label: "Claude", className: "tool-badge-claude", dot: "#f59e0b" },
  gemini: { label: "Gemini", className: "tool-badge-gemini", dot: "#4285f4" },
  grok: { label: "Grok", className: "tool-badge-grok", dot: "#1d9bf0" },
  deepseek: { label: "DeepSeek", className: "tool-badge-deepseek", dot: "#0066ff" },
  perplexity: { label: "Perplexity", className: "tool-badge-perplexity", dot: "#20b2aa" },
  copilot: { label: "Copilot", className: "tool-badge-cursor", dot: "#14b8a6" },
  cursor: { label: "Cursor", className: "tool-badge-cursor", dot: "#14b8a6" },
};

function ToolBadge({ tool }: { tool: string }) {
  const config = TOOL_CONFIG[tool] || { label: tool, className: "tool-badge-cursor", dot: "#14b8a6" };
  return (
    <span
      className={`${config.className} inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold`}
    >
      <span
        className="inline-block w-2 h-2 rounded-full"
        style={{ backgroundColor: config.dot }}
      />
      {config.label}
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
    <svg width={w} height={h} className="inline-block opacity-60">
      <polyline
        points={points}
        fill="none"
        stroke="#14b8a6"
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
    <div className="sessions-empty animate-fade-in">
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
    </div>
  );
}

export default function SessionsPage() {
  const { data, loading, isDemo } = useSessions();
  const { sessions } = data;
  const grouped = groupByDate(sessions);

  return (
    <div className="space-y-8 pb-20 lg:pb-0">
      {/* Page header */}
      <div className="animate-fade-in">
        <p className="readout text-[10px] uppercase tracking-[0.2em] text-[var(--primary-light)] mb-1">
          Session History
        </p>
        <h1 className="text-2xl font-bold text-[var(--foreground)]">
          Sessions
        </h1>
        <p className="text-sm text-[var(--muted-foreground)] mt-1">
          Your AI interaction history
        </p>
      </div>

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
            <div
              key={date}
              className="animate-fade-in"
              style={{ animationDelay: `${groupIdx * 100}ms` }}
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
                    className="session-card glass-card animate-fade-in"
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
                            {TOOL_CONFIG[session.tool]?.label || session.tool}{" "}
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
                        <MiniSparkline scores={session.dimensions} />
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
                                {session.dimensions[key]}
                              </p>
                            </div>
                            <div className="dim-score-bar">
                              <div
                                className={`dim-score-bar-fill ${dimFillClass[key]}`}
                                style={{
                                  width: `${session.dimensions[key]}%`,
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
                          <div
                            key={interaction.id}
                            className="interaction-row flex items-center gap-3 py-2.5 px-3 text-sm"
                          >
                            <span className="readout text-[11px] text-[var(--muted-foreground)] w-12 shrink-0">
                              {interaction.time}
                            </span>
                            <ScoreBadge
                              score={interaction.pesScore}
                              size="sm"
                            />
                            <span className="text-xs font-medium text-[var(--foreground)] truncate flex-1">
                              {interaction.topDimension}
                            </span>
                            <span className="text-[10px] text-[var(--muted-foreground)] hidden md:inline truncate max-w-[240px]">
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
