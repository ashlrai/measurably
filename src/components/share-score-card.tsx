"use client";

import { useRef, useState, useCallback } from "react";
import html2canvas from "html2canvas-pro";
import { Copy, Check, X as Twitter, Download, Link, Share2 } from "lucide-react";

/* ── Types ─────────────────────────────────────────────────── */

export type ShareCardType = "score" | "achievement" | "streak" | "improvement" | "pr";

type BaseCardProps = {
  userName?: string;
  cardType: ShareCardType;
};

export type ScoreCardProps = BaseCardProps & {
  cardType: "score";
  score: number;
  dimensions: Record<string, number>;
  toolBreakdown?: Record<string, number>;
};

export type AchievementCardProps = BaseCardProps & {
  cardType: "achievement";
  achievementName: string;
  achievementDescription: string;
  achievementIcon: string;
  achievementTier: "bronze" | "silver" | "gold" | "platinum";
  totalUnlocked: number;
  totalAchievements: number;
};

export type StreakCardProps = BaseCardProps & {
  cardType: "streak";
  currentStreak: number;
  longestStreak: number;
  milestone?: string;
  isAtRisk: boolean;
};

export type ImprovementCardProps = BaseCardProps & {
  cardType: "improvement";
  currentScore: number;
  previousScore: number;
  period: string;
};

export type PRCardProps = BaseCardProps & {
  cardType: "pr";
  dimension: string;
  recordScore: number;
  previousRecord: number | null;
  tool: string | null;
};

export type ShareScoreCardProps =
  | ScoreCardProps
  | AchievementCardProps
  | StreakCardProps
  | ImprovementCardProps
  | PRCardProps;

/* ── Helpers ───────────────────────────────────────────────── */

function scoreGradient(score: number): [string, string] {
  if (score <= 30) return ["#ef4444", "#f87171"];
  if (score <= 50) return ["#f97316", "#fb923c"];
  if (score <= 70) return ["#eab308", "#fbbf24"];
  if (score <= 85) return ["#22c55e", "#4ade80"];
  return ["#10b981", "#34d399"];
}

function scoreLabel(score: number): string {
  if (score <= 30) return "Beginner";
  if (score <= 50) return "Developing";
  if (score <= 70) return "Proficient";
  if (score <= 85) return "Advanced";
  return "Expert";
}

const DIMENSION_COLORS: Record<string, { bar: string; label: string }> = {
  specificity: { bar: "linear-gradient(90deg, #0d9488, #14b8a6)", label: "Specificity" },
  contextEngineering: { bar: "linear-gradient(90deg, #06b6d4, #5eead4)", label: "Context Engineering" },
  taskDecomposition: { bar: "linear-gradient(90deg, #10b981, #34d399)", label: "Task Decomposition" },
  iterationQuality: { bar: "linear-gradient(90deg, #f59e0b, #fbbf24)", label: "Iteration Quality" },
  tokenEfficiency: { bar: "linear-gradient(90deg, #10b981, #34d399)", label: "Token Efficiency" },
  outputSpecification: { bar: "linear-gradient(90deg, #f59e0b, #fbbf24)", label: "Output Specification" },
};

const TOOL_COLORS: Record<string, string> = {
  chatgpt: "#10b981",
  claude: "#f59e0b",
  gemini: "#4285f4",
  grok: "#1d9bf0",
  cursor: "#14b8a6",
  deepseek: "#0066ff",
  perplexity: "#20b2aa",
  copilot: "#14b8a6",
};

const TIER_ACCENT: Record<string, { color: string; glow: string }> = {
  bronze: { color: "#cd7f32", glow: "rgba(205,127,50,0.3)" },
  silver: { color: "#c0c0c0", glow: "rgba(192,192,192,0.3)" },
  gold: { color: "#ffd700", glow: "rgba(255,215,0,0.3)" },
  platinum: { color: "#b9f2ff", glow: "rgba(185,242,255,0.3)" },
};

