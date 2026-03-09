import { AbsoluteFill, interpolate, useCurrentFrame, spring, useVideoConfig } from "remotion";
import { COLORS } from "../lib/colors";
import { FONT_SANS, FONT_MONO } from "../lib/fonts";
import { TOOLS } from "../components/ToolLogos";

export const CTA: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Fade in from previous scene's exit
  const enterOpacity = interpolate(frame, [0, 15], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Tool logos converge from edges to center orbit
  const convergeProgress = interpolate(frame, [5, 35], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Tagline typewriter
  const tagline = "Get measurably better at AI.";
  const charCount = interpolate(frame, [25, 65], [0, tagline.length], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // URL reveal
  const urlOpacity = interpolate(frame, [60, 75], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const urlScale = spring({ frame: frame - 60, fps, config: { damping: 12, stiffness: 200 } });

  // Free badge
  const badgeOpacity = interpolate(frame, [75, 90], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const badgeScale = spring({ frame: frame - 75, fps, config: { damping: 12, stiffness: 200 } });

  // Logo hold pulse — gentle breathe from frame 80 to end
  const logoGlowIntensity = interpolate(frame, [60, 85, 120, 150], [0, 0.8, 0.5, 0.7], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Background glows animate in and hold
  const bgGlow = interpolate(frame, [0, 40], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Slow rotation for orbiting tools — continues the whole scene
  const orbitRotation = interpolate(frame, [0, 150], [0, 40], { extrapolateRight: "clamp" });

  const orbitRadius = 220;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: COLORS.bg,
        justifyContent: "center",
        alignItems: "center",
        fontFamily: FONT_SANS,
        opacity: enterOpacity,
      }}
    >
      {/* Multi-layered background glows */}
      <div
        style={{
          position: "absolute",
          width: 900,
          height: 900,
          borderRadius: "50%",
          background: `radial-gradient(circle, ${COLORS.teal}${Math.round(bgGlow * 14).toString(16).padStart(2, "0")}, transparent 60%)`,
          filter: "blur(120px)",
        }}
      />
      <div
        style={{
          position: "absolute",
          width: 600,
          height: 600,
          borderRadius: "50%",
          background: `radial-gradient(circle, ${COLORS.cyan}${Math.round(bgGlow * 10).toString(16).padStart(2, "0")}, transparent 60%)`,
          filter: "blur(80px)",
          transform: "translate(100px, -50px)",
        }}
      />
      <div
        style={{
          position: "absolute",
          width: 400,
          height: 400,
          borderRadius: "50%",
          background: `radial-gradient(circle, ${COLORS.emerald}${Math.round(bgGlow * 8).toString(16).padStart(2, "0")}, transparent 60%)`,
          filter: "blur(60px)",
          transform: "translate(-120px, 80px)",
        }}
      />

      {/* Orbiting tool icons */}
      <div style={{ position: "absolute" }}>
        {/* Faint orbit ring */}
        <svg
          width={orbitRadius * 2}
          height={orbitRadius * 2}
          style={{
            position: "absolute",
            top: -orbitRadius,
            left: -orbitRadius,
          }}
        >
          <circle
            cx={orbitRadius}
            cy={orbitRadius}
            r={orbitRadius - 4}
            fill="none"
            stroke={COLORS.border}
            strokeWidth="1"
            strokeDasharray="3 9"
            opacity={convergeProgress * 0.3}
          />
        </svg>

        {TOOLS.map((t, i) => {
          const n = TOOLS.length;
          const baseAngle = (360 / n) * i - 90;
          const angle = baseAngle + orbitRotation;
          const rad = (angle * Math.PI) / 180;

          // Start scattered, converge to orbit
          const startX = (i % 2 === 0 ? -1 : 1) * (400 + i * 80);
          const startY = (i % 3 === 0 ? -1 : 1) * (300 + i * 60);
          const endX = Math.cos(rad) * (orbitRadius - 4);
          const endY = Math.sin(rad) * (orbitRadius - 4);

          const x = interpolate(convergeProgress, [0, 1], [startX, endX], {
            extrapolateRight: "clamp",
          });
          const y = interpolate(convergeProgress, [0, 1], [startY, endY], {
            extrapolateRight: "clamp",
          });

          const iconOpacity = interpolate(frame - i * 2, [0, 12], [0, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          });

          const iconSize = 24;
          const pillWidth = iconSize + 20;

          return (
            <div
              key={t.name}
              style={{
                position: "absolute",
                left: x - pillWidth / 2,
                top: y - pillWidth / 2,
                width: pillWidth,
                height: pillWidth,
                borderRadius: 12,
                background: COLORS.card,
                border: `1px solid ${COLORS.border}`,
                boxShadow: `0 4px 24px rgba(0,0,0,0.4), 0 0 20px ${t.color}${Math.round(logoGlowIntensity * 25).toString(16).padStart(2, "0")}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                opacity: iconOpacity,
              }}
            >
              <t.Icon size={iconSize} color={t.color} />
            </div>
          );
        })}
      </div>

      {/* Center content */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 20,
          position: "relative",
          zIndex: 10,
        }}
      >
        {/* Logo with glow */}
        <div
          style={{
            padding: 16,
            borderRadius: 24,
            background: `radial-gradient(circle, ${COLORS.bg}, ${COLORS.bg}ee 80%, transparent)`,
          }}
        >
          <div style={{ position: "relative" }}>
            {/* Glow ring behind logo */}
            <div
              style={{
                position: "absolute",
                inset: -12,
                borderRadius: 20,
                background: `radial-gradient(circle, ${COLORS.teal}${Math.round(logoGlowIntensity * 30).toString(16).padStart(2, "0")}, transparent 70%)`,
                filter: "blur(8px)",
              }}
            />
            <svg width="56" height="56" viewBox="0 0 32 32" fill="none" style={{ position: "relative" }}>
              <rect width="32" height="32" rx="8" fill="url(#ctaFinalGrad)" />
              <path
                d="M8 22V14l4-4 4 6 4-8 4 6v8"
                stroke="white"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <defs>
                <linearGradient id="ctaFinalGrad" x1="0" y1="0" x2="32" y2="32">
                  <stop stopColor={COLORS.teal} />
                  <stop offset="0.5" stopColor={COLORS.cyan} />
                  <stop offset="1" stopColor={COLORS.emerald} />
                </linearGradient>
              </defs>
            </svg>
          </div>
        </div>

        {/* Tagline typewriter */}
        <h1
          style={{
            fontSize: 44,
            fontWeight: 800,
            color: COLORS.foreground,
            margin: 0,
            fontFamily: FONT_SANS,
            letterSpacing: "-0.02em",
            textAlign: "center",
          }}
        >
          {tagline.slice(0, Math.round(charCount))}
          {Math.round(charCount) < tagline.length && (
            <span
              style={{
                display: "inline-block",
                width: 3,
                height: "0.7em",
                background: COLORS.teal,
                marginLeft: 2,
                verticalAlign: "middle",
                opacity: frame % 18 < 9 ? 1 : 0,
              }}
            />
          )}
        </h1>

        {/* URL with gradient */}
        <div
          style={{
            opacity: urlOpacity,
            transform: `scale(${urlScale})`,
          }}
        >
          <p
            style={{
              fontSize: 28,
              fontWeight: 700,
              background: `linear-gradient(135deg, ${COLORS.teal}, ${COLORS.cyan}, ${COLORS.emerald})`,
              backgroundClip: "text",
              WebkitBackgroundClip: "text",
              WebkitTextFillColor: "transparent",
              margin: 0,
              fontFamily: FONT_SANS,
              letterSpacing: "-0.01em",
            }}
          >
            measurably.dev
          </p>
        </div>

        {/* CTA badge */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "10px 24px",
            borderRadius: 999,
            background: `linear-gradient(135deg, ${COLORS.teal}20, ${COLORS.cyan}15)`,
            border: `1px solid ${COLORS.teal}35`,
            fontSize: 15,
            fontFamily: FONT_MONO,
            color: COLORS.teal,
            opacity: badgeOpacity,
            transform: `scale(${badgeScale})`,
            boxShadow: `0 0 40px ${COLORS.teal}15`,
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
          </svg>
          Free to start
        </div>
      </div>
    </AbsoluteFill>
  );
};
