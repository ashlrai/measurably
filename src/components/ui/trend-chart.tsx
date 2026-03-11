"use client";

import { useState, useRef, useCallback, useId, useEffect } from "react";
import { motion, useReducedMotion } from "motion/react";

type DataPoint = { date: string; value: number };

type TrendChartProps = {
  data: DataPoint[];
  height?: number;
  color?: string;
  showDots?: boolean;
  showArea?: boolean;
  label?: string;
  comparisonData?: DataPoint[];
  comparisonColor?: string;
  animateOnMount?: boolean;
  onPointClick?: (point: DataPoint, index: number) => void;
};

export default function TrendChart({
  data,
  height = 200,
  color = "#14b8a6",
  showDots = true,
  showArea = true,
  label,
  comparisonData,
  comparisonColor = "#64748b",
  animateOnMount = true,
  onPointClick,
}: TrendChartProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const uid = useId();
  const reducedMotion = useReducedMotion();
  const [hasAnimated, setHasAnimated] = useState(false);

  useEffect(() => {
    if (!reducedMotion && animateOnMount) {
      const timer = setTimeout(() => setHasAnimated(true), 50);
      return () => clearTimeout(timer);
    } else {
      setHasAnimated(true);
    }
  }, [reducedMotion, animateOnMount]);

  if (data.length === 0) return null;

  const width = 600;
  const padTop = 20;
  const padBottom = 30;
  const padLeft = 40;
  const padRight = 16;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const allValues = [...data.map((d) => d.value), ...(comparisonData?.map((d) => d.value) ?? [])];
  const minVal = Math.max(0, Math.min(...allValues) - 10);
  const maxVal = Math.min(100, Math.max(...allValues) + 10);
  const range = maxVal - minVal || 1;

  function x(i: number) {
    return padLeft + (i / Math.max(data.length - 1, 1)) * chartW;
  }
  function y(val: number) {
    return padTop + chartH - ((val - minVal) / range) * chartH;
  }

  const linePath = data
    .map((d, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`)
    .join(" ");

  const areaPath = `${linePath} L${x(data.length - 1).toFixed(1)},${(padTop + chartH).toFixed(1)} L${padLeft},${(padTop + chartH).toFixed(1)} Z`;

  const comparisonPath = comparisonData
    ?.map((d, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`)
    .join(" ");

  // Y-axis ticks
  const tickCount = 5;
  const ticks = Array.from({ length: tickCount + 1 }, (_, i) =>
    Math.round(minVal + (range * i) / tickCount)
  );

  // X-axis labels
  const xLabelStep = Math.max(1, Math.floor(data.length / 5));
  const xLabels = data.filter((_, i) => i % xLabelStep === 0 || i === data.length - 1);

  const gradientId = `trend-grad-${uid}`;
  const lineLen = data.length * 30; // approximate path length

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<SVGRectElement>) => {
      const svg = svgRef.current;
      if (!svg) return;
      const pt = svg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      const svgPt = pt.matrixTransform(svg.getScreenCTM()?.inverse());
      const relX = svgPt.x - padLeft;
      const idx = Math.round((relX / chartW) * (data.length - 1));
      setActiveIndex(Math.max(0, Math.min(idx, data.length - 1)));
    },
    [chartW, data.length, padLeft]
  );

  const activePoint = activeIndex !== null ? data[activeIndex] : null;
  const prevPoint = activeIndex !== null && activeIndex > 0 ? data[activeIndex - 1] : null;
  const delta = activePoint && prevPoint ? activePoint.value - prevPoint.value : null;

  return (
    <div className="w-full relative" ref={containerRef}>
      {label && (
        <p className="text-xs font-medium text-[var(--muted-foreground)] mb-2">{label}</p>
      )}

      {/* Comparison legend */}
      {comparisonData && (
        <div className="flex items-center gap-4 mb-2 text-[10px] text-[var(--muted-foreground)]">
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 rounded-full" style={{ background: color }} />
            Current
          </span>
          <span className="flex items-center gap-1.5">
            <span
              className="w-3 h-0.5 rounded-full"
              style={{ background: comparisonColor, opacity: 0.5 }}
            />
            Previous
          </span>
        </div>
      )}

      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        className="w-full"
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.3} />
            <stop offset="100%" stopColor={color} stopOpacity={0.02} />
          </linearGradient>
        </defs>

        {/* Grid lines */}
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={padLeft}
              y1={y(tick)}
              x2={padLeft + chartW}
              y2={y(tick)}
              stroke="var(--border)"
              strokeWidth={0.5}
              opacity={0.5}
            />
            <text
              x={padLeft - 8}
              y={y(tick)}
              textAnchor="end"
              dominantBaseline="middle"
              className="fill-[var(--muted-foreground)] text-[10px] chart-label-y"
            >
              {tick}
            </text>
          </g>
        ))}

        {/* Area fill */}
        {showArea && <path d={areaPath} fill={`url(#${gradientId})`} />}

        {/* Comparison line */}
        {comparisonPath && (
          <path
            d={comparisonPath}
            fill="none"
            stroke={comparisonColor}
            strokeWidth={1.5}
            strokeDasharray="6 4"
            opacity={0.4}
            strokeLinecap="round"
          />
        )}

        {/* Main line — animated draw on mount */}
        {!reducedMotion && animateOnMount && !hasAnimated ? (
          <path
            d={linePath}
            fill="none"
            stroke={color}
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={lineLen}
            strokeDashoffset={lineLen}
            className="animate-trace-line"
          />
        ) : (
          <motion.path
            d={linePath}
            fill="none"
            stroke={color}
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={false}
            animate={{ d: linePath }}
            transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
          />
        )}

        {/* Dots */}
        {showDots &&
          data.map((d, i) => (
            <circle
              key={i}
              cx={x(i)}
              cy={y(d.value)}
              r={activeIndex === i ? 5 : 3}
              fill={color}
              stroke="var(--card)"
              strokeWidth={2}
              opacity={activeIndex === null ? 0 : activeIndex === i ? 1 : 0.3}
              style={{ transition: "all 0.15s ease" }}
            />
          ))}

        {/* Active dot pulse ring */}
        {activeIndex !== null && activePoint && (
          <circle
            cx={x(activeIndex)}
            cy={y(activePoint.value)}
            r={10}
            fill="none"
            stroke={color}
            strokeWidth={1.5}
            opacity={0.3}
          />
        )}

        {/* Crosshair line */}
        {activeIndex !== null && (
          <line
            x1={x(activeIndex)}
            y1={padTop}
            x2={x(activeIndex)}
            y2={padTop + chartH}
            stroke={color}
            strokeWidth={1}
            strokeDasharray="4 3"
            opacity={0.4}
          />
        )}

        {/* X labels */}
        {xLabels.map((d) => {
          const i = data.indexOf(d);
          const parts = d.date.split("-");
          const shortDate = `${parts[1]}/${parts[2]}`;
          return (
            <text
              key={d.date}
              x={x(i)}
              y={padTop + chartH + 18}
              textAnchor="middle"
              className="fill-[var(--muted-foreground)] text-[9px] chart-label-x"
            >
              {shortDate}
            </text>
          );
        })}

        {/* Hit area rect for mouse tracking */}
        <rect
          x={padLeft}
          y={padTop}
          width={chartW}
          height={chartH}
          fill="transparent"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setActiveIndex(null)}
          onTouchStart={(e) => {
            const touch = e.touches[0];
            const svg = svgRef.current;
            if (!svg || !touch) return;
            const rect = svg.getBoundingClientRect();
            const svgX = ((touch.clientX - rect.left) / rect.width) * width;
            const relX = svgX - padLeft;
            const idx = Math.round((relX / chartW) * (data.length - 1));
            setActiveIndex(Math.max(0, Math.min(idx, data.length - 1)));
          }}
          onTouchEnd={() => setActiveIndex(null)}
          onClick={() => {
            if (activeIndex !== null && onPointClick && activePoint) {
              onPointClick(activePoint, activeIndex);
            }
          }}
          style={{ cursor: onPointClick ? "pointer" : "crosshair" }}
        />
      </svg>

      {/* HTML tooltip */}
      {activeIndex !== null && activePoint && containerRef.current && (
        <div
          className="absolute pointer-events-none z-10"
          style={{
            left: `${(x(activeIndex) / width) * 100}%`,
            top: `${((y(activePoint.value) - 8) / height) * 100}%`,
            transform: `translate(${activeIndex > data.length * 0.7 ? "-100%" : "0"}, -100%)`,
          }}
        >
          <div className="glass-card rounded-lg px-3 py-2 shadow-lg border border-[var(--border)] text-xs whitespace-nowrap">
            <p className="font-semibold text-[var(--foreground)]">{activePoint.date}</p>
            <p className="text-[var(--muted-foreground)] mt-0.5">
              Score: <span className="font-bold" style={{ color }}>{activePoint.value}</span>
              {delta !== null && (
                <span className={delta >= 0 ? "text-emerald-400 ml-1.5" : "text-red-400 ml-1.5"}>
                  {delta >= 0 ? "+" : ""}{delta}
                </span>
              )}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
