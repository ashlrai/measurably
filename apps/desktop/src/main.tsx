import React from "react";
import ReactDOM from "react-dom/client";
import {
  desktopVoiceRuntime,
  getDesktopSnapshot,
  type ComponentState,
  type ComponentStatus,
  type DerivedHistoryEvent,
  type DesktopSnapshot,
} from "./desktop-api";
import { getEmptyHistoryState } from "./history-empty-state";
import {
  assistantResponseByteLimit,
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
import "./styles.css";

const stateLabels: Record<ComponentState, string> = {
  ready: "Ready",
  unavailable: "Unavailable",
  disabled: "Disabled",
};

function Mark({ name }: { name: "pulse" | "history" | "shield" | "refresh" | "spark" | "copy" | "undo" | "mic" | "stop" | "close" }) {
  const paths = {
    pulse: <path d="M3 12h4l2.2-5 4 10 2.3-5H21" />,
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
        <span>{event.confidence}% confidence</span>
      </div>
    </li>
  );
}

function EmptyHistory({ snapshot }: { snapshot: DesktopSnapshot }) {
  const state = getEmptyHistoryState(snapshot);

  return (
    <div className="empty-history">
      <div className="empty-mark" aria-hidden="true"><span /><span /><span /></div>
      <div>
        <h3>{state.title}</h3>
        <p>{state.detail}</p>
      </div>
    </div>
  );
}

function PromptCoach() {
  const [prompt, setPrompt] = React.useState("");
  const [assistantResponse, setAssistantResponse] = React.useState("");
  const [undoStack, setUndoStack] = React.useState<string[]>([]);
  const [suggestion, setSuggestion] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [voice, setVoice] = React.useState<VoiceInputView>({
    phase: "idle",
    message: "Voice is checked only when you start recording.",
  });
  const voiceController = React.useRef<VoiceInputController | null>(null);
  const promptRef = React.useRef(prompt);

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
  }, []);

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

  const replacePrompt = React.useCallback((next: string) => {
    if (prompt !== next) setUndoStack((stack) => [...stack.slice(-19), prompt]);
    promptRef.current = next;
    setPrompt(next);
    setSuggestion(null);
  }, [prompt]);

  const rewrite = (action: PromptAction) => {
    try {
      const result = rewriteOwnedPrompt(prompt, action);
      replacePrompt(result.prompt);
      setNotice(result.changed ? `${action[0].toUpperCase()}${action.slice(1)} applied locally.` : "No local changes were needed.");
    } catch (error) {
      setNotice(contentFreeCoachError(error));
    }
  };

  const suggest = () => {
    try {
      const result = suggestFromOwnedContext(prompt, assistantResponse);
      setSuggestion(result.prompt);
      setNotice("Suggestion created locally. Review it before using it.");
    } catch (error) {
      setSuggestion(null);
      setNotice(contentFreeCoachError(error));
    }
  };

  const undo = () => {
    const previous = undoStack.at(-1);
    if (previous === undefined) return;
    setUndoStack((stack) => stack.slice(0, -1));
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

  return (
    <section className="coach-panel" id="coach" aria-labelledby="coach-title">
      <div className="coach-heading">
        <div>
          <span className="eyebrow">Owned editor</span>
          <h2 id="coach-title">Shape the prompt before it leaves.</h2>
          <p>Five deterministic actions and a contextual next step, all inside this editor.</p>
        </div>
        <span className="offline-badge"><i aria-hidden="true" />Rules · Offline</span>
      </div>

      <div className="editor-toolbar">
        <label className="editor-label" htmlFor="prompt-editor">Your prompt</label>
        <div className="voice-controls">
          <button
            className={`voice-button ${voice.phase === "recording" ? "is-recording" : ""}`}
            type="button"
            aria-pressed={voice.phase === "recording"}
            disabled={voice.phase === "checking" || voice.phase === "requesting_permission" || voice.phase === "transcribing"}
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
        onChange={(event) => { promptRef.current = event.target.value; setPrompt(event.target.value); setSuggestion(null); setNotice(null); }}
        placeholder="Write or paste a prompt here. Nothing is captured from other apps."
        spellCheck={false}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
      />
      <div className="editor-meta">
        <span>{new TextEncoder().encode(prompt).byteLength.toLocaleString()} / {promptByteLimit.toLocaleString()} UTF-8 bytes</span>
        <span>Not saved · Not sent</span>
      </div>

      <div className={`voice-status voice-${voice.phase}`} role="status" aria-live="polite">
        {voice.phase === "recording" ? <i aria-hidden="true" /> : null}
        <span>{voice.message}</span>
        <strong>{voice.phase.replace("_", " ")}</strong>
      </div>

      <div className="action-row" aria-label="Prompt rewrite actions">
        {promptActions.map((action) => (
          <button key={action.id} type="button" title={action.description} onClick={() => rewrite(action.id)}>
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
          onChange={(event) => { setAssistantResponse(event.target.value); setSuggestion(null); setNotice(null); }}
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
        <button className="suggest-button" type="button" onClick={suggest}><Mark name="spark" />Suggest locally</button>
      </details>

      {suggestion ? (
        <div className="suggestion-card" aria-live="polite">
          <span>Suggested next prompt</span>
          <p>{suggestion}</p>
          <button type="button" onClick={() => replacePrompt(suggestion)}>Use in editor</button>
        </div>
      ) : null}

      <div className="editor-footer">
        <div className="editor-controls">
          <button type="button" onClick={undo} disabled={undoStack.length === 0}><Mark name="undo" />Undo</button>
          <button type="button" onClick={() => void copy()} disabled={!prompt}><Mark name="copy" />Copy</button>
        </div>
        <span className="coach-notice" role="status">{notice ?? "Nothing is auto-sent or executed."}</span>
      </div>
      <p className="memory-note">JavaScript runtimes cannot guarantee immediate erasure of prompt or audio bytes from memory. Measurably does not persist this editor or recordings. Voice uses only an explicitly enabled, authenticated loopback runtime; there is no browser speech or cloud fallback. Copying places content on the operating-system clipboard, where clipboard tools may retain or sync it.</p>
    </section>
  );
}

function App() {
  const [snapshot, setSnapshot] = React.useState<DesktopSnapshot | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setSnapshot(await getDesktopSnapshot());
    } catch {
      setSnapshot(null);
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
          <span className="wordmark-glyph" aria-hidden="true"><i /><i /><i /></span>
          <span>Measurably</span>
        </a>
        <nav aria-label="Desktop sections">
          <a className="nav-link active" href="#overview"><Mark name="pulse" />Overview</a>
          <a className="nav-link" href="#coach"><Mark name="spark" />Coach</a>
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
                  <StatusRow name="Network" status={snapshot.network} />
                </div>
                <div className="privacy-rail">
                  <span><i aria-hidden="true" />Prompt content stored<strong>No</strong></span>
                  <span><i aria-hidden="true" />Prompt content transmitted<strong>No</strong></span>
                  <span><i aria-hidden="true" />History type<strong>Derived events</strong></span>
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

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
