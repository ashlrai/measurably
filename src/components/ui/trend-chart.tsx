"use client";

type DataPoint = { date: string; value: number };

type TrendChartProps = {
  data: DataPoint[];
  height?: number;
  color?: string;
  showDots?: boolean;
  showArea?: boolean;
  label?: string;
};

export default function TrendChart({
  data,
  height = 200,
  color = "#818cf8",
  showDots = true,
  showArea = true,
  label,
}: TrendChartProps) {
  if (data.length === 0) return null;

  const width = 600;
  const padTop = 20;
  const padBottom = 30;
  const padLeft = 40;
  const padRight = 16;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const values = data.map((d) => d.value);
  const minVal = Math.max(0, Math.min(...values) - 10);
  const maxVal = Math.min(100, Math.max(...values) + 10);
  const range = maxVal - minVal || 1;

  function x(i: number) {
    return padLeft + (i / (data.length - 1)) * chartW;
  }
  function y(val: number) {
    return padTop + chartH - ((val - minVal) / range) * chartH;
  }

  const linePath = data.map((d, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`).join(" ");

  const areaPath = `${linePath} L${x(data.length - 1).toFixed(1)},${(padTop + chartH).toFixed(1)} L${padLeft},${(padTop + chartH).toFixed(1)} Z`;

  // Y-axis ticks
  const tickCount = 5;
  const ticks = Array.from({ length: tickCount + 1 }, (_, i) => {
    const val = minVal + (range * i) / tickCount;
    return Math.round(val);
  });

  // X-axis labels (show ~5 dates)
  const xLabelStep = Math.max(1, Math.floor(data.length / 5));
  const xLabels = data.filter((_, i) => i % xLabelStep === 0 || i === data.length - 1);

  const gradientId = `trend-grad-${label?.replace(/\s/g, "") || "default"}`;

  return (
    <div className="w-full">
      {label && (
        <p className="text-xs font-medium text-[var(--muted-foreground)] mb-2">{label}</p>
      )}
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" preserveAspectRatio="xMidYMid meet">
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
              className="fill-[var(--muted-foreground)] text-[10px]"
            >
              {tick}
            </text>
          </g>
        ))}

        {/* Area fill */}
        {showArea && <path d={areaPath} fill={`url(#${gradientId})`} />}

        {/* Line */}
        <path d={linePath} fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />

        {/* Dots */}
        {showDots &&
          data.map((d, i) => (
            <g key={i} className="group">
              <circle
                cx={x(i)}
                cy={y(d.value)}
                r={3}
                fill={color}
                stroke="var(--card)"
                strokeWidth={2}
                className="opacity-0 hover:opacity-100 transition-opacity"
              />
              {/* Hover label via CSS title */}
              <title>{`${d.date}: ${d.value}`}</title>
            </g>
          ))}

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
              className="fill-[var(--muted-foreground)] text-[9px]"
            >
              {shortDate}
            </text>
          );
        })}
      </svg>
    </div>
  );
}
