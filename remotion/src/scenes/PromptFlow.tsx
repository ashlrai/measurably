import { AbsoluteFill, interpolate, useCurrentFrame, spring, useVideoConfig } from "remotion";
import { COLORS } from "../lib/colors";
import { FONT_SANS, FONT_MONO } from "../lib/fonts";
import { ToolSelector, ToolLogos } from "../components/ToolLogos";

const PROMPT =
  "Build a REST API in Express.js that validates email and password, stores with bcrypt hashing, and returns a JWT token. Use TypeScript with Zod validation. Handle duplicate emails with 409.";

export const PromptFlow: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Window slides in
  const windowScale = spring({ frame: frame - 5, fps, config: { damping: 12, stiffness: 200 } });
  const windowOpacity = interpolate(frame, [5, 20], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Typewriter
  const charCount = interpolate(frame, [35, 165], [0, PROMPT.length], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const displayedText = PROMPT.slice(0, Math.round(charCount));

  // "Analyzing" pulse at end
  const showAnalyzing = frame > 170;
  const analyzingOpacity = interpolate(frame, [170, 185], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Bottom tool strip
  const toolStripOpacity = interpolate(frame, [175, 190], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Exit
  const exitOpacity = interpolate(frame, [195, 210], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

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
          width: 700,
          height: 500,
          borderRadius: "50%",
          background: `radial-gradient(ellipse, ${COLORS.teal}08, transparent 70%)`,
          filter: "blur(80px)",
        }}
      />

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 20,
          transform: `scale(${windowScale})`,
          opacity: windowOpacity,
        }}
      >
        {/* Chat window */}
        <div
          style={{
            width: 680,
            borderRadius: 16,
            overflow: "hidden",
            background: COLORS.card,
            border: `1px solid ${COLORS.border}`,
            boxShadow: `0 24px 80px rgba(0,0,0,0.5), 0 0 0 1px ${COLORS.teal}10`,
          }}
        >
          {/* Title bar with tool selector */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "8px 14px",
              borderBottom: `1px solid ${COLORS.border}`,
            }}
          >
            <div style={{ display: "flex", gap: 6 }}>
              <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#f8717160" }} />
              <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#fbbf2460" }} />
              <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#34d39960" }} />
            </div>
            <div style={{ marginLeft: 8 }}>
              <ToolSelector startFrame={10} fps={fps} />
            </div>
          </div>

          {/* Prompt text */}
          <div style={{ padding: "28px 28px 24px" }}>
            <p
              style={{
                fontSize: 15,
                fontFamily: FONT_MONO,
                color: COLORS.foreground,
                lineHeight: 1.8,
                margin: 0,
                minHeight: 90,
              }}
            >
              {displayedText}
              {!showAnalyzing && (
                <span
                  style={{
                    display: "inline-block",
                    width: 2,
                    height: "1em",
                    background: COLORS.teal,
                    marginLeft: 2,
                    verticalAlign: "middle",
                    opacity: frame % 18 < 9 ? 1 : 0,
                  }}
                />
              )}
            </p>

            {showAnalyzing && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  marginTop: 20,
                  padding: "10px 14px",
                  borderRadius: 10,
                  background: `${COLORS.teal}08`,
                  border: `1px solid ${COLORS.teal}15`,
                  opacity: analyzingOpacity,
                }}
              >
                {/* Animated dots */}
                <div style={{ display: "flex", gap: 4 }}>
                  {[0, 1, 2].map((d) => (
                    <div
                      key={d}
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: "50%",
                        background: COLORS.teal,
                        opacity: (frame + d * 8) % 24 < 12 ? 1 : 0.3,
                      }}
                    />
                  ))}
                </div>
                <span style={{ fontSize: 12, fontFamily: FONT_MONO, color: COLORS.teal }}>
                  Scoring across 6 dimensions...
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Bottom: all 9 tools */}
        <div style={{ opacity: toolStripOpacity }}>
          <ToolLogos startFrame={175} fps={fps} compact />
        </div>
      </div>
    </AbsoluteFill>
  );
};
