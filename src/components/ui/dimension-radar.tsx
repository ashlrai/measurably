"use client";

import { useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import type { DimensionScores } from "@/lib/mock-data";
import {
  DIMENSION_COLORS,
  DIMENSION_LABELS,
  DIMENSION_DESCRIPTIONS,
  DIMENSION_KEYS,
  type DimensionKey,
} from "@/lib/dimension-colors";

type DimensionRadarProps = {
  scores: DimensionScores;
  size?: number;
  comparisonScores?: DimensionScores;
  onDimensionClick?: (dimension: DimensionKey) => void;
};

const DIMENSIONS: { key: DimensionKey; label: string }[] = DIMENSION_KEYS.map((key) => ({
  key,
  label: DIMENSION_LABELS[key].split(" ")[0], // Short label for radar
}));

export default function DimensionRadar({
  scores,
  size = 260,
  comparisonScores,
  onDimensionClick,
}: DimensionRadarProps) {
  const [activeVertex, setActiveVertex] = useState<number | null>(null);
  const reducedMotion = useReducedMotion();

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

  // Grid hexagons
  const gridHexagons = levels.map((level) => {
    const r = (level / 100) * maxR;
    return Array.from({ length: 6 }, (_, i) => {
      const p = polarToCart(i * angleStep, r);
      return `${p.x},${p.y}`;
    }).join(" ");
  });

  // Data polygon path (as d attribute for smooth morphing)
  const dataPoints = DIMENSIONS.map((dim, i) => {
    const val = scores[dim.key];
    const r = (val / 100) * maxR;
    return polarToCart(i * angleStep, r);
  });
  const dataPathD = dataPoints.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ") + "Z";

  // Comparison polygon
  const comparisonPoints = comparisonScores
    ? DIMENSIONS.map((dim, i) => {
        const val = comparisonScores[dim.key];
        const r = (val / 100) * maxR;
        return polarToCart(i * angleStep, r);
      })
    : null;
  const comparisonPathD = comparisonPoints
    ? comparisonPoints.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ") + "Z"
    : null;

  // Label positions
  const labels = DIMENSIONS.map((dim, i) => {
    const pos = polarToCart(i * angleStep, labelR);
    return { ...dim, x: pos.x, y: pos.y, value: scores[dim.key] };
  });

  const activeDim = activeVertex !== null ? DIMENSIONS[activeVertex] : null;
  const activeScore = activeDim ? scores[activeDim.key] : null;

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        width={size}
        height={size}
        className="mx-auto"
      >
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
              stroke={activeVertex === i ? DIMENSION_COLORS[DIMENSIONS[i].key] : "var(--border)"}
              strokeWidth={activeVertex === i ? 1.5 : 0.7}
              opacity={activeVertex === i ? 0.8 : 0.4}
              style={{ transition: "all 0.2s ease" }}
            />
          );
        })}

        {/* Comparison polygon */}
        {comparisonPathD && (
          <path
            d={comparisonPathD}
            fill="rgba(100, 116, 139, 0.08)"
            stroke="#64748b"
            strokeWidth={1.5}
            strokeDasharray="4 3"
            opacity={0.5}
          />
        )}

        {/* Data fill — animated morph */}
        {reducedMotion ? (
          <path
            d={dataPathD}
            fill="rgba(13, 148, 136, 0.15)"
            stroke="#14b8a6"
            strokeWidth={2}
          />
        ) : (
          <motion.path
            d={dataPathD}
            fill="rgba(13, 148, 136, 0.15)"
            stroke="#14b8a6"
            strokeWidth={2}
            initial={{ d: dataPathD, opacity: 0 }}
            animate={{ d: dataPathD, opacity: 1 }}
            transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
          />
        )}

        {/* Data dots with per-dimension colors */}
        {dataPoints.map((p, i) => (
          <circle
            key={i}
            cx={p.x}
            cy={p.y}
            r={activeVertex === i ? 5 : 3.5}
            fill={DIMENSION_COLORS[DIMENSIONS[i].key]}
            stroke="var(--card)"
            strokeWidth={1.5}
            style={{ transition: "all 0.2s ease" }}
          />
        ))}

        {/* Invisible hit areas for hover/click */}
        {dataPoints.map((p, i) => (
          <circle
            key={`hit-${i}`}
            cx={p.x}
            cy={p.y}
            r={20}
            fill="transparent"
            style={{ cursor: onDimensionClick ? "pointer" : "default" }}
            onMouseEnter={() => setActiveVertex(i)}
            onMouseLeave={() => setActiveVertex(null)}
            onTouchStart={() => setActiveVertex(i)}
            onTouchEnd={() => setActiveVertex(null)}
            onClick={() => onDimensionClick?.(DIMENSIONS[i].key)}
          />
        ))}

        {/* Labels */}
        {labels.map((l, i) => (
          <text
            key={l.key}
            x={l.x}
            y={l.y}
            textAnchor="middle"
            dominantBaseline="middle"
            className="fill-[var(--muted-foreground)] text-[10px] radar-label"
            style={{
              opacity: activeVertex === null || activeVertex === i ? 1 : 0.4,
              transition: "opacity 0.2s ease",
            }}
          >
            <tspan x={l.x} dy="-0.4em" className="font-medium">
              {l.label}
            </tspan>
            <tspan
              x={l.x}
              dy="1.2em"
              className="font-bold text-[11px] radar-value"
              style={{ fill: DIMENSION_COLORS[l.key] }}
            >
              {l.value}
            </tspan>
          </text>
        ))}
      </svg>

      {/* Tooltip on hover */}
      {activeVertex !== null && activeDim && activeScore !== null && (
        <div className="absolute left-1/2 -translate-x-1/2 bottom-0 translate-y-2 z-10 pointer-events-none">
          <div className="glass-card rounded-lg px-3 py-2 shadow-lg border border-[var(--border)] text-xs whitespace-nowrap text-center">
            <p className="font-semibold text-[var(--foreground)]">
              {DIMENSION_LABELS[activeDim.key]}
            </p>
            <p className="mt-0.5">
              <span className="font-bold" style={{ color: DIMENSION_COLORS[activeDim.key] }}>
                {activeScore}
              </span>
              <span className="text-[var(--muted-foreground)] ml-1.5">/100</span>
            </p>
            <p className="text-[10px] text-[var(--muted-foreground)] mt-0.5 max-w-[180px]">
              {DIMENSION_DESCRIPTIONS[activeDim.key]}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
