import React from "react";
import ReactDOM from "react-dom/client";
import { listen } from "@tauri-apps/api/event";
import {
  desktopVoiceRuntime,
  getComposerOverlayStatus,
  getDesktopSnapshot,
  getDesktopSetupStatus,
  requestComposerOverlayAccess,
  setComposerOverlayEnabled,
  type ComposerOverlayStatus,
  type ComponentState,
  type ComponentStatus,
  type DerivedHistoryEvent,
  type DesktopSetupStatus,
  type DesktopSnapshot,
  type SetupState,
  type SetupStep,
} from "./desktop-api";
import { getEmptyHistoryState } from "./history-empty-state";
import {
  attemptLocalModel,
  createLocalModelRequestLifecycle,
  defaultLocalModelConfig,
  embedWithLocalModel,
  localModelStatusLabel,
  newLocalModelRequestId,
  probeLocalModel,
  resolveLocalModelAttempt,
  resolveLocalModelProbe,
  rulesEngineState,
  setNativeLocalModelEnabled,
  type LocalModelConfig,
} from "./local-model-client";
import {
  assessOwnedPrompt,
  assistantResponseByteLimit,
  canClearOwnedWorkbench,
  contentFreeCoachError,
  promptActions,
  promptByteLimit,
  rewriteOwnedPrompt,
  suggestFromOwnedContext,
  type PromptAction,
} from "./prompt-coach";
import {
  appendTranscriptWithinUtf8Limit,
  createTransientMediaCapture,
  createVoiceInputController,
  type VoiceInputController,
  type VoiceInputView,
} from "./voice-input";
import { ComposerOverlay } from "./composer-overlay";
import { PromptLibrary } from "./prompt-library";
import "./styles.css";

const COMPANION_EVENT = "measurably://open-coach";
const LIBRARY_DRAFT_EVENT = "measurably://open-library-with-draft";

const stateLabels: Record<ComponentState, string> = {
  ready: "Ready",
  unavailable: "Unavailable",
  disabled: "Disabled",
};

const setupStateLabels: Record<SetupState, string> = {
  ready: "Ready",
  action_required: "Action required",
  blocked: "Blocked",
  not_verified: "Not verified",
};

function Mark({ name }: { name: "pulse" | "setup" | "history" | "shield" | "refresh" | "spark" | "copy" | "undo" | "mic" | "stop" | "close" }) {
  const paths = {
    pulse: <path d="M3 12h4l2.2-5 4 10 2.3-5H21" />,
    setup: <><path d="M4 7h16M4 17h16" /><circle cx="9" cy="7" r="2" /><circle cx="15" cy="17" r="2" /></>,
    history: <><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></>,
    shield: <path d="M12 3 5 6v5c0 4.6 2.8 8.4 7 10 4.2-1.6 7-5.4 7-10V6l-7-3Zm-3 9 2 2 4-4" />,
    refresh: <><path d="M20 7v5h-5" /><path d="M4.8 17A8 8 0 0 0 20 12M4 12A8 8 0 0 1 19.2 7" /></>,
    spark: <><path d="m12 3 1.5 4.5L18 9l-4.5 1.5L12 15l-1.5-4.5L6 9l4.5-1.5L12 3Z" /><path d="m19 15 .7 2.3L22 18l-2.3.7L19 21l-.7-2.3L16 18l2.3-.7L19 15Z" /></>,
    copy: <><rect x="8" y="8" width="11" height="11" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></>,
    undo: <><path d="M9 7 4 12l5 5" /><path d="M4 12h9a7 7 0 0 1 7 7" /></>,
    mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v4M8 21h8" /></>,
    stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
    close: <path d="m7 7 10 10M17 7 7 17" />,
  };
  return <svg aria-hidden="true" className="icon" viewBox="0 0 24 24">{paths[name]}</svg>;
}

function SetupRow({ step }: { step: SetupStep }) {
  return (
    <li className="setup-row">
      <span className={`setup-marker setup-${step.state}`} aria-hidden="true" />
      <div>
        <div className="setup-heading">
          <h3>{step.label}</h3>
          <span className={`setup-state setup-${step.state}`}>{setupStateLabels[step.state]}</span>
        </div>
        <p>{step.detail}</p>
      </div>
    </li>
  );
}

