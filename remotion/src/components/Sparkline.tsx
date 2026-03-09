import { interpolate, useCurrentFrame } from "remotion";
import { COLORS } from "../lib/colors";

export const Sparkline: React.FC<{
  points: number[];
  width?: number;
  height?: number;
  startFrame?: number;
  duration?: number;
}> = ({ points, width = 320, height = 80, startFrame = 0, duration = 40 }) => {
  const frame = useCurrentFrame();
  const maxY = 100;

  const progress = interpolate(frame - startFrame, [0, duration], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const pathD = points
    .map((v, i) => {
      const x = (i / (points.length - 1)) * width;
      const y = height - (v / maxY) * height;
      return `${i === 0 ? "M" : "L"}${x},${y}`;
    })
    .join(" ");

  const areaD = `${pathD} L${width},${height} L0,${height} Z`;
  const totalLength = 800;

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      <defs>
        <linearGradient id="sparkGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={COLORS.teal} stopOpacity="0.3" />
          <stop offset="100%" stopColor={COLORS.teal} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaD} fill="url(#sparkGrad)" opacity={progress} />
      <path
        d={pathD}
        fill="none"
        stroke={COLORS.teal}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={totalLength}
        strokeDashoffset={totalLength * (1 - progress)}
      />
      {progress > 0.95 && (
        <circle
          cx={width}
          cy={height - (points[points.length - 1] / maxY) * height}
          r="4"
          fill={COLORS.teal}
        />
      )}
    </svg>
  );
};
