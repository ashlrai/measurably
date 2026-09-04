import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DesktopVoiceRuntime,
  LocalVoiceRuntimeStatus,
  LocalVoiceTranscriptionRequest,
} from "../src/desktop-api";
import {
  appendTranscriptWithinUtf8Limit,
  contentFreeVoiceError,
  createTransientMediaCapture,
  createVoiceInputController,
  DESKTOP_VOICE_MAX_AUDIO_BYTES,
  validateTransientTranscript,
  type CapturedVoiceAudio,
  type VoiceCapture,
  type VoiceInputView,
} from "../src/voice-input";

const readyStatus: LocalVoiceRuntimeStatus = {
  schemaVersion: "local-voice.status.1",
  state: "ready",
  runtime: "local_model",
  code: "ready",
  maxAudioBytes: DESKTOP_VOICE_MAX_AUDIO_BYTES,
  maxDurationMs: 60_000,
  supportedMimeTypes: ["audio/webm;codecs=opus"],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function capture(audio: CapturedVoiceAudio = {
  bytes: new Uint8Array([1, 2, 3]),
  mimeType: "audio/webm;codecs=opus",
}): VoiceCapture {
  return {
    stop: vi.fn(async () => audio),
    cancel: vi.fn(),
  };
}

function harness(options: {
  runtime?: DesktopVoiceRuntime;
  createCapture?: () => Promise<VoiceCapture>;
  maximumDurationMs?: number;
} = {}) {
  const views: VoiceInputView[] = [];
  const transcripts: string[] = [];
  const runtime = options.runtime ?? {
    status: vi.fn(async () => readyStatus),
    transcribe: vi.fn(async () => ({
      schemaVersion: "local-voice.transcript.1" as const,
      transcript: "Draft a release checklist.",
    })),
  };
  const openedCapture = capture();
  const createCapture = options.createCapture ?? vi.fn(async () => openedCapture);
  const controller = createVoiceInputController({
    runtime,
    capture: createCapture,
    locale: () => "en-US",
    onView: (view) => views.push(view),
    onTranscript: (transcript) => transcripts.push(transcript),
    maximumDurationMs: options.maximumDurationMs,
  });
  return { controller, runtime, openedCapture, createCapture, views, transcripts };
}

describe("desktop local voice controller", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("checks the local runtime before opening the microphone", async () => {
    const unavailable: DesktopVoiceRuntime = {
      status: vi.fn(async () => ({
        ...readyStatus,
        state: "unavailable",
        runtime: "none",
        code: "disabled",
      })),
      transcribe: vi.fn(),
    };
    const state = harness({ runtime: unavailable });

    await state.controller.start();

    expect(state.createCapture).not.toHaveBeenCalled();
    expect(state.views.map((view) => view.phase)).toEqual(["checking", "unavailable"]);
    expect(state.views.at(-1)?.message).not.toContain("audio");
  });

  it("records only after explicit start and inserts only the returned local transcript", async () => {
    const state = harness();
    expect(state.runtime.status).not.toHaveBeenCalled();

    await state.controller.start();
    expect(state.views.map((view) => view.phase)).toEqual([
      "checking",
      "requesting_permission",
      "recording",
    ]);

    await state.controller.finish();

    expect(state.runtime.transcribe).toHaveBeenCalledOnce();
    expect(state.transcripts).toEqual(["Draft a release checklist."]);
    expect(state.views.at(-1)?.phase).toBe("idle");
    const request = vi.mocked(state.runtime.transcribe).mock.calls[0]?.[0];
    expect(request?.audio).toEqual(new Uint8Array([0, 0, 0]));
  });

  it("cancels pending status and permission without accepting late work", async () => {
    const status = deferred<LocalVoiceRuntimeStatus>();
    const runtime: DesktopVoiceRuntime = {
      status: vi.fn(() => status.promise),
      transcribe: vi.fn(),
    };
    const checking = harness({ runtime });
    const startChecking = checking.controller.start();
    checking.controller.cancel();
    status.resolve(readyStatus);
    await startChecking;
    expect(checking.createCapture).not.toHaveBeenCalled();

    const permission = deferred<VoiceCapture>();
    const lateCapture = capture();
    const requesting = harness({ createCapture: () => permission.promise });
    const startRequesting = requesting.controller.start();
    await Promise.resolve();
    await Promise.resolve();
    expect(requesting.controller.phase()).toBe("requesting_permission");
    requesting.controller.cancel();
    permission.resolve(lateCapture);
    await startRequesting;
    expect(lateCapture.cancel).toHaveBeenCalledOnce();
    expect(requesting.runtime.transcribe).not.toHaveBeenCalled();
  });

  it("cancels recording and discards audio before transcription", async () => {
    const state = harness();
    await state.controller.start();
    state.controller.cancel();

    expect(state.openedCapture.cancel).toHaveBeenCalledOnce();
    expect(state.runtime.transcribe).not.toHaveBeenCalled();
    expect(state.views.at(-1)).toEqual({
      phase: "idle",
      message: "Voice input was cancelled. Recorded audio was discarded.",
    });
  });

  it("ignores a late transcript after cancellation and clears the source audio", async () => {
    const transcription = deferred<{ schemaVersion: "local-voice.transcript.1"; transcript: string }>();
    let request: LocalVoiceTranscriptionRequest | undefined;
    const runtime: DesktopVoiceRuntime = {
      status: vi.fn(async () => readyStatus),
      transcribe: vi.fn((value) => {
        request = value;
        return transcription.promise;
      }),
    };
    const state = harness({ runtime });
    await state.controller.start();
    const finishing = state.controller.finish();
    await Promise.resolve();
    state.controller.cancel();
    transcription.resolve({
      schemaVersion: "local-voice.transcript.1",
      transcript: "A late secret transcript",
    });
    await finishing;

    expect(state.transcripts).toEqual([]);
    expect(request?.audio).toEqual(new Uint8Array([0, 0, 0]));
    expect(state.views.at(-1)).toEqual({
      phase: "idle",
      message:
        "Voice input was cancelled. The bounded local call may finish in the background; its result will be ignored.",
    });
  });

  it("automatically finishes at the bounded duration", async () => {
    const state = harness({ maximumDurationMs: 25 });
    await state.controller.start();

    await vi.advanceTimersByTimeAsync(25);

    expect(state.openedCapture.stop).toHaveBeenCalledOnce();
    expect(state.runtime.transcribe).toHaveBeenCalledOnce();
    expect(state.transcripts).toEqual(["Draft a release checklist."]);
  });

  it("rejects oversized audio before invoking the runtime", async () => {
    const tooLarge = new Uint8Array(DESKTOP_VOICE_MAX_AUDIO_BYTES + 1);
    const state = harness({
      createCapture: async () => capture({ bytes: tooLarge, mimeType: "audio/webm" }),
    });
    await state.controller.start();
    await state.controller.finish();

    expect(state.runtime.transcribe).not.toHaveBeenCalled();
    expect(state.views.at(-1)?.phase).toBe("error");
    expect(tooLarge.every((byte) => byte === 0)).toBe(true);
  });

  it("dispose invalidates late work without emitting another view", async () => {
    const status = deferred<LocalVoiceRuntimeStatus>();
    const runtime: DesktopVoiceRuntime = {
      status: () => status.promise,
      transcribe: vi.fn(),
    };
    const state = harness({ runtime });
    const starting = state.controller.start();
    state.controller.dispose();
    const viewCount = state.views.length;
    status.resolve(readyStatus);
    await starting;

    expect(state.views).toHaveLength(viewCount);
    expect(state.createCapture).not.toHaveBeenCalled();
  });
});

