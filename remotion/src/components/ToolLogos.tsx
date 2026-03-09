import { interpolate, useCurrentFrame, spring } from "remotion";
import { COLORS } from "../lib/colors";
import { FONT_MONO } from "../lib/fonts";

/* ─── All 9 AI tool SVG icons (ported from src/components/tool-icons.tsx) ─── */

function ChatGPTSvg({ size = 20, color = "#10b981" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      <path d="M16.27 8.42a4.24 4.24 0 00-.37-3.49 4.3 4.3 0 00-4.63-2.07A4.28 4.28 0 007.5 1.2a4.31 4.31 0 00-4.12 2.98 4.28 4.28 0 00-1.87 2.93A4.3 4.3 0 003.38 11a4.28 4.28 0 003.27 5.56 4.28 4.28 0 003.17 1.37c.27 0 .54-.03.8-.07A4.3 4.3 0 0014.37 15a4.28 4.28 0 001.9-6.58zM10.63 17a3.11 3.11 0 01-2-.72l.1-.06 3.32-1.92a.54.54 0 00.27-.47V9.2l1.4.81a.05.05 0 01.03.04v3.88A3.13 3.13 0 0110.63 17zM4.17 14.38a3.12 3.12 0 01-.37-2.1l.1.06 3.32 1.92c.17.1.37.1.54 0l4.05-2.34v1.62a.05.05 0 01-.02.05L8.43 15.5a3.13 3.13 0 01-4.26-1.13zM3.37 7.22A3.1 3.1 0 015 5.58v3.95c0 .19.1.37.27.47l4.05 2.34-1.4.81a.05.05 0 01-.05 0L4.5 11.24a3.13 3.13 0 01-1.13-4.02zM14.58 10l-4.05-2.34 1.4-.81a.05.05 0 01.05 0l3.37 1.94a3.13 3.13 0 01-.49 5.63V10.47a.54.54 0 00-.28-.47zm1.4-2.13l-.1-.06-3.32-1.92a.54.54 0 00-.54 0L7.97 8.23V6.61a.05.05 0 01.02-.05l3.37-1.94a3.13 3.13 0 014.62 3.25zM7.2 10.8l-1.4-.81a.05.05 0 01-.03-.04V6.07a3.13 3.13 0 015.13-2.4l-.1.06-3.32 1.92a.54.54 0 00-.27.47v4.68zm.76-1.64L10 7.84l2.03 1.17v2.34L10 12.53l-2.03-1.17V9.16z" fill={color} />
    </svg>
  );
}

function ClaudeSvg({ size = 20, color = "#f59e0b" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      <path d="M12.46 3H14.6L10.4 17H8.26l4.2-14z" fill={color} />
      <path d="M5.4 3h2.14l4.2 14H9.6L5.4 3z" fill={color} />
    </svg>
  );
}

function GeminiSvg({ size = 20, color = "#4285f4" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      <path d="M10 2c0 4.42-3.58 8-8 8 4.42 0 8 3.58 8 8 0-4.42 3.58-8 8-8-4.42 0-8-3.58-8-8z" fill={color} />
    </svg>
  );
}

function GrokSvg({ size = 20, color = "#1d9bf0" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      <path d="M3 3l5.6 7.53L3 17h1.27l4.9-5.66L13.2 17H17l-5.9-7.93L16.22 3H14.95l-4.53 5.23L6.8 3H3z" fill={color} />
    </svg>
  );
}

function DeepSeekSvg({ size = 20, color = "#0066ff" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      <path d="M3 12c1-3 3-5.5 7-5.5S16 9 17 12c0 0-1.5 3-7 3S3 12 3 12z" fill={color} opacity={0.9} />
      <circle cx="13" cy="10.5" r="1" fill="white" />
      <path d="M10 5.5c0-2 1.5-3.5 3-3.5-1 1-1 2 0 3" stroke={color} strokeWidth="1.2" strokeLinecap="round" fill="none" />
    </svg>
  );
}

