import type {
  DesktopVoiceRuntime,
  LocalVoiceRuntimeStatus,
} from "./desktop-api";

export const DESKTOP_VOICE_MAX_DURATION_MS = 60_000;
export const DESKTOP_VOICE_MAX_AUDIO_BYTES = 4 * 1024 * 1024;
export const DESKTOP_VOICE_MAX_TRANSCRIPT_BYTES = 10_000;

export type VoiceInputPhase =
  | "idle"
  | "checking"
  | "requesting_permission"
  | "recording"
  | "transcribing"
  | "unavailable"
  | "error";

export type VoiceInputView = {
  phase: VoiceInputPhase;
  message: string;
};

export type CapturedVoiceAudio = {
  bytes: Uint8Array;
  mimeType: string;
};

export interface VoiceCapture {
  stop(): Promise<CapturedVoiceAudio>;
  cancel(): void;
}

export type VoiceCaptureFactory = (
  maximumBytes: number,
  supportedMimeTypes: readonly string[]
) => Promise<VoiceCapture>;

export interface VoiceInputController {
  start(): Promise<void>;
  finish(): Promise<void>;
  cancel(): void;
  dispose(): void;
  phase(): VoiceInputPhase;
}

type VoiceControllerDependencies = {
  runtime: DesktopVoiceRuntime;
  capture: VoiceCaptureFactory;
  locale: () => string;
  onView(view: VoiceInputView): void;
  onTranscript(transcript: string): void;
  maximumDurationMs?: number;
};

const transcriptEncoder = new TextEncoder();
const UNSAFE_TRANSCRIPT_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;

function stableRuntimeMessage(status: LocalVoiceRuntimeStatus): string {
  switch (status.code) {
    case "disabled":
      return "Local voice is off. Enable and authenticate a loopback transcription runtime to use the microphone.";
    case "invalid_config":
      return "Local voice configuration is invalid. Only authenticated loopback runtimes are allowed.";
    case "runtime_unreachable":
      return "The configured local transcription runtime is not available.";
    case "runtime_incompatible":
      return "The local transcription runtime does not support Measurably's voice contract.";
    default:
      return "Local voice is unavailable. No microphone audio was captured.";
  }
}

export function contentFreeVoiceError(error: unknown): string {
  const code = error instanceof Error ? error.message : String(error);
  if (code === "permission_denied") {
    return "Microphone access was blocked. Allow Measurably in your operating-system settings, then try again.";
  }
  if (code === "microphone_unavailable") {
    return "No usable microphone was available.";
  }
  if (code === "audio_format_unavailable") {
    return "This device and local runtime do not share a supported recording format.";
  }
  if (code === "audio_limit_exceeded") {
    return "Recording exceeded the local size limit and was discarded.";
  }
  if (code === "empty_audio") return "No audio was recorded.";
  if (code === "transcript_too_large") {
    return "The local transcript exceeded the editor's input limit and was discarded.";
  }
  if (code === "unsafe_transcript") {
    return "The local transcript contained unsupported control characters and was discarded.";
  }
  if (code === "runtime_timeout") {
    return "The local transcription runtime did not finish in time.";
  }
  if (code === "runtime_unreachable") {
    return "The configured local transcription runtime is not available.";
  }
  if (code === "runtime_incompatible" || code === "invalid_voice_request") {
    return "The local transcription runtime did not fulfill Measurably's bounded voice contract.";
  }
  if (code === "cancelled") return "Voice input was cancelled. Recorded audio was discarded.";
  return "Local voice could not finish. No transcript was added.";
}

export function validateTransientTranscript(value: string): string {
  const transcript = value.trim();
  if (!transcript) throw new Error("empty_audio");
  if (UNSAFE_TRANSCRIPT_CONTROLS.test(transcript)) throw new Error("unsafe_transcript");
  if (transcriptEncoder.encode(transcript).byteLength > DESKTOP_VOICE_MAX_TRANSCRIPT_BYTES) {
    throw new Error("transcript_too_large");
  }
  return transcript;
}

