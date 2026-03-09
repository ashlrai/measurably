import { interpolate, useCurrentFrame, spring } from "remotion";
import { COLORS } from "../lib/colors";
import { FONT_MONO } from "../lib/fonts";

/* ─── All 9 AI tool SVG icons (ported from src/components/tool-icons.tsx) ─── */

function ChatGPTSvg({ size = 20, color = "#10b981" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
      <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
    </svg>
  );
}

function ClaudeSvg({ size = 20, color = "#f59e0b" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
      <path d="M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z" />
    </svg>
  );
}

function GeminiSvg({ size = 20, color = "#4285f4" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
      <path d="M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81" />
    </svg>
  );
}

function GrokSvg({ size = 20, color = "#1d9bf0" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={color} fillRule="evenodd">
      <path d="M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815" />
    </svg>
  );
}

function DeepSeekSvg({ size = 20, color = "#0066ff" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
      <path d="M23.75 4.927c-.245-.12-.34.108-.482.224c-.049.038-.09.087-.131.13c-.357.384-.773.634-1.315.604c-.796-.044-1.474.207-2.074.818c-.127-.754-.551-1.203-1.195-1.492c-.338-.15-.68-.3-.915-.626c-.165-.231-.21-.49-.293-.744c-.052-.153-.105-.31-.28-.337c-.192-.03-.266.13-.341.265c-.3.55-.416 1.158-.406 1.772c.027 1.382.608 2.482 1.762 3.266c.132.09.166.18.124.311c-.079.27-.172.531-.255.8c-.052.173-.13.211-.314.135A5.526 5.526 0 0115.97 8.92c-.82-.797-1.563-1.677-2.489-2.366a11.365 11.365 0 00-.66-.454c-.944-.922.125-1.679.372-1.768c.259-.093.09-.416-.747-.412c-.835.004-1.6.285-2.574.659a3.055 3.055 0 01-.465.137 9.597 9.597 0 00-2.883-.102c-1.885.21-3.39 1.102-4.497 2.623C.082 8.606-.231 10.684.152 12.85c.403 2.284 1.569 4.175 3.36 5.653 1.858 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.133-.284 4.994-1.86.47.234.962.327 1.78.397.63.059 1.236-.03 1.705-.128.735-.156.684-.837.419-.961-2.155-1.004-1.682-.595-2.113-.926 1.096-1.296 2.746-2.642 3.392-7.003.05-.347.007-.565 0-.845-.004-.17.035-.237.23-.256a4.173 4.173 0 001.545-.475c1.396-.763 1.96-2.015 2.093-3.517.02-.23-.004-.467-.247-.588zM11.581 18c-2.089-1.642-3.102-2.183-3.52-2.16-.392.024-.321.471-.235.763.09.288.207.486.371.739.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.167-1.361-.802-2.5-1.86-3.301-3.307-.774-1.393-1.224-2.887-1.298-4.482-.02-.386.093-.522.477-.592a4.696 4.696 0 011.529-.039c2.132.312 3.946 1.265 5.468 2.774.868.86 1.525 1.887 2.202 2.891.72 1.066 1.494 2.082 2.48 2.914.348.292.625.514.891.677-.802.09-2.14.11-3.054-.614zm1-6.44a.306.306 0 01.415-.287.302.302 0 01.2.288.306.306 0 01-.31.307.303.303 0 01-.304-.308zm3.11 1.596c-.2.081-.399.151-.59.16a1.245 1.245 0 01-.798-.254c-.274-.23-.47-.358-.552-.758a1.73 1.73 0 01.016-.588c.07-.327-.008-.537-.239-.727-.187-.156-.426-.199-.688-.199a.559.559 0 01-.254-.078c-.11-.054-.2-.19-.114-.358.028-.054.16-.186.192-.21.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.391.451.462.576.685.914.176.265.336.537.445.848.067.195-.019.354-.25.452z" />
    </svg>
  );
}

