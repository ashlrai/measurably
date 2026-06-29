/**
 * Unit tests for /src/lib/import/parsers.ts
 *
 * Tests:
 *   detectFormat   — auto-detection heuristics
 *   splitCsvLine   — RFC 4180 CSV field parsing
 *   parseJson      — JSON array format
 *   parseCsv       — CSV format
 *   parseChatGptExport — ChatGPT conversations.json
 *   parseClaudeTranscript — Claude Code session transcript
 *   detectDuplicates — deduplication helper
 *   parseImport    — top-level dispatcher
 */

import { describe, it, expect } from "vitest";
import {
  detectFormat,
  splitCsvLine,
  parseJson,
  parseCsv,
  parseChatGptExport,
  parseClaudeTranscript,
  detectDuplicates,
  parseImport,
  MAX_PROMPT_LEN,
} from "../parsers";

// ---------------------------------------------------------------------------
// detectFormat
// ---------------------------------------------------------------------------

describe("detectFormat", () => {
  it("detects json from array with prompt key", () => {
    const input = JSON.stringify([{ prompt: "Hello" }]);
    expect(detectFormat(input)).toBe("json");
  });

  it("detects chatgpt from mapping key in first element", () => {
    const input = JSON.stringify([{ mapping: {}, title: "Test" }]);
    expect(detectFormat(input)).toBe("chatgpt");
  });

  it("detects claude from role key in first element", () => {
    const input = JSON.stringify([{ role: "user", content: "Hi" }]);
    expect(detectFormat(input)).toBe("claude");
  });

  it("detects csv from header containing prompt and comma", () => {
    const input = "prompt,timestamp,tool\nHello,2026-01-01,claude";
    expect(detectFormat(input)).toBe("csv");
  });

  it("detects claude from JSONL with role key", () => {
    const input = '{"role":"user","content":"test"}';
    expect(detectFormat(input)).toBe("claude");
  });

  it("detects chatgpt from outer conversations key", () => {
    const input = JSON.stringify({ conversations: [{ mapping: {} }] });
    expect(detectFormat(input)).toBe("chatgpt");
  });

  it("defaults to json for unrecognised format", () => {
    expect(detectFormat("random text that is not any known format")).toBe("json");
  });
});

// ---------------------------------------------------------------------------
// splitCsvLine
// ---------------------------------------------------------------------------

describe("splitCsvLine", () => {
  it("splits simple comma-separated values", () => {
    expect(splitCsvLine("a,b,c")).toEqual(["a", "b", "c"]);
  });

  it("handles quoted field containing comma", () => {
    expect(splitCsvLine('"a,b",c')).toEqual(["a,b", "c"]);
  });

  it("handles escaped double-quote inside quoted field", () => {
    expect(splitCsvLine('"say ""hello""",world')).toEqual(['say "hello"', "world"]);
  });

  it("handles empty fields", () => {
    expect(splitCsvLine("a,,c")).toEqual(["a", "", "c"]);
  });

  it("handles trailing comma", () => {
    expect(splitCsvLine("a,b,")).toEqual(["a", "b", ""]);
  });

  it("handles single field", () => {
    expect(splitCsvLine("only")).toEqual(["only"]);
  });

  it("handles fully quoted field", () => {
    expect(splitCsvLine('"quoted"')).toEqual(["quoted"]);
  });
});

// ---------------------------------------------------------------------------
// parseJson
// ---------------------------------------------------------------------------

