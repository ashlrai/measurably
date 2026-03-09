"use client";

import { useEffect, useRef, useState } from "react";
import { TrendingUp } from "lucide-react";

const dimensions = [
  { name: "Specificity", short: "SPEC", score: 82, color: "#0d9488" },
  { name: "Context", short: "CNTX", score: 71, color: "#14b8a6" },
  { name: "Structure", short: "DCMP", score: 68, color: "#06b6d4" },
  { name: "Iteration", short: "ITER", score: 59, color: "#22d3ee" },
  { name: "Efficiency", short: "TOKN", score: 88, color: "#10b981" },
  { name: "Output Spec", short: "OUTP", score: 75, color: "#f59e0b" },
];

const trendPoints = [42, 48, 45, 55, 58, 62, 68, 65, 72, 74];

export function HeroScoreDisplay() {
  const [count, setCount] = useState(0);
  const rafRef = useRef<number>(0);
  const startRef = useRef<number>(0);
  const TARGET = 74;
  const DURATION = 2000;

  useEffect(() => {
    const delay = setTimeout(() => {
      startRef.current = performance.now();
      const animate = (now: number) => {
        const elapsed = now - startRef.current;
        const progress = Math.min(elapsed / DURATION, 1);
        // ease-out deceleration
        const eased = 1 - Math.pow(1 - progress, 3);
        setCount(Math.round(eased * TARGET));
        if (progress < 1) {
          rafRef.current = requestAnimationFrame(animate);
        }
      };
      rafRef.current = requestAnimationFrame(animate);
    }, 800); // match the entrance delay

    return () => {
      clearTimeout(delay);
      cancelAnimationFrame(rafRef.current);
    };
  }, []);

  // Sparkline path
  const w = 200;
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

  // Score ring
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - 0.74);

  return (
    <div className="relative w-full max-w-4xl mx-auto animate-scale-in-smooth" style={{ animationDelay: "400ms" }}>
      {/* Glow backdrop */}
      <div
        className="absolute -inset-16 rounded-3xl animate-glow-breathe pointer-events-none"
        style={{
          background: "radial-gradient(ellipse at 50% 40%, rgba(13,148,136,0.25) 0%, rgba(6,182,212,0.1) 40%, transparent 70%)",
          filter: "blur(60px)",
        }}
      />

      {/* Ambient particles */}
      {[
        { left: "10%", bottom: "20%", delay: "0s", size: 4 },
        { left: "85%", bottom: "30%", delay: "2s", size: 3 },
        { left: "25%", bottom: "60%", delay: "4s", size: 5 },
        { left: "70%", bottom: "10%", delay: "1s", size: 3 },
        { left: "50%", bottom: "70%", delay: "3s", size: 4 },
        { left: "90%", bottom: "55%", delay: "5s", size: 3 },
        { left: "15%", bottom: "45%", delay: "1.5s", size: 6 },
        { left: "75%", bottom: "65%", delay: "3.5s", size: 2 },
      ].map((p, i) => (
        <div
          key={i}
          className="absolute rounded-full pointer-events-none"
          style={{
            left: p.left,
            bottom: p.bottom,
            width: p.size,
            height: p.size,
            background: i % 2 === 0 ? "#0d9488" : "#06b6d4",
            opacity: p.size >= 5 ? 0.25 : undefined,
            animation: `drift-up ${6 + i * 1.5}s ease-in-out ${p.delay} infinite`,
          }}
        />
      ))}

      {/* Main card */}
      <div
        className="relative rounded-2xl overflow-hidden"
        style={{
          background: "linear-gradient(145deg, rgba(13,148,136,0.06) 0%, var(--card) 30%, var(--card) 70%, rgba(6,182,212,0.04) 100%)",
          boxShadow: "0 40px 100px rgba(0,0,0,0.35), 0 0 0 1px rgba(13,148,136,0.12), inset 0 1px 0 rgba(255,255,255,0.06)",
          backdropFilter: "blur(20px)",
        }}
      >
        {/* Animated top border */}
        <div className="absolute top-0 left-0 right-0 h-px" style={{ background: "linear-gradient(90deg, transparent, #0d9488, #06b6d4, #10b981, transparent)" }} />

        {/* Top bar */}
        <div className="flex items-center gap-2 px-5 py-3 border-b border-[var(--border)]">
          <div className="flex gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#f87171]/60" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#fbbf24]/60" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#34d399]/60" />
          </div>
          <span className="text-[10px] readout text-[var(--muted-foreground)] ml-2">measurably.dev/dashboard</span>
          <div className="ml-auto flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#10b981] animate-pulse" />
            <span className="text-[9px] readout text-[#10b981]">LIVE</span>
          </div>
        </div>

        {/* Content: horizontal layout on lg, stacked on mobile */}
        <div className="p-6 lg:p-8 flex flex-col lg:flex-row items-center lg:items-start gap-8 lg:gap-10">
          {/* Left: AES Score Ring */}
          <div className="relative flex-shrink-0 score-ring-glow">
            <svg width="110" height="110" viewBox="0 0 110 110">
              <circle cx="55" cy="55" r={radius} fill="none" stroke="var(--border)" strokeWidth="3" opacity={0.3} />
              {/* Tick marks */}
              {Array.from({ length: 24 }).map((_, i) => {
                const angle = (i / 24) * 360 - 90;
                const rad = (angle * Math.PI) / 180;
                const inner = 38;
                const outer = i % 6 === 0 ? 36 : 37;
                return (
                  <line
                    key={i}
                    x1={55 + Math.cos(rad) * outer}
                    y1={55 + Math.sin(rad) * outer}
                    x2={55 + Math.cos(rad) * inner}
                    y2={55 + Math.sin(rad) * inner}
                    stroke="var(--muted-foreground)"
                    strokeWidth={i % 6 === 0 ? "1.5" : "0.5"}
                    opacity={0.3}
                  />
                );
              })}
              {/* Score arc */}
              <circle
                cx="55" cy="55" r={radius}
                fill="none"
                stroke="url(#heroScoreGrad)"
                strokeWidth="4"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={offset}
                transform="rotate(-90 55 55)"
                className="animate-score-fill"
                style={{ animationDelay: "800ms", animationDuration: "2s" }}
              />
              {/* End-cap glow */}
              <circle
                cx={55 + radius * Math.cos((0.74 * 360 - 90) * Math.PI / 180)}
                cy={55 + radius * Math.sin((0.74 * 360 - 90) * Math.PI / 180)}
                r="6" fill="#06b6d4" opacity={0.2}
                className="animate-beacon"
              />
              <text x="55" y="50" textAnchor="middle" fill="var(--foreground)" fontSize="28" fontWeight="800" fontFamily="var(--font-mono), monospace">
                {count}
              </text>
              <text x="55" y="66" textAnchor="middle" fill="var(--muted-foreground)" fontSize="9" letterSpacing="0.15em" fontFamily="var(--font-mono), monospace">
                AES
              </text>
              <defs>
                <linearGradient id="heroScoreGrad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#0d9488" />
                  <stop offset="50%" stopColor="#06b6d4" />
                  <stop offset="100%" stopColor="#10b981" />
                </linearGradient>
              </defs>
            </svg>
          </div>

          {/* Center: Trend sparkline */}
          <div className="flex-1 min-w-0 flex flex-col items-center lg:items-start gap-3">
            <div className="text-[10px] readout uppercase tracking-[0.2em] text-[var(--muted-foreground)]">
              This Week
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-xl font-bold text-[var(--foreground)]">+8 pts</span>
              <span className="text-[10px] readout text-[#10b981] flex items-center gap-0.5">
                <TrendingUp className="w-2.5 h-2.5" /> improving
              </span>
            </div>
            <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="opacity-80 w-full max-w-[200px]">
              <defs>
                <linearGradient id="heroSparkGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0d9488" stopOpacity="0.4" />
                  <stop offset="100%" stopColor="#0d9488" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path d={areaD} fill="url(#heroSparkGrad)" />
              <path
                d={pathD}
                fill="none"
                stroke="#0d9488"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray="600"
                strokeDashoffset="600"
                className="animate-trace-line"
                style={{ animationDelay: "1000ms", animationDuration: "1.8s" }}
              />
              {/* End beacon */}
              <circle
                cx={(9 / 9) * w}
                cy={h - (74 / maxY) * h}
                r="3"
                fill="#0d9488"
                className="animate-beacon"
              />
            </svg>
          </div>

          {/* Right: Dimension bars */}
          <div className="flex-shrink-0 w-full lg:w-auto lg:min-w-[200px] space-y-2.5">
            <div className="text-[10px] readout uppercase tracking-[0.2em] text-[var(--muted-foreground)] mb-3 text-center lg:text-left">
              Dimensions
            </div>
            {dimensions.map((d, i) => (
              <div key={d.short} className="flex items-center gap-3">
                <span className="text-[9px] readout text-[var(--muted-foreground)] w-10 text-right tracking-wider">{d.short}</span>
                <div className="flex-1 h-2 rounded-full overflow-hidden" style={{ background: "var(--border)", opacity: 0.4 }}>
                  <div
                    className="h-full rounded-full animate-bar-grow"
                    style={{
                      width: `${d.score}%`,
                      background: `linear-gradient(90deg, ${d.color}, ${d.color}cc)`,
                      boxShadow: `0 0 8px ${d.color}40`,
                      animationDelay: `${1000 + i * 100}ms`,
                    }}
                  />
                </div>
                <span className="text-[10px] readout font-bold" style={{ color: d.color, minWidth: 24, textAlign: "right" }}>{d.score}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Floating badges — entrance reveal-up then float */}
      <div
        className="absolute -top-4 -right-4 px-3 py-1.5 rounded-xl text-[10px] readout items-center gap-2 hidden sm:flex"
        style={{
          animation: "reveal-up 0.8s cubic-bezier(0.16, 1, 0.3, 1) 1.2s both, float 4s ease-in-out 2s infinite",
          background: "var(--card)",
          border: "1px solid var(--border)",
          boxShadow: "0 12px 32px rgba(0,0,0,0.25), 0 0 0 1px rgba(16,185,129,0.1)",
          backdropFilter: "blur(12px)",
        }}
      >
        <span className="w-1.5 h-1.5 rounded-full bg-[#10b981] animate-pulse" />
        <span className="text-[var(--muted-foreground)]">Scoring live</span>
      </div>
      <div
        className="absolute -bottom-3 -left-5 px-3 py-1.5 rounded-xl text-[10px] readout items-center gap-2 hidden sm:flex"
        style={{
          animation: "reveal-up 0.8s cubic-bezier(0.16, 1, 0.3, 1) 1.6s both, float 5s ease-in-out 2.4s infinite",
          background: "var(--card)",
          border: "1px solid var(--border)",
          boxShadow: "0 12px 32px rgba(0,0,0,0.25), 0 0 0 1px rgba(245,158,11,0.1)",
          backdropFilter: "blur(12px)",
        }}
      >
        <span className="w-1.5 h-1.5 rounded-full bg-[#f59e0b]" />
        <span className="text-[var(--muted-foreground)]">+12 pts this month</span>
      </div>
    </div>
  );
}
