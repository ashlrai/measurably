/* AI Tool Brand Icons — simplified 20×20 SVG marks */

export function ChatGPTIcon({ color = "#10b981", size = 20 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      <path
        d="M10 2C5.58 2 2 5.58 2 10s3.58 8 8 8 8-3.58 8-8-3.58-8-8-8zm0 2.4c.88 0 1.6.72 1.6 1.6S10.88 7.6 10 7.6 8.4 6.88 8.4 6s.72-1.6 1.6-1.6zM6.4 9.2h7.2c.44 0 .8.36.8.8s-.36.8-.8.8H6.4c-.44 0-.8-.36-.8-.8s.36-.8.8-.8zm1.2 3.2h4.8c.44 0 .8.36.8.8s-.36.8-.8.8H7.6c-.44 0-.8-.36-.8-.8s.36-.8.8-.8z"
        fill={color}
        opacity={0.9}
      />
      <path
        d="M10 3a7 7 0 100 14 7 7 0 000-14zm3.5 4.5l-2 3.5H8.5l-2-3.5L8.5 4h3l2 3.5z"
        fill={color}
        fillRule="evenodd"
        clipRule="evenodd"
        opacity={0}
      />
      {/* OpenAI spiral mark */}
      <path
        d="M16.27 8.42a4.24 4.24 0 00-.37-3.49 4.3 4.3 0 00-4.63-2.07A4.28 4.28 0 007.5 1.2a4.31 4.31 0 00-4.12 2.98 4.28 4.28 0 00-1.87 2.93A4.3 4.3 0 003.38 11a4.28 4.28 0 003.27 5.56 4.28 4.28 0 003.17 1.37c.27 0 .54-.03.8-.07A4.3 4.3 0 0014.37 15a4.28 4.28 0 001.9-6.58zM10.63 17a3.11 3.11 0 01-2-.72l.1-.06 3.32-1.92a.54.54 0 00.27-.47V9.2l1.4.81a.05.05 0 01.03.04v3.88A3.13 3.13 0 0110.63 17zM4.17 14.38a3.12 3.12 0 01-.37-2.1l.1.06 3.32 1.92c.17.1.37.1.54 0l4.05-2.34v1.62a.05.05 0 01-.02.05L8.43 15.5a3.13 3.13 0 01-4.26-1.13zM3.37 7.22A3.1 3.1 0 015 5.58v3.95c0 .19.1.37.27.47l4.05 2.34-1.4.81a.05.05 0 01-.05 0L4.5 11.24a3.13 3.13 0 01-1.13-4.02zM14.58 10l-4.05-2.34 1.4-.81a.05.05 0 01.05 0l3.37 1.94a3.13 3.13 0 01-.49 5.63V10.47a.54.54 0 00-.28-.47zm1.4-2.13l-.1-.06-3.32-1.92a.54.54 0 00-.54 0L7.97 8.23V6.61a.05.05 0 01.02-.05l3.37-1.94a3.13 3.13 0 014.62 3.25zM7.2 10.8l-1.4-.81a.05.05 0 01-.03-.04V6.07a3.13 3.13 0 015.13-2.4l-.1.06-3.32 1.92a.54.54 0 00-.27.47v4.68zm.76-1.64L10 7.84l2.03 1.17v2.34L10 12.53l-2.03-1.17V9.16z"
        fill={color}
      />
    </svg>
  );
}

export function ClaudeIcon({ color = "#f59e0b", size = 20 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      {/* Anthropic starburst mark */}
      <path d="M12.46 3H14.6L10.4 17H8.26l4.2-14z" fill={color} />
      <path d="M5.4 3h2.14l4.2 14H9.6L5.4 3z" fill={color} />
    </svg>
  );
}

export function GeminiIcon({ color = "#4285f4", size = 20 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      {/* Google Gemini dual-star */}
      <path
        d="M10 2c0 4.42-3.58 8-8 8 4.42 0 8 3.58 8 8 0-4.42 3.58-8 8-8-4.42 0-8-3.58-8-8z"
        fill={color}
      />
    </svg>
  );
}

