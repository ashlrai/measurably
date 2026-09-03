export type LocalSpeechAvailability =
  | "available"
  | "downloadable"
  | "downloading"
  | "unavailable";

export interface LocalSpeechResultEvent {
  resultIndex?: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

export interface LocalSpeechErrorEvent {
  error?: string;
}

export interface LocalSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: LocalSpeechResultEvent) => void) | null;
  onerror: ((event: LocalSpeechErrorEvent) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export interface LocalSpeechRecognitionConstructor {
  new (): LocalSpeechRecognition;
  available?(options: {
    langs: string[];
    processLocally: true;
    quality: "dictation";
  }): Promise<LocalSpeechAvailability>;
  install?(options: {
    langs: string[];
    processLocally: true;
    quality: "dictation";
  }): Promise<boolean>;
}

export interface LocalSpeechEnvironment {
  SpeechRecognition?: LocalSpeechRecognitionConstructor;
  webkitSpeechRecognition?: LocalSpeechRecognitionConstructor;
}

export type LocalSpeechPreparation =
  | { ok: true; recognition: LocalSpeechRecognition; installedLanguagePack: boolean }
  | {
      ok: false;
      code:
        | "local_speech_unsupported"
        | "local_speech_unavailable"
        | "language_pack_downloading"
        | "language_pack_required";
    };

async function settleWithin<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("local_speech_timeout")), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Creates recognition only when the browser can guarantee on-device processing.
 * There is deliberately no network-recognition fallback.
 */
export async function prepareLocalSpeech(
  environment: LocalSpeechEnvironment,
  locale: string,
  installIfNeeded = true
): Promise<LocalSpeechPreparation> {
  const Recognition = environment.SpeechRecognition ?? environment.webkitSpeechRecognition;

  if (!Recognition?.available) {
    return { ok: false, code: "local_speech_unsupported" };
  }

  const options = {
    langs: [locale],
    processLocally: true as const,
    quality: "dictation" as const,
  };
  let availability: LocalSpeechAvailability;

  try {
    availability = await settleWithin(Recognition.available(options), 3_000);
  } catch {
    return { ok: false, code: "local_speech_unavailable" };
  }

  let installedLanguagePack = false;
  if (availability === "downloading") {
    return { ok: false, code: "language_pack_downloading" };
  }
  if (availability === "downloadable") {
    if (!installIfNeeded || !Recognition.install) {
      return { ok: false, code: "language_pack_required" };
    }

    try {
      installedLanguagePack = await settleWithin(Recognition.install(options), 60_000);
    } catch {
      installedLanguagePack = false;
    }

    if (!installedLanguagePack) {
      return { ok: false, code: "language_pack_required" };
    }
  } else if (availability !== "available") {
    return { ok: false, code: "local_speech_unavailable" };
  }

  let recognition: LocalSpeechRecognition;
  try {
    recognition = new Recognition();
    if (!("processLocally" in recognition)) {
      return { ok: false, code: "local_speech_unsupported" };
    }

    recognition.lang = locale;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.processLocally = true;
    if (recognition.processLocally !== true) {
      return { ok: false, code: "local_speech_unsupported" };
    }
  } catch {
    return { ok: false, code: "local_speech_unavailable" };
  }

  return { ok: true, recognition, installedLanguagePack };
}
