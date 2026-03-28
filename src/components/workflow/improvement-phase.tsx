"use client";

import { motion, type MotionValue, useTransform } from "motion/react";
import { toolIconMap } from "@/components/tool-icons";

const trendPoints = [45, 48, 52, 55, 51, 58, 62, 65, 68, 72, 70, 75, 78];

const achievements = [
  { label: "First Score", icon: "🎯" },
  { label: "7-Day Streak", icon: "🔥" },
  { label: "AES 70+", icon: "⭐" },
  { label: "100 Prompts", icon: "💯" },
  { label: "Context Master", icon: "🧠" },
  { label: "Multi-Tool", icon: "🛠️" },
];

const toolScores = [
  { name: "ChatGPT", color: "#10b981", score: 82 },
  { name: "Claude", color: "#f59e0b", score: 76 },
  { name: "Gemini", color: "#4285f4", score: 71 },
  { name: "Copilot", color: "#0f766e", score: 68 },
  { name: "DeepSeek", color: "#0066ff", score: 74 },
  { name: "Codex", color: "#10b981", score: 65 },
];

function AnimatedStat({
  value,
  color,
  label,
}: {
  value: MotionValue<number>;
  color: string;
  label: string;
}) {
  const display = useTransform(value, (v: number) => Math.round(v));
  return (
    <div>
      <motion.div
        className="text-2xl font-extrabold font-mono"
        style={{ color }}
      >
        {display}
      </motion.div>
      <div className="text-[9px] font-mono uppercase tracking-[0.2em] text-[var(--muted-foreground)] mt-0.5">
        {label}
      </div>
    </div>
  );
}

function AnimatedSparkline({
  progress,
}: {
  progress: MotionValue<number>;
}) {
  const w = 320;
  const h = 60;
  const maxY = 100;
  const pathD = trendPoints
    .map((v, i) => {
      const x = (i / (trendPoints.length - 1)) * w;
      const y = h - (v / maxY) * h;
      return `${i === 0 ? "M" : "L"}${x},${y}`;
    })
    .join(" ");
  const areaD = `${pathD} L${w},${h} L0,${h} Z`;
  const totalLength = 800;

  const strokeDashoffset = useTransform(
    progress,
    (p: number) => totalLength * (1 - p)
  );
  const dotOpacity = useTransform(progress, [0.9, 1], [0, 1]);

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="w-full">
      <defs>
        <linearGradient id="wfSparkGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0d9488" stopOpacity="0.3" />
          <stop offset="100%" stopColor="#0d9488" stopOpacity="0" />
        </linearGradient>
      </defs>
      <motion.path d={areaD} fill="url(#wfSparkGrad)" style={{ opacity: progress }} />
      <motion.path
        d={pathD}
        fill="none"
        stroke="#0d9488"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={totalLength}
        style={{ strokeDashoffset }}
      />
      <motion.circle
        cx={w}
        cy={h - (78 / maxY) * h}
        r="4"
        fill="#0d9488"
        style={{ opacity: dotOpacity }}
      />
    </svg>
  );
}

