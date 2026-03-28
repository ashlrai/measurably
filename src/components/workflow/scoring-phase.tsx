"use client";

import { motion, type MotionValue, useTransform } from "motion/react";

const dimensions = [
  { name: "Specificity", short: "SPEC", score: 82, color: "#0d9488" },
  { name: "Context", short: "CNTX", score: 71, color: "#14b8a6" },
  { name: "Structure", short: "DCMP", score: 68, color: "#06b6d4" },
  { name: "Iteration", short: "ITER", score: 59, color: "#22d3ee" },
  { name: "Efficiency", short: "TOKN", score: 88, color: "#10b981" },
  { name: "Output Spec", short: "OUTP", score: 75, color: "#f59e0b" },
];

function DimensionBar({
  dim,
  index,
  barsProgress,
}: {
  dim: (typeof dimensions)[number];
  index: number;
  barsProgress: MotionValue<number>;
}) {
  const barWidth = useTransform(
    barsProgress,
    (p: number) => `${Math.min(p * (1 + index * 0.15), 1) * dim.score}%`
  );
  const labelOpacity = useTransform(barsProgress, [0.3, 0.6], [0, 1]);

  return (
    <div className="flex items-center gap-3">
      <span className="text-[9px] font-mono text-[var(--muted-foreground)] w-10 text-right tracking-wider">
        {dim.short}
      </span>
      <div
        className="flex-1 h-2 rounded-full overflow-hidden"
        style={{ background: "var(--border)", opacity: 0.4 }}
      >
        <motion.div
          className="h-full rounded-full"
          style={{
            width: barWidth,
            background: `linear-gradient(90deg, ${dim.color}, ${dim.color}cc)`,
            boxShadow: `0 0 8px ${dim.color}40`,
          }}
        />
      </div>
      <motion.span
        className="text-[10px] font-mono font-bold"
        style={{
          color: dim.color,
          minWidth: 24,
          textAlign: "right" as const,
          opacity: labelOpacity,
        }}
      >
        {dim.score}
      </motion.span>
    </div>
  );
}

