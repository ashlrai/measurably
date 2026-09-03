import type {
  LocalSpeechErrorEvent,
  LocalSpeechRecognition,
  LocalSpeechResultEvent,
} from "./local-speech";

// The start event follows browser permission UI, so leave enough time for a
// person to review that prompt while still bounding a stuck recognizer.
export const LOCAL_SPEECH_START_TIMEOUT_MS = 60_000;
export const LOCAL_SPEECH_MAX_LISTENING_MS = 90_000;
export const LOCAL_SPEECH_FINISH_TIMEOUT_MS = 3_000;

export type LocalSpeechRuntimeError =
  | "permission_denied"
  | "microphone_unavailable"
  | "no_speech"
  | "language_unsupported"
  | "local_service_unavailable"
  | "aborted"
  | "unknown";

export type LocalSpeechFinishReason = "user" | "duration_limit";

export type LocalSpeechStopReason =
  | "finished"
  | "duration_limit"
  | "cancelled"
  | "page_hidden"
  | "start_timeout"
  | "finish_timeout"
  | "start_failed"
  | "stop_failed"
  | "ended"
  | { runtimeError: LocalSpeechRuntimeError };

export interface LocalSpeechSessionCallbacks {
  onStarted(): void;
  onFinishing(reason: LocalSpeechFinishReason): void;
  onResult(event: LocalSpeechResultEvent): void;
  onStopped(reason: LocalSpeechStopReason): void;
}

export interface LocalSpeechSession {
  start(): void;
  finish(): void;
  cancel(reason?: "cancelled" | "page_hidden"): void;
  dispose(): void;
}

interface LocalSpeechSessionOptions {
  startTimeoutMs?: number;
  maxListeningMs?: number;
  finishTimeoutMs?: number;
}

export function classifyLocalSpeechError(error?: string): LocalSpeechRuntimeError {
  switch (error) {
    case "not-allowed":
      return "permission_denied";
    case "service-not-allowed":
      return "local_service_unavailable";
    case "audio-capture":
      return "microphone_unavailable";
    case "no-speech":
      return "no_speech";
    case "language-not-supported":
    case "language-unavailable":
      return "language_unsupported";
    case "network":
      return "local_service_unavailable";
    case "aborted":
      return "aborted";
    default:
      return "unknown";
  }
}

/**
 * Bounds a single on-device recognition session. This controller never stores,
 * logs, or transmits transcript content; results exist only long enough to be
 * handed to the caller.
 */
export function createLocalSpeechSession(
  recognition: LocalSpeechRecognition,
  callbacks: LocalSpeechSessionCallbacks,
  options: LocalSpeechSessionOptions = {}
): LocalSpeechSession {
  const startTimeoutMs = options.startTimeoutMs ?? LOCAL_SPEECH_START_TIMEOUT_MS;
  const maxListeningMs = options.maxListeningMs ?? LOCAL_SPEECH_MAX_LISTENING_MS;
  const finishTimeoutMs = options.finishTimeoutMs ?? LOCAL_SPEECH_FINISH_TIMEOUT_MS;

  let terminal = false;
  let startRequested = false;
  let started = false;
  let finishReason: LocalSpeechFinishReason | null = null;
  let startTimer: ReturnType<typeof setTimeout> | undefined;
  let listeningTimer: ReturnType<typeof setTimeout> | undefined;
  let finishTimer: ReturnType<typeof setTimeout> | undefined;

  const clearTimers = () => {
    if (startTimer !== undefined) clearTimeout(startTimer);
    if (listeningTimer !== undefined) clearTimeout(listeningTimer);
    if (finishTimer !== undefined) clearTimeout(finishTimer);
    startTimer = undefined;
    listeningTimer = undefined;
    finishTimer = undefined;
  };

  const detach = () => {
    recognition.onstart = null;
    recognition.onend = null;
    recognition.onresult = null;
    recognition.onerror = null;
  };

  const complete = (reason: LocalSpeechStopReason, notify = true) => {
    if (terminal) return;
    terminal = true;
    clearTimers();
    detach();
    if (notify) callbacks.onStopped(reason);
  };

  const safeAbort = () => {
    try {
      recognition.abort();
    } catch {
      // The session is already terminal; a browser-specific abort error is safe.
    }
  };

  const abortAndComplete = (reason: LocalSpeechStopReason, notify = true) => {
    if (terminal) return;
    terminal = true;
    clearTimers();
    detach();
    safeAbort();
    if (notify) callbacks.onStopped(reason);
  };

  const beginFinish = (reason: LocalSpeechFinishReason) => {
    if (terminal || finishReason) return;
    finishReason = reason;
    if (listeningTimer !== undefined) clearTimeout(listeningTimer);
    listeningTimer = undefined;
    callbacks.onFinishing(reason);
    finishTimer = setTimeout(() => {
      abortAndComplete("finish_timeout");
    }, finishTimeoutMs);
    try {
      recognition.stop();
    } catch {
      abortAndComplete("stop_failed");
    }
  };

  recognition.onstart = () => {
    if (terminal || started) return;
    started = true;
    if (startTimer !== undefined) clearTimeout(startTimer);
    startTimer = undefined;
    callbacks.onStarted();
    listeningTimer = setTimeout(() => beginFinish("duration_limit"), maxListeningMs);
  };

  recognition.onresult = (event) => {
    if (!terminal) callbacks.onResult(event);
  };

  recognition.onerror = (event: LocalSpeechErrorEvent) => {
    if (terminal) return;
    abortAndComplete({ runtimeError: classifyLocalSpeechError(event.error) });
  };

  recognition.onend = () => {
    if (terminal) return;
    complete(
      finishReason === "duration_limit"
        ? "duration_limit"
        : finishReason === "user"
          ? "finished"
          : "ended"
    );
  };

  return {
    start() {
      if (terminal || startRequested) return;
      startRequested = true;
      startTimer = setTimeout(() => {
        abortAndComplete("start_timeout");
      }, startTimeoutMs);
      try {
        recognition.start();
      } catch {
        abortAndComplete("start_failed");
      }
    },
    finish() {
      if (terminal) return;
      if (!started) {
        abortAndComplete("cancelled");
        return;
      }
      beginFinish("user");
    },
    cancel(reason = "cancelled") {
      abortAndComplete(reason);
    },
    dispose() {
      abortAndComplete("cancelled", false);
    },
  };
}
