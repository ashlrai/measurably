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
    const Recognition = recognitionConstructor("available");
    const result = await prepareLocalSpeech(
      { SpeechRecognition: Recognition },
      "en-US"
    );

    expect(Recognition.available).toHaveBeenCalledWith({
      langs: ["en-US"],
      processLocally: true,
      quality: "dictation",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.recognition.processLocally).toBe(true);
      expect(result.recognition.lang).toBe("en-US");
      expect(result.recognition.continuous).toBe(true);
      expect(result.recognition.interimResults).toBe(true);
    }
  });

  it("installs a downloadable local language pack only when allowed", async () => {
    const Recognition = recognitionConstructor("downloadable");
    const withInstall = await prepareLocalSpeech(
      { SpeechRecognition: Recognition },
      "en-US",
      true
    );
    const withoutInstall = await prepareLocalSpeech(
      { SpeechRecognition: recognitionConstructor("downloadable") },
      "en-US",
      false
    );

    expect(withInstall.ok).toBe(true);
    expect(Recognition.install).toHaveBeenCalledWith({
      langs: ["en-US"],
      processLocally: true,
      quality: "dictation",
    });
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

  it("fails closed when availability or language-pack installation rejects", async () => {
    const availabilityFailure = recognitionConstructor("available");
    availabilityFailure.available = vi.fn().mockRejectedValue(new Error("availability failed"));
    await expect(
      prepareLocalSpeech({ SpeechRecognition: availabilityFailure }, "en-US")
    ).resolves.toEqual({ ok: false, code: "local_speech_unavailable" });

    const installFailure = recognitionConstructor("downloadable");
    installFailure.install = vi.fn().mockRejectedValue(new Error("installation failed"));
    await expect(
      prepareLocalSpeech({ SpeechRecognition: installFailure }, "en-US")
    ).resolves.toEqual({ ok: false, code: "language_pack_required" });
  });

  it("rejects a recognizer that cannot enforce local processing", async () => {
    class UnsafeRecognition {
      lang = "";
      continuous = false;
      interimResults = false;
      onstart = null;
      onend = null;
      onresult = null;
      onerror = null;
      start = vi.fn();
      stop = vi.fn();
      abort = vi.fn();

      static available = vi.fn().mockResolvedValue("available");
    }

    await expect(
      prepareLocalSpeech(
        { SpeechRecognition: UnsafeRecognition as unknown as LocalSpeechRecognitionConstructor },
        "en-US"
      )
    ).resolves.toEqual({ ok: false, code: "local_speech_unsupported" });
  });

  it("fails closed when experimental construction or configuration throws", async () => {
    class ThrowingConstructor {
      static available = vi.fn().mockResolvedValue("available");

      constructor() {
        throw new Error("constructor unavailable");
      }
    }

    await expect(
      prepareLocalSpeech(
        { SpeechRecognition: ThrowingConstructor as unknown as LocalSpeechRecognitionConstructor },
        "en-US"
      )
    ).resolves.toEqual({ ok: false, code: "local_speech_unavailable" });

    class ThrowingConfiguration {
      lang = "";
      continuous = false;
      interimResults = false;
      onstart = null;
      onend = null;
      onresult = null;
      onerror = null;
      start = vi.fn();
      stop = vi.fn();
      abort = vi.fn();

      get processLocally() {
        return false;
      }

      set processLocally(_value: boolean) {
        throw new Error("local mode unavailable");
      }

      static available = vi.fn().mockResolvedValue("available");
    }

    await expect(
      prepareLocalSpeech(
        { SpeechRecognition: ThrowingConfiguration as unknown as LocalSpeechRecognitionConstructor },
        "en-US"
      )
    ).resolves.toEqual({ ok: false, code: "local_speech_unavailable" });
  });
});
