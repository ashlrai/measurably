"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import type { DimensionKey } from "@/lib/scoring/types";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface StreamingInsight {
  text: string;
  tips: string[];
  estimatedImpact: number;
  isAiGenerated: boolean;
  isStreaming: boolean;
  dimensionScore: number;
  overallDelta: number;
}

interface StreamDeltaEvent {
  token: string;
  chunkIndex: number;
}

interface StreamScoresEvent {
  dimensionScore: number;
  delta: number;
  overallDelta: number;
}

interface StreamTipsEvent {
  tips: string[];
  estimatedImpact: number;
}

interface StreamDoneEvent {
  isAiGenerated: boolean;
  totalChunks: number;
}

interface StreamErrorEvent {
  error: string;
}

// ---------------------------------------------------------------------------
// Dimension metadata
// ---------------------------------------------------------------------------

const DIMENSION_META: Record<
  DimensionKey,
  { label: string; color: string; description: string }
> = {
  specificity: {
    label: "Specificity",
    color: "#0d9488",
    description: "Precision, quantifiers, technical terms",
  },
  contextEngineering: {
    label: "Context",
    color: "#14b8a6",
    description: "Role, background, constraints, examples",
  },
  taskDecomposition: {
    label: "Structure",
    color: "#06b6d4",
    description: "Steps, lists, headers, logical flow",
  },
  iterationQuality: {
    label: "Iteration",
    color: "#22d3ee",
    description: "Refinement signals, modular structure",
  },
  tokenEfficiency: {
    label: "Efficiency",
    color: "#10b981",
    description: "Conciseness, no filler words",
  },
  outputSpecification: {
    label: "Output Spec",
    color: "#f59e0b",
    description: "Format, length, tone, structure",
  },
};

// ---------------------------------------------------------------------------
// Score ring mini component
// ---------------------------------------------------------------------------