export function ImprovementPhase({
  progress,
}: {
  progress: MotionValue<number>;
}) {
  const containerOpacity = useTransform(progress, [0, 0.1], [0, 1]);
  const sparklineProgress = useTransform(progress, [0.05, 0.45], [0, 1]);
  const achievementsOpacity = useTransform(progress, [0.3, 0.45], [0, 1]);
  const statsOpacity = useTransform(progress, [0.4, 0.55], [0, 1]);
  const toolBreakdownOpacity = useTransform(progress, [0.5, 0.7], [0, 1]);
  const ctaOpacity = useTransform(progress, [0.75, 0.9], [0, 1]);
  const ctaY = useTransform(progress, [0.75, 0.9], [20, 0]);

  const promptCount = useTransform(progress, [0.35, 0.6], [0, 127]);
  const streakCount = useTransform(progress, [0.4, 0.6], [0, 3]);
  const toolCount = useTransform(progress, [0.45, 0.6], [0, 6]);

  return (
    <motion.div
      className="flex flex-col items-center w-full max-w-2xl mx-auto"
      style={{ opacity: containerOpacity }}
    >
      <div
        className="w-full rounded-2xl overflow-hidden"
        style={{
          background: "var(--card)",
          border: "1px solid var(--border)",
          boxShadow:
            "0 20px 60px rgba(0,0,0,0.15), 0 0 0 1px rgba(13,148,136,0.08)",
        }}
      >
        {/* Gradient top border */}
        <div
          className="h-[2px]"
          style={{
            background:
              "linear-gradient(90deg, transparent 5%, #0d9488, #10b981, transparent 95%)",
          }}
        />

        {/* Top bar */}
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-[var(--border)]">
          <div className="flex gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#f87171]/60" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#fbbf24]/60" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#34d399]/60" />
          </div>
          <span className="text-[10px] font-mono text-[var(--muted-foreground)] ml-2">
            measurably.dev/dashboard
          </span>
          <div className="ml-auto flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#10b981] animate-pulse" />
            <span className="text-[9px] font-mono text-[#10b981]">LIVE</span>
          </div>
        </div>

        <div className="p-5 space-y-5">
          {/* Sparkline */}
          <div>
            <div className="flex items-baseline gap-3 mb-2">
              <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-[var(--muted-foreground)]">
                AES Trend
              </span>
              <span className="text-lg font-bold text-[var(--foreground)]">
                45 → 78
              </span>
              <span className="text-[10px] font-mono text-[#10b981]">
                +73%
              </span>
            </div>
            <AnimatedSparkline progress={sparklineProgress} />
          </div>

          {/* Stats row */}
          <motion.div className="flex gap-8" style={{ opacity: statsOpacity }}>
            <AnimatedStat
              value={promptCount}
              color="#0d9488"
              label="Prompts"
            />
            <AnimatedStat
              value={streakCount}
              color="#06b6d4"
              label="Week Streak"
            />
            <AnimatedStat
              value={toolCount}
              color="#10b981"
              label="AI Tools"
            />
          </motion.div>

          {/* Achievements */}
          <motion.div
            className="flex flex-wrap gap-2"
            style={{ opacity: achievementsOpacity }}
          >
            {achievements.map((a) => (
              <div
                key={a.label}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px]"
                style={{
                  background: "rgba(245,158,11,0.06)",
                  border: "1px solid rgba(245,158,11,0.1)",
                }}
              >
                <span>{a.icon}</span>
                <span className="font-mono text-[var(--muted-foreground)]">
                  {a.label}
                </span>
              </div>
            ))}
          </motion.div>

          {/* Per-tool breakdown with real icons */}
          <motion.div style={{ opacity: toolBreakdownOpacity }}>
            <div className="text-[9px] font-mono uppercase tracking-[0.2em] text-[var(--muted-foreground)] mb-2">
              Score by Tool
            </div>
            <div className="grid grid-cols-3 gap-2">
              {toolScores.map((ts) => {
                const Icon = toolIconMap[ts.name];
                return (
                  <div
                    key={ts.name}
                    className="flex items-center gap-2 px-2.5 py-2 rounded-lg"
                    style={{
                      background: `${ts.color}06`,
                      border: `1px solid ${ts.color}12`,
                    }}
                  >
                    {Icon && <Icon color={ts.color} size={14} />}
                    <div className="flex-1 min-w-0">
                      <div className="text-[9px] font-mono text-[var(--muted-foreground)] mb-1">
                        {ts.name}
                      </div>
                      <div
                        className="h-[3px] rounded-full overflow-hidden"
                        style={{ background: "var(--border)" }}
                      >
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${ts.score}%`,
                            background: ts.color,
                          }}
                        />
                      </div>
                    </div>
                    <span
                      className="text-[10px] font-mono font-bold"
                      style={{ color: ts.color }}
                    >
                      {ts.score}
                    </span>
                  </div>
                );
              })}
            </div>
          </motion.div>
        </div>
      </div>

      {/* CTA */}
      <motion.a
        href="/auth/signup"
        className="inline-flex items-center gap-2.5 px-6 py-3 rounded-xl text-white font-semibold text-sm mt-8 transition-all hover:shadow-xl hover:shadow-[#0d9488]/25"
        style={{
          background: "linear-gradient(135deg, #0d9488, #06b6d4)",
          opacity: ctaOpacity,
          y: ctaY,
        }}
      >
        Start your journey — Free
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <line x1="5" y1="12" x2="19" y2="12" />
          <polyline points="12 5 19 12 12 19" />
        </svg>
      </motion.a>
    </motion.div>
  );
}