function ComposerOverlaySetup({
  status,
  onChange,
}: {
  status: ComposerOverlayStatus;
  onChange: (status: ComposerOverlayStatus) => void;
}) {
  const [busy, setBusy] = React.useState(false);
  const supported = status.support === "available";

  React.useEffect(() => {
    if (!supported) {
      return;
    }

    let active = true;
    const refreshPermissionStatus = () => {
      if (document.visibilityState !== "visible") {
        return;
      }
      void getComposerOverlayStatus()
        .then((next) => {
          if (active) {
            onChange(next);
          }
        })
        .catch(() => undefined);
    };

    window.addEventListener("focus", refreshPermissionStatus);
    document.addEventListener("visibilitychange", refreshPermissionStatus);
    return () => {
      active = false;
      window.removeEventListener("focus", refreshPermissionStatus);
      document.removeEventListener("visibilitychange", refreshPermissionStatus);
    };
  }, [onChange, supported]);

  const requestOrToggle = async () => {
    setBusy(true);
    try {
      if (status.permission !== "granted") {
        const next = await requestComposerOverlayAccess();
        onChange(next);
      } else {
        onChange(await setComposerOverlayEnabled(!status.enabled));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="composer-setup" aria-label="Native prompt overlay setup">
      <div>
        <span className={`setup-marker setup-${status.enabled ? "ready" : supported ? "action_required" : "blocked"}`} aria-hidden="true" />
        <div>
          <strong>Claude &amp; Codex prompt overlay</strong>
          <p>{supported
            ? "Shows a private Improve control beside a verified prompt box. Geometry is observed while enabled; draft text is read once only when you click Improve. Apply revalidates the unchanged draft and never sends it."
            : "This build keeps the owned-editor shortcut because a native focused-composer adapter is not yet available on this platform."}</p>
          <small>{status.supportedApps.length ? status.supportedApps.join(" · ") : `${status.platform} fallback`} · Prompt content observed automatically: no</small>
        </div>
      </div>
      <button type="button" disabled={!supported || busy} onClick={() => void requestOrToggle()}>
        {busy
          ? "Checking…"
          : status.permission !== "granted"
            ? "Enable accessibility…"
            : status.enabled
              ? "Pause for this session"
              : "Turn on for this session"}
      </button>
    </div>
  );
}

function SetupPanel({
  status,
  overlay,
  onOverlayChange,
}: {
  status: DesktopSetupStatus;
  overlay: ComposerOverlayStatus;
  onOverlayChange: (status: ComposerOverlayStatus) => void;
}) {
  const targets = status.packageTargets.length > 0
    ? status.packageTargets.join(", ")
    : "none";

  return (
    <section className="setup-panel" id="setup" aria-labelledby="setup-title">
      <div className="panel-heading">
        <div>
          <h2 id="setup-title">Device setup</h2>
          <p>Exact capabilities and remaining gates for this {status.platform} build</p>
        </div>
        <span className="mode-badge mode-candidate">Source candidate</span>
      </div>
      <div className="release-truth" aria-label="Release and automation status">
        <span>Automatic capture<strong>{status.automaticCaptureEnabled ? "On" : "Off"}</strong></span>
        <span>Automatic send<strong>{status.automaticSendEnabled ? "On" : "Off"}</strong></span>
        <span>Trusted installer<strong>{status.trustedInstallerAvailable ? "Available" : "Not available"}</strong></span>
        <span>Device acceptance<strong>{status.physicalAcceptance.replace("_", " ")}</strong></span>
        <span>Package recipes<strong>{targets}</strong></span>
        <span>Companion shortcut<strong>{status.companionModeEnabled ? status.companionShortcut : "Unavailable"}</strong></span>
        <span>Tray access<strong>{status.companionTrayAvailable ? "Available" : "Unavailable"}</strong></span>
      </div>
      <ComposerOverlaySetup status={overlay} onChange={onOverlayChange} />
      <ol className="setup-list">
        {status.steps.map((step) => <SetupRow key={step.id} step={step} />)}
      </ol>
      <p className="setup-boundary">This screen is read-only. It does not inspect other applications, provision credentials, install services or hooks, request accessibility access, or enable capture.</p>
    </section>
  );
}

function StatusRow({ name, status }: { name: string; status: ComponentStatus }) {
  return (
    <div className="status-row" aria-label={`${name}: ${status.label}`}>
      <span className={`state-dot state-${status.state}`} aria-hidden="true" />
      <div className="status-copy">
        <div className="status-heading">
          <h3>{name}</h3>
          <span className={`state-label state-${status.state}`}>{status.label}</span>
        </div>
        <p>{status.detail}</p>
      </div>
    </div>
  );
}

function formatEventTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Time unavailable";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function EventRow({ event }: { event: DerivedHistoryEvent }) {
  return (
    <li className="event-row">
      <div className="score-disc" aria-label={`Readiness score ${event.readinessOverall} out of 100`}>
        {event.readinessOverall}
      </div>
      <div className="event-main">
        <strong>{event.sourceFamily}</strong>
        <span>{event.taskProfile} · {event.sourceSurface}</span>
      </div>
      <div className="event-meta">
        <time dateTime={event.occurredAt}>{formatEventTime(event.occurredAt)}</time>
        {event.confidence === null ? null : <span>{event.confidence}% confidence</span>}
      </div>
    </li>
  );
}

function EmptyHistory({ snapshot }: { snapshot: DesktopSnapshot }) {
  const state = getEmptyHistoryState(snapshot);

  return (
    <div className="empty-history">
      {/* The desktop renderer is Vite-based, so next/image is not available here. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/measurably-mark.svg"
        alt=""
        width={54}
        height={54}
        aria-hidden="true"
      />
      <div>
        <h3>{state.title}</h3>
        <p>{state.detail}</p>
      </div>
    </div>
  );
}

function PromptCoach() {
  const [prompt, setPrompt] = React.useState("");
  const [libraryDraft, setLibraryDraft] = React.useState<string | null>(null);
  const [assistantResponse, setAssistantResponse] = React.useState("");
  const [undoStack, setUndoStack] = React.useState<string[]>([]);
  const [suggestion, setSuggestion] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [localModel, setLocalModel] = React.useState<LocalModelConfig>(defaultLocalModelConfig);
  const [embeddingModel, setEmbeddingModel] = React.useState("nomic-embed-text");
  const [modelState, setModelState] = React.useState<"rules" | "working" | "local_model" | "fallback">("rules");
  const [modelProbe, setModelProbe] = React.useState<"idle" | "checking" | "ready" | "unavailable">("idle");
  const [activeRequestId, setActiveRequestId] = React.useState<string | null>(null);
  const editorRevision = React.useRef(0);
  const requestLifecycle = React.useMemo(() => createLocalModelRequestLifecycle(), []);
  const [voice, setVoice] = React.useState<VoiceInputView>({
    phase: "idle",
    message: "Voice is checked only when you start recording.",
  });
  const voiceController = React.useRef<VoiceInputController | null>(null);
  const promptRef = React.useRef(prompt);
  const assessment = React.useMemo(() => assessOwnedPrompt(prompt), [prompt]);
  React.useEffect(() => () => {
    void setNativeLocalModelEnabled(false);
  }, []);
  React.useEffect(() => {
    let disposed = false;
    let release: (() => void) | undefined;
    void listen(COMPANION_EVENT, () => {
      document.getElementById("coach")?.scrollIntoView({ behavior: "smooth", block: "start" });
      window.requestAnimationFrame(() => {
        (document.getElementById("prompt-editor") as HTMLTextAreaElement | null)?.focus();
      });
    }).then((unlisten) => {
      if (disposed) unlisten();
      else release = unlisten;
    });
    return () => {
      disposed = true;
      release?.();
    };
  }, []);
  const invalidateActiveRequest = React.useCallback(() => {
    const invalidated = requestLifecycle.cancelActive();
    if (invalidated) {
      setActiveRequestId(null);
      setModelProbe((current) => current === "checking" ? "idle" : current);
      setModelState("rules");
    }
    return invalidated;
  }, [requestLifecycle]);

  React.useEffect(() => {
    const controller = createVoiceInputController({
      runtime: desktopVoiceRuntime,
      capture: createTransientMediaCapture,
      locale: () => navigator.language || "en-US",
      onView: setVoice,
      onTranscript: (transcript) => {
        const current = promptRef.current;
        const appended = appendTranscriptWithinUtf8Limit(current, transcript, promptByteLimit);
        if (appended.text !== current) {
          setUndoStack((stack) => [...stack.slice(-19), current]);
        }
        editorRevision.current += 1;
        invalidateActiveRequest();
        promptRef.current = appended.text;
        setPrompt(appended.text);
        setSuggestion(null);
        setNotice(
          appended.omitted
            ? "Transcript added locally; some text was omitted at the editor limit."
            : "Transcript added locally. Review it before copying or using it."
        );
      },
    });
    voiceController.current = controller;
    return () => {
      controller.dispose();
      voiceController.current = null;
    };
  }, [invalidateActiveRequest, requestLifecycle]);

  React.useEffect(() => {
    const cancelOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && voiceController.current?.phase() !== "idle") {
        event.preventDefault();
        voiceController.current?.cancel();
      }
    };
    const cancelWhenHidden = () => {
      if (document.visibilityState === "hidden") voiceController.current?.cancel();
    };
    window.addEventListener("keydown", cancelOnEscape);
    document.addEventListener("visibilitychange", cancelWhenHidden);
    return () => {
      window.removeEventListener("keydown", cancelOnEscape);
      document.removeEventListener("visibilitychange", cancelWhenHidden);
    };
  }, []);

  React.useEffect(() => () => {
    requestLifecycle.cancelActive();
  }, [requestLifecycle]);

  const replacePrompt = React.useCallback((next: string) => {
    if (prompt !== next) setUndoStack((stack) => [...stack.slice(-19), prompt]);
    editorRevision.current += 1;
    promptRef.current = next;
    setPrompt(next);
    setSuggestion(null);
  }, [prompt]);

  React.useEffect(() => {
    let disposed = false;
    let release: (() => void) | undefined;
    void listen<string>(LIBRARY_DRAFT_EVENT, (event) => {
      setLibraryDraft(event.payload);
      setNotice("Prompt popup draft staged in the private library. Your Workbench draft was not changed.");
      window.requestAnimationFrame(() => {
        const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        document.getElementById("library")?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
      });
    }).then((unlisten) => {
      if (disposed) unlisten();
      else release = unlisten;
    });
    return () => {
      disposed = true;
      release?.();
    };
  }, []);

  const rewriteWithRules = (action: PromptAction, fallbackMessage?: string) => {
    setModelState(rulesEngineState(fallbackMessage));
    try {
      const result = rewriteOwnedPrompt(prompt, action);
      replacePrompt(result.prompt);
      setNotice(fallbackMessage
        ? `${fallbackMessage} Rules fallback applied.`
        : result.changed
          ? `${action[0].toUpperCase()}${action.slice(1)} applied with Rules.`
          : "No Rules changes were needed.");
    } catch (error) {
      setNotice(contentFreeCoachError(error));
    }
  };

  const rewrite = async (action: PromptAction) => {
    if (!localModel.enabled) {
      rewriteWithRules(action);
      return;
    }
    const requestId = newLocalModelRequestId();
    const revision = editorRevision.current;
    const generation = requestLifecycle.start(requestId);
    setActiveRequestId(requestId);
    setModelState("working");
    setNotice("Using the opted-in loopback runtime…");
    try {
      const attempt = resolveLocalModelAttempt(
        await attemptLocalModel(localModel, requestId, { kind: "rewrite", action, prompt }),
        revision === editorRevision.current && requestLifecycle.isCurrent(requestId, generation),
      );
      if (attempt.kind === "stale") {
        return;
      }
      if (attempt.kind === "cancelled") {
        setModelState("rules");
        setNotice(attempt.message);
        return;
      }
      if (attempt.kind === "rules_fallback") {
        rewriteWithRules(action, attempt.message);
        return;
      }
      replacePrompt(attempt.result.text);
      setModelState("local_model");
      setNotice("Rewrite created by the opted-in local model. Review it before use.");
    } finally {
      requestLifecycle.finish(requestId);
      setActiveRequestId((current) => current === requestId ? null : current);
    }
  };

  const suggestWithRules = (fallbackMessage?: string) => {
    setModelState(rulesEngineState(fallbackMessage));
    try {
      const result = suggestFromOwnedContext(prompt, assistantResponse);
      setSuggestion(result.prompt);
      setNotice(fallbackMessage
        ? `${fallbackMessage} Rules fallback created a suggestion.`
        : "Suggestion created with Rules. Review it before using it.");
    } catch (error) {
      setSuggestion(null);
      setNotice(contentFreeCoachError(error));
    }
  };

  const suggest = async () => {
    if (!localModel.enabled) {
      suggestWithRules();
      return;
    }
    const requestId = newLocalModelRequestId();
    const revision = editorRevision.current;
    const generation = requestLifecycle.start(requestId);
    setActiveRequestId(requestId);
    setModelState("working");
    setNotice("Using the opted-in loopback runtime…");
    try {
      const attempt = resolveLocalModelAttempt(
        await attemptLocalModel(localModel, requestId, {
          kind: "suggest_next",
          prompt,
          assistant_response: assistantResponse,
        }),
        revision === editorRevision.current && requestLifecycle.isCurrent(requestId, generation),
      );
      if (attempt.kind === "stale") {
        return;
      }
      if (attempt.kind === "cancelled") {
        setModelState("rules");
        setNotice(attempt.message);
        return;
      }
      if (attempt.kind === "rules_fallback") {
        suggestWithRules(attempt.message);
        return;
      }
      setSuggestion(attempt.result.text);
      setModelState("local_model");
      setNotice("Suggestion created by the opted-in local model. Review it before use.");
    } finally {
      requestLifecycle.finish(requestId);
      setActiveRequestId((current) => current === requestId ? null : current);
    }
  };

  const cancel = () => {
    if (!activeRequestId) return;
    invalidateActiveRequest();
    setNotice("Cancel requested. Rules remain available; the local request still has a hard timeout.");
  };

  const checkLocalModel = async () => {
    const requestId = newLocalModelRequestId();
    const generation = requestLifecycle.start(requestId);
    setActiveRequestId(requestId);
    setModelProbe("checking");
    setModelState("working");
    setNotice("Checking the configured runtime with a fixed, non-personal phrase…");
    try {
      const result = resolveLocalModelProbe(
        await probeLocalModel(localModel, requestId),
        requestLifecycle.isCurrent(requestId, generation),
      );
      if (result.kind === "stale") return;
      if (result.kind === "ready") {
        setModelProbe("ready");
        setModelState("local_model");
        setNotice(`${result.model} is ready on the selected loopback runtime. No editor content was sent.`);
      } else if (result.kind === "cancelled") {
        setModelProbe("idle");
        setModelState("rules");
        setNotice(result.message);
      } else {
        setModelProbe("unavailable");
        setModelState("fallback");
        setNotice(`${result.message} Rules remain available offline.`);
      }
    } finally {
      requestLifecycle.finish(requestId);
      setActiveRequestId((current) => current === requestId ? null : current);
    }
  };

  const voiceBusy =
    voice.phase === "checking" ||
    voice.phase === "requesting_permission" ||
    voice.phase === "recording" ||
    voice.phase === "transcribing";
  const interactionBusy = activeRequestId !== null || voiceBusy;

  const undo = () => {
    const previous = undoStack.at(-1);
    if (previous === undefined) return;
    setUndoStack((stack) => stack.slice(0, -1));
    editorRevision.current += 1;
    promptRef.current = previous;
    setPrompt(previous);
    setSuggestion(null);
    setNotice("Last editor change undone.");
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setNotice("Copied explicitly. Your OS or clipboard tools may retain or sync it.");
    } catch {
      setNotice("Copy is unavailable on this device. No content was sent.");
    }
  };

  const clearEditor = () => {
    invalidateActiveRequest();
    voiceController.current?.cancel();
    editorRevision.current += 1;
    promptRef.current = "";
    setPrompt("");
    setAssistantResponse("");
    setSuggestion(null);
    setUndoStack([]);
    setNotice("Editor, response context, suggestion, and undo history cleared from app state.");
  };

  const embedForLibrary = React.useCallback(async (text: string) => {
    if (!localModel.enabled) throw new Error("local_model_disabled");
    const result = await embedWithLocalModel(
      { ...localModel, model: embeddingModel },
      newLocalModelRequestId(),
      text,
    );
    return result.embedding;
  }, [embeddingModel, localModel]);

  const addLibraryContext = React.useCallback((context: string) => {
    const current = promptRef.current;
    const appended = appendTranscriptWithinUtf8Limit(
      current,
      `Context from a saved prompt:\n${context}`,
      promptByteLimit,
    );
    replacePrompt(appended.text);
    setNotice(appended.omitted
      ? "Saved context added locally; some text was omitted at the editor limit."
      : "Saved context added to the owned editor. Review it before use.");
    return { omitted: appended.omitted };
  }, [replacePrompt]);

  return (
    <>
    <section className="coach-panel" id="coach" aria-labelledby="coach-title">
      <div className="coach-heading">
        <div>
          <span className="eyebrow">Owned editor</span>
          <h2 id="coach-title">Shape the prompt before it leaves.</h2>
          <p>Five rewrite actions and a contextual next step, all inside this editor.</p>
        </div>
        <span className={`offline-badge model-${modelState}`}><i aria-hidden="true" />{localModelStatusLabel(modelState, localModel.enabled)}</span>
      </div>

      <details className="model-settings">
        <summary>Optional local model</summary>
        <div className="model-settings-grid">
          <label className="model-toggle">
            <input
              type="checkbox"
              checked={localModel.enabled}
              disabled={interactionBusy}
              onChange={(event) => {
                const enabled = event.target.checked;
                setLocalModel((config) => ({ ...config, enabled }));
                setModelProbe("idle");
                setModelState("rules");
                setNotice(enabled
                  ? "Enabling local-model access for this app session…"
                  : "Local-model use disabled. Rules remain available offline.");
                void setNativeLocalModelEnabled(enabled).then(() => {
                  if (enabled) {
                    setNotice("Local-model use is opted in for this app session. Nothing has been sent yet.");
                  }
                }).catch(() => {
                  setLocalModel((config) => ({ ...config, enabled: false }));
                  setNotice("Local-model access could not be enabled. Rules remain available offline.");
                });
              }}
            />
            <span><strong>Use a local runtime for explicit actions</strong><small>Off by default · Session only · Rules fallback stays on</small></span>
          </label>
          <label>
            Runtime
            <select
              value={localModel.runtime}
              disabled={!localModel.enabled || interactionBusy}
              onChange={(event) => {
                const runtime = event.target.value as LocalModelConfig["runtime"];
                setLocalModel((config) => ({
                  ...config,
                  runtime,
                  endpoint: runtime === "ollama" ? "http://127.0.0.1:11434" : "http://127.0.0.1:1234",
                }));
                setModelProbe("idle");
                setModelState("rules");
                setNotice("Local-model configuration changed. Check the runtime before sending editor content.");
              }}
            >
              <option value="ollama">Ollama</option>
              <option value="openai_compatible">LM Studio / OpenAI-compatible</option>
            </select>
          </label>
          <label>
            Numeric loopback endpoint
            <input
              type="url"
              value={localModel.endpoint}
              disabled={!localModel.enabled || interactionBusy}
              onChange={(event) => {
                setLocalModel((config) => ({ ...config, endpoint: event.target.value }));
                setModelProbe("idle");
                setModelState("rules");
                setNotice("Local-model configuration changed. Check the runtime before sending editor content.");
              }}
              spellCheck={false}
              autoComplete="off"
            />
          </label>
          <label>
            Installed model ID
            <input
              type="text"
              value={localModel.model}
              disabled={!localModel.enabled || interactionBusy}
              onChange={(event) => {
                setLocalModel((config) => ({ ...config, model: event.target.value }));
                setModelProbe("idle");
                setModelState("rules");
                setNotice("Local-model configuration changed. Check the runtime before sending editor content.");
              }}
              spellCheck={false}
              autoComplete="off"
            />
          </label>
          <label>
            Embedding model ID
            <input
              type="text"
              value={embeddingModel}
              disabled={!localModel.enabled || interactionBusy}
              onChange={(event) => {
                setEmbeddingModel(event.target.value);
                setNotice("Embedding configuration changed. Recall will use it only when you click Save or Recall.");
              }}
              spellCheck={false}
              autoComplete="off"
            />
          </label>
          <div className="model-check">
            <button type="button" disabled={!localModel.enabled || interactionBusy} onClick={() => void checkLocalModel()}>
              {modelProbe === "checking" ? "Checking runtime…" : "Check runtime"}
            </button>
            <span className={`model-check-${modelProbe}`} role="status">
              {modelProbe === "ready"
                ? "Ready for explicit actions"
                : modelProbe === "unavailable"
                  ? "Unavailable — check endpoint and model ID"
                  : "Sends only a fixed readiness phrase"}
            </span>
          </div>
        </div>
        <p>Measurably accepts only explicit numeric loopback HTTP endpoints. It sends no credentials, follows no redirects, ignores system proxies, and never falls back to a remote provider. Your local runtime may keep its own logs or history; configure that runtime separately.</p>
      </details>

      <div className="editor-toolbar">
        <label className="editor-label" htmlFor="prompt-editor">Your prompt</label>
        <div className="voice-controls">
          <button
            className={`voice-button ${voice.phase === "recording" ? "is-recording" : ""}`}
            type="button"
            aria-pressed={voice.phase === "recording"}
            disabled={activeRequestId !== null || voice.phase === "checking" || voice.phase === "requesting_permission" || voice.phase === "transcribing"}
            onClick={() => {
              if (voice.phase === "recording") void voiceController.current?.finish();
              else void voiceController.current?.start();
            }}
          >
            {voice.phase === "recording" ? <Mark name="stop" /> : <Mark name="mic" />}
            {voice.phase === "checking"
              ? "Checking local voice…"
              : voice.phase === "requesting_permission"
                ? "Waiting for permission…"
                : voice.phase === "recording"
                  ? "Stop recording"
                  : voice.phase === "transcribing"
                    ? "Transcribing locally…"
                    : "Start local voice"}
          </button>
          {voice.phase === "checking" || voice.phase === "requesting_permission" || voice.phase === "recording" || voice.phase === "transcribing" ? (
            <button className="voice-cancel" type="button" onClick={() => voiceController.current?.cancel()}>
              <Mark name="close" />Cancel
            </button>
          ) : null}
        </div>
      </div>
      <textarea
        id="prompt-editor"
        className="prompt-editor"
        value={prompt}
        onChange={(event) => {
          editorRevision.current += 1;
          invalidateActiveRequest();
          promptRef.current = event.target.value;
          setPrompt(event.target.value);
          setSuggestion(null);
          setNotice(null);
        }}
        placeholder="Write or paste a prompt here. Nothing is captured from other apps."
        spellCheck={false}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
      />
      <div className="editor-meta">
        <span>{new TextEncoder().encode(prompt).byteLength.toLocaleString()} / {promptByteLimit.toLocaleString()} UTF-8 bytes{assessment ? ` · ~${assessment.estimatedTokens.toLocaleString()} tokens` : ""}</span>
        <span>{localModel.enabled ? "Not saved · Sent only on click" : "Not saved · Not sent"}</span>
      </div>

      <div className={`prompt-assessment ${assessment ? "has-score" : "is-empty"}`}>
        {assessment ? (
          <>
            <div className="assessment-score" aria-label={`Prompt readiness score ${assessment.overall} out of 100`}>
              <strong>{assessment.overall}</strong><span>readiness</span>
            </div>
            <div className="assessment-detail">
              <div className="dimension-grid">
                {assessment.dimensions.map((dimension) => (
                  <div className="dimension-meter" key={dimension.id}>
                    <span>{dimension.name}</span><strong>{dimension.score}</strong>
                    <i aria-hidden="true"><b style={{ width: `${dimension.score}%` }} /></i>
                  </div>
                ))}
              </div>
              <div className="assessment-tip">
                <span>Best next improvements</span>
                <p>{assessment.recommendations.join(" ")}</p>
              </div>
            </div>
          </>
        ) : (
          <p>{prompt.trim()
            ? `This prompt exceeds the ${promptByteLimit.toLocaleString()}-byte local assessment limit.`
            : "Start writing to see a private, in-process readiness score and the two most useful improvements."}</p>
        )}
      </div>

      <div className={`voice-status voice-${voice.phase}`} role="status" aria-live="polite">
        {voice.phase === "recording" ? <i aria-hidden="true" /> : null}
        <span>{voice.message}</span>
        <strong>{voice.phase.replace("_", " ")}</strong>
      </div>

      <div className="action-row" aria-label="Prompt rewrite actions">
        {promptActions.map((action) => (
          <button key={action.id} type="button" title={action.description} disabled={interactionBusy} onClick={() => void rewrite(action.id)}>
            {action.label}
          </button>
        ))}
      </div>

      <details className="next-context">
        <summary>Recommend my next prompt</summary>
        <p>Paste the assistant’s latest response. Both fields stay in volatile app memory and are used only when you click Suggest.</p>
        <label className="editor-label" htmlFor="assistant-response">Latest assistant response</label>
        <textarea
          id="assistant-response"
          className="response-editor"
          value={assistantResponse}
          onChange={(event) => {
            editorRevision.current += 1;
            invalidateActiveRequest();
            setAssistantResponse(event.target.value);
            setSuggestion(null);
            setNotice(null);
          }}
          placeholder="Paste the latest response here…"
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
        />
        <div className="editor-meta">
          <span>{new TextEncoder().encode(assistantResponse).byteLength.toLocaleString()} / {assistantResponseByteLimit.toLocaleString()} UTF-8 bytes</span>
          <span>Used only on Suggest</span>
        </div>
        <div className="suggest-controls">
          <button className="suggest-button" type="button" disabled={interactionBusy} onClick={() => void suggest()}><Mark name="spark" />Suggest locally</button>
        </div>
      </details>

      {suggestion ? (
        <div className="suggestion-card" aria-live="polite">
          <span>Suggested next prompt</span>
          <p>{suggestion}</p>
          <button type="button" disabled={interactionBusy} onClick={() => replacePrompt(suggestion)}>Use in editor</button>
        </div>
      ) : null}

      <div className="editor-footer">
        <div className="editor-controls">
          <button type="button" onClick={undo} disabled={undoStack.length === 0 || interactionBusy}><Mark name="undo" />Undo</button>
          <button type="button" onClick={() => void copy()} disabled={!prompt}><Mark name="copy" />Copy</button>
          <button
            type="button"
            onClick={clearEditor}
            disabled={!canClearOwnedWorkbench({ prompt, assistantResponse, suggestion, undoDepth: undoStack.length })}
          >
            <Mark name="close" />Clear
          </button>
          {activeRequestId ? <button className="cancel-button" type="button" aria-label="Cancel active local model request" onClick={cancel}>Cancel local model</button> : null}
        </div>
        <span className="coach-notice" role="status">{notice ?? "Nothing is auto-sent or executed."}</span>
      </div>
      <p className="memory-note">JavaScript, HTTP clients, local-model runtimes, and operating-system audio services cannot guarantee immediate erasure of every prompt or audio byte from memory. Measurably does not persist this editor unless you explicitly save the current draft to the encrypted private library; it never persists model traffic or recordings. Explicit local-model actions transmit the current editor content only to the configured loopback process; voice uses only an explicitly enabled, authenticated loopback adapter with no browser-speech or cloud fallback. Copying places content on the operating-system clipboard, where clipboard tools may retain or sync it.</p>
    </section>
    {libraryDraft ? (
      <div className="library-handoff" role="status">
        <span><strong>Prompt popup draft staged</strong>Your Workbench draft is unchanged. Save or search with the staged draft below.</span>
        <button type="button" onClick={() => setLibraryDraft(null)}>Use Workbench draft instead</button>
      </div>
    ) : null}
    <PromptLibrary
      prompt={libraryDraft ?? prompt}
      sourceSurface={libraryDraft ? "composer_overlay" : "owned_editor"}
      onUsePrompt={(next) => {
        replacePrompt(next);
        setLibraryDraft(null);
      }}
      onAddContext={addLibraryContext}
      embeddingConfig={{
        enabled: localModel.enabled,
        runtime: localModel.runtime,
        endpoint: localModel.endpoint,
        model: embeddingModel,
      }}
      embedText={localModel.enabled ? embedForLibrary : undefined}
    />
    </>
  );
}

function App() {
  const [snapshot, setSnapshot] = React.useState<DesktopSnapshot | null>(null);
  const [setupStatus, setSetupStatus] = React.useState<DesktopSetupStatus | null>(null);
  const [composerOverlay, setComposerOverlay] = React.useState<ComposerOverlayStatus | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [nextSnapshot, nextSetupStatus, nextComposerOverlay] = await Promise.all([
        getDesktopSnapshot(),
        getDesktopSetupStatus(),
        getComposerOverlayStatus(),
      ]);
      setSnapshot(nextSnapshot);
      setSetupStatus(nextSetupStatus);
      setComposerOverlay(nextComposerOverlay);
    } catch {
      setSnapshot(null);
      setSetupStatus(null);
      setComposerOverlay(null);
      setError("The desktop shell did not answer. No prompt content was read or sent.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="wordmark" href="#overview" aria-label="Measurably overview">
          {/* The desktop renderer is Vite-based, so next/image is not available here. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/measurably-mark.svg"
            alt=""
            width={23}
            height={23}
            aria-hidden="true"
          />
          <span>Measurably</span>
        </a>
        <nav aria-label="Desktop sections">
          <a className="nav-link active" href="#overview"><Mark name="pulse" />Overview</a>
          <a className="nav-link" href="#coach"><Mark name="spark" />Coach</a>
          <a className="nav-link" href="#library"><Mark name="history" />Library</a>
          <a className="nav-link" href="#setup"><Mark name="setup" />Setup</a>
          <a className="nav-link" href="#history"><Mark name="history" />History</a>
          <a className="nav-link" href="#privacy"><Mark name="shield" />Privacy</a>
        </nav>
        <div className="phase-note">
          <span>Local foundation</span>
          <p>Capture remains off until a source is safely connected.</p>
        </div>
      </aside>

      <main id="overview">
        <header className="topbar">
          <div>
            <span className="section-name">Overview</span>
            <span className="platform-name">{snapshot?.platform ?? "Local device"}</span>
          </div>
          <button className="refresh-button" type="button" onClick={() => void refresh()} disabled={loading}>
            <Mark name="refresh" />
            {loading ? "Checking…" : "Refresh"}
          </button>
        </header>

        <div className="content">
          <section className="intro" aria-labelledby="page-title">
            <div>
              <h1 id="page-title">Your AI work,<br />measured locally.</h1>
              <p>Measurably keeps the signal—scores, source, and time—without putting your words in the activity record.</p>
            </div>
            <div className="privacy-seal" id="privacy" aria-label="Privacy mode: derived data only">
              <Mark name="shield" />
              <div><strong>Derived only</strong><span>Content stays out of history</span></div>
            </div>
          </section>

          {error ? (
            <section className="error-panel" role="alert">
              <div><strong>Local status unavailable</strong><p>{error}</p></div>
              <button type="button" onClick={() => void refresh()}>Try again</button>
            </section>
          ) : null}

          {!error && !snapshot ? (
            <section className="loading-panel" aria-live="polite">
              <span className="loading-line wide" /><span className="loading-line" />
              <p>Reading content-free local status…</p>
            </section>
          ) : null}

          <PromptCoach />

          {setupStatus && composerOverlay ? (
            <SetupPanel
              status={setupStatus}
              overlay={composerOverlay}
              onOverlayChange={setComposerOverlay}
            />
          ) : null}

          {snapshot ? (
            <>
              <section className="system-panel" aria-labelledby="system-title">
                <div className="panel-heading">
                  <div><h2 id="system-title">Local system</h2><p>What is actually available on this device</p></div>
                  <span className="mode-badge">{snapshot.privacy.dataClass.replace("_", " ")}</span>
                </div>
                <div className="status-list">
                  <StatusRow name="Persistent agent" status={snapshot.agent} />
                  <StatusRow name="Encrypted history" status={snapshot.encryptedStore} />
                  <StatusRow name="Capture sources" status={snapshot.adapters} />
                  <StatusRow name="Cloud network" status={snapshot.network} />
                </div>
                <div className="privacy-rail">
                  <span><i aria-hidden="true" />Automatic prompt storage<strong>No</strong></span>
                  <span><i aria-hidden="true" />Local model access<strong>Explicit opt-in</strong></span>
                  <span><i aria-hidden="true" />Private library<strong>Explicit saves only</strong></span>
                </div>
              </section>

              <section className="history-panel" id="history" aria-labelledby="history-title">
                <div className="panel-heading">
                  <div><h2 id="history-title">Recent activity</h2><p>Readiness signals, never prompt text</p></div>
                  <span className={`state-label state-${snapshot.history.state}`}>{stateLabels[snapshot.history.state]}</span>
                </div>
                {snapshot.history.events.length > 0 ? (
                  <ol className="event-list">
                    {snapshot.history.events.map((event) => <EventRow event={event} key={event.eventId} />)}
                  </ol>
                ) : (
                  <EmptyHistory snapshot={snapshot} />
                )}
              </section>
            </>
          ) : null}
        </div>
      </main>
    </div>
  );
}

const surface = new URLSearchParams(window.location.search).get("surface");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {surface === "composer-overlay" ? <ComposerOverlay /> : <App />}
  </React.StrictMode>
);
