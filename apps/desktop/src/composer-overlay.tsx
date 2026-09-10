import React from "react";
import {
  dismissComposerOverlay,
  openPromptVaultWithDraft,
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

type OverlayPhase = "idle" | "reading" | "review" | "applying" | "error";

const rewriteMessages: Record<PromptAction, string> = {
  enhance: "More signal, less mind reading. Review before applying.",
  polish: "Rough edges evicted. Review before applying.",
  formalize: "Tie straightened; meaning intact. Review before applying.",
  shorten: "The verbal hedges have been trimmed. Review before applying.",
  structure: "Now the idea has shelves. Review before applying.",
};

function scoreVerdict(score: number): string {
  if (score >= 90) return "This prompt brought receipts.";
  if (score >= 75) return "Strong draft. Tiny tune-up territory.";
  if (score >= 55) return "Good bones. A sharper brief will help.";
  return "The idea is there. It just needs a map.";
}

function ComposerMark() {
  return (
    // The desktop renderer is Vite-based, so next/image is not available here.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className="composer-mark"
      src="/measurably-mark.svg"
      alt=""
      width={32}
      height={32}
      aria-hidden="true"
    />
  );
}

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
  const reviewRef = React.useRef<HTMLElement>(null);
  const [phase, setPhase] = React.useState<OverlayPhase>("idle");
  const [session, setSession] = React.useState<OverlaySession | null>(null);
  const [activeAction, setActiveAction] = React.useState<PromptAction | null>(null);
  const [message, setMessage] = React.useState("Tiny coach. Zero cloud gossip.");
  const baselineAssessment = React.useMemo(
    () => session ? assessOwnedPrompt(session.original) : null,
    [session],
  );
  const assessment = React.useMemo(
    () => session ? assessOwnedPrompt(session.preview) : null,
    [session],
  );
  const changed = Boolean(session && session.preview !== session.original);
  const scoreDelta = assessment && baselineAssessment
    ? assessment.overall - baselineAssessment.overall
    : 0;

  const clearSession = React.useCallback(() => {
    setSession(null);
    setActiveAction(null);
    setPhase("idle");
    setMessage("Tiny coach. Zero cloud gossip.");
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

  React.useEffect(() => {
    if (session?.applyToken) {
      reviewRef.current?.focus();
    }
  }, [session?.applyToken]);

  const inspect = async () => {
    setPhase("reading");
    setMessage("Measuring this draft once — locally, obviously.");
    try {
      const result = await readComposerPrompt();
      setSession({
        sourceApp: result.sourceApp,
        original: result.prompt,
        preview: result.prompt,
        applyToken: result.applyToken,
      });
      setActiveAction(null);
      setPhase("review");
      setMessage("Measured locally. Nothing saved.");
      await resizeComposerOverlay(440);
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
      setActiveAction(action);
      setPhase("review");
      setMessage(rewriteMessages[action]);
    } catch (error) {
      setPhase("error");
      setMessage(contentFreeCoachError(error));
    }
  };

  const restoreOriginal = () => {
    if (!session) return;
    setSession((current) => current ? { ...current, preview: current.original } : current);
    setActiveAction(null);
    setPhase("review");
    setMessage("Original restored. No hard feelings.");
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

  const openLibrary = async () => {
    if (!session) return;
    setMessage("Opening the private library. Nothing is saved or searched yet.");
    try {
      await openPromptVaultWithDraft(session.preview);
      await dismiss();
    } catch {
      setPhase("error");
      setMessage("The private library could not open. Nothing was saved.");
    }
  };

  if (!session) {
    return (
      <main
        className={`composer-pill composer-${phase}`}
        aria-busy={phase === "reading"}
        aria-label="Measurably prompt coach"
      >
        <ComposerMark />
        <span className="composer-pill-copy">
          <strong>Measurably</strong>
          <small
            role={phase === "error" ? "alert" : "status"}
            aria-live={phase === "error" ? "assertive" : "polite"}
          >
            {message}
          </small>
        </span>
        <button className="composer-primary" type="button" disabled={phase === "reading"} onClick={() => void inspect()}>
          <span aria-hidden="true">✦</span>
          {phase === "reading" ? "Reading…" : "Improve"}
        </button>
      </main>
    );
  }

  return (
    <main
      ref={reviewRef}
      tabIndex={-1}
      className={`composer-card composer-${phase}`}
      aria-busy={phase === "applying"}
      aria-label={`Measurably coaching for ${session.sourceApp}`}
    >
      <header>
        <ComposerMark />
        <div className="composer-identity">
          <strong>Measurably</strong>
          <small><span>{session.sourceApp}</span><i aria-hidden="true" />Local rules</small>
        </div>
        <button className="composer-close" type="button" aria-label="Dismiss prompt coach" onClick={() => void dismiss()}>×</button>
      </header>

      <section
        className="composer-score"
        aria-label={assessment ? `Prompt readiness ${assessment.overall} out of 100` : "Prompt score unavailable"}
      >
        <div
          className="composer-score-dial"
          style={{ "--composer-score": `${assessment?.overall ?? 0}%` } as React.CSSProperties}
          aria-hidden="true"
        >
          <strong>{assessment?.overall ?? "—"}</strong>
          <small>/100</small>
        </div>
        <div className="composer-score-copy">
          <span>Prompt readiness{changed && scoreDelta !== 0 ? ` · ${scoreDelta > 0 ? "+" : ""}${scoreDelta}` : ""}</span>
          <strong>{assessment ? scoreVerdict(assessment.overall) : "Score unavailable"}</strong>
          <p>{assessment?.recommendations[0] ?? "This draft could not be scored locally."}</p>
        </div>
      </section>

      <div className="composer-actions" role="group" aria-label="Prompt improvement actions">
        {promptActions.map((action) => (
          <button
            className={activeAction === action.id ? "is-active" : undefined}
            key={action.id}
            type="button"
            title={action.description}
            aria-label={`${action.label}: ${action.description}`}
            aria-pressed={activeAction === action.id}
            disabled={phase === "applying"}
            onClick={() => rewrite(action.id)}
          >
            {action.label}
          </button>
        ))}
      </div>

      <div className="composer-preview-heading">
        <label htmlFor="composer-preview">{changed ? "Improved preview" : "Current draft"}</label>
        {changed ? <button type="button" onClick={restoreOriginal}>Keep original</button> : <span>Choose a rewrite above</span>}
      </div>
      <textarea
        id="composer-preview"
        value={session.preview}
        readOnly
        aria-label={changed ? "Improved prompt preview" : "Current prompt preview"}
      />

      <footer>
        <button className="composer-library" type="button" disabled={phase === "applying"} onClick={() => void openLibrary()}>
          Save / Recall
        </button>
        <span
          role={phase === "error" ? "alert" : "status"}
          aria-live={phase === "error" ? "assertive" : "polite"}
        >
          {message}
        </span>
        <button className="composer-primary" type="button" disabled={phase === "applying" || !changed} onClick={() => void apply()}>
          {phase === "applying" ? "Applying…" : changed ? `Apply to ${session.sourceApp}` : "Choose a rewrite"}
        </button>
      </footer>
      <p className="composer-boundary">
        <span>Current draft only · not persisted</span>
        <span>Apply edits the composer · never submits</span>
      </p>
    </main>
  );
}
