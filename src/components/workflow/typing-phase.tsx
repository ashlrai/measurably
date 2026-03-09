"use client";

import { motion, type MotionValue, useTransform } from "motion/react";
import { toolIconMap } from "@/components/tool-icons";

const PROMPT_TEXT =
  "Build a REST API endpoint in Express.js that accepts POST requests to /api/users, validates email and password, stores with bcrypt hashing, and returns a JWT token. Use TypeScript with Zod validation.";

const tools = [
  { name: "ChatGPT", color: "#10b981" },
  { name: "Claude", color: "#f59e0b" },
  { name: "Gemini", color: "#4285f4" },
  { name: "Grok", color: "#1d9bf0" },
  { name: "DeepSeek", color: "#0066ff" },
  { name: "Perplexity", color: "#20b2aa" },
  { name: "Copilot", color: "#0f766e" },
  { name: "Codex", color: "#10b981" },
  { name: "Cursor", color: "#0d9488" },
];

export function TypingPhase({ progress }: { progress: MotionValue<number> }) {
  // Phase 1: 0 → 1 maps to scroll 0-33%
  const windowY = useTransform(progress, [0, 0.15, 1], [60, 0, 0]);
  const windowOpacity = useTransform(progress, [0, 0.15], [0, 1]);
  const charCount = useTransform(progress, [0.1, 0.85], [0, PROMPT_TEXT.length]);
  const toolsOpacity = useTransform(progress, [0.6, 0.85], [0, 1]);
  const cursorOpacity = useTransform(progress, [0.1, 0.15], [0, 1]);

  return (
    <motion.div
      className="flex flex-col items-center w-full max-w-lg mx-auto"
      style={{ y: windowY, opacity: windowOpacity }}
    >
      {/* Chat window */}
      <div
        className="w-full rounded-2xl overflow-hidden"
        style={{
          background: "var(--card)",
          border: "1px solid var(--border)",
          boxShadow: "0 20px 60px rgba(0,0,0,0.15), 0 0 0 1px rgba(13,148,136,0.08)",
        }}
      >
        {/* Title bar */}
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-[var(--border)]">
          <div className="flex gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#f87171]/60" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#fbbf24]/60" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#34d399]/60" />
          </div>
          <span className="text-[10px] font-mono text-[var(--muted-foreground)] ml-2">
            AI Chat
          </span>
        </div>

        {/* Prompt area */}
        <div className="p-5 min-h-[120px]">
          <motion.p
            className="text-sm text-[var(--foreground)] leading-relaxed font-mono"
            style={{ opacity: cursorOpacity }}
          >
            <TypingText text={PROMPT_TEXT} charCount={charCount} />
            <motion.span
              className="inline-block w-[2px] h-[1em] bg-[#0d9488] ml-0.5 align-middle"
              animate={{ opacity: [1, 0] }}
              transition={{ duration: 0.6, repeat: Infinity, repeatType: "reverse" }}
            />
          </motion.p>
        </div>
      </div>

      {/* All 9 tool logos */}
      <motion.div
        className="flex flex-wrap items-center justify-center gap-2 mt-5"
        style={{ opacity: toolsOpacity }}
      >
        <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-[var(--muted-foreground)] mr-1">
          Works with
        </span>
        {tools.map((t) => {
          const Icon = toolIconMap[t.name];
          return (
            <div
              key={t.name}
              className="flex items-center gap-1.5 px-2 py-1 rounded-lg text-[10px] text-[var(--muted-foreground)]"
              style={{
                background: "var(--card)",
                border: "1px solid var(--border)",
              }}
            >
              {Icon && <Icon color={t.color} size={13} />}
              {t.name}
            </div>
          );
        })}
      </motion.div>
    </motion.div>
  );
}

/** Renders text character-by-character driven by a MotionValue */
function TypingText({
  text,
  charCount,
}: {
  text: string;
  charCount: MotionValue<number>;
}) {
  const displayed = useTransform(charCount, (v) =>
    text.slice(0, Math.round(v))
  );

  return <motion.span>{displayed}</motion.span>;
}
