import { interpolate, useCurrentFrame } from "remotion";
import { COLORS } from "../lib/colors";

export const AESRing: React.FC<{
  score: number;
  size?: number;
  startFrame?: number;
  duration?: number;
}> = ({ score, size = 130, startFrame = 0, duration = 40 }) => {
  const frame = useCurrentFrame();
  const radius = (size - 14) / 2;
  const circumference = 2 * Math.PI * radius;

  const progress = interpolate(frame - startFrame, [0, duration], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const currentScore = Math.round(progress * score);
  const offset = circumference * (1 - (progress * score) / 100);

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke={COLORS.border}
        strokeWidth="3"
        opacity={0.4}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="url(#aesGrad)"
        strokeWidth="5"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text
        x={size / 2}
        y={size / 2 - 4}
        textAnchor="middle"
        fill={COLORS.foreground}
        fontSize="32"
        fontWeight="800"
        fontFamily="monospace"
      >
        {currentScore}
      </text>
      <text
        x={size / 2}
        y={size / 2 + 16}
        textAnchor="middle"
        fill={COLORS.muted}
        fontSize="10"
        letterSpacing="0.15em"
        fontFamily="monospace"
      >
        AES
      </text>
      <defs>
        <linearGradient id="aesGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={COLORS.teal} />
          <stop offset="50%" stopColor={COLORS.cyan} />
          <stop offset="100%" stopColor={COLORS.emerald} />
        </linearGradient>
      </defs>
    </svg>
  );
};