function PerplexitySvg({ size = 20, color = "#20b2aa" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      <circle cx="9" cy="9" r="6" stroke={color} strokeWidth="1.8" fill="none" />
      <line x1="9" y1="3" x2="9" y2="15" stroke={color} strokeWidth="1" opacity={0.5} />
      <path d="M3.5 7.5h11M4 10.5h10" stroke={color} strokeWidth="1" opacity={0.5} />
      <ellipse cx="9" cy="9" rx="3" ry="6" stroke={color} strokeWidth="1" opacity={0.5} />
      <line x1="13.5" y1="13.5" x2="17" y2="17" stroke={color} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function CopilotSvg({ size = 20, color = "#0f766e" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      <path d="M10 3C6 3 3 6 3 8.5c0 1.5.8 2.8 2 3.5v2c0 .5.5 1 1 1h1.5c.5 0 1-.5 1-1v-1h3v1c0 .5.5 1 1 1H14c.5 0 1-.5 1-1v-2c1.2-.7 2-2 2-3.5C17 6 14 3 10 3z" fill={color} opacity={0.15} stroke={color} strokeWidth="1.3" />
      <ellipse cx="7.5" cy="9" rx="1.8" ry="1.5" fill={color} />
      <ellipse cx="12.5" cy="9" rx="1.8" ry="1.5" fill={color} />
      <circle cx="7.5" cy="9" r="0.6" fill="white" />
      <circle cx="12.5" cy="9" r="0.6" fill="white" />
    </svg>
  );
}

function CodexSvg({ size = 20, color = "#10b981" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      <rect x="2" y="3" width="16" height="14" rx="2" stroke={color} strokeWidth="1.5" fill="none" />
      <path d="M5 8l3 2.5L5 13" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <line x1="10" y1="13" x2="14" y2="13" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function CursorSvg({ size = 20, color = "#0d9488" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      <path d="M4 3l3 14 2.5-5.5L15 9 4 3z" fill={color} />
      <line x1="10.5" y1="11.5" x2="16" y2="17" stroke={color} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/* ─── Tool data with real SVG components ─── */

export const TOOLS = [
  { name: "ChatGPT", color: "#10b981", Icon: ChatGPTSvg },
  { name: "Claude", color: "#f59e0b", Icon: ClaudeSvg },
  { name: "Gemini", color: "#4285f4", Icon: GeminiSvg },
  { name: "Grok", color: "#1d9bf0", Icon: GrokSvg },
  { name: "DeepSeek", color: "#0066ff", Icon: DeepSeekSvg },
  { name: "Perplexity", color: "#20b2aa", Icon: PerplexitySvg },
  { name: "Copilot", color: "#0f766e", Icon: CopilotSvg },
  { name: "Codex", color: "#10b981", Icon: CodexSvg },
  { name: "Cursor", color: "#0d9488", Icon: CursorSvg },
] as const;

/* ─── Inline row: "Works with" + all 9 tool pills ─── */

export const ToolLogos: React.FC<{
  startFrame?: number;
  fps?: number;
  compact?: boolean;
}> = ({ startFrame = 0, fps = 30, compact = false }) => {
  const frame = useCurrentFrame();

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: compact ? 6 : 10,
        flexWrap: "wrap",
        justifyContent: "center",
      }}
    >
      {!compact && (
        <span
          style={{
            fontSize: 10,
            fontFamily: FONT_MONO,
            textTransform: "uppercase",
            letterSpacing: "0.2em",
            color: COLORS.muted,
            marginRight: 4,
          }}
        >
          Works with
        </span>
      )}
      {TOOLS.map((t, i) => {
        const delay = startFrame + i * 4;
        const scale = spring({
          frame: frame - delay,
          fps,
          config: { damping: 12, stiffness: 200 },
        });
        const opacity = interpolate(frame - delay, [0, 8], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });

        return (
          <div
            key={t.name}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 5,
              padding: compact ? "3px 8px" : "5px 10px",
              borderRadius: 8,
              background: COLORS.card,
              border: `1px solid ${COLORS.border}`,
              fontSize: compact ? 10 : 11,
              fontFamily: FONT_MONO,
              color: COLORS.muted,
              transform: `scale(${scale})`,
              opacity,
              whiteSpace: "nowrap",
            }}
          >
            <t.Icon size={compact ? 14 : 16} color={t.color} />
            {t.name}
          </div>
        );
      })}
    </div>
  );
};