describe("parseJson", () => {
  it("parses array of prompt objects", () => {
    const input = JSON.stringify([
      { prompt: "First prompt",  timestamp: "2026-01-01T10:00:00.000Z", tool: "claude" },
      { prompt: "Second prompt", timestamp: "2026-01-02T11:00:00.000Z", tool: "chatgpt" },
    ]);
    const { prompts, skippedCount } = parseJson(input);
    expect(prompts).toHaveLength(2);
    expect(prompts[0].prompt).toBe("First prompt");
    expect(prompts[0].tool).toBe("claude");
    expect(skippedCount).toBe(0);
  });

  it("accepts 'text' as alias for prompt", () => {
    const input = JSON.stringify([{ text: "Text field prompt" }]);
    const { prompts } = parseJson(input);
    expect(prompts[0].prompt).toBe("Text field prompt");
  });

  it("accepts 'content' as alias for prompt", () => {
    const input = JSON.stringify([{ content: "Content field prompt" }]);
    const { prompts } = parseJson(input);
    expect(prompts[0].prompt).toBe("Content field prompt");
  });

  it("skips objects with no prompt-like field", () => {
    const input = JSON.stringify([
      { prompt: "Valid" },
      { something_else: "no prompt here" },
    ]);
    const { prompts, skippedCount } = parseJson(input);
    expect(prompts).toHaveLength(1);
    expect(skippedCount).toBe(1);
  });

  it("skips empty prompt strings", () => {
    const input = JSON.stringify([{ prompt: "" }, { prompt: "   " }]);
    const { prompts, skippedCount } = parseJson(input);
    expect(prompts).toHaveLength(0);
    expect(skippedCount).toBe(2);
  });

  it("throws on invalid JSON", () => {
    expect(() => parseJson("not json")).toThrow(/Invalid JSON/i);
  });

  it("throws on non-array JSON", () => {
    expect(() => parseJson(JSON.stringify({ prompt: "oops" }))).toThrow(/must be an array/i);
  });

  it("truncates prompts exceeding MAX_PROMPT_LEN", () => {
    const longPrompt = "A".repeat(MAX_PROMPT_LEN + 100);
    const input = JSON.stringify([{ prompt: longPrompt }]);
    const { prompts } = parseJson(input);
    expect(prompts[0].prompt.length).toBe(MAX_PROMPT_LEN);
  });

  it("normalises unknown tool to 'other'", () => {
    const input = JSON.stringify([{ prompt: "Test", tool: "weirdTool" }]);
    const { prompts } = parseJson(input);
    expect(prompts[0].tool).toBe("other");
  });

  it("normalises 'GPT-4' to 'chatgpt'", () => {
    const input = JSON.stringify([{ prompt: "Test", tool: "GPT-4" }]);
    const { prompts } = parseJson(input);
    expect(prompts[0].tool).toBe("chatgpt");
  });

  it("coerces invalid timestamp to null", () => {
    const input = JSON.stringify([{ prompt: "Test", timestamp: "bad-date" }]);
    const { prompts } = parseJson(input);
    expect(prompts[0].timestamp).toBeNull();
  });

  it("extracts metadata tags and categories from top-level fields", () => {
    const input = JSON.stringify([{
      prompt: "Test",
      metadata: { tags: ["a", "b"], categories: ["c"] },
    }]);
    const { prompts } = parseJson(input);
    expect(prompts[0].metadata?.tags).toEqual(["a", "b"]);
    expect(prompts[0].metadata?.categories).toEqual(["c"]);
  });
});

// ---------------------------------------------------------------------------
// parseCsv
// ---------------------------------------------------------------------------

describe("parseCsv", () => {
  it("parses CSV with all optional columns", () => {
    const csv = [
      "prompt,timestamp,tool",
      "Write a test,2026-01-01T10:00:00.000Z,claude",
    ].join("\n");
    const { prompts } = parseCsv(csv);
    expect(prompts).toHaveLength(1);
    expect(prompts[0].prompt).toBe("Write a test");
    expect(prompts[0].tool).toBe("claude");
    expect(prompts[0].timestamp).toBe("2026-01-01T10:00:00.000Z");
  });

  it("parses CSV with only prompt column", () => {
    const csv = "prompt\nFirst\nSecond";
    const { prompts } = parseCsv(csv);
    expect(prompts).toHaveLength(2);
  });

  it("throws when prompt column is missing", () => {
    expect(() => parseCsv("name,value\na,b")).toThrow(/prompt/i);
  });

  it("skips rows with empty prompt cell", () => {
    const csv = "prompt,tool\n,claude\nHello world,claude";
    const { prompts, skippedCount } = parseCsv(csv);
    expect(prompts).toHaveLength(1);
    expect(skippedCount).toBe(1);
  });

  it("handles quoted fields with internal commas", () => {
    const csv = 'prompt,tool\n"Do A, then B, then C",claude';
    const { prompts } = parseCsv(csv);
    expect(prompts[0].prompt).toBe("Do A, then B, then C");
  });

  it("parses tags column as semicolon-delimited array", () => {
    const csv = "prompt,tags\nTest prompt,ai;coding;review";
    const { prompts } = parseCsv(csv);
    expect(prompts[0].metadata?.tags).toEqual(["ai", "coding", "review"]);
  });

  it("parses categories column", () => {
    const csv = "prompt,categories\nTest prompt,backend;api";
    const { prompts } = parseCsv(csv);
    expect(prompts[0].metadata?.categories).toEqual(["backend", "api"]);
  });

  it("header is case-insensitive", () => {
    const csv = "PROMPT,TOOL\nHello,claude";
    const { prompts } = parseCsv(csv);
    expect(prompts[0].prompt).toBe("Hello");
  });

  it("handles Windows line endings (CRLF)", () => {
    const csv = "prompt,tool\r\nTest,claude\r\n";
    const { prompts } = parseCsv(csv);
    expect(prompts).toHaveLength(1);
  });

  it("throws on empty input", () => {
    expect(() => parseCsv("")).toThrow(/empty/i);
  });
});

