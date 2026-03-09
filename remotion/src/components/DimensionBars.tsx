import { interpolate, useCurrentFrame } from "remotion";
import { COLORS, DIMENSION_COLORS } from "../lib/colors";

const DIMENSIONS = [
  { short: "SPEC", name: "Specificity", score: 82 },
  { short: "CNTX", name: "Context", score: 71 },
  { short: "DCMP", name: "Structure", score: 68 },
  { short: "ITER", name: "Iteration", score: 59 },
  { short: "TOKN", name: "Efficiency", score: 88 },
  { short: "OUTP", name: "Output Spec", score: 75 },
];

export const DimensionBars: React.FC<{
  startFrame?: number;
  staggerDelay?: number;
}> = ({ startFrame = 0, staggerDelay = 4 }) => {
  const frame = useCurrentFrame();

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, width: 220 }}>
      {DIMENSIONS.map((d, i) => {
        const barProgress = interpolate(
          frame - startFrame - i * staggerDelay,
          [0, 25],
          [0, 1],
          { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
        );

        return (
          <div key={d.short} style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span
              style={{
                fontSize: 9,
                fontFamily: "monospace",
                color: COLORS.muted,
                width: 36,
                textAlign: "right",
                letterSpacing: "0.1em",
              }}
            >
              {d.short}
            </span>
            <div
              style={{
                flex: 1,
                height: 6,
                borderRadius: 3,
                background: COLORS.border,
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  height: "100%",
                  width: `${barProgress * d.score}%`,
                  borderRadius: 3,
                  background: `linear-gradient(90deg, ${DIMENSION_COLORS[i]}, ${DIMENSION_COLORS[i]}cc)`,
                  boxShadow: `0 0 8px ${DIMENSION_COLORS[i]}40`,
                }}
              />
            </div>
            <span
              style={{
                fontSize: 10,
                fontFamily: "monospace",
                fontWeight: 700,
                color: DIMENSION_COLORS[i],
                width: 24,
                textAlign: "right",
                opacity: barProgress > 0.5 ? 1 : 0,
              }}
            >
              {d.score}
            </span>
          </div>
        );
      })}
    </div>
  );
};
