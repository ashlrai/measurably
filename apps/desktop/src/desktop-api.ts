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

export type ComposerOverlayStatus = {
  schemaVersion: "composer-overlay.status.1";
  platform: string;
  support: "available" | "unavailable";
  permission: "granted" | "required" | "unsupported";
  enabled: boolean;
  supportedApps: string[];
  observesPromptContent: false;
  readsOnExplicitAction: true;
  automaticSendEnabled: false;
};

export type ComposerPrompt = {
  schemaVersion: "composer-prompt.1";
  sourceApp: string;
  prompt: string;
  applyToken: string;
};

export type ComposerWriteReceipt = {
  schemaVersion: "composer-write.1";
  sourceApp: string;
  replaced: true;
  automaticSend: false;
};

export function getComposerOverlayStatus(): Promise<ComposerOverlayStatus> {
  return invoke<ComposerOverlayStatus>("composer_overlay_status");
}

export function requestComposerOverlayAccess(): Promise<ComposerOverlayStatus> {
  return invoke<ComposerOverlayStatus>("composer_overlay_request_access");
}

export function setComposerOverlayEnabled(enabled: boolean): Promise<ComposerOverlayStatus> {
  return invoke<ComposerOverlayStatus>("composer_overlay_set_enabled", { enabled });
}

export function readComposerPrompt(): Promise<ComposerPrompt> {
  return invoke<ComposerPrompt>("composer_overlay_read_prompt");
}

export function replaceComposerPrompt(prompt: string, applyToken: string): Promise<ComposerWriteReceipt> {
  return invoke<ComposerWriteReceipt>("composer_overlay_replace_prompt", { prompt, applyToken });
}

export function resizeComposerOverlay(height: number): Promise<void> {
  return invoke<void>("composer_overlay_resize", { height });
}

export function dismissComposerOverlay(): Promise<void> {
  return invoke<void>("composer_overlay_dismiss");
}

export type PromptVaultState = "disabled" | "locked" | "ready";

export type PromptVaultSourceSurface = "owned_editor" | "composer_overlay" | "manual_note";

export type PromptVaultStatus = {
  schemaVersion: "prompt-vault.status.1";
  state: PromptVaultState;
  code: string;
  itemCount: number;
  contentStored: boolean;
  embeddingsStored: boolean;
};

export type PromptVaultEmbedding = {
  runtime: "ollama" | "openai_compatible";
  model: string;
  vector: number[];
};

export type PromptVaultItemSummary = {
  id: string;
  title: string;
  sourceSurface: PromptVaultSourceSurface;
  createdAtMs: number;
  updatedAtMs: number;
  indexed: boolean;
  embeddingRuntime: "ollama" | "openai_compatible" | null;
  embeddingModel: string | null;
};

export type PromptVaultItem = PromptVaultItemSummary & {
  prompt: string;
};

export type PromptVaultSearchResult = {
  item: PromptVaultItem;
  matchKind: "semantic" | "keyword";
  similarity: number | null;
};

export type SavePromptVaultItemRequest = {
  title: string;
  prompt: string;
  sourceSurface: PromptVaultSourceSurface;
  embedding?: PromptVaultEmbedding;
};

export type SearchPromptVaultRequest = {
  query: string;
  embedding?: number[];
  runtime?: "ollama" | "openai_compatible";
  model?: string;
};

export function getPromptVaultStatus(): Promise<PromptVaultStatus> {
  return invoke<PromptVaultStatus>("prompt_vault_status");
}

export function listPromptVaultItems(): Promise<PromptVaultItemSummary[]> {
  return invoke<PromptVaultItemSummary[]>("prompt_vault_list");
}

export function getPromptVaultItem(id: string): Promise<PromptVaultItem | null> {
  return invoke<PromptVaultItem | null>("prompt_vault_get", { id });
}

export function savePromptVaultItem(request: SavePromptVaultItemRequest): Promise<PromptVaultItem> {
  return invoke<PromptVaultItem>("prompt_vault_save", { request });
}

export function deletePromptVaultItem(id: string): Promise<boolean> {
  return invoke<boolean>("prompt_vault_delete", { id });
}

export type PromptVaultEraseResult = {
  keyRevoked: boolean;
  encryptedFilesRemoved: boolean;
};

export function deletePromptVaultLibrary(confirmation: string): Promise<PromptVaultEraseResult> {
  return invoke<PromptVaultEraseResult>("prompt_vault_delete_all", { confirmation });
}

export function searchPromptVault(request: SearchPromptVaultRequest): Promise<PromptVaultSearchResult[]> {
  return invoke<PromptVaultSearchResult[]>("prompt_vault_search", { request });
}

export function openPromptVaultWithDraft(prompt: string): Promise<void> {
  return invoke<void>("prompt_vault_open_library", { prompt });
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
