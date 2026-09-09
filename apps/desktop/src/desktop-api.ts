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
  confidence: number | null;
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

export type SetupState = "ready" | "action_required" | "blocked" | "not_verified";

export type SetupStep = {
  id:
    | "owned_editor"
    | "companion_access"
    | "tray_access"
    | "agent_runtime"
    | "credentials"
    | "capture_adapters"
    | "focused_field"
    | "package_trust";
  state: SetupState;
  label: string;
  detail: string;
};

/**
 * A capability declaration for this build, not an inventory of other apps,
 * browser profiles, processes, or user files.
 */
export type DesktopSetupStatus = {
  schemaVersion: "desktop.setup.1";
  platform: string;
  releaseStage: "source_candidate";
  automaticCaptureEnabled: false;
  automaticSendEnabled: false;
  trustedInstallerAvailable: false;
  physicalAcceptance: "not_run";
  packageTargets: string[];
  companionModeEnabled: boolean;
  companionShortcut: string | null;
  companionTrayAvailable: boolean;
  steps: SetupStep[];
};

export type LocalVoiceRuntimeStatus = {
  schemaVersion: "local-voice.status.1";
  state: "ready" | "unavailable";
  runtime: "local_model" | "none";
  code:
    | "ready"
    | "disabled"
    | "invalid_config"
    | "runtime_unreachable"
    | "runtime_incompatible";
  maxAudioBytes: number;
  maxDurationMs: number;
  supportedMimeTypes: string[];
};

export type LocalVoiceTranscriptionRequest = {
  schemaVersion: "local-voice.transcribe.1";
  audio: Uint8Array;
  mimeType: string;
  locale: string;
};

export type LocalVoiceTranscription = {
  schemaVersion: "local-voice.transcript.1";
  transcript: string;
};

export interface DesktopVoiceRuntime {
  status(): Promise<LocalVoiceRuntimeStatus>;
  transcribe(request: LocalVoiceTranscriptionRequest): Promise<LocalVoiceTranscription>;
}

export function getDesktopSnapshot(): Promise<DesktopSnapshot> {
  return invoke<DesktopSnapshot>("desktop_snapshot");
}

export function getDesktopSetupStatus(): Promise<DesktopSetupStatus> {
  return invoke<DesktopSetupStatus>("desktop_setup_status");
}

export const desktopVoiceRuntime: DesktopVoiceRuntime = {
  status() {
    return invoke<LocalVoiceRuntimeStatus>("local_voice_status");
  },
  async transcribe(request) {
    // Tauri serializes this array for IPC. Keep our transport copy named and
    // clear it as soon as the invoke settles; framework-managed serialization
    // buffers remain subject to the best-effort limitation documented below.
    const transportAudio = Array.from(request.audio);
    try {
      return await invoke<LocalVoiceTranscription>("local_model_transcribe", {
        request: { ...request, audio: transportAudio },
      });
    } finally {
      transportAudio.fill(0);
    }
  },
};
