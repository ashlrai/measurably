import { describe, expect, it } from "vitest";
import {
  appendLocalSpeechTranscript,
  previewLocalSpeechTranscript,
  withLocalSpeechOmissionWarning,
} from "../transcript";

describe("local speech transcript bounds", () => {
  it("appends a complete transcript within the prompt limit", () => {
    expect(appendLocalSpeechTranscript("Build an API", "with tests", 30)).toEqual({
      text: "Build an API with tests",
      outcome: "appended",
    });
  });

  it("preserves existing leading indentation and trailing whitespace", () => {
    expect(appendLocalSpeechTranscript("  Build this", "carefully", 40)).toEqual({
      text: "  Build this carefully",
      outcome: "appended",
    });
    expect(appendLocalSpeechTranscript("Keep this newline\n", "Then continue", 40)).toEqual({
      text: "Keep this newline\nThen continue",
      outcome: "appended",
    });
    expect(appendLocalSpeechTranscript("Keep these spaces  ", "Then continue", 40)).toEqual({
      text: "Keep these spaces  Then continue",
      outcome: "appended",
    });
  });

  it("reports partial and zero-capacity transcripts explicitly", () => {
    expect(appendLocalSpeechTranscript("12345", "67890", 8)).toEqual({
      text: "12345 67",
      outcome: "truncated",
    });
    expect(appendLocalSpeechTranscript("12345", "more", 5)).toEqual({
      text: "12345",
      outcome: "full",
    });
  });

  it("does not split a Unicode surrogate pair at the limit", () => {
    expect(appendLocalSpeechTranscript("", "a😀b", 2)).toEqual({
      text: "a",
      outcome: "truncated",
    });
  });

  it("bounds interim text shown in the page", () => {
    expect(previewLocalSpeechTranscript("  one two  ", 20)).toBe("one two");
    expect(previewLocalSpeechTranscript("abcdefgh", 5)).toBe("abcd…");
    expect(previewLocalSpeechTranscript("secret", 0)).toBe("");
  });

  it("keeps an omission warning after the browser's final end event", () => {
    expect(
      withLocalSpeechOmissionWarning(
        "Local transcription finished. Review it before using it.",
        true
      )
    ).toBe(
      "Some dictated text was omitted because the prompt reached its limit. " +
        "Local transcription finished. Review it before using it."
    );
    expect(withLocalSpeechOmissionWarning("Local transcription finished.", false)).toBe(
      "Local transcription finished."
    );
  });
});