export function appendTranscriptWithinUtf8Limit(
  current: string,
  transcript: string,
  maximumBytes = DESKTOP_VOICE_MAX_TRANSCRIPT_BYTES
): { text: string; omitted: boolean } {
  const spoken = validateTransientTranscript(transcript);
  const separator = current && !/\s$/u.test(current) ? " " : "";
  if (transcriptEncoder.encode(`${current}${separator}${spoken}`).byteLength <= maximumBytes) {
    return { text: `${current}${separator}${spoken}`, omitted: false };
  }

  let low = 0;
  let high = spoken.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    let candidate = spoken.slice(0, middle);
    const last = candidate.charCodeAt(candidate.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) candidate = candidate.slice(0, -1);
    if (transcriptEncoder.encode(`${current}${separator}${candidate}`).byteLength <= maximumBytes) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }

  let partial = spoken.slice(0, low);
  const last = partial.charCodeAt(partial.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) partial = partial.slice(0, -1);
  partial = partial.trimEnd();
  return {
    text: partial ? `${current}${separator}${partial}` : current,
    omitted: true,
  };
}

export function createVoiceInputController({
  runtime,
  capture,
  locale,
  onView,
  onTranscript,
  maximumDurationMs = DESKTOP_VOICE_MAX_DURATION_MS,
}: VoiceControllerDependencies): VoiceInputController {
  let currentPhase: VoiceInputPhase = "idle";
  let generation = 0;
  let activeCapture: VoiceCapture | null = null;
  let durationTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const setView = (phase: VoiceInputPhase, message: string) => {
    currentPhase = phase;
    if (!disposed) onView({ phase, message });
  };

  const clearTimer = () => {
    if (durationTimer !== undefined) clearTimeout(durationTimer);
    durationTimer = undefined;
  };

  const cancelActive = (notify: boolean) => {
    const wasTranscribing = currentPhase === "transcribing";
    generation += 1;
    clearTimer();
    activeCapture?.cancel();
    activeCapture = null;
    if (notify) {
      setView(
        "idle",
        wasTranscribing
          ? "Voice input was cancelled. The bounded local call may finish in the background; its result will be ignored."
          : "Voice input was cancelled. Recorded audio was discarded."
      );
    }
  };

  const finish = async () => {
    if (currentPhase !== "recording" || !activeCapture) return;
    const session = generation;
    const captureToFinish = activeCapture;
    activeCapture = null;
    clearTimer();
    setView("transcribing", "Transcribing through the authenticated local runtime…");

    let bytes: Uint8Array | undefined;
    try {
      const audio = await captureToFinish.stop();
      bytes = audio.bytes;
      if (session !== generation || disposed) return;
      if (bytes.byteLength === 0) throw new Error("empty_audio");
      if (bytes.byteLength > DESKTOP_VOICE_MAX_AUDIO_BYTES) {
        throw new Error("audio_limit_exceeded");
      }
      const result = await runtime.transcribe({
        schemaVersion: "local-voice.transcribe.1",
        audio: bytes,
        mimeType: audio.mimeType,
        locale: locale(),
      });
      if (session !== generation || disposed) return;
      onTranscript(validateTransientTranscript(result.transcript));
      setView("idle", "Transcript added locally. Review it before copying or using it.");
    } catch (error) {
      if (session === generation && !disposed) setView("error", contentFreeVoiceError(error));
    } finally {
      bytes?.fill(0);
    }
  };

  return {
    async start() {
      if (disposed || currentPhase === "checking" || currentPhase === "requesting_permission" || currentPhase === "recording" || currentPhase === "transcribing") return;
      const session = generation + 1;
      generation = session;
      setView("checking", "Checking the authenticated local transcription runtime…");
      try {
        const status = await runtime.status();
        if (session !== generation || disposed) return;
        if (status.state !== "ready") {
          setView("unavailable", stableRuntimeMessage(status));
          return;
        }
        setView("requesting_permission", "Waiting for microphone permission…");
        const opened = await capture(
          Math.min(status.maxAudioBytes, DESKTOP_VOICE_MAX_AUDIO_BYTES),
          status.supportedMimeTypes
        );
        if (session !== generation || disposed) {
          opened.cancel();
          return;
        }
        activeCapture = opened;
        setView("recording", "Recording locally for up to 60 seconds. Stop to transcribe, or cancel to discard audio.");
        durationTimer = setTimeout(() => void finish(), Math.min(status.maxDurationMs, maximumDurationMs));
      } catch (error) {
        if (session === generation && !disposed) setView("error", contentFreeVoiceError(error));
      }
    },
    finish,
    cancel() {
      if (disposed || currentPhase === "idle") return;
      cancelActive(true);
    },
    dispose() {
      if (disposed) return;
      cancelActive(false);
      disposed = true;
    },
    phase() {
      return currentPhase;
    },
  };
}