/* ─── Orbiting ring of tool logos (used in Intro + CTA) ─── */

export const ToolOrbit: React.FC<{
  radius?: number;
  iconSize?: number;
  startFrame?: number;
  fps?: number;
  spin?: boolean;
}> = ({ radius = 180, iconSize = 28, startFrame = 0, fps = 30, spin = true }) => {
  const frame = useCurrentFrame();
  const n = TOOLS.length;

  // Slow rotation
  const rotationDeg = spin
    ? interpolate(frame, [0, 900], [0, 60], { extrapolateRight: "extend" })
    : 0;

  return (
    <div
      style={{
        position: "relative",
        width: radius * 2,
        height: radius * 2,
      }}
    >
      {/* Faint orbit ring */}
      <svg
        width={radius * 2}
        height={radius * 2}
        style={{ position: "absolute", top: 0, left: 0 }}
      >
        <circle
          cx={radius}
          cy={radius}
          r={radius - 2}
          fill="none"
          stroke={COLORS.border}
          strokeWidth="1"
          strokeDasharray="4 8"
          opacity={0.4}
        />
      </svg>

      {TOOLS.map((t, i) => {
        const delay = startFrame + i * 6;
        const enterScale = spring({
          frame: frame - delay,
          fps,
          config: { damping: 14, stiffness: 180 },
        });
        const enterOpacity = interpolate(frame - delay, [0, 12], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });

        const baseAngle = (360 / n) * i - 90;
        const angle = baseAngle + rotationDeg;
        const rad = (angle * Math.PI) / 180;
        const x = radius + Math.cos(rad) * (radius - 2) - iconSize / 2 - 10;
        const y = radius + Math.sin(rad) * (radius - 2) - iconSize / 2 - 10;

        return (
          <div
            key={t.name}
            style={{
              position: "absolute",
              left: x,
              top: y,
              width: iconSize + 20,
              height: iconSize + 20,
              borderRadius: 12,
              background: COLORS.card,
              border: `1px solid ${COLORS.border}`,
              boxShadow: `0 4px 20px rgba(0,0,0,0.3), 0 0 0 1px ${t.color}15`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transform: `scale(${enterScale})`,
              opacity: enterOpacity,
            }}
          >
            <t.Icon size={iconSize} color={t.color} />
          </div>
        );
      })}
    </div>
  );
};

/* ─── Active tool selector bar (used in PromptFlow) ─── */

export const ToolSelector: React.FC<{
  activeIndex?: number;
  startFrame?: number;
  fps?: number;
}> = ({ activeIndex = 0, startFrame = 0, fps = 30 }) => {
  const frame = useCurrentFrame();

  // Cycle through tools
  const cycleFrame = frame - startFrame;
  const currentActive =
    cycleFrame < 20
      ? 0
      : cycleFrame < 35
        ? 1
        : cycleFrame < 50
          ? 2
          : cycleFrame < 60
            ? 3
            : cycleFrame < 70
              ? 4
              : cycleFrame < 80
                ? 5
                : cycleFrame < 90
                  ? 6
                  : cycleFrame < 100
                    ? 7
                    : 0; // settle on ChatGPT

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 4,
        padding: "6px 8px",
        borderRadius: 10,
        background: `${COLORS.card}`,
        border: `1px solid ${COLORS.border}`,
      }}
    >
      {TOOLS.slice(0, 8).map((t, i) => {
        const isActive = i === currentActive;
        const enterOpacity = interpolate(frame - startFrame - i * 3, [0, 6], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });

        return (
          <div
            key={t.name}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              padding: isActive ? "4px 10px" : "4px 6px",
              borderRadius: 8,
              background: isActive ? `${t.color}18` : "transparent",
              border: isActive ? `1px solid ${t.color}30` : "1px solid transparent",
              transition: "all 0.15s",
              opacity: enterOpacity,
            }}
          >
            <t.Icon size={14} color={isActive ? t.color : COLORS.muted} />
            {isActive && (
              <span
                style={{
                  fontSize: 10,
                  fontFamily: FONT_MONO,
                  color: t.color,
                  fontWeight: 600,
                }}
              >
                {t.name}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
};
