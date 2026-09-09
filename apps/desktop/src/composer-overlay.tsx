import React from "react";
import {
  dismissComposerOverlay,
  readComposerPrompt,
  replaceComposerPrompt,
  resizeComposerOverlay,
} from "./desktop-api";
import {
  assessOwnedPrompt,
  contentFreeCoachError,
  promptActions,
  rewriteOwnedPrompt,
  type PromptAction,
} from "./prompt-coach";

type OverlaySession = {
  sourceApp: string;
  original: string;
  preview: string;
  applyToken: string;
};

function errorMessage(error: unknown): string {
  const code = typeof error === "string" ? error : error instanceof Error ? error.message : "";
  if (code.includes("prompt_empty")) return "Start typing in the prompt box first.";
  if (code.includes("prompt_too_long")) return "This draft is over the 10,000-byte local limit.";
  if (code.includes("focused_composer_changed") || code.includes("apply_capability_invalid")) {
    return "The prompt changed. Open Improve again to review the latest draft.";
  }
  if (code.includes("application_identity_unverified")) return "This app build could not be verified.";
  return "This prompt box is no longer available. Nothing was changed.";
}

export function ComposerOverlay() {
  const [phase, setPhase] = React.useState<"idle" | "reading" | "review" | "applying" | "error">("idle");
  const [session, setSession] = React.useState<OverlaySession | null>(null);
  const [message, setMessage] = React.useState("Private local coaching");
  const assessment = React.useMemo(
    () => session ? assessOwnedPrompt(session.original) : null,
    [session],
  );

  const clearSession = React.useCallback(() => {
    setSession(null);
    setPhase("idle");
    setMessage("Private local coaching");
  }, []);

  const dismiss = React.useCallback(async () => {
    clearSession();
    await dismissComposerOverlay().catch(() => undefined);
  }, [clearSession]);

  React.useEffect(() => {
    document.documentElement.classList.add("composer-overlay-document");
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        void dismiss();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.documentElement.classList.remove("composer-overlay-document");
      window.removeEventListener("keydown", onKeyDown);
      setSession(null);
    };
  }, [dismiss]);

  const inspect = async () => {
    setPhase("reading");
    setMessage("Reading this draft once…");
    try {
      const result = await readComposerPrompt();
      setSession({
        sourceApp: result.sourceApp,
        original: result.prompt,
        preview: result.prompt,
        applyToken: result.applyToken,
      });
      setPhase("review");
      setMessage("Measured locally · not saved");
      await resizeComposerOverlay(356);
    } catch (error) {
      setSession(null);
      setPhase("error");
      setMessage(errorMessage(error));
    }
  };

  const rewrite = (action: PromptAction) => {
    if (!session) return;
    try {
      const result = rewriteOwnedPrompt(session.original, action);
      setSession((current) => current ? { ...current, preview: result.prompt } : current);
      setMessage(`${action[0].toUpperCase()}${action.slice(1)} preview · review before Apply`);
    } catch (error) {
      setMessage(contentFreeCoachError(error));
    }
  };

  const apply = async () => {
    if (!session) return;
    setPhase("applying");
    setMessage("Revalidating the unchanged draft…");
    try {
      await replaceComposerPrompt(session.preview, session.applyToken);
      clearSession();
    } catch (error) {
      setPhase("error");
      setMessage(errorMessage(error));
      setSession(null);
      await resizeComposerOverlay(54).catch(() => undefined);
    }
  };

  if (!session) {
    return (
      <main className={`composer-pill composer-${phase}`} aria-label="Measurably prompt coach">
        <span className="composer-mark" aria-hidden="true"><i /><i /><i /></span>
        <span className="composer-pill-copy">
          <strong>Measurably</strong>
          <small role="status">{message}</small>
        </span>
        <button type="button" disabled={phase === "reading"} onClick={() => void inspect()}>
          {phase === "reading" ? "Reading…" : "Improve"}
        </button>
      </main>
    );
  }

  return (
    <main className="composer-card" aria-label={`Measurably coaching for ${session.sourceApp}`}>
      <header>
        <span className="composer-mark" aria-hidden="true"><i /><i /><i /></span>
        <div><strong>Measurably</strong><small>{session.sourceApp} · Local Rules</small></div>
        <button className="composer-close" type="button" aria-label="Dismiss prompt coach" onClick={() => void dismiss()}>×</button>
      </header>
      <section className="composer-score" aria-label={assessment ? `Prompt readiness ${assessment.overall} out of 100` : "Prompt score unavailable"}>
        <strong>{assessment?.overall ?? "—"}</strong>
        <div><span>Prompt readiness</span><p>{assessment?.recommendations.join(" ") ?? "This draft could not be scored locally."}</p></div>
      </section>
      <div className="composer-actions" aria-label="Prompt improvement actions">
        {promptActions.map((action) => (
          <button key={action.id} type="button" onClick={() => rewrite(action.id)}>{action.label}</button>
        ))}
      </div>
      <label className="composer-preview-label" htmlFor="composer-preview">Preview</label>
      <textarea id="composer-preview" value={session.preview} readOnly aria-label="Improved prompt preview" />
      <footer>
        <span role="status">{message}</span>
        <button type="button" disabled={phase === "applying"} onClick={() => void apply()}>
          {phase === "applying" ? "Applying…" : `Apply to ${session.sourceApp}`}
        </button>
      </footer>
      <p className="composer-boundary">Current draft only · not stored · no chat history · never sends</p>
    </main>
  );
}
