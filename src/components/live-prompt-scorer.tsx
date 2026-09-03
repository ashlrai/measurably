"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { ArrowRight, Check, Copy, Mic, RotateCcw, Sparkles, Square } from "lucide-react";
import Link from "next/link";
import { scorePrompt as scoreSharedPrompt } from "@/lib/scoring/engine";
import type { DimensionKey } from "@/lib/scoring/types";
import {
  PROMPT_ACTION_DEFINITIONS,
  MAX_PROMPT_CHARACTERS,
  type PromptAction,
  type PromptTransformation,
} from "@/lib/prompt-intelligence/contracts";
import {
  getPromptRecommendations,
  shouldAcceptFollowUpShortcut,
  suggestFollowUp,
  transformPromptLocally,
} from "@/lib/prompt-intelligence/engine";
import {
  prepareLocalSpeech,
  type LocalSpeechEnvironment,
} from "@/lib/voice/local-speech";
import {
  createLocalSpeechSession,
  type LocalSpeechSession,
  type LocalSpeechStopReason,
} from "@/lib/voice/session";
import {
  appendLocalSpeechTranscript,
  previewLocalSpeechTranscript,
  withLocalSpeechOmissionWarning,
} from "@/lib/voice/transcript";

/* ──────────────────────────────────────────
   Canonical scoring projection for this UI
   ────────────────────────────────────────── */

const WORD_RE = /\S+/g;
function wc(t: string) { const m = t.match(WORD_RE); return m ? m.length : 0; }

const DIMENSION_ORDER: readonly DimensionKey[] = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
];

const DIMENSION_META: Record<DimensionKey, { name: string; color: string }> = {
  specificity: { name: "Specificity", color: "#0d9488" },
  contextEngineering: { name: "Context", color: "#14b8a6" },
  taskDecomposition: { name: "Structure", color: "#06b6d4" },
  iterationQuality: { name: "Iteration", color: "#22d3ee" },
  tokenEfficiency: { name: "Efficiency", color: "#10b981" },
  outputSpecification: { name: "Output Spec", color: "#f59e0b" },
};

interface ScoreResult {
  overall: number;
  dimensions: { key: string; name: string; score: number; color: string }[];
  tokens: number;
}

function scorePrompt(text: string): ScoreResult {
  const score = scoreSharedPrompt(text.trim());
  return {
    overall: score.overall,
    dimensions: DIMENSION_ORDER.map((key) => ({
      key,
      name: DIMENSION_META[key].name,
      score: score.dimensions[key].score,
      color: DIMENSION_META[key].color,
    })),
    tokens: score.estimatedTokens,
  };
}

/* ──────────────────────────────────────────
   Radar Chart (pure SVG)
   ────────────────────────────────────────── */

function RadarChart({ dimensions, size = 200 }: { dimensions: ScoreResult["dimensions"]; size?: number }) {
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.38;
  const n = dimensions.length;

  const getPoint = (i: number, value: number) => {
    const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
    const dist = (value / 100) * r;
    return { x: cx + dist * Math.cos(angle), y: cy + dist * Math.sin(angle) };
  };

  const rings = [25, 50, 75, 100];

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="radar-chart">
      {/* Grid rings */}
      {rings.map(v => {
        const pts = Array.from({ length: n }, (_, i) => getPoint(i, v));
        return (
          <polygon
            key={v}
            points={pts.map(p => `${p.x},${p.y}`).join(" ")}
            fill="none"
            stroke="var(--border)"
            strokeWidth="0.5"
            opacity={0.5}
          />
        );
      })}
      {/* Axis lines */}
      {dimensions.map((_, i) => {
        const p = getPoint(i, 100);
        return <line key={i} x1={cx} y1={cy} x2={p.x} y2={p.y} stroke="var(--border)" strokeWidth="0.5" opacity={0.3} />;
      })}
      {/* Data polygon */}
      <polygon
        points={dimensions.map((d, i) => { const p = getPoint(i, d.score); return `${p.x},${p.y}`; }).join(" ")}
        fill="rgba(13, 148, 136, 0.15)"
        stroke="#0d9488"
        strokeWidth="2"
        strokeLinejoin="round"
        className="radar-polygon"
      />
      {/* Data points */}
      {dimensions.map((d, i) => {
        const p = getPoint(i, d.score);
        return <circle key={d.key} cx={p.x} cy={p.y} r="3.5" fill={d.color} className="radar-dot" />;
      })}
      {/* Labels */}
      {dimensions.map((d, i) => {
        const p = getPoint(i, 118);
        return (
          <text
            key={`label-${d.key}`}
            x={p.x}
            y={p.y}
            textAnchor="middle"
            dominantBaseline="middle"
            fill="var(--muted-foreground)"
            fontSize="9"
            fontFamily="var(--font-mono), monospace"
          >
            {d.name}
          </text>
        );
      })}
    </svg>
  );
}