export function ScoringPhase({
  progress,
}: {
  progress: MotionValue<number>;
}) {
  const containerOpacity = useTransform(progress, [0, 0.1], [0, 1]);
  const scoreValue = useTransform(progress, [0.05, 0.5], [0, 78]);
  const barsProgress = useTransform(progress, [0.2, 0.7], [0, 1]);
  const radarOpacity = useTransform(progress, [0.4, 0.6], [0, 1]);
  const badgeOpacity = useTransform(progress, [0.6, 0.8], [0, 1]);
  const tipOpacity = useTransform(progress, [0.75, 0.95], [0, 1]);

  // AES ring
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const strokeOffset = useTransform(
    scoreValue,
    (v: number) => circumference * (1 - v / 100)
  );
  const scoreDisplay = useTransform(scoreValue, (v: number) => Math.round(v));

  // Radar
  const radarSize = 160;
  const radarCx = radarSize / 2;
  const radarCy = radarSize / 2;
  const radarR = radarSize * 0.38;

  function getPoint(i: number, value: number) {
    const angle = (Math.PI * 2 * i) / 6 - Math.PI / 2;
    const dist = (value / 100) * radarR;
    return {
      x: radarCx + dist * Math.cos(angle),
      y: radarCy + dist * Math.sin(angle),
    };
  }

  const radarPoints = dimensions
    .map((d, i) => {
      const p = getPoint(i, d.score);
      return `${p.x},${p.y}`;
    })
    .join(" ");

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
        {/* Top bar */}
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-[var(--border)]">
          <div className="flex gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#f87171]/60" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#fbbf24]/60" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#34d399]/60" />
          </div>
          <span className="text-[10px] font-mono text-[var(--muted-foreground)] ml-2">
            Score Results
          </span>
        </div>

        <div className="p-6 flex flex-col lg:flex-row items-center gap-8">
          {/* AES Ring */}
          <div className="flex-shrink-0">
            <svg width="130" height="130" viewBox="0 0 130 130">
              <circle
                cx="65"
                cy="65"
                r={radius}
                fill="none"
                stroke="var(--border)"
                strokeWidth="3"
                opacity={0.3}
              />
              <motion.circle
                cx="65"
                cy="65"
                r={radius}
                fill="none"
                stroke="url(#wfScoreGrad)"
                strokeWidth="5"
                strokeLinecap="round"
                strokeDasharray={circumference}
                style={{ strokeDashoffset: strokeOffset }}
                transform="rotate(-90 65 65)"
              />
              <motion.text
                x="65"
                y="60"
                textAnchor="middle"
                fill="var(--foreground)"
                fontSize="32"
                fontWeight="800"
                fontFamily="var(--font-mono), monospace"
              >
                {scoreDisplay}
              </motion.text>
              <text
                x="65"
                y="80"
                textAnchor="middle"
                fill="var(--muted-foreground)"
                fontSize="10"
                letterSpacing="0.15em"
                fontFamily="var(--font-mono), monospace"
              >
                AES
              </text>
              <defs>
                <linearGradient
                  id="wfScoreGrad"
                  x1="0"
                  y1="0"
                  x2="1"
                  y2="1"
                >
                  <stop offset="0%" stopColor="#0d9488" />
                  <stop offset="50%" stopColor="#06b6d4" />
                  <stop offset="100%" stopColor="#10b981" />
                </linearGradient>
              </defs>
            </svg>
          </div>

          {/* Dimension bars — each is its own component to avoid hooks-in-map */}
          <div className="flex-1 min-w-0 space-y-2">
            {dimensions.map((d, i) => (
              <DimensionBar
                key={d.short}
                dim={d}
                index={i}
                barsProgress={barsProgress}
              />
            ))}
          </div>

          {/* Radar */}
          <motion.div
            className="flex-shrink-0 hidden lg:block"
            style={{ opacity: radarOpacity }}
          >
            <svg
              width={radarSize}
              height={radarSize}
              viewBox={`0 0 ${radarSize} ${radarSize}`}
            >
              {[25, 50, 75, 100].map((v) => {
                const pts = Array.from({ length: 6 }, (_, i) =>
                  getPoint(i, v)
                );
                return (
                  <polygon
                    key={v}
                    points={pts.map((p) => `${p.x},${p.y}`).join(" ")}
                    fill="none"
                    stroke="var(--border)"
                    strokeWidth="0.5"
                    opacity={0.5}
                  />
                );
              })}
              <motion.polygon
                points={radarPoints}
                fill="rgba(13, 148, 136, 0.15)"
                stroke="#0d9488"
                strokeWidth="2"
                strokeLinejoin="round"
                style={{ opacity: radarOpacity }}
              />
              {dimensions.map((d, i) => {
                const p = getPoint(i, d.score);
                return (
                  <circle key={d.short} cx={p.x} cy={p.y} r="3" fill={d.color} />
                );
              })}
            </svg>
          </motion.div>
        </div>

        {/* AI badge + coaching tip */}
        <div className="px-6 pb-5 flex flex-col sm:flex-row items-start gap-3">
          <motion.div
            className="flex items-center gap-2 px-3 py-1.5 rounded-full text-[10px] font-mono"
            style={{
              opacity: badgeOpacity,
              background: "rgba(139,92,246,0.06)",
              border: "1px solid rgba(139,92,246,0.12)",
              color: "#8b5cf6",
            }}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 2a2 2 0 0 1 2 2c0 .74-.4 1.39-1 1.73V7h1a7 7 0 0 1 7 7h1a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-1.27A7 7 0 0 1 14 23h-4a7 7 0 0 1-6.73-4H2a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1h1a7 7 0 0 1 7-7h1V5.73c-.6-.34-1-.99-1-1.73a2 2 0 0 1 2-2z" />
            </svg>
            AI-powered analysis
          </motion.div>
          <motion.div
            className="flex-1 text-[11px] text-[var(--muted-foreground)] px-3 py-2 rounded-lg"
            style={{
              opacity: tipOpacity,
              background: "rgba(13,148,136,0.04)",
              border: "1px solid rgba(13,148,136,0.08)",
            }}
          >
            <span className="text-[#0d9488] font-semibold">Tip:</span> Add
            specific constraints like &quot;max 200 lines&quot; or &quot;use
            TypeScript&quot; to boost your Specificity score.
          </motion.div>
        </div>
      </div>
    </motion.div>
  );
}