function PerplexitySvg({ size = 20, color = "#20b2aa" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
      <path d="M22.3977 7.0896h-2.3106V.0676l-7.5094 6.3542V.1577h-1.1554v6.1966L4.4904 0v7.0896H1.6023v10.3976h2.8882V24l6.932-6.3591v6.2005h1.1554v-6.0469l6.9318 6.1807v-6.4879h2.8882V7.0896zm-3.4657-4.531v4.531h-5.355l5.355-4.531zm-13.2862.0676 4.8691 4.4634H5.6458V2.6262zM2.7576 16.332V8.245h7.8476l-6.1149 6.1147v1.9723H2.7576zm2.8882 5.0404v-3.8852h.0001v-2.6488l5.7763-5.7764v7.0111l-5.7764 5.2993zm12.7086.0248-5.7766-5.1509V9.0618l5.7766 5.7766v6.5588zm2.8882-5.0652h-1.733v-1.9723L13.3948 8.245h7.8478v8.087z" />
    </svg>
  );
}

function CopilotSvg({ size = 20, color = "#0f766e" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
      <path d="M23.922 16.997C23.061 18.492 18.063 22.02 12 22.02 5.937 22.02.939 18.492.078 16.997A.641.641 0 0 1 0 16.741v-2.869a.883.883 0 0 1 .053-.22c.372-.935 1.347-2.292 2.605-2.656.167-.429.414-1.055.644-1.517a10.098 10.098 0 0 1-.052-1.086c0-1.331.282-2.499 1.132-3.368.397-.406.89-.717 1.474-.952C7.255 2.937 9.248 1.98 11.978 1.98c2.731 0 4.767.957 6.166 2.093.584.235 1.077.546 1.474.952.85.869 1.132 2.037 1.132 3.368 0 .368-.014.733-.052 1.086.23.462.477 1.088.644 1.517 1.258.364 2.233 1.721 2.605 2.656a.841.841 0 0 1 .053.22v2.869a.641.641 0 0 1-.078.256Zm-11.75-5.992h-.344a4.359 4.359 0 0 1-.355.508c-.77.947-1.918 1.492-3.508 1.492-1.725 0-2.989-.359-3.782-1.259a2.137 2.137 0 0 1-.085-.104L4 11.746v6.585c1.435.779 4.514 2.179 8 2.179 3.486 0 6.565-1.4 8-2.179v-6.585l-.098-.104s-.033.045-.085.104c-.793.9-2.057 1.259-3.782 1.259-1.59 0-2.738-.545-3.508-1.492a4.359 4.359 0 0 1-.355-.508Zm2.328 3.25c.549 0 1 .451 1 1v2c0 .549-.451 1-1 1-.549 0-1-.451-1-1v-2c0-.549.451-1 1-1Zm-5 0c.549 0 1 .451 1 1v2c0 .549-.451 1-1 1-.549 0-1-.451-1-1v-2c0-.549.451-1 1-1Zm3.313-6.185c.136 1.057.403 1.913.878 2.497.442.544 1.134.938 2.344.938 1.573 0 2.292-.337 2.657-.751.384-.435.558-1.15.558-2.361 0-1.14-.243-1.847-.705-2.319-.477-.488-1.319-.862-2.824-1.025-1.487-.161-2.192.138-2.533.529-.269.307-.437.808-.438 1.578v.021c0 .265.021.562.063.893Zm-1.626 0c.042-.331.063-.628.063-.894v-.02c-.001-.77-.169-1.271-.438-1.578-.341-.391-1.046-.69-2.533-.529-1.505.163-2.347.537-2.824 1.025-.462.472-.705 1.179-.705 2.319 0 1.211.175 1.926.558 2.361.365.414 1.084.751 2.657.751 1.21 0 1.902-.394 2.344-.938.475-.584.742-1.44.878-2.497Z" />
    </svg>
  );
}

function CodexSvg({ size = 20, color = "#10b981" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <rect x="2" y="3" width="20" height="18" rx="3" stroke={color} strokeWidth="1.8" fill="none" />
      <path d="M6 9l4 3-4 3" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <line x1="12" y1="15" x2="17" y2="15" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function CursorSvg({ size = 20, color = "#0d9488" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
      <path d="M11.503.131 1.891 5.678a.84.84 0 0 0-.42.726v11.188c0 .3.162.575.42.724l9.609 5.55a1 1 0 0 0 .998 0l9.61-5.55a.84.84 0 0 0 .42-.724V6.404a.84.84 0 0 0-.42-.726L12.497.131a1.01 1.01 0 0 0-.996 0M2.657 6.338h18.55c.263 0 .43.287.297.515L12.23 22.918c-.062.107-.229.064-.229-.06V12.335a.59.59 0 0 0-.295-.51l-9.11-5.257c-.109-.063-.064-.23.061-.23" />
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
