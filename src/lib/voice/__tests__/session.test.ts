import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  LocalSpeechErrorEvent,
  LocalSpeechRecognition,
  LocalSpeechResultEvent,
} from "../local-speech";
import {
  classifyLocalSpeechError,
  createLocalSpeechSession,
  type LocalSpeechSessionCallbacks,
} from "../session";

function recognition(): LocalSpeechRecognition {
  return {
    lang: "en-US",
    continuous: true,
    interimResults: true,
    processLocally: true,
    onstart: null,
    onend: null,
    onresult: null,
    onerror: null,
    start: vi.fn(),
    stop: vi.fn(),
    abort: vi.fn(),
  };
}

function callbacks(): LocalSpeechSessionCallbacks {
  return {
    onStarted: vi.fn(),
    onFinishing: vi.fn(),
    onResult: vi.fn(),
    onStopped: vi.fn(),
  };
}

describe("local speech session", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("aborts a recognizer that never reports starting", () => {
    const engine = recognition();
    const events = callbacks();
    const session = createLocalSpeechSession(engine, events, { startTimeoutMs: 25 });

    session.start();
    vi.advanceTimersByTime(25);

    expect(engine.abort).toHaveBeenCalledOnce();
    expect(events.onStopped).toHaveBeenCalledOnce();
    expect(events.onStopped).toHaveBeenCalledWith("start_timeout");
    expect(engine.onresult).toBeNull();
  });

  it("starts a browser recognizer at most once", () => {
    const engine = recognition();
    const session = createLocalSpeechSession(engine, callbacks());

    session.start();
    session.start();

    expect(engine.start).toHaveBeenCalledOnce();
  });

  it("allows time for a user to approve the microphone prompt", () => {
    const engine = recognition();
    const events = callbacks();
    const session = createLocalSpeechSession(engine, events);

    session.start();
    vi.advanceTimersByTime(59_999);
    expect(engine.abort).not.toHaveBeenCalled();

    engine.onstart?.();
    vi.advanceTimersByTime(1);
    expect(events.onStarted).toHaveBeenCalledOnce();
    expect(events.onStopped).not.toHaveBeenCalled();
  });

  it("stops after the listening limit and still allows a final result before end", () => {
    const engine = recognition();
    const events = callbacks();
    const session = createLocalSpeechSession(engine, events, {
      startTimeoutMs: 25,
      maxListeningMs: 50,
      finishTimeoutMs: 25,
    });

    session.start();
    engine.onstart?.();
    vi.advanceTimersByTime(50);

    expect(events.onFinishing).toHaveBeenCalledWith("duration_limit");
    expect(engine.stop).toHaveBeenCalledOnce();

    const finalResult = { results: [] } as unknown as LocalSpeechResultEvent;
    engine.onresult?.(finalResult);
    expect(events.onResult).toHaveBeenCalledWith(finalResult);

    engine.onend?.();
    expect(events.onStopped).toHaveBeenCalledWith("duration_limit");
    expect(engine.abort).not.toHaveBeenCalled();
  });

  it("accepts the browser's final result while a user-requested stop is finishing", () => {
    const engine = recognition();
    const events = callbacks();
    const session = createLocalSpeechSession(engine, events);

    session.start();
    engine.onstart?.();
    session.finish();
    expect(events.onFinishing).toHaveBeenCalledWith("user");

    const finalResult = { results: [] } as unknown as LocalSpeechResultEvent;
    engine.onresult?.(finalResult);
    engine.onend?.();

    expect(events.onResult).toHaveBeenCalledWith(finalResult);
    expect(events.onStopped).toHaveBeenCalledWith("finished");
    expect(engine.abort).not.toHaveBeenCalled();
  });

  it("aborts when a browser never ends after stop", () => {
    const engine = recognition();
    const events = callbacks();
    const session = createLocalSpeechSession(engine, events, { finishTimeoutMs: 25 });

    session.start();
    engine.onstart?.();
    session.finish();
    vi.advanceTimersByTime(25);

    expect(engine.stop).toHaveBeenCalledOnce();
    expect(engine.abort).toHaveBeenCalledOnce();
    expect(events.onStopped).toHaveBeenCalledWith("finish_timeout");
  });

  it("invalidates late results after cancellation or page hiding", () => {
    for (const reason of ["cancelled", "page_hidden"] as const) {
      const engine = recognition();
      const events = callbacks();
      const session = createLocalSpeechSession(engine, events);
      session.start();
      engine.onstart?.();
      const lateResult = engine.onresult;

      session.cancel(reason);
      lateResult?.({ results: [] } as unknown as LocalSpeechResultEvent);

      expect(engine.abort).toHaveBeenCalledOnce();
      expect(events.onResult).not.toHaveBeenCalled();
      expect(events.onStopped).toHaveBeenCalledWith(reason);
    }
  });

  it("is idempotent across duplicate browser terminal events", () => {
    const engine = recognition();
    const events = callbacks();
    const session = createLocalSpeechSession(engine, events);
    session.start();
    engine.onstart?.();
    const lateEnd = engine.onend;
    const lateError = engine.onerror;

    session.cancel();
    lateEnd?.();
    lateError?.({ error: "aborted" });
    session.cancel();

    expect(engine.abort).toHaveBeenCalledOnce();
    expect(events.onStopped).toHaveBeenCalledOnce();
  });

  it("cleans up during pending preparation without accepting late browser events", () => {
    const engine = recognition();
    const events = callbacks();
    const session = createLocalSpeechSession(engine, events, { startTimeoutMs: 25 });

    session.start();
    const lateStart = engine.onstart;
    const lateResult = engine.onresult;
    session.dispose();
    lateStart?.();
    lateResult?.({ results: [] } as unknown as LocalSpeechResultEvent);
    vi.runAllTimers();

    expect(engine.abort).toHaveBeenCalledOnce();
    expect(events.onStarted).not.toHaveBeenCalled();
    expect(events.onResult).not.toHaveBeenCalled();
    expect(events.onStopped).not.toHaveBeenCalled();
    expect(engine.onstart).toBeNull();
    expect(engine.onresult).toBeNull();
  });

  it("closes safely when start or stop throws", () => {
    const startFailure = recognition();
    const startEvents = callbacks();
    startFailure.start = vi.fn(() => {
      throw new Error("browser start failure");
    });
    createLocalSpeechSession(startFailure, startEvents).start();
    expect(startEvents.onStopped).toHaveBeenCalledWith("start_failed");
    expect(startFailure.abort).toHaveBeenCalledOnce();

    const stopFailure = recognition();
    const stopEvents = callbacks();
    stopFailure.stop = vi.fn(() => {
      throw new Error("browser stop failure");
    });
    const session = createLocalSpeechSession(stopFailure, stopEvents);
    session.start();
    stopFailure.onstart?.();
    session.finish();
    expect(stopEvents.onStopped).toHaveBeenCalledWith("stop_failed");
    expect(stopFailure.abort).toHaveBeenCalledOnce();
  });

  it("normalizes browser errors without retaining event details", () => {
    expect(classifyLocalSpeechError("not-allowed")).toBe("permission_denied");
    expect(classifyLocalSpeechError("service-not-allowed")).toBe("local_service_unavailable");
    expect(classifyLocalSpeechError("audio-capture")).toBe("microphone_unavailable");
    expect(classifyLocalSpeechError("no-speech")).toBe("no_speech");
    expect(classifyLocalSpeechError("language-not-supported")).toBe("language_unsupported");
    expect(classifyLocalSpeechError("language-unavailable")).toBe("language_unsupported");
    expect(classifyLocalSpeechError("network")).toBe("local_service_unavailable");
    expect(classifyLocalSpeechError("aborted")).toBe("aborted");
    expect(classifyLocalSpeechError("vendor-specific-secret-detail")).toBe("unknown");

    const engine = recognition();
    const events = callbacks();
    const session = createLocalSpeechSession(engine, events);
    session.start();
    engine.onerror?.({ error: "vendor-specific-secret-detail" } as LocalSpeechErrorEvent);

    expect(events.onStopped).toHaveBeenCalledWith({ runtimeError: "unknown" });
  });
});
