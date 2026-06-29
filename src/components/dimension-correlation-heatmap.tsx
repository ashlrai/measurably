"use client";

/**
 * DimensionCorrelationHeatmap
 *
 * Visualises the 6x6 Pearson correlation matrix for prompt-quality dimensions.
 * Significant cells (|r| >= 0.3, p < 0.05) are highlighted with full opacity;
 * non-significant cells use reduced opacity.
 *
 * Uses Recharts ResponsiveContainer + a custom SVG grid (Recharts does not ship
 * a native HeatMap; we compose one from Cells rendered in a ScatterChart-style
 * grid for full control over colour and tooltips).
 */

import React, { useMemo } from "react";
import { ResponsiveContainer, Tooltip } from "recharts";

import type {
  DimensionCorrelationHeatmap as HeatmapData,
  HeatmapCell,
  CorrelationChangeReport,
} from "@/lib/analytics/correlation-analysis";

// ---------------------------------------------------------------------------
// Colour helpers
// ---------------------------------------------------------------------------

function rToColour(r: number | null, isSignificant: boolean): string {
  if (r === null) return "hsl(0,0%,85%)";

  const abs = Math.abs(r);
  const alpha = isSignificant ? 1 : 0.35;

  if (r > 0) {
    // Blue scale for positive correlation
    const l = Math.round(90 - abs * 55); // 90% → 35%
    return `hsla(217,${Math.round(40 + abs * 55)}%,${l}%,${alpha})`;
  } else {
    // Red scale for negative correlation
    const l = Math.round(90 - abs * 55);
    return `hsla(0,${Math.round(40 + abs * 55)}%,${l}%,${alpha})`;
  }
}

function rToTextColour(r: number | null, isSignificant: boolean): string {
  if (r === null || !isSignificant) return "#888";
  const abs = Math.abs(r);
  return abs >= 0.6 ? "#fff" : "#111";
}

// ---------------------------------------------------------------------------
// Tooltip content
// ---------------------------------------------------------------------------

interface TooltipPayloadItem {
  payload: HeatmapCell & { isDiagonal: boolean };
}

function HeatmapTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
}) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  if (d.isDiagonal) return null;

  return (
    <div className="rounded-md border border-gray-200 bg-white p-3 shadow-lg text-sm max-w-xs">
      <p className="font-semibold text-gray-800 mb-1">
        {d.labelA} &amp; {d.labelB}
      </p>
      <div className="space-y-0.5 text-gray-600">
        <p>
          r ={" "}
          <span className="font-mono font-medium">
            {d.r !== null ? d.r.toFixed(3) : "n/a"}
          </span>
        </p>
        <p>
          p ={" "}
          <span className="font-mono font-medium">
            {d.pValue !== null ? d.pValue.toFixed(4) : "n/a"}
          </span>
        </p>
        <p>
          n ={" "}
          <span className="font-mono font-medium">{d.n}</span> prompts
        </p>
        {d.isSignificant && (
          <p className="text-green-600 font-medium">Significant (|r|≥0.3, p&lt;0.05)</p>
        )}
        {!d.isSignificant && d.r !== null && (
          <p className="text-gray-400 italic">Not significant</p>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Legend
// ---------------------------------------------------------------------------

function ColourLegend() {
  const stops = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1];
  return (
    <div className="flex items-center gap-2 mt-3 text-xs text-gray-500">
      <span>-1</span>
      <div className="flex h-4 flex-1">
        {stops.slice(0, -1).map((r, i) => (
          <div
            key={i}
            style={{ flex: 1, background: rToColour(r, true) }}
          />
        ))}
      </div>
      <span>+1</span>
      <span className="ml-2 text-gray-400">(faded = p≥0.05)</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Change badges
// ---------------------------------------------------------------------------

function ChangeBadge({
  delta,
  direction,
}: {
  delta: number | null;
  direction: string;
}) {
  if (!delta || Math.abs(delta) < 0.05) return null;
  const positive = delta > 0;
  return (
    <span
      className={`ml-1 text-[10px] font-mono px-1 rounded ${
        positive ? "bg-blue-100 text-blue-700" : "bg-red-100 text-red-700"
      }`}
    >
      {positive ? "+" : ""}
      {delta.toFixed(2)}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export interface DimensionCorrelationHeatmapProps {
  heatmap: HeatmapData;
  changeReport?: CorrelationChangeReport;
  /** Show change-point badges. Default true when changeReport is provided. */
  showChanges?: boolean;
  /** Cell size in px (default 64) */
  cellSize?: number;
  className?: string;
}

export function DimensionCorrelationHeatmap({
  heatmap,
  changeReport,
  showChanges = true,
  cellSize = 64,
  className = "",
}: DimensionCorrelationHeatmapProps) {
  const { dimensions, dimensionLabels, cells, promptsAnalyzed, window: win } = heatmap;
  const n = dimensions.length; // always 6

  // Build a flat lookup: "dimA:dimB" -> cell
  const cellMap = useMemo(() => {
    const map = new Map<string, HeatmapCell>();
    for (const cell of cells) {
      map.set(`${cell.dimA}:${cell.dimB}`, cell);
      map.set(`${cell.dimB}:${cell.dimA}`, cell);
    }
    return map;
  }, [cells]);

  // Build change lookup if available
  const changeMap = useMemo(() => {
    if (!changeReport || !showChanges) return new Map<string, { delta: number | null; direction: string }>();
    const map = new Map<string, { delta: number | null; direction: string }>();
    for (const shift of changeReport.shifts) {
      map.set(`${shift.dimA}:${shift.dimB}`, { delta: shift.delta, direction: shift.direction });
      map.set(`${shift.dimB}:${shift.dimA}`, { delta: shift.delta, direction: shift.direction });
    }
    return map;
  }, [changeReport, showChanges]);

  const labelWidth = 110;
  const gridSize = n * cellSize;
  const totalWidth = labelWidth + gridSize;
  const totalHeight = labelWidth + gridSize;

  const significantCount = cells.filter((c) => c.isSignificant).length;

  return (
    <div className={`select-none ${className}`}>
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <div>
          <h3 className="text-base font-semibold text-gray-900">
            Dimension Correlation Heatmap
          </h3>
          <p className="text-xs text-gray-500 mt-0.5">
            {promptsAnalyzed} prompts &middot; {win} window &middot;{" "}
            {significantCount} significant pair{significantCount !== 1 ? "s" : ""}
          </p>
        </div>
        {changeReport && showChanges && (
          <div className="text-xs text-gray-500 text-right">
            <p className="font-medium text-gray-700">
              {changeReport.topChanges.filter((c) => c.isChangePoint).length} new change
              {changeReport.topChanges.filter((c) => c.isChangePoint).length !== 1 ? "s" : ""}
            </p>
            <p>vs previous period</p>
          </div>
        )}
      </div>

      {promptsAnalyzed < 3 && (
        <div className="rounded-md bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800 mb-3">
          Track at least 3 prompts to see correlation data.
        </div>
      )}

      {/* Grid using ResponsiveContainer for width awareness */}
      <ResponsiveContainer width="100%" height={totalHeight + 24}>
        <svg
          viewBox={`0 0 ${totalWidth} ${totalHeight}`}
          width="100%"
          height={totalHeight}
          aria-label="Dimension correlation heatmap"
        >
          {/* Column labels (rotated) */}
          {dimensions.map((dim, col) => (
            <text
              key={`col-${dim}`}
              x={labelWidth + col * cellSize + cellSize / 2}
              y={labelWidth - 6}
              textAnchor="middle"
              fontSize={9}
              fill="#555"
              style={{ fontFamily: "system-ui, sans-serif" }}
            >
              {dimensionLabels[col].split(" ").map((word, wi) => (
                <tspan key={wi} x={labelWidth + col * cellSize + cellSize / 2} dy={wi === 0 ? 0 : 11}>
                  {word}
                </tspan>
              ))}
            </text>
          ))}

          {/* Row labels */}
          {dimensions.map((dim, row) => (
            <text
              key={`row-${dim}`}
              x={labelWidth - 6}
              y={labelWidth + row * cellSize + cellSize / 2}
              textAnchor="end"
              dominantBaseline="middle"
              fontSize={9}
              fill="#555"
              style={{ fontFamily: "system-ui, sans-serif" }}
            >
              {dimensionLabels[row]}
            </text>
          ))}

          {/* Cells */}
          {dimensions.map((rowDim, row) =>
            dimensions.map((colDim, col) => {
              const isDiagonal = row === col;
              const key = `${rowDim}:${colDim}`;
              const cell = isDiagonal ? null : cellMap.get(key) ?? null;
              const change = changeMap.get(key);

              const x = labelWidth + col * cellSize;
              const y = labelWidth + row * cellSize;
              const w = cellSize - 1;
              const h = cellSize - 1;

              if (isDiagonal) {
                return (
                  <g key={key}>
                    <rect
                      x={x}
                      y={y}
                      width={w}
                      height={h}
                      fill="hsl(0,0%,92%)"
                      rx={2}
                    />
                    <text
                      x={x + w / 2}
                      y={y + h / 2}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fontSize={9}
                      fill="#999"
                    >
                      {dimensionLabels[row].split(" ")[0]}
                    </text>
                  </g>
                );
              }

              const bg = rToColour(cell?.r ?? null, cell?.isSignificant ?? false);
              const fg = rToTextColour(cell?.r ?? null, cell?.isSignificant ?? false);
              const rText =
                cell?.r !== null && cell?.r !== undefined
                  ? cell.r.toFixed(2)
                  : "—";

              return (
                <g key={key}>
                  <rect
                    x={x}
                    y={y}
                    width={w}
                    height={h}
                    fill={bg}
                    rx={2}
                    style={{ cursor: "pointer" }}
                  />
                  {/* r value label */}
                  <text
                    x={x + w / 2}
                    y={y + h / 2 - (change && Math.abs(change.delta ?? 0) >= 0.05 ? 6 : 0)}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fontSize={10}
                    fontWeight={cell?.isSignificant ? "600" : "400"}
                    fill={fg}
                  >
                    {rText}
                  </text>
                  {/* Change delta badge */}
                  {change && change.delta !== null && Math.abs(change.delta) >= 0.05 && (
                    <text
                      x={x + w / 2}
                      y={y + h / 2 + 9}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fontSize={8}
                      fill={change.delta > 0 ? "#1d4ed8" : "#b91c1c"}
                    >
                      {change.delta > 0 ? "+" : ""}
                      {change.delta.toFixed(2)}
                    </text>
                  )}
                  {/* Significance indicator dot */}
                  {cell?.isSignificant && (
                    <circle
                      cx={x + w - 5}
                      cy={y + 5}
                      r={3}
                      fill={cell.r !== null && cell.r > 0 ? "#1d4ed8" : "#dc2626"}
                      opacity={0.85}
                    />
                  )}
                </g>
              );
            })
          )}
        </svg>
      </ResponsiveContainer>

      <ColourLegend />

      {/* Significant pairs list */}
      {cells.filter((c) => c.isSignificant).length > 0 && (
        <div className="mt-4">
          <h4 className="text-xs font-semibold text-gray-700 uppercase tracking-wide mb-2">
            Significant Pairs
          </h4>
          <div className="space-y-1.5">
            {cells
              .filter((c) => c.isSignificant)
              .sort((a, b) => Math.abs(b.r!) - Math.abs(a.r!))
              .map((c) => {
                const change = changeMap.get(`${c.dimA}:${c.dimB}`);
                return (
                  <div
                    key={`${c.dimA}:${c.dimB}`}
                    className="flex items-center justify-between rounded-md bg-gray-50 px-3 py-1.5 text-sm"
                  >
                    <span className="text-gray-700">
                      <span className="font-medium">{c.labelA}</span>
                      <span className="text-gray-400 mx-1">&amp;</span>
                      <span className="font-medium">{c.labelB}</span>
                    </span>
                    <div className="flex items-center gap-2">
                      <span
                        className={`font-mono text-xs font-semibold ${
                          c.r! > 0 ? "text-blue-700" : "text-red-700"
                        }`}
                      >
                        r={c.r!.toFixed(3)}
                      </span>
                      <span className="text-xs text-gray-400">
                        p={c.pValue!.toFixed(4)}
                      </span>
                      {change && (
                        <ChangeBadge delta={change.delta} direction={change.direction} />
                      )}
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* Change point summary */}
      {changeReport && showChanges && changeReport.topChanges.filter((c) => c.isChangePoint).length > 0 && (
        <div className="mt-4">
          <h4 className="text-xs font-semibold text-gray-700 uppercase tracking-wide mb-2">
            Correlation Shifts This Period
          </h4>
          <div className="space-y-1.5">
            {changeReport.topChanges
              .filter((s) => s.isChangePoint)
              .map((s) => (
                <div
                  key={`${s.dimA}:${s.dimB}`}
                  className="flex items-center justify-between rounded-md bg-gray-50 px-3 py-1.5 text-sm"
                >
                  <span className="text-gray-700 text-xs">
                    {DIMENSION_LABEL_LOOKUP[s.dimA]} &amp; {DIMENSION_LABEL_LOOKUP[s.dimB]}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-gray-500">
                      {s.rPrevious !== null ? s.rPrevious.toFixed(2) : "—"}
                      {" → "}
                      {s.rCurrent !== null ? s.rCurrent.toFixed(2) : "—"}
                    </span>
                    <span
                      className={`text-xs font-medium px-1.5 py-0.5 rounded ${
                        s.direction === "strengthened"
                          ? "bg-blue-100 text-blue-700"
                          : s.direction === "reversed"
                          ? "bg-purple-100 text-purple-700"
                          : "bg-red-100 text-red-700"
                      }`}
                    >
                      {s.direction}
                    </span>
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}

// Inline label lookup to avoid importing the full engine in a client component
const DIMENSION_LABEL_LOOKUP: Record<string, string> = {
  specificity: "Specificity",
  contextEngineering: "Context Engineering",
  taskDecomposition: "Task Decomposition",
  iterationQuality: "Iteration Quality",
  tokenEfficiency: "Token Efficiency",
  outputSpecification: "Output Specification",
};

export default DimensionCorrelationHeatmap;
