import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const frontendSource = [
  readFileSync(new URL("../src/voice-input.ts", import.meta.url), "utf8"),
  readFileSync(new URL("../src/desktop-api.ts", import.meta.url), "utf8"),
  readFileSync(new URL("../src/main.tsx", import.meta.url), "utf8"),
].join("\n");
const backendSource = [
  readFileSync(new URL("../src-tauri/src/voice_runtime.rs", import.meta.url), "utf8"),
  readFileSync(new URL("../src-tauri/src/main.rs", import.meta.url), "utf8"),
].join("\n");
const source = `${frontendSource}\n${backendSource}`;

describe("desktop voice privacy source boundary", () => {
  it("has no browser speech, cloud request, persistence, analytics, or content logging path", () => {
    for (const prohibited of [
      "SpeechRecognition",
      "webkitSpeechRecognition",
      "fetch(",
      "XMLHttpRequest",
      "localStorage",
      "sessionStorage",
      "indexedDB",
      "analytics",
      "console.log",
      "console.error",
    ]) {
      expect(source).not.toContain(prohibited);
    }
  });

  it("keeps transcription explicit and never sends or executes the result", () => {
    expect(frontendSource).toContain('invoke<LocalVoiceTranscription>("local_model_transcribe"');
    expect(frontendSource).toContain('document.addEventListener("visibilitychange"');
    expect(frontendSource).toContain('event.key === "Escape"');
    expect(frontendSource).not.toContain("autoSend");
    expect(frontendSource).not.toContain("executePrompt");
  });

  it("registers both bounded backend commands without content logging", () => {
    expect(backendSource).toContain("local_voice_status,");
    expect(backendSource).toContain("local_model_transcribe");
    for (const prohibited of ["println!", "eprintln!", "dbg!", "tracing::", "log::"] ) {
      expect(backendSource).not.toContain(prohibited);
    }
  });

  it("permits only the documented volatile configuration and literal loopback", () => {
    const envNames = new Set(backendSource.match(/MEASURABLY_LOCAL_VOICE_[A-Z_]+/gu) ?? []);
    expect(envNames).toEqual(new Set([
      "MEASURABLY_LOCAL_VOICE_ENABLED",
      "MEASURABLY_LOCAL_VOICE_ENDPOINT",
      "MEASURABLY_LOCAL_VOICE_MODEL",
      "MEASURABLY_LOCAL_VOICE_TOKEN",
    ]));
    expect(backendSource).toContain("ip.is_loopback()");
    expect(backendSource).not.toContain("ToSocketAddrs");
    expect(backendSource).not.toContain('"localhost"');
  });
});
