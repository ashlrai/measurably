import { describe, expect, it, vi } from "vitest";
import {
  prepareLocalSpeech,
  type LocalSpeechRecognition,
  type LocalSpeechRecognitionConstructor,
} from "../local-speech";

function recognitionConstructor(
  availability: "available" | "downloadable" | "downloading" | "unavailable",
  installResult = true
): LocalSpeechRecognitionConstructor {
  class FakeRecognition implements LocalSpeechRecognition {
    lang = "";
    continuous = true;
    interimResults = false;
    processLocally = false;
    onstart = null;
    onend = null;
    onresult = null;
    onerror = null;
    start = vi.fn();
    stop = vi.fn();
    abort = vi.fn();

    static available = vi.fn().mockResolvedValue(availability);
    static install = vi.fn().mockResolvedValue(installResult);
  }

  return FakeRecognition;
}

describe("local speech preparation", () => {
  it("fails closed when on-device availability cannot be verified", async () => {
    expect(await prepareLocalSpeech({}, "en-US")).toEqual({
      ok: false,
      code: "local_speech_unsupported",
    });
  });

  it("forces local processing before returning recognition", async () => {
    const result = await prepareLocalSpeech(
      { SpeechRecognition: recognitionConstructor("available") },
      "en-US"
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.recognition.processLocally).toBe(true);
      expect(result.recognition.lang).toBe("en-US");
      expect(result.recognition.continuous).toBe(true);
      expect(result.recognition.interimResults).toBe(true);
    }
  });

  it("installs a downloadable local language pack only when allowed", async () => {
    const withInstall = await prepareLocalSpeech(
      { SpeechRecognition: recognitionConstructor("downloadable") },
      "en-US",
      true
    );
    const withoutInstall = await prepareLocalSpeech(
      { SpeechRecognition: recognitionConstructor("downloadable") },
      "en-US",
      false
    );

    expect(withInstall.ok).toBe(true);
    expect(withoutInstall).toEqual({ ok: false, code: "language_pack_required" });
  });

  it("reports downloading and unavailable states without cloud fallback", async () => {
    await expect(
      prepareLocalSpeech({ SpeechRecognition: recognitionConstructor("downloading") }, "en-US")
    ).resolves.toEqual({ ok: false, code: "language_pack_downloading" });
    await expect(
      prepareLocalSpeech({ SpeechRecognition: recognitionConstructor("unavailable") }, "en-US")
    ).resolves.toEqual({ ok: false, code: "local_speech_unavailable" });
  });
});