export function GrokIcon({ color = "#1d9bf0", size = 20 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      {/* X mark */}
      <path d="M3 3l5.6 7.53L3 17h1.27l4.9-5.66L13.2 17H17l-5.9-7.93L16.22 3H14.95l-4.53 5.23L6.8 3H3z" fill={color} />
    </svg>
  );
}

export function DeepSeekIcon({ color = "#0066ff", size = 20 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      {/* Whale/wave mark */}
      <path
        d="M3 12c1-3 3-5.5 7-5.5S16 9 17 12c0 0-1.5 3-7 3S3 12 3 12z"
        fill={color}
        opacity={0.9}
      />
      <circle cx="13" cy="10.5" r="1" fill="white" />
      <path d="M10 5.5c0-2 1.5-3.5 3-3.5-1 1-1 2 0 3" stroke={color} strokeWidth="1.2" strokeLinecap="round" fill="none" />
    </svg>
  );
}

export function PerplexityIcon({ color = "#20b2aa", size = 20 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      {/* Globe search mark */}
      <circle cx="9" cy="9" r="6" stroke={color} strokeWidth="1.8" fill="none" />
      <line x1="9" y1="3" x2="9" y2="15" stroke={color} strokeWidth="1" opacity={0.5} />
      <path d="M3.5 7.5h11M4 10.5h10" stroke={color} strokeWidth="1" opacity={0.5} />
      <ellipse cx="9" cy="9" rx="3" ry="6" stroke={color} strokeWidth="1" opacity={0.5} />
      <line x1="13.5" y1="13.5" x2="17" y2="17" stroke={color} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function CopilotIcon({ color = "#0f766e", size = 20 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      {/* GitHub Copilot goggles mark */}
      <path
        d="M10 3C6 3 3 6 3 8.5c0 1.5.8 2.8 2 3.5v2c0 .5.5 1 1 1h1.5c.5 0 1-.5 1-1v-1h3v1c0 .5.5 1 1 1H14c.5 0 1-.5 1-1v-2c1.2-.7 2-2 2-3.5C17 6 14 3 10 3z"
        fill={color}
        opacity={0.15}
        stroke={color}
        strokeWidth="1.3"
      />
      <ellipse cx="7.5" cy="9" rx="1.8" ry="1.5" fill={color} />
      <ellipse cx="12.5" cy="9" rx="1.8" ry="1.5" fill={color} />
      <circle cx="7.5" cy="9" r="0.6" fill="white" />
      <circle cx="12.5" cy="9" r="0.6" fill="white" />
    </svg>
  );
}

export function MSCopilotIcon({ color = "#0078d4", size = 20 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      {/* Microsoft four-square */}
      <rect x="3" y="3" width="6" height="6" rx="0.5" fill={color} opacity={0.85} />
      <rect x="11" y="3" width="6" height="6" rx="0.5" fill={color} opacity={0.65} />
      <rect x="3" y="11" width="6" height="6" rx="0.5" fill={color} opacity={0.65} />
      <rect x="11" y="11" width="6" height="6" rx="0.5" fill={color} opacity={0.45} />
    </svg>
  );
}

export function CodexIcon({ color = "#10b981", size = 20 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      {/* Terminal mark */}
      <rect x="2" y="3" width="16" height="14" rx="2" stroke={color} strokeWidth="1.5" fill="none" />
      <path d="M5 8l3 2.5L5 13" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <line x1="10" y1="13" x2="14" y2="13" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function CursorIcon({ color = "#0d9488", size = 20 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      {/* Cursor arrow mark */}
      <path
        d="M4 3l3 14 2.5-5.5L15 9 4 3z"
        fill={color}
      />
      <line x1="10.5" y1="11.5" x2="16" y2="17" stroke={color} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export const toolIconMap: Record<string, React.ComponentType<{ color?: string; size?: number }>> = {
  ChatGPT: ChatGPTIcon,
  Claude: ClaudeIcon,
  Gemini: GeminiIcon,
  Grok: GrokIcon,
  DeepSeek: DeepSeekIcon,
  Perplexity: PerplexityIcon,
  Copilot: CopilotIcon,
  "MS Copilot": MSCopilotIcon,
  Codex: CodexIcon,
  Cursor: CursorIcon,
};
