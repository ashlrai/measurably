import { describe, expect, it } from "vitest";
import { scorePrompt } from "@/lib/scoring/engine";
import {
  getPromptRecommendations,
  shouldAcceptFollowUpShortcut,
  suggestFollowUp,
  transformPromptLocally,
} from "../engine";

describe("local prompt intelligence", () => {
  it("enhances a vague prompt with explicit editable placeholders", () => {
    const result = transformPromptLocally("help me write some code", "enhance");

    expect(result.prompt).toContain("## Task");
    expect(result.prompt).toContain("## Context");
    expect(result.prompt).toContain("## Output");
    expect(result.prompt).toContain("[Add only the background");
    expect(result.scoreAfter).toBeGreaterThan(result.scoreBefore);
    expect(result.notices[0]).toContain("locally");
  });

  it("preserves fenced code while polishing surrounding prose", () => {
    const prompt = "hey, could you please fix this\n```ts\nconst  value =  1\n```";
    const result = transformPromptLocally(prompt, "polish");

    expect(result.prompt).toContain("Please fix this");
    expect(result.prompt).toContain("const  value =  1");
  });

  it("preserves inline, unclosed, and indented code", () => {
    const prompt = "please keep `const  value =  1` and this block:\n    const  other =  2\n~~~ts\nconst  open =  3";
    const result = transformPromptLocally(prompt, "polish");

    expect(result.prompt).toContain("`const  value =  1`");
    expect(result.prompt).toContain("    const  other =  2");
    expect(result.prompt).toContain("~~~ts\nconst  open =  3");
  });

  it("does not rewrite filler words that are code identifiers", () => {
    const prompt = "Please shorten the explanation, but preserve this:\nconst actually = true;\nreturn actually;";
    const result = transformPromptLocally(prompt, "shorten");

    expect(result.prompt).toContain("const actually = true;");
    expect(result.prompt).toContain("return actually;");
  });

  it("preserves JSON, JSX, and call-expression lines", () => {
    const prompt = [
      "Please shorten the explanation, but preserve these examples:",
      '  "actually": true,',
      '<Actually mode="very" />',
      'print("actually")',
    ].join("\n");
    const result = transformPromptLocally(prompt, "shorten");

    expect(result.prompt).toContain('  "actually": true,');
    expect(result.prompt).toContain('<Actually mode="very" />');
    expect(result.prompt).toContain('print("actually")');
  });

  it("formalizes tone without inventing facts", () => {
    const result = transformPromptLocally("i'm kind of stuck and can't finish ASAP", "formalize");

    expect(result.prompt).toBe("I am somewhat stuck and cannot finish as soon as practical");
  });

  it("shortens filler while retaining concrete requirements", () => {
    const result = transformPromptLocally(
      "I was wondering if you could please basically write a TypeScript function that returns JSON",
      "shorten"
    );

    expect(result.prompt).toContain("TypeScript function");
    expect(result.prompt).toContain("returns JSON");
    expect(result.prompt.toLowerCase()).not.toContain("basically");
    expect(result.prompt.length).toBeLessThan(90);
  });

  it("does not double-structure an already structured prompt", () => {
    const prompt = "## Task\nBuild the endpoint\n\n## Output\nReturn TypeScript";
    const result = transformPromptLocally(prompt, "structure");

    expect(result.prompt.match(/## Task/g)).toHaveLength(1);
    expect(result.prompt).toContain("Return TypeScript");
  });

  it("rejects empty and oversized input", () => {
    expect(() => transformPromptLocally("  ", "polish")).toThrow("prompt_empty");
    expect(() => transformPromptLocally("x".repeat(10_001), "polish")).toThrow("prompt_too_long");
  });

  it("never truncates the original when expansion would exceed the limit", () => {
    const prompt = `Build this feature while preserving the final requirement. ${"x".repeat(9_920)} REQUIRED_TAIL`;
    const result = transformPromptLocally(prompt, "enhance");

    expect(result.changed).toBe(false);
    expect(result.prompt).toBe(prompt);
    expect(result.prompt).toContain("REQUIRED_TAIL");
    expect(result.notices.at(-1)).toContain("No changes were applied");
  });

  it("returns recommendations for the weakest score dimensions", () => {
    const score = scorePrompt("do stuff");
    const recommendations = getPromptRecommendations(score, 2);

    expect(recommendations).toHaveLength(2);
    expect(recommendations.every((item) => item.dimension && item.message)).toBe(true);
  });

  it("creates task-aware follow-ups without conversation context", () => {
    expect(suggestFollowUp("Fix this TypeScript crash")).toContain("regression test");
    expect(suggestFollowUp("Write some code for an API")).toContain("implementation");
    expect(suggestFollowUp("Draft a customer email")).toContain("tone");
    expect(suggestFollowUp("Compare these vendors")).toContain("verified facts");
  });

  it("never intercepts Tab and ignores shortcut acceptance during IME composition", () => {
    const base = {
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      isComposing: false,
      hasSuggestion: true,
    };

    expect(shouldAcceptFollowUpShortcut({ ...base, key: "Tab" })).toBe(false);
    expect(shouldAcceptFollowUpShortcut({ ...base, key: "Enter", ctrlKey: true })).toBe(true);
    expect(
      shouldAcceptFollowUpShortcut({ ...base, key: "Enter", metaKey: true, isComposing: true })
    ).toBe(false);
  });
});
