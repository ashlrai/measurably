"use client";

import type { DimensionScores } from "@/lib/mock-data";

type DimensionRadarProps = {
  scores: DimensionScores;
  size?: number;
};

const DIMENSIONS: { key: keyof DimensionScores; label: string }[] = [
  { key: "specificity", label: "Specificity" },
  { key: "contextEngineering", label: "Context" },
  { key: "taskDecomposition", label: "Decomposition" },
  { key: "iterationQuality", label: "Iteration" },
  { key: "tokenEfficiency", label: "Efficiency" },
  { key: "outputSpecification", label: "Output Spec" },
];

export default function DimensionRadar({ scores, size = 260 }: DimensionRadarProps) {
  const cx = size / 2;
  const cy = size / 2;
  const maxR = size * 0.36;
  const labelR = size * 0.47;
  const levels = [20, 40, 60, 80, 100];

  function polarToCart(angle: number, radius: number) {
    const rad = ((angle - 90) * Math.PI) / 180;
    return { x: cx + radius * Math.cos(rad), y: cy + radius * Math.sin(rad) };
  }

  const angleStep = 360 / 6;

  // Build grid hexagons for each level
  const gridHexagons = levels.map((level) => {
    const r = (level / 100) * maxR;
    const points = Array.from({ length: 6 }, (_, i) => {
      const p = polarToCart(i * angleStep, r);
      return `${p.x},${p.y}`;
    }).join(" ");
    return points;
  });

  // Build data polygon
  const dataPoints = DIMENSIONS.map((dim, i) => {
    const val = scores[dim.key];
    const r = (val / 100) * maxR;
    return polarToCart(i * angleStep, r);
  });
  const dataPath = dataPoints.map((p) => `${p.x},${p.y}`).join(" ");

  // Label positions
  const labels = DIMENSIONS.map((dim, i) => {
    const pos = polarToCart(i * angleStep, labelR);
    return { ...dim, x: pos.x, y: pos.y, value: scores[dim.key] };
  });

  return (
    <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} className="mx-auto">
      {/* Grid hexagons */}
      {gridHexagons.map((points, i) => (
        <polygon
          key={i}
          points={points}
          fill="none"
          stroke="var(--border)"
          strokeWidth={i === gridHexagons.length - 1 ? 1.5 : 0.7}
          opacity={0.5}
        />
      ))}

      {/* Axis lines */}
      {Array.from({ length: 6 }, (_, i) => {
        const end = polarToCart(i * angleStep, maxR);
        return (
          <line
            key={i}
            x1={cx}
            y1={cy}
            x2={end.x}
            y2={end.y}
            stroke="var(--border)"
            strokeWidth={0.7}
            opacity={0.4}
          />
        );
      })}

      {/* Data fill */}
      <polygon
        points={dataPath}
        fill="rgba(99, 102, 241, 0.2)"
        stroke="#818cf8"
        strokeWidth={2}
        className="animate-radar-pulse"
      />

      {/* Data dots */}
      {dataPoints.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r={3.5} fill="#818cf8" stroke="#0b0f1a" strokeWidth={1.5} />
      ))}

      {/* Labels */}
      {labels.map((l) => (
        <text
          key={l.key}
          x={l.x}
          y={l.y}
          textAnchor="middle"
          dominantBaseline="middle"
          className="fill-[var(--muted-foreground)] text-[10px]"
        >
          <tspan x={l.x} dy="-0.4em" className="font-medium">
            {l.label}
          </tspan>
          <tspan x={l.x} dy="1.2em" className="fill-[var(--foreground)] font-bold text-[11px]">
            {l.value}
          </tspan>
        </text>
      ))}
    </svg>
  );
}