/* ──────────────────────────────────────────
   Score Ring SVG
   ────────────────────────────────────────── */

function ScoreRing({ score, size = 120 }: { score: number; size?: number }) {
  const r = (size - 12) / 2;
  const circumference = 2 * Math.PI * r;
  const offset = circumference - (score / 100) * circumference;

  const color = score >= 75 ? "#34d399" : score >= 50 ? "#fbbf24" : "#f87171";

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--border)" strokeWidth="5" opacity={0.3} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="5"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
        className="score-ring-animated"
      />
      <text x={size / 2} y={size / 2 - 4} textAnchor="middle" fill="var(--foreground)" fontSize="28" fontWeight="800" fontFamily="var(--font-mono), monospace">
        {score}
      </text>
      <text x={size / 2} y={size / 2 + 14} textAnchor="middle" fill="var(--muted-foreground)" fontSize="8" letterSpacing="0.15em" fontFamily="var(--font-mono), monospace">
        AES
      </text>
    </svg>
  );
}

/* ──────────────────────────────────────────
   Main Component
   ────────────────────────────────────────── */

const EXAMPLE_PROMPTS = [
  "Help me write some code",
  "Build a REST API endpoint in Express.js that accepts POST requests to /api/users, validates email format and password strength (min 8 chars, 1 uppercase, 1 number), stores in PostgreSQL with bcrypt hashing, and returns a JWT token. Handle duplicate emails with a 409 status. Use TypeScript with Zod validation.",
  "You are a senior React developer. Refactor this component to use the compound component pattern:\n\n```tsx\n// current: monolithic Dropdown with 12 props\n<Dropdown items={items} onSelect={fn} ... />\n```\n\nRequirements:\n1. Split into Dropdown.Root, Dropdown.Trigger, Dropdown.Menu, Dropdown.Item\n2. Use React context for shared state\n3. Keep the same external API as a convenience wrapper\n4. Add keyboard navigation (arrow keys + enter)\n\nReturn the refactored code with brief inline comments explaining each piece.",
];

function localSpeechStopMessage(reason: LocalSpeechStopReason): string {
  if (typeof reason === "object") {
    const messages = {
      permission_denied: "Microphone access was blocked. Allow it in browser settings to use local voice.",
      microphone_unavailable: "No microphone was available for local voice.",
      no_speech: "No speech was detected. Try again when you are ready.",
      language_unsupported: "This language is not available for local voice.",
      local_service_unavailable: "The browser's local speech service was unavailable.",
      aborted: "Local voice was interrupted before it finished.",
      unknown: "Local voice stopped before it finished.",
    } satisfies Record<typeof reason.runtimeError, string>;
    return `${messages[reason.runtimeError]} Cloud recognition was not used.`;
  }

  const messages: Record<Exclude<LocalSpeechStopReason, object>, string> = {
    finished: "Local transcription finished. Review it before using it.",
    duration_limit: "Local voice reached the 90-second limit. Review the transcript before using it.",
    cancelled: "Local voice was cancelled. Any finalized transcript remains available to review.",
    page_hidden: "Local voice stopped when this page left the foreground. Review any finalized transcript.",
    start_timeout: "Local voice did not start in time. Cloud recognition was not used.",
    finish_timeout: "Local voice took too long to finish and was stopped.",
    start_failed: "Local voice could not start. Cloud recognition was not used.",
    stop_failed: "Local voice could not finish normally and was stopped.",
    ended: "Local voice ended. Review any finalized transcript before using it.",
  };
  return messages[reason];
}

