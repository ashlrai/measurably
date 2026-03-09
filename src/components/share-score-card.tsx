"use client";

import { useRef, useState, useCallback } from "react";
import html2canvas from "html2canvas-pro";
import { Copy, Check, Twitter, Download } from "lucide-react";

/* ── Types ─────────────────────────────────────────────────── */

type ShareScoreCardProps = {
  score: number;
  dimensions: Record<string, number>;
  userName?: string;
  toolBreakdown?: Record<string, number>;
};

/* ── Helpers ───────────────────────────────────────────────── */

function scoreColor(score: number): string {
  if (score <= 30) return "#ef4444";
  if (score <= 50) return "#f97316";
  if (score <= 70) return "#eab308";
  if (score <= 85) return "#22c55e";
  return "#10b981";
}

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
  tokenEfficiency: { bar: "linear-gradient(90deg, #3b82f6, #60a5fa)", label: "Token Efficiency" },
  outputSpecification: { bar: "linear-gradient(90deg, #ec4899, #f472b6)", label: "Output Specification" },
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

function ScoreRing({ score }: { score: number }) {
  const radius = 70;
  const stroke = 8;
  const circumference = 2 * Math.PI * radius;
  const filled = circumference * (1 - score / 100);
  const [start, end] = scoreGradient(score);

  return (
    <div className="relative flex items-center justify-center" style={{ width: 180, height: 180 }}>
      {/* Outer glow */}
      <div
        className="absolute inset-0 rounded-full"
        style={{
          background: `radial-gradient(circle, ${start}15 0%, transparent 70%)`,
        }}
      />
      <svg width={180} height={180} viewBox="0 0 180 180" className="score-ring-glow">
        <defs>
          <linearGradient id="ring-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={start} />
            <stop offset="100%" stopColor={end} />
          </linearGradient>
        </defs>
        {/* Track */}
        <circle
          cx="90"
          cy="90"
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.06)"
          strokeWidth={stroke}
        />
        {/* Fill */}
        <circle
          cx="90"
          cy="90"
          r={radius}
          fill="none"
          stroke="url(#ring-grad)"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={filled}
          transform="rotate(-90 90 90)"
          className="animate-score-fill"
          style={{ transition: "stroke-dashoffset 1.5s cubic-bezier(0.16, 1, 0.3, 1)" }}
        />
      </svg>
      {/* Center label */}
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span
          className="text-5xl font-black tracking-tight animate-score-count"
          style={{ color: start }}
        >
          {score}
        </span>
        <span className="readout text-[10px] uppercase tracking-[0.2em] text-[var(--muted-foreground)] mt-0.5">
          {scoreLabel(score)}
        </span>
      </div>
    </div>
  );
}

/* ── Card Component ────────────────────────────────────────── */

export default function ShareScoreCard({
  score,
  dimensions,
  userName,
  toolBreakdown,
}: ShareScoreCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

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
          // Fallback: copy score summary as text
          const dimText = Object.entries(dimensions)
            .map(([k, v]) => `${DIMENSION_COLORS[k]?.label ?? k}: ${v}`)
            .join(" | ");
          const text = `My AI Effectiveness Score: ${score}/100\n${dimText}\n\nmeasurably.dev`;
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }
      }, "image/png");
    } catch {
      // Silently fail if canvas or clipboard unavailable
    }
  }, [score, dimensions]);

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
      link.download = "measurably-score.png";
      link.href = canvas.toDataURL("image/png");
      link.click();
    } catch {
      // Silently fail
    }
  }, []);

  /* Share to Twitter / X */
  const handleShareTwitter = useCallback(() => {
    const label = scoreLabel(score);
    const text = encodeURIComponent(
      `My AI Effectiveness Score is ${score}/100 (${label}) on @measurablydev!\n\nTrack how effectively you use AI tools.\nmeasurably.dev`
    );
    window.open(`https://twitter.com/intent/tweet?text=${text}`, "_blank", "noopener");
  }, [score]);

  /* Sorted tools for display */
  const sortedTools = toolBreakdown
    ? Object.entries(toolBreakdown).sort(([, a], [, b]) => b - a)
    : [];

  return (
    <div className="flex flex-col items-center gap-6">
      {/* ── THE CARD ──────────────────────────────────────── */}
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
            background: "linear-gradient(90deg, #0d9488, #22d3ee, #10b981, #14b8a6, #0d9488)",
            backgroundSize: "200% 100%",
            animation: "gradient-shift 4s ease-in-out infinite",
          }}
        />

        <div className="px-8 pt-6 pb-7">
          {/* Header: brand + name */}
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

          {/* Score ring */}
          <div className="flex justify-center mb-6">
            <ScoreRing score={score} />
          </div>

          {/* Section: AI Effectiveness Score label */}
          <div className="text-center mb-6">
            <p className="readout text-[10px] uppercase tracking-[0.2em] text-[rgba(255,255,255,0.35)]">
              AI Effectiveness Score
            </p>
          </div>

          {/* Dimension bars */}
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
                      className="h-full rounded-full animate-bar-grow"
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

          {/* Tool breakdown */}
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

          {/* Watermark */}
          <div className="flex items-center justify-center pt-3 border-t border-[rgba(255,255,255,0.04)]">
            <span className="readout text-[9px] tracking-[0.2em] text-[rgba(255,255,255,0.2)] uppercase">
              measurably.dev
            </span>
          </div>
        </div>
      </div>

      {/* ── ACTION BUTTONS ────────────────────────────────── */}
      <div className="flex items-center gap-3">
        <button
          onClick={handleCopyImage}
          className="group flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all duration-200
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
              Copy as Image
            </>
          )}
        </button>

        <button
          onClick={handleShareTwitter}
          className="group flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all duration-200
            bg-[#1d9bf0]/10 text-[#1d9bf0] ring-1 ring-[#1d9bf0]/20
            hover:bg-[#1d9bf0]/20 hover:ring-[#1d9bf0]/40 hover:scale-[1.02] active:scale-[0.98]"
        >
          <Twitter className="h-4 w-4 transition-transform group-hover:scale-110" />
          Share to X
        </button>

        <button
          onClick={handleSave}
          className="group flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all duration-200
            bg-[rgba(255,255,255,0.04)] text-[var(--muted-foreground)] ring-1 ring-[rgba(255,255,255,0.08)]
            hover:bg-[rgba(255,255,255,0.08)] hover:text-[var(--foreground)] hover:scale-[1.02] active:scale-[0.98]"
        >
          <Download className="h-4 w-4 transition-transform group-hover:scale-110" />
          Save as PNG
        </button>
      </div>
    </div>
  );
}
