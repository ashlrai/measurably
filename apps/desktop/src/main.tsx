import React from "react";
import ReactDOM from "react-dom/client";
import {
  getDesktopSnapshot,
  type ComponentState,
  type ComponentStatus,
  type DerivedHistoryEvent,
  type DesktopSnapshot,
} from "./desktop-api";
import { getEmptyHistoryState } from "./history-empty-state";
import "./styles.css";

const stateLabels: Record<ComponentState, string> = {
  ready: "Ready",
  unavailable: "Unavailable",
  disabled: "Disabled",
};

function Mark({ name }: { name: "pulse" | "history" | "shield" | "refresh" }) {
  const paths = {
    pulse: <path d="M3 12h4l2.2-5 4 10 2.3-5H21" />,
    history: <><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></>,
    shield: <path d="M12 3 5 6v5c0 4.6 2.8 8.4 7 10 4.2-1.6 7-5.4 7-10V6l-7-3Zm-3 9 2 2 4-4" />,
    refresh: <><path d="M20 7v5h-5" /><path d="M4.8 17A8 8 0 0 0 20 12M4 12A8 8 0 0 1 19.2 7" /></>,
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
