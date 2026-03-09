import { AbsoluteFill, interpolate, useCurrentFrame, spring, useVideoConfig } from "remotion";
import { COLORS, DIMENSION_COLORS } from "../lib/colors";
import { FONT_SANS, FONT_MONO } from "../lib/fonts";
import { AESRing } from "../components/AESRing";
import { DimensionBars } from "../components/DimensionBars";

const DIMS = [
  { short: "SPEC", label: "Specificity: 82", score: 82 },
  { short: "CNTX", label: "Context: 71", score: 71 },
  { short: "DCMP", label: "Structure: 68", score: 68 },
  { short: "ITER", label: "Iteration: 59", score: 59 },
  { short: "TOKN", label: "Efficiency: 88", score: 88 },
  { short: "OUTP", label: "Output Spec: 75", score: 75 },
];

export const ScoringReveal: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const cardScale = spring({ frame: frame - 5, fps, config: { damping: 12, stiffness: 200 } });
  const cardOpacity = interpolate(frame, [5, 20], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Radar chart
  const radarProgress = interpolate(frame, [70, 110], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Floating dimension labels
  const labelsProgress = interpolate(frame, [100, 140], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Privacy badge
  const badgeOpacity = interpolate(frame, [140, 155], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Coaching tip
  const tipOpacity = interpolate(frame, [160, 180], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Exit
  const exitOpacity = interpolate(frame, [225, 240], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Radar
  const radarSize = 180;
  const cx = radarSize / 2;
  const cy = radarSize / 2;
  const r = radarSize * 0.38;

  const getPoint = (i: number, value: number) => {
    const angle = (Math.PI * 2 * i) / 6 - Math.PI / 2;
    const dist = (value / 100) * r;
    return { x: cx + dist * Math.cos(angle), y: cy + dist * Math.sin(angle) };
  };

  const radarPoints = DIMS.map((d, i) => {
    const animatedScore = d.score * radarProgress;
    const p = getPoint(i, animatedScore);
    return `${p.x},${p.y}`;
  }).join(" ");

  const gridRings = [25, 50, 75, 100];

  // Label positions (outside radar)
  const labelPositions = DIMS.map((_, i) => getPoint(i, 130));

  return (
    <AbsoluteFill
      style={{
        backgroundColor: COLORS.bg,
        justifyContent: "center",
        alignItems: "center",
        fontFamily: FONT_SANS,
        opacity: exitOpacity,
      }}
    >
      {/* Background glow */}
      <div
        style={{
          position: "absolute",
          width: 600,
          height: 400,
          borderRadius: "50%",
          background: `radial-gradient(ellipse, ${COLORS.teal}10, transparent 70%)`,
          filter: "blur(80px)",
        }}
      />

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 16,
          transform: `scale(${cardScale})`,
          opacity: cardOpacity,
        }}
      >
        {/* Score card */}
        <div
          style={{
            width: 780,
            borderRadius: 16,
            overflow: "hidden",
            background: COLORS.card,
            border: `1px solid ${COLORS.border}`,
            boxShadow: `0 24px 80px rgba(0,0,0,0.5), 0 0 0 1px ${COLORS.teal}10`,
          }}
        >
          {/* Animated gradient top border */}
          <div
            style={{
              height: 2,
              background: `linear-gradient(90deg, transparent 10%, ${COLORS.teal}, ${COLORS.cyan}, ${COLORS.emerald}, transparent 90%)`,
            }}
          />

          {/* Title bar */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "10px 16px",
              borderBottom: `1px solid ${COLORS.border}`,
            }}
          >
            <div style={{ display: "flex", gap: 6 }}>
              <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#f8717160" }} />
              <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#fbbf2460" }} />
              <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#34d39960" }} />
            </div>
            <span style={{ fontSize: 10, fontFamily: FONT_MONO, color: COLORS.muted, marginLeft: 8 }}>
              Score Results
            </span>
            <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 5 }}>
              <div
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: "50%",
                  background: COLORS.emerald,
                  opacity: frame % 30 < 15 ? 1 : 0.4,
                }}
              />
              <span style={{ fontSize: 9, fontFamily: FONT_MONO, color: COLORS.emerald }}>SCORED</span>
            </div>
          </div>

          <div style={{ padding: "28px 32px", display: "flex", alignItems: "center", gap: 36 }}>
            {/* AES Ring */}
            <div style={{ flexShrink: 0 }}>
              <AESRing score={78} size={140} startFrame={10} duration={50} />
            </div>

            {/* Dimension Bars */}
            <div style={{ flex: 1 }}>
              <DimensionBars startFrame={25} staggerDelay={5} />
            </div>

            {/* Radar with labels */}
            <div style={{ flexShrink: 0, position: "relative" }}>
              <svg width={radarSize} height={radarSize} viewBox={`0 0 ${radarSize} ${radarSize}`}>
                {gridRings.map((v) => {
                  const pts = Array.from({ length: 6 }, (_, i) => getPoint(i, v));
                  return (
                    <polygon
                      key={v}
                      points={pts.map((p) => `${p.x},${p.y}`).join(" ")}
                      fill="none"
                      stroke={COLORS.border}
                      strokeWidth="0.5"
                      opacity={0.5}
                    />
                  );
                })}
                {/* Axis lines */}
                {DIMS.map((_, i) => {
                  const p = getPoint(i, 100);
                  return (
                    <line
                      key={i}
                      x1={cx}
                      y1={cy}
                      x2={p.x}
                      y2={p.y}
                      stroke={COLORS.border}
                      strokeWidth="0.5"
                      opacity={0.3}
                    />
                  );
                })}
                {/* Data polygon - fills in */}
                <polygon
                  points={radarPoints}
                  fill={`${COLORS.teal}20`}
                  stroke={COLORS.teal}
                  strokeWidth="2"
                  strokeLinejoin="round"
                />
                {/* Data points */}
                {DIMS.map((d, i) => {
                  const p = getPoint(i, d.score * radarProgress);
                  return (
                    <circle
                      key={i}
                      cx={p.x}
                      cy={p.y}
                      r="4"
                      fill={DIMENSION_COLORS[i]}
                      stroke={COLORS.card}
                      strokeWidth="1.5"
                      opacity={radarProgress}
                    />
                  );
                })}
                {/* Labels on radar */}
                {DIMS.map((d, i) => {
                  const p = getPoint(i, 125);
                  return (
                    <text
                      key={`lbl-${i}`}
                      x={p.x}
                      y={p.y}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fill={DIMENSION_COLORS[i]}
                      fontSize="8"
                      fontFamily="monospace"
                      fontWeight="600"
                      opacity={labelsProgress}
                    >
                      {d.score}
                    </text>
                  );
                })}
              </svg>
            </div>
          </div>

          {/* Bottom badges */}
          <div style={{ padding: "0 32px 24px", display: "flex", gap: 12, alignItems: "center" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                padding: "7px 14px",
                borderRadius: 999,
                fontSize: 11,
                fontFamily: FONT_MONO,
                background: `${COLORS.emerald}08`,
                border: `1px solid ${COLORS.emerald}18`,
                color: COLORS.emerald,
                opacity: badgeOpacity,
              }}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0110 0v4" />
              </svg>
              Scored on-device
            </div>
            <div
              style={{
                flex: 1,
                fontSize: 12,
                fontFamily: FONT_MONO,
                color: COLORS.muted,
                padding: "8px 14px",
                borderRadius: 10,
                background: `${COLORS.teal}06`,
                border: `1px solid ${COLORS.teal}10`,
                opacity: tipOpacity,
                lineHeight: 1.5,
              }}
            >
              <span style={{ color: COLORS.teal, fontWeight: 600 }}>Tip:</span> Add specific constraints like
              &quot;max 200 lines&quot; or &quot;use TypeScript&quot; to boost your Specificity score.
            </div>
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