export function LivePromptScorer() {
  const [text, setText] = useState("");
  const [result, setResult] = useState<ScoreResult | null>(null);
  const [previousText, setPreviousText] = useState<string | null>(null);
  const [transformation, setTransformation] = useState<PromptTransformation | null>(null);
  const [copied, setCopied] = useState(false);
  const [isComposing, setIsComposing] = useState(false);
  const [voiceState, setVoiceState] = useState<"idle" | "preparing" | "listening" | "finishing">("idle");
  const [voiceMessage, setVoiceMessage] = useState("");
  const [interimTranscript, setInterimTranscript] = useState("");
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const voiceControllerRef = useRef<LocalSpeechSession | null>(null);
  const textRef = useRef("");
  const voiceSessionRef = useRef(0);
  const voiceActiveRef = useRef(false);
  const voiceTranscriptOmittedRef = useRef(false);
  const processedFinalResultIndexesRef = useRef(new Set<number>());

  const handleChange = useCallback((value: string) => {
    textRef.current = value;
    setText(value);
    setTransformation(null);
    setPreviousText(null);
    setCopied(false);
    clearTimeout(debounceRef.current);
    if (value.trim().length < 2) {
      setResult(null);
      return;
    }
    debounceRef.current = setTimeout(() => {
      setResult(scorePrompt(value));
    }, 150);
  }, []);

  const applyText = useCallback((value: string) => {
    clearTimeout(debounceRef.current);
    textRef.current = value;
    setText(value);
    setResult(scorePrompt(value));
    setCopied(false);
    textareaRef.current?.focus();
  }, []);

  const handleTransform = useCallback((action: PromptAction) => {
    if (!text.trim()) return;

    try {
      const next = transformPromptLocally(text, action);
      const displayedBefore = scorePrompt(text).overall;
      const displayedAfter = scorePrompt(next.prompt).overall;
      setPreviousText(text);
      setTransformation({
        ...next,
        scoreBefore: displayedBefore,
        scoreAfter: displayedAfter,
      });
      if (next.changed) applyText(next.prompt);
    } catch {
      setTransformation(null);
    }
  }, [applyText, text]);

  const handleUndo = useCallback(() => {
    if (previousText === null) return;
    const current = text;
    applyText(previousText);
    setPreviousText(current);
    setTransformation(null);
  }, [applyText, previousText, text]);

  const handleCopy = useCallback(async () => {
    if (!text.trim() || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }, [text]);

  const stopVoice = useCallback((cancel = false, cancelReason: "cancelled" | "page_hidden" = "cancelled") => {
    if (cancel) {
      voiceSessionRef.current += 1;
      voiceActiveRef.current = false;
      voiceControllerRef.current?.cancel(cancelReason);
      voiceControllerRef.current = null;
      processedFinalResultIndexesRef.current.clear();
      setVoiceState("idle");
      setInterimTranscript("");
      setVoiceMessage(
        withLocalSpeechOmissionWarning(
          localSpeechStopMessage(cancelReason),
          voiceTranscriptOmittedRef.current
        )
      );
      voiceTranscriptOmittedRef.current = false;
      return;
    }

    voiceControllerRef.current?.finish();
  }, []);

  const startVoice = useCallback(async () => {
    if (voiceState !== "idle") {
      stopVoice(voiceState !== "listening");
      return;
    }

    const sessionId = voiceSessionRef.current + 1;
    voiceSessionRef.current = sessionId;
    voiceActiveRef.current = true;
    voiceTranscriptOmittedRef.current = false;
    setVoiceState("preparing");
    setVoiceMessage("Checking for on-device speech recognition…");

    const prepared = await prepareLocalSpeech(
      window as unknown as LocalSpeechEnvironment,
      navigator.language || "en-US"
    );

    if (voiceSessionRef.current !== sessionId) {
      if (prepared.ok) {
        try {
          prepared.recognition.abort();
        } catch {
          // Cancellation already invalidated this preparation attempt.
        }
      }
      return;
    }

    if (!prepared.ok) {
      voiceActiveRef.current = false;
      setVoiceState("idle");
      const messages: Record<typeof prepared.code, string> = {
        local_speech_unsupported: "Local voice is unavailable in this browser. Cloud recognition was not used.",
        local_speech_unavailable: "This language is unavailable for local voice. Cloud recognition was not used.",
        language_pack_downloading: "The local language pack is still downloading. Try again when it finishes.",
        language_pack_required: "The browser could not install the local language pack.",
      };
      setVoiceMessage(messages[prepared.code]);
      return;
    }

    const recognition = prepared.recognition;
    processedFinalResultIndexesRef.current.clear();
    const controller = createLocalSpeechSession(recognition, {
      onStarted: () => {
        if (voiceSessionRef.current !== sessionId) return;
        setVoiceState("listening");
        setVoiceMessage("Listening on device. Stop to finish; Escape cancels.");
      },
      onFinishing: (reason) => {
        if (voiceSessionRef.current !== sessionId) return;
        setVoiceState("finishing");
        setVoiceMessage(
          reason === "duration_limit"
            ? "The 90-second local voice limit was reached. Finishing transcription…"
            : "Finishing local transcription…"
        );
      },
      onResult: (event) => {
        if (voiceSessionRef.current !== sessionId) return;
        let finalText = "";
        let interimText = "";
        for (let index = event.resultIndex ?? 0; index < event.results.length; index += 1) {
          const item = event.results[index];
          const transcript = item?.[0]?.transcript?.trim() ?? "";
          if (!transcript) continue;
          if (item.isFinal) {
            if (!processedFinalResultIndexesRef.current.has(index)) {
              processedFinalResultIndexesRef.current.add(index);
              finalText += `${finalText ? " " : ""}${transcript}`;
            }
          } else {
            interimText += `${interimText ? " " : ""}${transcript}`;
          }
        }

        setInterimTranscript(previewLocalSpeechTranscript(interimText));
        if (finalText) {
          const currentText = textRef.current;
          const appended = appendLocalSpeechTranscript(
            currentText,
            finalText,
            MAX_PROMPT_CHARACTERS
          );
          if (appended.outcome !== "full") {
            setPreviousText(currentText);
            applyText(appended.text);
          }
          if (appended.outcome !== "appended") {
            voiceTranscriptOmittedRef.current = true;
          }
          setVoiceMessage(
            appended.outcome === "truncated"
              ? "The local transcript reached the prompt limit and was shortened. Review it before use."
              : appended.outcome === "full"
                ? "The prompt is full, so no local transcript was added."
                : "Local transcript added. Review it before enhancing or copying."
          );
        }
      },
      onStopped: (reason) => {
        if (voiceSessionRef.current !== sessionId) return;
        voiceActiveRef.current = false;
        voiceControllerRef.current = null;
        processedFinalResultIndexesRef.current.clear();
        setVoiceState("idle");
        setInterimTranscript("");
        setVoiceMessage(
          withLocalSpeechOmissionWarning(
            localSpeechStopMessage(reason),
            voiceTranscriptOmittedRef.current
          )
        );
        voiceTranscriptOmittedRef.current = false;
      },
    });
    voiceControllerRef.current = controller;
    if (prepared.installedLanguagePack) {
      setVoiceMessage("Local language pack installed. Starting the microphone…");
    }
    controller.start();
  }, [applyText, stopVoice, voiceState]);

  const tryExample = useCallback((idx: number) => {
    const prompt = EXAMPLE_PROMPTS[idx];
    clearTimeout(debounceRef.current);
    textRef.current = prompt;
    setPreviousText(null);
    setTransformation(null);
    setText(prompt);
    setResult(scorePrompt(prompt));
    textareaRef.current?.focus();
  }, []);

  const followUp = text.trim().length >= 5 ? suggestFollowUp(text) : "";
  const recommendations = text.trim().length >= 2
    ? getPromptRecommendations(scoreSharedPrompt(text), 2)
    : [];

  const acceptFollowUp = useCallback(() => {
    if (!followUp) return;
    setPreviousText(text);
    applyText(followUp);
    setTransformation(null);
  }, [applyText, followUp, text]);

  const handleTextareaKeyDown = useCallback((event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape" && voiceState !== "idle") {
      event.preventDefault();
      stopVoice(true);
      return;
    }

    if (shouldAcceptFollowUpShortcut({
      key: event.key,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      isComposing: isComposing || event.nativeEvent.isComposing,
      hasSuggestion: Boolean(followUp),
    })) {
      event.preventDefault();
      acceptFollowUp();
    }
  }, [acceptFollowUp, followUp, isComposing, stopVoice, voiceState]);

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 200) + "px";
    }
  }, [text]);

  useEffect(() => {
    const cancelWhenHidden = () => {
      if (document.visibilityState === "hidden" && voiceActiveRef.current) {
        stopVoice(true, "page_hidden");
      }
    };
    const cancelOnPageHide = () => {
      if (voiceActiveRef.current) stopVoice(true, "page_hidden");
    };

    document.addEventListener("visibilitychange", cancelWhenHidden);
    window.addEventListener("pagehide", cancelOnPageHide);
    return () => {
      document.removeEventListener("visibilitychange", cancelWhenHidden);
      window.removeEventListener("pagehide", cancelOnPageHide);
      voiceSessionRef.current += 1;
      voiceActiveRef.current = false;
      voiceTranscriptOmittedRef.current = false;
      voiceControllerRef.current?.dispose();
      voiceControllerRef.current = null;
      clearTimeout(debounceRef.current);
    };
  }, [stopVoice]);

  return (
    <div className="scorer-container">
      <div className="scorer-grid">
        {/* Input side */}
        <div className="scorer-input-panel">
          <div className="scorer-input-header">
            <div className="scorer-dot-row">
              <span className="scorer-dot" style={{ background: "#f87171" }} />
              <span className="scorer-dot" style={{ background: "#fbbf24" }} />
              <span className="scorer-dot" style={{ background: "#34d399" }} />
            </div>
            <span className="scorer-input-label">prompt_scorer.live</span>
            <button
              type="button"
              className={`scorer-voice-btn ${voiceState === "listening" ? "is-listening" : ""}`}
              onClick={startVoice}
              aria-pressed={voiceState === "listening"}
              aria-label={voiceState === "idle" ? "Start local voice input" : voiceState === "listening" ? "Stop local voice input" : "Cancel local voice input"}
              title="On-device voice input (supported browsers only)"
            >
              {voiceState === "listening" ? <Square className="h-3 w-3" /> : <Mic className="h-3.5 w-3.5" />}
              {voiceState === "idle" ? "Local voice" : voiceState === "listening" ? "Stop" : "Cancel"}
            </button>
          </div>
          <textarea
            ref={textareaRef}
            value={text}
            aria-label="Prompt to score locally"
            onChange={e => handleChange(e.target.value)}
            onKeyDown={handleTextareaKeyDown}
            onCompositionStart={() => setIsComposing(true)}
            onCompositionEnd={() => setIsComposing(false)}
            aria-keyshortcuts="Control+Enter Meta+Enter"
            placeholder="Type any AI prompt to see your score..."
            className="scorer-textarea"
            rows={4}
            maxLength={MAX_PROMPT_CHARACTERS}
            spellCheck={false}
          />
          {(voiceMessage || interimTranscript) && (
            <div className="scorer-voice-status" role="status" aria-live="polite">
              {voiceState === "listening" && <span className="scorer-recording-dot" aria-hidden="true" />}
              <span>{voiceMessage}</span>
              {interimTranscript && <span className="scorer-interim" aria-hidden="true">“{interimTranscript}”</span>}
            </div>
          )}
          {text.trim() && (
            <div className="scorer-actions" aria-label="Local prompt actions">
              <div className="scorer-action-row">
                {PROMPT_ACTION_DEFINITIONS.map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    className={`scorer-action-btn ${action.id === "enhance" ? "is-primary" : ""}`}
                    onClick={() => handleTransform(action.id)}
                    title={action.description}
                  >
                    {action.id === "enhance" && <Sparkles className="h-3 w-3" />}
                    {action.label}
                  </button>
                ))}
              </div>
              <div className="scorer-utility-row">
                <button type="button" className="scorer-utility-btn" onClick={handleUndo} disabled={previousText === null}>
                  <RotateCcw className="h-3 w-3" /> Undo
                </button>
                <button type="button" className="scorer-utility-btn" onClick={handleCopy}>
                  {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copied ? "Copied" : "Copy"}
                </button>
                <span className="scorer-local-note">Not sent to or stored by Measurably. Copy uses your system clipboard.</span>
              </div>
              {transformation && (
                <div className="scorer-transform-result" role="status">
                  {transformation.changed ? (
                    <>
                      <span>{transformation.scoreBefore}</span>
                      <ArrowRight className="h-3 w-3" />
                      <strong>{transformation.scoreAfter}</strong>
                      <span>estimated AES · review before use</span>
                    </>
                  ) : (
                    <span>{transformation.notices.at(-1)}</span>
                  )}
                </div>
              )}
            </div>
          )}
          <div className="scorer-examples">
            <span className="scorer-examples-label">Try:</span>
            <button onClick={() => tryExample(0)} className="scorer-example-btn">Vague prompt</button>
            <button onClick={() => tryExample(1)} className="scorer-example-btn">Good prompt</button>
            <button onClick={() => tryExample(2)} className="scorer-example-btn">Expert prompt</button>
          </div>
        </div>

        {/* Output side */}
        <div className="scorer-output-panel">
          {result ? (
            <>
              <div className="scorer-output-top">
                <ScoreRing score={result.overall} />
                <div className="scorer-meta">
                  <div className="scorer-meta-row">
                    <span className="scorer-meta-label">Tokens</span>
                    <span className="scorer-meta-value">{result.tokens}</span>
                  </div>
                  <div className="scorer-meta-row">
                    <span className="scorer-meta-label">Words</span>
                    <span className="scorer-meta-value">{wc(text)}</span>
                  </div>
                  <div className="scorer-meta-row">
                    <span className="scorer-meta-label">Grade</span>
                    <span className="scorer-meta-value">
                      {result.overall >= 80 ? "Expert" : result.overall >= 65 ? "Strong" : result.overall >= 50 ? "Average" : result.overall >= 35 ? "Weak" : "Novice"}
                    </span>
                  </div>
                </div>
              </div>
              <div className="scorer-radar-wrap">
                <RadarChart dimensions={result.dimensions} size={180} />
              </div>
              <div className="scorer-dims">
                {result.dimensions.map(d => (
                  <div
                    key={d.key}
                    className="scorer-dim-row"
                    style={{ borderRadius: "6px", padding: "2px 4px" }}
                  >
                    <span className="scorer-dim-name">{d.name}</span>
                    <div className="scorer-dim-bar-track">
                      <div className="scorer-dim-bar-fill" style={{ width: `${d.score}%`, background: d.color }} />
                    </div>
                    <span className="scorer-dim-score">{d.score}</span>
                  </div>
                ))}
              </div>
              <div className="scorer-recommendations" aria-label="Recommended prompt improvements">
                {recommendations.map((recommendation) => (
                  <div key={recommendation.dimension} className="scorer-recommendation">
                    <span>{recommendation.dimension}</span>
                    <p>{recommendation.message}</p>
                  </div>
                ))}
              </div>
              <Link href="/auth/signup" className="scorer-cta">
                Track over time — free <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </>
          ) : (
            <div className="scorer-empty">
              <div className="scorer-empty-ring">
                <ScoreRing score={0} />
              </div>
              <p className="scorer-empty-text">
                Type a prompt to see your<br />AI Effectiveness Score
              </p>
              <p className="scorer-empty-sub">
                Scoring runs locally in your browser.<br />Nothing leaves this page.
              </p>
            </div>
          )}
        </div>
      </div>
      {followUp && (
        <div className="scorer-follow-up">
          <div>
            <div className="scorer-follow-up-label">
              After your AI responds <span>derived from this prompt only</span>
            </div>
            <p>{followUp}</p>
          </div>
          <button type="button" onClick={acceptFollowUp} className="scorer-follow-up-action">
            <kbd>⌘/Ctrl ↵</kbd>
            Use prompt
          </button>
        </div>
      )}
    </div>
  );
}
