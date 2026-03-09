import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS } from "../lib/colors";
import { FONT_SANS } from "../lib/fonts";
import { ToolOrbit } from "../components/ToolLogos";

export const Intro: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Logo path draw
  const logoOpacity = interpolate(frame, [10, 25], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const logoPathOffset = interpolate(frame, [10, 50], [80, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Brand text typewriter
  const brandText = "Measurably";
  const charCount = interpolate(frame, [30, 65], [0, brandText.length], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Tagline
  const taglineOpacity = interpolate(frame, [70, 90], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const taglineY = interpolate(frame, [70, 90], [12, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Exit fade
  const exitOpacity = interpolate(frame, [135, 150], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Background glow pulse
  const glowScale = interpolate(frame, [0, 75, 150], [0.8, 1.1, 1], {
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
      {/* Deep background glows */}
      <div
        style={{
          position: "absolute",
          width: 800,
          height: 800,
          borderRadius: "50%",
          background: `radial-gradient(circle, ${COLORS.teal}12, ${COLORS.cyan}06, transparent 70%)`,
          filter: "blur(100px)",
          transform: `scale(${glowScale})`,
        }}
      />
      <div
        style={{
          position: "absolute",
          top: "20%",
          right: "15%",
          width: 400,
          height: 400,
          borderRadius: "50%",
          background: `radial-gradient(circle, ${COLORS.emerald}08, transparent 70%)`,
          filter: "blur(80px)",
        }}
      />

      {/* Orbiting tool logos behind center content */}
      <div style={{ position: "absolute" }}>
        <ToolOrbit radius={260} iconSize={22} startFrame={15} fps={fps} spin={true} />
      </div>

      {/* Center content */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 16,
          position: "relative",
          zIndex: 10,
        }}
      >
        {/* Logo mark */}
        <div
          style={{
            opacity: logoOpacity,
            padding: 20,
            borderRadius: 24,
            background: `radial-gradient(circle, ${COLORS.bg} 60%, transparent)`,
          }}
        >
          <svg width="72" height="72" viewBox="0 0 32 32" fill="none">
            <rect width="32" height="32" rx="8" fill="url(#introLogoGrad)" />
            <path
              d="M8 22V14l4-4 4 6 4-8 4 6v8"
              stroke="white"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray="80"
              strokeDashoffset={logoPathOffset}
            />
            <defs>
              <linearGradient id="introLogoGrad" x1="0" y1="0" x2="32" y2="32">
                <stop stopColor={COLORS.teal} />
                <stop offset="1" stopColor={COLORS.cyan} />
              </linearGradient>
            </defs>
          </svg>
        </div>

        {/* Brand name with gradient */}
        <h1
          style={{
            fontSize: 64,
            fontWeight: 800,
            letterSpacing: "-0.03em",
            background: `linear-gradient(135deg, ${COLORS.teal}, ${COLORS.cyan}, ${COLORS.emerald})`,
            backgroundClip: "text",
            WebkitBackgroundClip: "text",
            WebkitTextFillColor: "transparent",
            margin: 0,
            fontFamily: FONT_SANS,
          }}
        >
          {brandText.slice(0, Math.round(charCount))}
          {Math.round(charCount) < brandText.length && (
            <span
              style={{
                display: "inline-block",
                width: 3,
                height: "0.75em",
                background: COLORS.teal,
                marginLeft: 2,
                verticalAlign: "middle",
                opacity: frame % 18 < 9 ? 1 : 0,
              }}
            />
          )}
        </h1>

        {/* Tagline */}
        <p
          style={{
            fontSize: 22,
            color: COLORS.muted,
            opacity: taglineOpacity,
            transform: `translateY(${taglineY}px)`,
            margin: 0,
            fontFamily: FONT_SANS,
            letterSpacing: "0.01em",
          }}
        >
          Stop guessing. Start measuring.
        </p>
      </div>
    </AbsoluteFill>
  );
};