// ---------------------------------------------------------------------------
// parseChatGptExport
// ---------------------------------------------------------------------------

describe("parseChatGptExport", () => {
  const makeExport = (userText: string, assistantText = "Assistant reply") =>
    JSON.stringify([
      {
        title: "Test Conv",
        create_time: 1735000000,
        mapping: {
          u1: {
            message: {
              author: { role: "user" },
              content: { parts: [userText] },
              create_time: 1735000010,
            },
          },
          a1: {
            message: {
              author: { role: "assistant" },
              content: { parts: [assistantText] },
              create_time: 1735000020,
            },
          },
        },
      },
    ]);

  it("extracts user messages only", () => {
    const { prompts } = parseChatGptExport(makeExport("User question here"));
    expect(prompts).toHaveLength(1);
    expect(prompts[0].prompt).toBe("User question here");
    expect(prompts[0].tool).toBe("chatgpt");
  });

  it("sets timestamp from message create_time (Unix seconds)", () => {
    const { prompts } = parseChatGptExport(makeExport("Hi there"));
    expect(prompts[0].timestamp).toBe(new Date(1735000010 * 1000).toISOString());
  });

  it("preserves conversation_title in metadata", () => {
    const { prompts } = parseChatGptExport(makeExport("Hi"));
    expect(prompts[0].metadata?.conversation_title).toBe("Test Conv");
  });

  it("skips empty-string user messages", () => {
    const { prompts, skippedCount } = parseChatGptExport(makeExport(""));
    expect(prompts).toHaveLength(0);
    expect(skippedCount).toBeGreaterThan(0);
  });

  it("handles outer {conversations:[...]} wrapper", () => {
    const wrapped = JSON.stringify({
      conversations: [
        {
          title: "Wrapped",
          create_time: 1700000000,
          mapping: {
            u1: {
              message: {
                author: { role: "user" },
                content: { parts: ["Wrapped question"] },
                create_time: 1700000001,
              },
            },
          },
        },
      ],
    });
    const { prompts } = parseChatGptExport(wrapped);
    expect(prompts).toHaveLength(1);
    expect(prompts[0].prompt).toBe("Wrapped question");
  });

  it("throws on invalid JSON", () => {
    expect(() => parseChatGptExport("{bad json")).toThrow(/Invalid JSON/i);
  });

  it("throws when input is not an array or conversations object", () => {
    expect(() => parseChatGptExport('"just a string"')).toThrow();
  });
});

// ---------------------------------------------------------------------------
// parseClaudeTranscript
// ---------------------------------------------------------------------------

describe("parseClaudeTranscript", () => {
  it("extracts role=user turns from JSON array", () => {
    const input = JSON.stringify([
      { role: "user",      content: "User turn 1" },
      { role: "assistant", content: "Assistant reply" },
      { role: "user",      content: "User turn 2" },
    ]);
    const { prompts } = parseClaudeTranscript(input);
    expect(prompts).toHaveLength(2);
    expect(prompts[0].prompt).toBe("User turn 1");
    expect(prompts[1].prompt).toBe("User turn 2");
  });

  it("accepts role=human as a user turn", () => {
    const input = JSON.stringify([
      { role: "human", content: "Human turn" },
    ]);
    const { prompts } = parseClaudeTranscript(input);
    expect(prompts).toHaveLength(1);
    expect(prompts[0].prompt).toBe("Human turn");
  });

  it("handles content as array of text blocks", () => {
    const input = JSON.stringify([
      { role: "user", content: [{ type: "text", text: "Block " }, { type: "text", text: "content" }] },
    ]);
    const { prompts } = parseClaudeTranscript(input);
    expect(prompts[0].prompt).toBe("Block content");
  });

  it("parses JSONL format", () => {
    const lines = [
      JSON.stringify({ role: "user",      content: "Line 1" }),
      JSON.stringify({ role: "assistant", content: "Response" }),
      JSON.stringify({ role: "user",      content: "Line 2" }),
    ].join("\n");

    const { prompts } = parseClaudeTranscript(lines);
    expect(prompts).toHaveLength(2);
  });

  it("sets tool to claude", () => {
    const input = JSON.stringify([{ role: "user", content: "Hello" }]);
    const { prompts } = parseClaudeTranscript(input);
    expect(prompts[0].tool).toBe("claude");
  });

  it("normalises timestamp from turn-level field", () => {
    const input = JSON.stringify([
      { role: "user", content: "Test", timestamp: "2026-06-01T10:00:00.000Z" },
    ]);
    const { prompts } = parseClaudeTranscript(input);
    expect(prompts[0].timestamp).toBe("2026-06-01T10:00:00.000Z");
  });

  it("skips turns with empty content", () => {
    const input = JSON.stringify([
      { role: "user", content: "" },
      { role: "user", content: "  " },
      { role: "user", content: "Real content" },
    ]);
    const { prompts, skippedCount } = parseClaudeTranscript(input);
    expect(prompts).toHaveLength(1);
    expect(skippedCount).toBe(2);
  });

  it("handles nested messages array (session wrapper format)", () => {
    const input = JSON.stringify([{
      session_id: "abc123",
      messages: [
        { role: "user",      content: "Nested user turn" },
        { role: "assistant", content: "Nested assistant" },
      ],
    }]);
    const { prompts } = parseClaudeTranscript(input);
    expect(prompts).toHaveLength(1);
    expect(prompts[0].prompt).toBe("Nested user turn");
  });

  it("throws on empty transcript", () => {
    expect(() => parseClaudeTranscript("")).toThrow(/empty/i);
  });
});