describe("desktop voice transcript safety", () => {
  it("appends within the UTF-8 byte limit without splitting a surrogate pair", () => {
    const appended = appendTranscriptWithinUtf8Limit("1234", "🙂🙂", 9);
    expect(appended).toEqual({ text: "1234 🙂", omitted: true });
    expect(new TextEncoder().encode(appended.text).byteLength).toBe(9);
  });

  it("rejects unsafe or oversized runtime transcript data", () => {
    expect(() => validateTransientTranscript("safe\u202Ehidden")).toThrow("unsafe_transcript");
    expect(() => validateTransientTranscript("x".repeat(10_001))).toThrow("transcript_too_large");
  });

  it("maps unknown failures to content-free messages", () => {
    const message = contentFreeVoiceError(new Error("secret transcript from /Users/example"));
    expect(message).toBe("Local voice could not finish. No transcript was added.");
    expect(message).not.toContain("secret");
    expect(message).not.toContain("/Users/");
  });
});

describe("transient MediaRecorder capture", () => {
  class FakeRecorder {
    static instances: FakeRecorder[] = [];
    static isTypeSupported(mimeType: string) {
      return mimeType === "audio/webm;codecs=opus";
    }

    state: RecordingState = "inactive";
    readonly mimeType: string;
    ondataavailable: ((event: BlobEvent) => void) | null = null;
    onerror: (() => void) | null = null;
    onstop: (() => void) | null = null;

    constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
      this.mimeType = options?.mimeType ?? "";
      FakeRecorder.instances.push(this);
    }

    start() {
      this.state = "recording";
    }

    stop() {
      this.state = "inactive";
      this.onstop?.();
    }

    emit(bytes: number[]) {
      this.ondataavailable?.({
        data: new Blob([new Uint8Array(bytes)], { type: this.mimeType }),
      } as BlobEvent);
    }
  }

  let stopTrack: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    FakeRecorder.instances = [];
    stopTrack = vi.fn();
    vi.stubGlobal("MediaRecorder", FakeRecorder);
    vi.stubGlobal("navigator", {
      language: "en-US",
      mediaDevices: {
        getUserMedia: vi.fn(async () => ({
          getTracks: () => [{ stop: stopTrack }],
        })),
      },
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("attaches stop settlement before a synchronous recorder stop event", async () => {
    const capture = await createTransientMediaCapture(100, ["audio/webm;codecs=opus"]);
    const recorder = FakeRecorder.instances[0]!;
    recorder.emit([1, 2, 3]);

    await expect(capture.stop()).resolves.toEqual({
      bytes: new Uint8Array([1, 2, 3]),
      mimeType: "audio/webm;codecs=opus",
    });
    expect(stopTrack).toHaveBeenCalledOnce();
  });

  it("keeps chunk memory bounded and reports an oversized recording on finish", async () => {
    const capture = await createTransientMediaCapture(2, ["audio/webm;codecs=opus"]);
    const recorder = FakeRecorder.instances[0]!;
    recorder.emit([1, 2, 3]);
    recorder.emit([4, 5, 6]);

    await expect(capture.stop()).rejects.toThrow("audio_limit_exceeded");
    expect(stopTrack).toHaveBeenCalledOnce();
  });

  it("cancels idempotently and invalidates retained recorder callbacks", async () => {
    const capture = await createTransientMediaCapture(100, ["audio/webm;codecs=opus"]);
    const recorder = FakeRecorder.instances[0]!;
    const lateData = recorder.ondataavailable;
    const lateStop = recorder.onstop;

    capture.cancel();
    capture.cancel();
    lateData?.({ data: new Blob([new Uint8Array([7, 8, 9])]) } as BlobEvent);
    lateStop?.();

    await expect(capture.stop()).rejects.toThrow("cancelled");
    expect(stopTrack).toHaveBeenCalledOnce();
  });

  it("fails closed when the recorder stops before the controller requests it", async () => {
    const capture = await createTransientMediaCapture(100, ["audio/webm;codecs=opus"]);
    const recorder = FakeRecorder.instances[0]!;
    recorder.emit([1, 2, 3]);
    recorder.stop();

    await expect(capture.stop()).rejects.toThrow("microphone_unavailable");
    expect(stopTrack).toHaveBeenCalledOnce();
  });

  it("does not open an unsupported recorder format", async () => {
    await expect(createTransientMediaCapture(100, ["audio/ogg"])).rejects.toThrow(
      "audio_format_unavailable"
    );
    expect(FakeRecorder.instances).toHaveLength(0);
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
    expect(stopTrack).not.toHaveBeenCalled();
  });
});