const preferredMimeTypes = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/ogg",
  "audio/mp4",
] as const;

function microphoneError(error: unknown): Error {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return new Error("permission_denied");
  if (name === "NotFoundError" || name === "NotReadableError" || name === "AbortError") {
    return new Error("microphone_unavailable");
  }
  return new Error("microphone_unavailable");
}

export const createTransientMediaCapture: VoiceCaptureFactory = async (
  maximumBytes,
  supportedMimeTypes
) => {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    throw new Error("microphone_unavailable");
  }

  const mimeType = preferredMimeTypes.find(
    (candidate) => supportedMimeTypes.includes(candidate) && MediaRecorder.isTypeSupported(candidate)
  );
  if (!mimeType) throw new Error("audio_format_unavailable");

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      video: false,
    });
  } catch (error) {
    throw microphoneError(error);
  }

  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, {
      mimeType,
      audioBitsPerSecond: 64_000,
    });
  } catch {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error("microphone_unavailable");
  }

  let chunks: Blob[] = [];
  let totalBytes = 0;
  let terminal = false;
  let failure: Error | null = null;
  let resolveStop: ((audio: CapturedVoiceAudio) => void) | undefined;
  let rejectStop: ((error: Error) => void) | undefined;
  let tracksStopped = false;

  const stopTracks = () => {
    if (tracksStopped) return;
    tracksStopped = true;
    stream.getTracks().forEach((track) => track.stop());
  };
  const clearChunks = () => {
    chunks = [];
    totalBytes = 0;
  };

  recorder.ondataavailable = (event) => {
    if (terminal || failure || event.data.size === 0) return;
    totalBytes += event.data.size;
    if (totalBytes > maximumBytes) {
      failure = new Error("audio_limit_exceeded");
      clearChunks();
      if (recorder.state !== "inactive") recorder.stop();
      stopTracks();
      return;
    }
    chunks.push(event.data);
  };
  recorder.onerror = () => {
    failure = new Error("microphone_unavailable");
    clearChunks();
    if (recorder.state !== "inactive") recorder.stop();
  };
  recorder.onstop = async () => {
    stopTracks();
    if (terminal) return;
    terminal = true;
    if (failure) {
      rejectStop?.(failure);
      return;
    }
    if (!resolveStop || !rejectStop) {
      failure = new Error("microphone_unavailable");
      clearChunks();
      return;
    }
    try {
      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType });
      clearChunks();
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (bytes.byteLength > maximumBytes) {
        bytes.fill(0);
        throw new Error("audio_limit_exceeded");
      }
      resolveStop({ bytes, mimeType: blob.type });
    } catch (error) {
      rejectStop(error instanceof Error ? error : new Error("microphone_unavailable"));
    }
  };

  try {
    recorder.start(250);
  } catch {
    terminal = true;
    stopTracks();
    clearChunks();
    throw new Error("microphone_unavailable");
  }

  return {
    stop() {
      if (terminal || recorder.state === "inactive") {
        return Promise.reject(failure ?? new Error("cancelled"));
      }
      return new Promise<CapturedVoiceAudio>((resolve, reject) => {
        resolveStop = resolve;
        rejectStop = reject;
        recorder.stop();
      });
    },
    cancel() {
      if (terminal) return;
      terminal = true;
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      clearChunks();
      if (recorder.state !== "inactive") recorder.stop();
      stopTracks();
      rejectStop?.(new Error("cancelled"));
    },
  };
};
