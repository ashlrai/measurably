import { AbsoluteFill, interpolate, useCurrentFrame, spring, useVideoConfig } from "remotion";
import { COLORS } from "../lib/colors";
import { FONT_SANS, FONT_MONO } from "../lib/fonts";
import { Sparkline } from "../components/Sparkline";
import { TOOLS } from "../components/ToolLogos";

const TREND_POINTS = [45, 48, 52, 55, 51, 58, 62, 65, 68, 72, 70, 75, 78];

const ACHIEVEMENTS = [
  { label: "First Score", emoji: "🎯" },
  { label: "7-Day Streak", emoji: "🔥" },
  { label: "AES 70+", emoji: "⭐" },
  { label: "100 Prompts", emoji: "💯" },
];

// Per-tool AES scores for the breakdown
const TOOL_SCORES = [
  { toolIdx: 0, score: 82, sessions: 34 },  // ChatGPT
  { toolIdx: 1, score: 76, sessions: 28 },  // Claude
  { toolIdx: 2, score: 71, sessions: 19 },  // Gemini
  { toolIdx: 6, score: 68, sessions: 22 },  // Copilot
  { toolIdx: 4, score: 74, sessions: 12 },  // DeepSeek
  { toolIdx: 7, score: 65, sessions: 8 },   // Codex
];

export const DashboardGrowth: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const cardScale = spring({ frame: frame - 5, fps, config: { damping: 12, stiffness: 200 } });
  const cardOpacity = interpolate(frame, [5, 20], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Counters
  const promptCount = Math.round(
    interpolate(frame, [70, 120], [0, 127], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    })
  );
  const streakCount = Math.round(
    interpolate(frame, [75, 120], [0, 3], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    })
  );
  const toolCount = Math.round(
    interpolate(frame, [80, 120], [0, 6], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    })
  );

  // Achievements
  const achievementsOpacity = interpolate(frame, [90, 110], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Tool breakdown
  const toolBreakdownOpacity = interpolate(frame, [120, 140], [0, 1], {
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
          width: 600,
          height: 400,
          borderRadius: "50%",
          background: `radial-gradient(ellipse, ${COLORS.emerald}08, transparent 70%)`,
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
          {/* Gradient top border */}
          <div
            style={{
              height: 2,
              background: `linear-gradient(90deg, transparent 5%, ${COLORS.teal}, ${COLORS.emerald}, transparent 95%)`,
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
              measurably.dev/dashboard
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
              <span style={{ fontSize: 9, fontFamily: FONT_MONO, color: COLORS.emerald }}>LIVE</span>
            </div>
          </div>

          <div style={{ padding: "24px 32px" }}>
            {/* Row 1: Sparkline + Stats */}
            <div style={{ display: "flex", gap: 36, marginBottom: 24 }}>
              {/* Sparkline */}
              <div style={{ flex: 1 }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: 12, marginBottom: 12 }}>
                  <span
                    style={{
                      fontSize: 10,
                      fontFamily: FONT_MONO,
                      textTransform: "uppercase",
                      letterSpacing: "0.2em",
                      color: COLORS.muted,
                    }}
                  >
                    AES Trend
                  </span>
                  <span style={{ fontSize: 22, fontWeight: 700, color: COLORS.foreground }}>45 → 78</span>
                  <span style={{ fontSize: 11, fontFamily: FONT_MONO, color: COLORS.emerald }}>+73%</span>
                </div>
                <Sparkline points={TREND_POINTS} width={400} startFrame={15} duration={50} />
              </div>

              {/* Stats column */}
              <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 120 }}>
                <div>
                  <div style={{ fontSize: 28, fontWeight: 800, fontFamily: FONT_MONO, color: COLORS.teal }}>
                    {promptCount}
                  </div>
                  <div style={{ fontSize: 9, fontFamily: FONT_MONO, textTransform: "uppercase", letterSpacing: "0.2em", color: COLORS.muted, marginTop: 2 }}>
                    Prompts
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 28, fontWeight: 800, fontFamily: FONT_MONO, color: COLORS.cyan }}>
                    {streakCount}
                  </div>
                  <div style={{ fontSize: 9, fontFamily: FONT_MONO, textTransform: "uppercase", letterSpacing: "0.2em", color: COLORS.muted, marginTop: 2 }}>
                    Week Streak
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 28, fontWeight: 800, fontFamily: FONT_MONO, color: COLORS.emerald }}>
                    {toolCount}
                  </div>
                  <div style={{ fontSize: 9, fontFamily: FONT_MONO, textTransform: "uppercase", letterSpacing: "0.2em", color: COLORS.muted, marginTop: 2 }}>
                    AI Tools
                  </div>
                </div>
              </div>
            </div>

            {/* Row 2: Achievements */}
            <div style={{ display: "flex", gap: 8, marginBottom: 20, opacity: achievementsOpacity }}>
              {ACHIEVEMENTS.map((a, i) => {
                const scale = spring({
                  frame: frame - 90 - i * 6,
                  fps,
                  config: { damping: 10, stiffness: 200 },
                });
                return (
                  <div
                    key={a.label}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "6px 12px",
                      borderRadius: 10,
                      fontSize: 11,
                      fontFamily: FONT_MONO,
                      background: `${COLORS.amber}08`,
                      border: `1px solid ${COLORS.amber}15`,
                      color: COLORS.muted,
                      transform: `scale(${scale})`,
                    }}
                  >
                    <span style={{ fontSize: 14 }}>{a.emoji}</span> {a.label}
                  </div>
                );
              })}
            </div>

            {/* Row 3: Per-tool breakdown with real logos */}
            <div style={{ opacity: toolBreakdownOpacity }}>
              <div
                style={{
                  fontSize: 10,
                  fontFamily: FONT_MONO,
                  textTransform: "uppercase",
                  letterSpacing: "0.2em",
                  color: COLORS.muted,
                  marginBottom: 10,
                }}
              >
                Score by Tool
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {TOOL_SCORES.map((ts, i) => {
                  const tool = TOOLS[ts.toolIdx];
                  const barProgress = interpolate(frame - 125 - i * 4, [0, 20], [0, 1], {
                    extrapolateLeft: "clamp",
                    extrapolateRight: "clamp",
                  });
                  return (
                    <div
                      key={tool.name}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        padding: "6px 10px",
                        borderRadius: 10,
                        background: `${tool.color}08`,
                        border: `1px solid ${tool.color}15`,
                        minWidth: 110,
                      }}
                    >
                      <tool.Icon size={14} color={tool.color} />
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 9, fontFamily: FONT_MONO, color: COLORS.muted, marginBottom: 3 }}>
                          {tool.name}
                        </div>
                        <div style={{ height: 3, borderRadius: 2, background: COLORS.border, overflow: "hidden" }}>
                          <div
                            style={{
                              height: "100%",
                              width: `${barProgress * ts.score}%`,
                              borderRadius: 2,
                              background: tool.color,
                            }}
                          />
                        </div>
                      </div>
                      <span
                        style={{
                          fontSize: 11,
                          fontFamily: FONT_MONO,
                          fontWeight: 700,
                          color: tool.color,
                          opacity: barProgress > 0.5 ? 1 : 0,
                        }}
                      >
                        {ts.score}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