// ---------------------------------------------------------------------------
// detectDuplicates
// ---------------------------------------------------------------------------

describe("detectDuplicates", () => {
  it("returns indices of duplicates (case-insensitive)", () => {
    const prompts = [
      { prompt: "Hello world", timestamp: null, tool: null, metadata: null },
      { prompt: "hello world", timestamp: null, tool: null, metadata: null }, // dup
      { prompt: "Another prompt", timestamp: null, tool: null, metadata: null },
    ];
    const dups = detectDuplicates(prompts);
    expect(dups).toEqual([1]);
  });

  it("returns indices of whitespace-normalised duplicates", () => {
    const prompts = [
      { prompt: "Explain  recursion",  timestamp: null, tool: null, metadata: null },
      { prompt: "Explain recursion",   timestamp: null, tool: null, metadata: null }, // normalised dup
    ];
    expect(detectDuplicates(prompts)).toEqual([1]);
  });

  it("returns empty array when no duplicates", () => {
    const prompts = [
      { prompt: "First",  timestamp: null, tool: null, metadata: null },
      { prompt: "Second", timestamp: null, tool: null, metadata: null },
      { prompt: "Third",  timestamp: null, tool: null, metadata: null },
    ];
    expect(detectDuplicates(prompts)).toHaveLength(0);
  });

  it("returns multiple duplicate indices", () => {
    const prompts = [
      { prompt: "Same", timestamp: null, tool: null, metadata: null },
      { prompt: "Same", timestamp: null, tool: null, metadata: null }, // dup 1
      { prompt: "Same", timestamp: null, tool: null, metadata: null }, // dup 2
    ];
    expect(detectDuplicates(prompts)).toEqual([1, 2]);
  });
});

// ---------------------------------------------------------------------------
// parseImport (dispatcher)
// ---------------------------------------------------------------------------

describe("parseImport", () => {
  it("dispatches to json parser", () => {
    const input = JSON.stringify([{ prompt: "Test" }]);
    const result = parseImport(input, "json");
    expect(result.format).toBe("json");
    expect(result.prompts).toHaveLength(1);
  });

  it("dispatches to csv parser", () => {
    const input = "prompt\nHello";
    const result = parseImport(input, "csv");
    expect(result.format).toBe("csv");
    expect(result.prompts[0].prompt).toBe("Hello");
  });

  it("dispatches to chatgpt parser", () => {
    const input = JSON.stringify([
      {
        title: "T",
        create_time: 1700000000,
        mapping: {
          u1: { message: { author: { role: "user" }, content: { parts: ["Q"] }, create_time: 1700000001 } },
        },
      },
    ]);
    const result = parseImport(input, "chatgpt");
    expect(result.format).toBe("chatgpt");
    expect(result.prompts).toHaveLength(1);
  });

  it("dispatches to claude parser", () => {
    const input = JSON.stringify([{ role: "user", content: "Claude Q" }]);
    const result = parseImport(input, "claude");
    expect(result.format).toBe("claude");
    expect(result.prompts).toHaveLength(1);
  });

  it("auto-detects format when none specified", () => {
    const input = JSON.stringify([{ prompt: "Auto-detect me" }]);
    const result = parseImport(input);
    expect(result.format).toBe("json");
    expect(result.prompts).toHaveLength(1);
  });
});
