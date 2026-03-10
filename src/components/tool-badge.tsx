import {
  ChatGPTIcon,
  ClaudeIcon,
  GeminiIcon,
  GrokIcon,
  DeepSeekIcon,
  PerplexityIcon,
  CopilotIcon,
  MSCopilotIcon,
  CodexIcon,
  CursorIcon,
} from "@/components/tool-icons";

export const TOOL_META: Record<
  string,
  {
    label: string;
    color: string;
    className: string;
    Icon: React.ComponentType<{ color?: string; size?: number }>;
  }
> = {
  chatgpt: { label: "ChatGPT", color: "#10b981", className: "tool-badge-chatgpt", Icon: ChatGPTIcon },
  claude: { label: "Claude", color: "#f59e0b", className: "tool-badge-claude", Icon: ClaudeIcon },
  gemini: { label: "Gemini", color: "#4285f4", className: "tool-badge-gemini", Icon: GeminiIcon },
  grok: { label: "Grok", color: "#1d9bf0", className: "tool-badge-grok", Icon: GrokIcon },
  deepseek: { label: "DeepSeek", color: "#0066ff", className: "tool-badge-deepseek", Icon: DeepSeekIcon },
  perplexity: { label: "Perplexity", color: "#20b2aa", className: "tool-badge-perplexity", Icon: PerplexityIcon },
  copilot: { label: "Copilot", color: "#0f766e", className: "tool-badge-cursor", Icon: CopilotIcon },
  "github-copilot": { label: "GitHub Copilot", color: "#0f766e", className: "tool-badge-cursor", Icon: CopilotIcon },
  "microsoft-copilot": { label: "MS Copilot", color: "#0078d4", className: "tool-badge-gemini", Icon: MSCopilotIcon },
  "openai-codex": { label: "Codex", color: "#10b981", className: "tool-badge-chatgpt", Icon: CodexIcon },
  cursor: { label: "Cursor", color: "#0d9488", className: "tool-badge-cursor", Icon: CursorIcon },
};

const DEFAULT_META = { label: "Unknown", color: "#64748b", className: "tool-badge-cursor", Icon: CursorIcon };

function getMeta(tool: string) {
  return TOOL_META[tool.toLowerCase()] || TOOL_META[tool] || DEFAULT_META;
}

/** Inline pill badge with real brand icon + label */
export function ToolBadge({ tool, size = "sm" }: { tool: string; size?: "sm" | "md" }) {
  const meta = getMeta(tool);
  const ToolIcon = meta.Icon;
  const iconSize = size === "md" ? 14 : 12;

  return (
    <span
      className={`${meta.className} inline-flex items-center gap-1.5 rounded-full font-semibold ${
        size === "md" ? "px-3 py-1.5 text-xs" : "px-2.5 py-1 text-[10px]"
      }`}
    >
      <ToolIcon size={iconSize} color={meta.color} />
      {meta.label}
    </span>
  );
}

/** Square icon tile for analytics cards */
export function ToolIconTile({
  tool,
  size = 44,
}: {
  tool: string;
  size?: number;
}) {
  const meta = getMeta(tool);
  const ToolIcon = meta.Icon;
  const iconSize = Math.round(size * 0.5);

  return (
    <div
      className="rounded-xl flex items-center justify-center shadow-lg"
      style={{
        width: size,
        height: size,
        background: `color-mix(in srgb, ${meta.color} 15%, var(--card))`,
      }}
    >
      <ToolIcon size={iconSize} color={meta.color} />
    </div>
  );
}