function MiniScoreRing({
  score,
  color,
  size = 52,
  animating = false,
}: {
  score: number;
  color: string;
  size?: number;
  animating?: boolean;
}) {
  const r = (size - 6) / 2;
  const circumference = 2 * Math.PI * r;
  const offset = circumference - (score / 100) * circumference;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      style={{ flexShrink: 0 }}
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        opacity={0.15}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
        style={{
          transition: animating ? "stroke-dashoffset 0.4s ease" : "none",
        }}
      />
      <text
        x={size / 2}
        y={size / 2 + 1}
        textAnchor="middle"
        dominantBaseline="middle"
        fill="var(--foreground)"
        fontSize="13"
        fontWeight="700"
        fontFamily="var(--font-mono), monospace"
      >
        {score}
      </text>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Blinking cursor
// ---------------------------------------------------------------------------

function Cursor() {
  return (
    <span
      style={{
        display: "inline-block",
        width: "2px",
        height: "1em",
        background: "currentColor",
        marginLeft: "2px",
        verticalAlign: "text-bottom",
        animation: "sdr-blink 0.9s step-end infinite",
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// Main StreamingDimensionRadar component
// ---------------------------------------------------------------------------

interface StreamingDimensionRadarProps {
  /** The prompt text being analyzed */
  prompt: string;
  /** Which dimension to focus on */
  dimension: DimensionKey;
  /** Auth token (Bearer) — if absent, component is hidden */
  authToken?: string;
  /** Called when streaming completes */
  onInsightReady?: (insight: StreamingInsight) => void;
  /** Trigger a new stream fetch */
  trigger?: number;
}

export function StreamingDimensionRadar({
  prompt,
  dimension,
  authToken,
  onInsightReady,
  trigger = 0,
}: StreamingDimensionRadarProps) {
  const [insight, setInsight] = useState<StreamingInsight | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastTrigger = useRef<number>(-1);

  const meta = DIMENSION_META[dimension];

  const fetchStream = useCallback(async () => {
    if (!authToken || !prompt.trim() || prompt.trim().length < 3) return;

    // Abort any in-flight request
    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;

    setError(null);
    setInsight((prev) => ({
      ...(prev ?? {
        text: "",
        tips: [],
        estimatedImpact: 0,
        isAiGenerated: false,
        dimensionScore: 0,
        overallDelta: 0,
      }),
      isStreaming: true,
      text: "",
    }));

    try {
      const response = await fetch("/api/ai/dimension-insights-stream", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ prompt, dimension }),
        signal: abort.signal,
      });

      if (!response.ok || !response.body) {
        setError("Failed to start stream");
        setInsight((prev) => prev ? { ...prev, isStreaming: false } : null);
        return;
      }

      const reader = response.body.getReader();
      const dec = new TextDecoder();
      let buffer = "";
      let currentText = "";
      let tips: string[] = [];
      let estimatedImpact = 0;
      let isAiGenerated = false;
      let dimensionScore = 0;
      let overallDelta = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += dec.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";

        for (const eventBlock of events) {
          if (!eventBlock.trim()) continue;

          let eventType = "message";
          let dataLine = "";

          for (const line of eventBlock.split("\n")) {
            if (line.startsWith("event: ")) eventType = line.slice(7).trim();
            else if (line.startsWith("data: ")) dataLine = line.slice(6);
          }

          if (!dataLine) continue;
          let parsed: unknown;
          try {
            parsed = JSON.parse(dataLine);
          } catch {
            continue;
          }

          switch (eventType) {
            case "delta": {
              const d = parsed as StreamDeltaEvent;
              currentText += d.token;
              setInsight((prev) => ({
                ...(prev ?? {
                  tips: [],
                  estimatedImpact: 0,
                  isAiGenerated: false,
                  dimensionScore,
                  overallDelta,
                }),
                text: currentText,
                isStreaming: true,
              }));
              break;
            }
            case "scores": {
              const s = parsed as StreamScoresEvent;
              dimensionScore = s.dimensionScore;
              overallDelta = s.overallDelta;
              setInsight((prev) => ({
                ...(prev ?? {
                  text: "",
                  tips: [],
                  estimatedImpact: 0,
                  isAiGenerated: false,
                }),
                dimensionScore: s.dimensionScore,
                overallDelta: s.overallDelta,
                isStreaming: true,
              }));
              break;
            }
            case "tips": {
              const t = parsed as StreamTipsEvent;
              tips = t.tips;
              estimatedImpact = t.estimatedImpact;
              break;
            }
            case "done": {
              const dn = parsed as StreamDoneEvent;
              isAiGenerated = dn.isAiGenerated;
              const final: StreamingInsight = {
                text: currentText,
                tips,
                estimatedImpact,
                isAiGenerated,
                isStreaming: false,
                dimensionScore,
                overallDelta,
              };
              setInsight(final);
              onInsightReady?.(final);
              break;
            }
            case "error": {
              const e = parsed as StreamErrorEvent;
              setError(e.error);
              setInsight((prev) => prev ? { ...prev, isStreaming: false } : null);
              break;
            }
          }
        }
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") return;
      setError("Stream interrupted");
      setInsight((prev) => prev ? { ...prev, isStreaming: false } : null);
    }
  }, [prompt, dimension, authToken, onInsightReady]);

  // Trigger a new stream when `trigger` prop increments
  useEffect(() => {
    if (trigger === lastTrigger.current) return;
    lastTrigger.current = trigger;
    const timer = setTimeout(() => {
      void fetchStream();
    }, 0);
    return () => clearTimeout(timer);
  }, [trigger, fetchStream]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  if (!authToken) return null;

  return (
    <div
      style={{
        border: "1px solid var(--border)",
        borderRadius: "12px",
        padding: "16px",
        background: "var(--card)",
        position: "relative",
        overflow: "hidden",
      }}
    >
      {/* Animated accent bar that pulses during streaming */}
      {insight?.isStreaming && (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: "2px",
            background: `linear-gradient(90deg, transparent, ${meta.color}, transparent)`,
            animation: "sdr-slide 1.5s linear infinite",
          }}
        />
      )}

      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "12px",
          marginBottom: "12px",
        }}
      >
        {insight && (
          <MiniScoreRing
            score={insight.dimensionScore}
            color={meta.color}
            animating={insight.isStreaming}
          />
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              fontSize: "13px",
              fontWeight: 600,
              color: meta.color,
              letterSpacing: "0.03em",
            }}
          >
            {meta.label}
          </div>
          <div
            style={{
              fontSize: "11px",
              color: "var(--muted-foreground)",
              marginTop: "1px",
            }}
          >
            {meta.description}
          </div>
        </div>
        {insight && !insight.isStreaming && insight.estimatedImpact > 0 && (
          <div
            style={{
              fontSize: "11px",
              fontWeight: 600,
              color: "#34d399",
              background: "rgba(52, 211, 153, 0.12)",
              padding: "3px 8px",
              borderRadius: "999px",
              whiteSpace: "nowrap",
            }}
          >
            +{insight.estimatedImpact} pts potential
          </div>
        )}
      </div>

      {/* Streaming insight text */}
      {insight?.text ? (
        <p
          style={{
            fontSize: "13px",
            lineHeight: "1.6",
            color: "var(--foreground)",
            margin: "0 0 12px 0",
          }}
        >
          {insight.text}
          {insight.isStreaming && <Cursor />}
        </p>
      ) : insight?.isStreaming ? (
        <p
          style={{
            fontSize: "13px",
            color: "var(--muted-foreground)",
            margin: "0 0 12px 0",
            fontStyle: "italic",
          }}
        >
          Analyzing<Cursor />
        </p>
      ) : null}

      {/* Tips */}
      {!insight?.isStreaming && insight?.tips && insight.tips.length > 0 && (
        <ul
          style={{
            margin: 0,
            padding: "0 0 0 18px",
            listStyle: "disc",
            display: "flex",
            flexDirection: "column",
            gap: "4px",
          }}
        >
          {insight.tips.map((tip, i) => (
            <li
              key={i}
              style={{
                fontSize: "12px",
                color: "var(--muted-foreground)",
                lineHeight: "1.5",
              }}
            >
              {tip}
            </li>
          ))}
        </ul>
      )}

      {/* Error state */}
      {error && (
        <p
          style={{
            fontSize: "12px",
            color: "#f87171",
            margin: "8px 0 0 0",
          }}
        >
          {error}
        </p>
      )}

      {/* Empty state when not yet triggered */}
      {!insight && !error && (
        <p
          style={{
            fontSize: "12px",
            color: "var(--muted-foreground)",
            margin: 0,
            fontStyle: "italic",
          }}
        >
          Live coaching will appear as you type...
        </p>
      )}

      <style>{`
        @keyframes sdr-slide {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(100%); }
        }
        @keyframes sdr-blink {
          0%, 100% { opacity: 1; }
          50% { opacity: 0; }
        }
      `}</style>
    </div>
  );
}
