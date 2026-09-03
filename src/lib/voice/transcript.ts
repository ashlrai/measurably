export const LOCAL_SPEECH_INTERIM_PREVIEW_CHARACTERS = 240;

export interface LocalSpeechAppendResult {
  text: string;
  outcome: "appended" | "truncated" | "full";
}

function safeSlice(value: string, maxCharacters: number): string {
  let sliced = value.slice(0, Math.max(0, maxCharacters));
  const lastCodeUnit = sliced.charCodeAt(sliced.length - 1);
  if (lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff) {
    sliced = sliced.slice(0, -1);
  }
  return sliced;
}

/** Appends transient speech text without exceeding the textarea's hard cap. */
export function appendLocalSpeechTranscript(
  currentText: string,
  transcript: string,
  maxCharacters: number
): LocalSpeechAppendResult {
  const current = safeSlice(currentText, maxCharacters);
  const spoken = transcript.trim();
  if (!spoken) return { text: current, outcome: "full" };

  const separator = current && !/\s$/u.test(current) ? " " : "";
  const remaining = maxCharacters - current.length - separator.length;
  if (remaining <= 0) return { text: current, outcome: "full" };

  if (spoken.length <= remaining) {
    return { text: `${current}${separator}${spoken}`, outcome: "appended" };
  }

  const partial = safeSlice(spoken, remaining).trimEnd();
  if (!partial) return { text: current, outcome: "full" };
  return { text: `${current}${separator}${partial}`, outcome: "truncated" };
}

/** Keeps live interim speech bounded without persisting the full hypothesis. */
export function previewLocalSpeechTranscript(
  transcript: string,
  maxCharacters = LOCAL_SPEECH_INTERIM_PREVIEW_CHARACTERS
): string {
  const normalized = transcript.trim();
  if (normalized.length <= maxCharacters) return normalized;
  if (maxCharacters <= 1) return maxCharacters === 1 ? "…" : "";
  return `${safeSlice(normalized, maxCharacters - 1).trimEnd()}…`;
}

export function withLocalSpeechOmissionWarning(
  message: string,
  transcriptWasOmitted: boolean
): string {
  return transcriptWasOmitted
    ? `Some dictated text was omitted because the prompt reached its limit. ${message}`
    : message;
}
