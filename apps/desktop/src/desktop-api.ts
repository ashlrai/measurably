import { invoke } from "@tauri-apps/api/core";

export type ComponentState = "ready" | "unavailable" | "disabled";

export type ComponentStatus = {
  state: ComponentState;
  code: string;
  label: string;
  detail: string;
};

export type HistorySourceFamily =
  | "measurably"
  | "codex"
  | "claude"
  | "chatgpt"
  | "gemini"
  | "grok"
  | "deepseek"
  | "perplexity"
  | "copilot"
  | "other_versioned";

export type HistorySourceSurface =
  | "cli"
  | "desktop"
  | "browser"
  | "terminal_host"
  | "explicit_editor"
  | "import";

export type HistoryTaskProfile =
  | "build"
  | "decide"
  | "create"
  | "operate"
  | "learn"
  | "unknown";

/**
 * A display-safe projection of a persisted event. It deliberately has no
 * prompt, completion, file, command, or free-form text fields.
 */
export type DerivedHistoryEvent = {
  eventId: string;
  occurredAt: string;
  sourceFamily: HistorySourceFamily;
  sourceSurface: HistorySourceSurface;
  taskProfile: HistoryTaskProfile;
  readinessOverall: number;
  confidence: number;
  engineVersion: string;
};

export type DesktopSnapshot = {
  schemaVersion: "desktop.snapshot.1";
  platform: string;
  agent: ComponentStatus;
  encryptedStore: ComponentStatus;
  adapters: ComponentStatus;
  network: ComponentStatus;
  history: {
    state: ComponentState;
    limit: number;
    events: DerivedHistoryEvent[];
  };
  privacy: {
    dataClass: "derived_only";
    contentStored: false;
    contentTransmitted: false;
  };
};

export function getDesktopSnapshot(): Promise<DesktopSnapshot> {
  return invoke<DesktopSnapshot>("desktop_snapshot");
}