/* ── Logo (inline SVG) ─────────────────────────────────────── */

function MeasurablyLogo() {
  return (
    <svg width="22" height="22" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect width="32" height="32" rx="8" fill="url(#scg)" />
      <path
        d="M8 22V14l4-4 4 6 4-8 4 6v8"
        stroke="white"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="10" r="1.5" fill="rgba(255,255,255,0.6)" />
      <circle cx="20" cy="8" r="1.5" fill="rgba(255,255,255,0.6)" />
      <defs>
        <linearGradient id="scg" x1="0" y1="0" x2="32" y2="32">
          <stop stopColor="#0d9488" />
          <stop offset="1" stopColor="#06b6d4" />
        </linearGradient>
      </defs>
    </svg>
  );
}

/* ── Score Ring ─────────────────────────────────────────────── */

function ScoreRing({ score, size = 180 }: { score: number; size?: number }) {
  const radius = size * 0.39;
  const stroke = size * 0.044;
  const circumference = 2 * Math.PI * radius;
  const filled = circumference * (1 - score / 100);
  const [start, end] = scoreGradient(score);
  const center = size / 2;

  return (
    <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
      <div
        className="absolute inset-0 rounded-full"
        style={{
          background: `radial-gradient(circle, ${start}15 0%, transparent 70%)`,
        }}
      />
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="score-ring-glow">
        <defs>
          <linearGradient id="ring-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={start} />
            <stop offset="100%" stopColor={end} />
          </linearGradient>
        </defs>
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.06)"
          strokeWidth={stroke}
        />
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="url(#ring-grad)"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={filled}
          transform={`rotate(-90 ${center} ${center})`}
          style={{ transition: "stroke-dashoffset 1.5s cubic-bezier(0.16, 1, 0.3, 1)" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span
          className="font-black tracking-tight"
          style={{ color: start, fontSize: size * 0.27 }}
        >
          {score}
        </span>
        <span
          className="readout uppercase tracking-[0.2em] text-[var(--muted-foreground)] mt-0.5"
          style={{ fontSize: size * 0.055 }}
        >
          {scoreLabel(score)}
        </span>
      </div>
    </div>
  );
}

/* ── Card Shell ────────────────────────────────────────────── */

function CardShell({
  children,
  cardRef,
  accentColor,
}: {
  children: React.ReactNode;
  cardRef: React.RefObject<HTMLDivElement | null>;
  accentColor?: string;
}) {
  return (
    <div
      ref={cardRef}
      className="relative w-[400px] overflow-hidden rounded-2xl noise-overlay"
      style={{
        background:
          "linear-gradient(145deg, #0c1024 0%, #131928 40%, #170f2e 70%, #0e1425 100%)",
        border: "1px solid rgba(255,255,255,0.06)",
        boxShadow:
          "0 0 80px rgba(13,148,136,0.08), 0 30px 60px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.04)",
      }}
    >
      {/* Gradient top accent */}
      <div
        className="h-[2px] w-full"
        style={{
          background: accentColor
            ? `linear-gradient(90deg, ${accentColor}, ${accentColor}80, ${accentColor})`
            : "linear-gradient(90deg, #0d9488, #22d3ee, #10b981, #14b8a6, #0d9488)",
          backgroundSize: "200% 100%",
          animation: "gradient-shift 4s ease-in-out infinite",
        }}
      />
      <div className="px-8 pt-6 pb-7">{children}</div>
    </div>
  );
}

/* ── Card Header ───────────────────────────────────────────── */

function CardHeader({ userName }: { userName?: string }) {
  return (
    <div className="flex items-center justify-between mb-6">
      <div className="flex items-center gap-2">
        <MeasurablyLogo />
        <span className="text-sm font-bold text-white tracking-tight">Measurably</span>
      </div>
      {userName && (
        <span className="readout text-[10px] text-[rgba(255,255,255,0.4)] uppercase tracking-[0.15em]">
          {userName}
        </span>
      )}
    </div>
  );
}

/* ── Card Footer ───────────────────────────────────────────── */

function CardFooter() {
  return (
    <div className="flex items-center justify-center pt-3 border-t border-[rgba(255,255,255,0.04)]">
      <span className="readout text-[9px] tracking-[0.2em] text-[rgba(255,255,255,0.2)] uppercase">
        measurably.dev
      </span>
    </div>
  );
}

/* ── Score Card Content ────────────────────────────────────── */

function ScoreCardContent({ score, dimensions, toolBreakdown }: Omit<ScoreCardProps, "cardType" | "userName">) {
  const sortedTools = toolBreakdown
    ? Object.entries(toolBreakdown).sort(([, a], [, b]) => b - a)
    : [];

  return (
    <>
      <div className="flex justify-center mb-6">
        <ScoreRing score={score} />
      </div>

      <div className="text-center mb-6">
        <p className="readout text-[10px] uppercase tracking-[0.2em] text-[rgba(255,255,255,0.35)]">
          AI Effectiveness Score
        </p>
      </div>

      <div className="space-y-2.5 mb-6">
        {Object.entries(dimensions).map(([key, value]) => {
          const config = DIMENSION_COLORS[key] || {
            bar: "linear-gradient(90deg, #0d9488, #14b8a6)",
            label: key,
          };
          return (
            <div key={key} className="group">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[11px] text-[rgba(255,255,255,0.55)] font-medium">
                  {config.label}
                </span>
                <span className="readout text-[11px] font-bold text-[rgba(255,255,255,0.7)]">
                  {value}
                </span>
              </div>
              <div className="h-[4px] rounded-full bg-[rgba(255,255,255,0.06)] overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${value}%`,
                    background: config.bar,
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>

      {sortedTools.length > 0 && (
        <div className="mb-5">
          <p className="readout text-[9px] uppercase tracking-[0.2em] text-[rgba(255,255,255,0.3)] mb-2.5">
            Top Tools
          </p>
          <div className="flex flex-wrap gap-2">
            {sortedTools.slice(0, 4).map(([tool, toolScore]) => (
              <div
                key={tool}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-full"
                style={{
                  background: `${TOOL_COLORS[tool] || "#14b8a6"}12`,
                  border: `1px solid ${TOOL_COLORS[tool] || "#14b8a6"}25`,
                }}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: TOOL_COLORS[tool] || "#14b8a6" }}
                />
                <span
                  className="text-[10px] font-bold uppercase tracking-wider"
                  style={{ color: TOOL_COLORS[tool] || "#14b8a6" }}
                >
                  {tool}
                </span>
                <span className="readout text-[10px] font-bold text-[rgba(255,255,255,0.5)]">
                  {toolScore}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

/* ── Achievement Card Content ──────────────────────────────── */

function AchievementCardContent({
  achievementName,
  achievementDescription,
  achievementTier,
  totalUnlocked,
  totalAchievements,
}: Omit<AchievementCardProps, "cardType" | "userName">) {
  const accent = TIER_ACCENT[achievementTier] || TIER_ACCENT.bronze;

  return (
    <>
      <div className="flex flex-col items-center py-4 mb-5">
        {/* Tier badge glow */}
        <div
          className="w-24 h-24 rounded-full flex items-center justify-center mb-5"
          style={{
            background: `radial-gradient(circle, ${accent.glow} 0%, transparent 70%)`,
            border: `2px solid ${accent.color}40`,
          }}
        >
          <div
            className="w-16 h-16 rounded-full flex items-center justify-center"
            style={{
              background: `linear-gradient(135deg, ${accent.color}25, ${accent.color}10)`,
              border: `1px solid ${accent.color}50`,
            }}
          >
            <span className="text-3xl">
              {achievementTier === "platinum" ? "👑" : achievementTier === "gold" ? "🏆" : achievementTier === "silver" ? "⭐" : "🎯"}
            </span>
          </div>
        </div>

        <p className="readout text-[9px] uppercase tracking-[0.25em] mb-2" style={{ color: accent.color }}>
          Achievement Unlocked
        </p>
        <h3 className="text-xl font-bold text-white text-center mb-1">{achievementName}</h3>
        <p className="text-[12px] text-[rgba(255,255,255,0.45)] text-center max-w-[280px]">
          {achievementDescription}
        </p>
      </div>

      {/* Progress bar */}
      <div className="mb-5">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[10px] text-[rgba(255,255,255,0.4)] font-medium">
            Collection Progress
          </span>
          <span className="readout text-[10px] font-bold" style={{ color: accent.color }}>
            {totalUnlocked}/{totalAchievements}
          </span>
        </div>
        <div className="h-[4px] rounded-full bg-[rgba(255,255,255,0.06)] overflow-hidden">
          <div
            className="h-full rounded-full"
            style={{
              width: `${Math.round((totalUnlocked / totalAchievements) * 100)}%`,
              background: `linear-gradient(90deg, ${accent.color}, ${accent.color}80)`,
            }}
          />
        </div>
      </div>
    </>
  );
}

/* ── Streak Card Content ───────────────────────────────────── */

function StreakCardContent({
  currentStreak,
  longestStreak,
  milestone,
}: Omit<StreakCardProps, "cardType" | "userName">) {
  // Scale the fire emoji size based on streak length
  const fireSize = currentStreak >= 30 ? "text-6xl" : currentStreak >= 7 ? "text-5xl" : "text-4xl";

  return (
    <>
      <div className="flex flex-col items-center py-4 mb-5">
        {/* Fire animation ring */}
        <div
          className="w-28 h-28 rounded-full flex items-center justify-center mb-5"
          style={{
            background: "radial-gradient(circle, rgba(249,115,22,0.2) 0%, transparent 70%)",
            border: "2px solid rgba(249,115,22,0.25)",
          }}
        >
          <span className={`${fireSize} animate-bounce`} style={{ animationDuration: "2s" }}>
            🔥
          </span>
        </div>

        <p className="readout text-[9px] uppercase tracking-[0.25em] text-orange-400/80 mb-2">
          Active Streak
        </p>
        <div className="flex items-baseline gap-1.5 mb-1">
          <span className="text-5xl font-black text-orange-400 tracking-tight">{currentStreak}</span>
          <span className="text-lg font-semibold text-orange-400/60">days</span>
        </div>

        {milestone && (
          <div className="mt-2 px-3 py-1 rounded-full bg-orange-400/10 border border-orange-400/20">
            <span className="text-[10px] font-bold text-orange-400 uppercase tracking-wider">
              {milestone}
            </span>
          </div>
        )}
      </div>

      {/* Stats row */}
      <div className="flex items-center justify-around mb-5 py-3 rounded-xl bg-[rgba(255,255,255,0.02)] border border-[rgba(255,255,255,0.04)]">
        <div className="text-center">
          <p className="readout text-[9px] uppercase tracking-[0.15em] text-[rgba(255,255,255,0.35)] mb-1">
            Longest
          </p>
          <p className="text-lg font-bold text-white">{longestStreak}</p>
        </div>
        <div className="w-px h-8 bg-[rgba(255,255,255,0.06)]" />
        <div className="text-center">
          <p className="readout text-[9px] uppercase tracking-[0.15em] text-[rgba(255,255,255,0.35)] mb-1">
            Current
          </p>
          <p className="text-lg font-bold text-orange-400">{currentStreak}</p>
        </div>
      </div>
    </>
  );
}

/* ── Improvement Card Content ──────────────────────────────── */

function ImprovementCardContent({
  currentScore,
  previousScore,
  period,
}: Omit<ImprovementCardProps, "cardType" | "userName">) {
  const delta = currentScore - previousScore;
  const isPositive = delta >= 0;
  const arrow = isPositive ? "↑" : "↓";
  const deltaColor = isPositive ? "#10b981" : "#ef4444";

  return (
    <>
      <div className="flex flex-col items-center py-2 mb-5">
        <p className="readout text-[9px] uppercase tracking-[0.25em] text-[rgba(255,255,255,0.35)] mb-5">
          {period}
        </p>

        {/* Before/After comparison */}
        <div className="flex items-center gap-6 mb-5">
          {/* Before */}
          <div className="text-center opacity-50">
            <ScoreRing score={previousScore} size={100} />
            <p className="readout text-[9px] uppercase tracking-[0.15em] text-[rgba(255,255,255,0.35)] mt-1">
              Before
            </p>
          </div>

          {/* Arrow and delta */}
          <div className="flex flex-col items-center">
            <span className="text-3xl font-black" style={{ color: deltaColor }}>
              {arrow}
            </span>
            <span className="text-2xl font-black tracking-tight" style={{ color: deltaColor }}>
              {isPositive ? "+" : ""}{delta}
            </span>
          </div>

          {/* After */}
          <div className="text-center">
            <ScoreRing score={currentScore} size={100} />
            <p className="readout text-[9px] uppercase tracking-[0.15em] text-[rgba(255,255,255,0.35)] mt-1">
              Now
            </p>
          </div>
        </div>

        <p className="readout text-[10px] uppercase tracking-[0.2em] text-[rgba(255,255,255,0.35)]">
          AI Effectiveness Score
        </p>
      </div>
    </>
  );
}

/* ── PR Card Content ───────────────────────────────────────── */

function PRCardContent({
  dimension,
  recordScore,
  previousRecord,
  tool,
}: Omit<PRCardProps, "cardType" | "userName">) {
  const delta = previousRecord != null ? recordScore - previousRecord : null;
  const [start] = scoreGradient(recordScore);

  return (
    <>
      <div className="flex flex-col items-center py-4 mb-5">
        {/* Trophy glow */}
        <div
          className="w-24 h-24 rounded-full flex items-center justify-center mb-5"
          style={{
            background: `radial-gradient(circle, ${start}25 0%, transparent 70%)`,
            border: `2px solid ${start}30`,
          }}
        >
          <span className="text-4xl">🏅</span>
        </div>

        <p className="readout text-[9px] uppercase tracking-[0.25em] mb-2" style={{ color: start }}>
          New Personal Record
        </p>
        <h3 className="text-lg font-bold text-white text-center mb-1">{dimension}</h3>

        {/* Score display */}
        <div className="flex items-baseline gap-2 mt-2">
          <span className="text-5xl font-black tracking-tight" style={{ color: start }}>
            {recordScore}
          </span>
          {delta != null && (
            <span className="text-sm font-bold text-emerald-400">+{delta}</span>
          )}
        </div>

        {previousRecord != null && (
          <p className="text-[11px] text-[rgba(255,255,255,0.35)] mt-1">
            Previous: {previousRecord}
          </p>
        )}

        {tool && (
          <div className="mt-3 px-3 py-1 rounded-full bg-[rgba(255,255,255,0.04)] border border-[rgba(255,255,255,0.08)]">
            <span className="text-[10px] font-bold uppercase tracking-wider" style={{ color: TOOL_COLORS[tool] || "#14b8a6" }}>
              {tool}
            </span>
          </div>
        )}
      </div>
    </>
  );
}

/* ── Share Message Generators ──────────────────────────────── */

function getShareMessage(props: ShareScoreCardProps): string {
  switch (props.cardType) {
    case "score": {
      const label = scoreLabel(props.score);
      return `My AI Effectiveness Score is ${props.score}/100 (${label}) on @measurablydev!\n\nTrack how effectively you use AI tools.\nmeasurably.dev`;
    }
    case "achievement":
      return `I just unlocked "${props.achievementName}" on @measurablydev! ${props.totalUnlocked}/${props.totalAchievements} achievements collected.\n\nmeasurably.dev`;
    case "streak":
      return `I'm on a ${props.currentStreak}-day AI prompting streak on @measurablydev! 🔥\n\nmeasurably.dev`;
    case "improvement": {
      const d = props.currentScore - props.previousScore;
      return `I improved my AI Effectiveness Score by ${d > 0 ? "+" : ""}${d} points ${props.period.toLowerCase()} on @measurablydev!\n\nmeasurably.dev`;
    }
    case "pr":
      return `New Personal Record! ${props.dimension}: ${props.recordScore} on @measurablydev! 🏅\n\nmeasurably.dev`;
  }
}

function getFileName(props: ShareScoreCardProps): string {
  switch (props.cardType) {
    case "score":
      return "measurably-score.png";
    case "achievement":
      return "measurably-achievement.png";
    case "streak":
      return "measurably-streak.png";
    case "improvement":
      return "measurably-improvement.png";
    case "pr":
      return "measurably-personal-record.png";
  }
}

/* ── Card Component ────────────────────────────────────────── */

export default function ShareScoreCard(props: ShareScoreCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  const accentColor =
    props.cardType === "achievement"
      ? TIER_ACCENT[props.achievementTier]?.color
      : props.cardType === "streak"
      ? "#f97316"
      : props.cardType === "pr"
      ? scoreGradient(props.recordScore)[0]
      : undefined;

  /* Copy card as image to clipboard */
  const handleCopyImage = useCallback(async () => {
    if (!cardRef.current) return;
    try {
      const canvas = await html2canvas(cardRef.current, {
        backgroundColor: "#0c1024",
        scale: 2,
        useCORS: true,
      });
      canvas.toBlob(async (blob) => {
        if (!blob) return;
        try {
          await navigator.clipboard.write([
            new ClipboardItem({ "image/png": blob }),
          ]);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          const text = getShareMessage(props);
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }
      }, "image/png");
    } catch {
      // Silently fail if canvas or clipboard unavailable
    }
  }, [props]);

  /* Save card as PNG file */
  const handleSave = useCallback(async () => {
    if (!cardRef.current) return;
    try {
      const canvas = await html2canvas(cardRef.current, {
        backgroundColor: "#0c1024",
        scale: 2,
        useCORS: true,
      });
      const link = document.createElement("a");
      link.download = getFileName(props);
      link.href = canvas.toDataURL("image/png");
      link.click();
    } catch {
      // Silently fail
    }
  }, [props]);

  /* Copy link */
  const handleCopyLink = useCallback(async () => {
    try {
      await navigator.clipboard.writeText("https://measurably.dev");
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      // Silently fail
    }
  }, []);

  /* Share to Twitter / X */
  const handleShareTwitter = useCallback(() => {
    const text = encodeURIComponent(getShareMessage(props));
    window.open(`https://twitter.com/intent/tweet?text=${text}`, "_blank", "noopener");
  }, [props]);

  /* Native share (mobile) */
  const handleNativeShare = useCallback(async () => {
    try {
      const text = getShareMessage(props);
      await navigator.share({
        title: "My Measurably Score",
        text,
        url: "https://measurably.dev",
      });
    } catch {
      // User cancelled or share failed — ignore
    }
  }, [props]);

  return (
    <div className="flex flex-col items-center gap-6">
      {/* ── THE CARD ──────────────────────────────────────── */}
      <CardShell cardRef={cardRef} accentColor={accentColor}>
        <CardHeader userName={props.userName} />

        {props.cardType === "score" && (
          <ScoreCardContent
            score={props.score}
            dimensions={props.dimensions}
            toolBreakdown={props.toolBreakdown}
          />
        )}
        {props.cardType === "achievement" && (
          <AchievementCardContent
            achievementName={props.achievementName}
            achievementDescription={props.achievementDescription}
            achievementIcon={props.achievementIcon}
            achievementTier={props.achievementTier}
            totalUnlocked={props.totalUnlocked}
            totalAchievements={props.totalAchievements}
          />
        )}
        {props.cardType === "streak" && (
          <StreakCardContent
            currentStreak={props.currentStreak}
            longestStreak={props.longestStreak}
            milestone={props.milestone}
            isAtRisk={props.isAtRisk}
          />
        )}
        {props.cardType === "improvement" && (
          <ImprovementCardContent
            currentScore={props.currentScore}
            previousScore={props.previousScore}
            period={props.period}
          />
        )}
        {props.cardType === "pr" && (
          <PRCardContent
            dimension={props.dimension}
            recordScore={props.recordScore}
            previousRecord={props.previousRecord}
            tool={props.tool}
          />
        )}

        <CardFooter />
      </CardShell>

      {/* ── ACTION BUTTONS ────────────────────────────────── */}
      <div className="flex items-center gap-2 flex-wrap justify-center">
        <button
          onClick={handleCopyImage}
          className="group flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-all duration-200
            bg-[var(--primary)]/10 text-[var(--primary)] ring-1 ring-[var(--primary)]/20
            hover:bg-[var(--primary)]/20 hover:ring-[var(--primary)]/40 hover:scale-[1.02] active:scale-[0.98]"
        >
          {copied ? (
            <>
              <Check className="h-4 w-4" />
              Copied!
            </>
          ) : (
            <>
              <Copy className="h-4 w-4 transition-transform group-hover:scale-110" />
              Copy Image
            </>
          )}
        </button>

        <button
          onClick={handleCopyLink}
          className="group flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-all duration-200
            bg-[rgba(255,255,255,0.04)] text-[var(--muted-foreground)] ring-1 ring-[rgba(255,255,255,0.08)]
            hover:bg-[rgba(255,255,255,0.08)] hover:text-[var(--foreground)] hover:scale-[1.02] active:scale-[0.98]"
        >
          {linkCopied ? (
            <>
              <Check className="h-4 w-4" />
              Copied!
            </>
          ) : (
            <>
              <Link className="h-4 w-4 transition-transform group-hover:scale-110" />
              Copy Link
            </>
          )}
        </button>

        <button
          onClick={handleShareTwitter}
          className="group flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-all duration-200
            bg-[#1d9bf0]/10 text-[#1d9bf0] ring-1 ring-[#1d9bf0]/20
            hover:bg-[#1d9bf0]/20 hover:ring-[#1d9bf0]/40 hover:scale-[1.02] active:scale-[0.98]"
        >
          <Twitter className="h-4 w-4 transition-transform group-hover:scale-110" />
          Share to X
        </button>

        <button
          onClick={handleSave}
          className="group flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-all duration-200
            bg-[rgba(255,255,255,0.04)] text-[var(--muted-foreground)] ring-1 ring-[rgba(255,255,255,0.08)]
            hover:bg-[rgba(255,255,255,0.08)] hover:text-[var(--foreground)] hover:scale-[1.02] active:scale-[0.98]"
        >
          <Download className="h-4 w-4 transition-transform group-hover:scale-110" />
          Save PNG
        </button>

        {typeof navigator !== "undefined" && "share" in navigator && (
          <button
            onClick={handleNativeShare}
            className="group flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-all duration-200
              bg-gradient-to-r from-[var(--primary)]/10 to-cyan-500/10 text-[var(--primary)] ring-1 ring-[var(--primary)]/20
              hover:from-[var(--primary)]/20 hover:to-cyan-500/20 hover:ring-[var(--primary)]/40 hover:scale-[1.02] active:scale-[0.98]"
          >
            <Share2 className="h-4 w-4 transition-transform group-hover:scale-110" />
            Share
          </button>
        )}
      </div>
    </div>
  );
}
