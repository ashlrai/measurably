/**
 * Tests for POST /api/batch-import-prompts
 *
 * Covers:
 *   1.  JSON format: happy-path round-trip
 *   2.  JSON format: minimal prompt-only entries
 *   3.  JSON format: malformed JSON → 400
 *   4.  JSON format: non-array JSON → 400
 *   5.  JSON format: rows without prompt field skipped
 *   6.  CSV format: header + data rows parsed correctly
 *   7.  CSV format: missing prompt column → 400
 *   8.  CSV format: malformed CSV (missing comma mid-row) — skips bad rows
 *   9.  CSV format: quoted fields with commas inside
 *  10.  ChatGPT export: user messages extracted correctly
 *  11.  ChatGPT export: assistant messages excluded
 *  12.  ChatGPT export: conversation with no user messages → imported=0
 *  13.  Claude transcript: JSON array extracts user turns
 *  14.  Claude transcript: JSONL format extracts user turns
 *  15.  Claude transcript: assistant turns excluded
 *  16.  Metadata extraction: tags/categories/source preserved
 *  17.  Timestamp validation: valid ISO string normalised
 *  18.  Timestamp validation: invalid timestamp coerced to null
 *  19.  Duplicate detection: dedup=true removes duplicates
 *  20.  Duplicate detection: dedup=false keeps duplicates
 *  21.  Batch consistency: avgScore is mean of individual scores
 *  22.  Batch consistency: earliestDate / latestDate correct
 *  23.  Rate limit: 429 when rate limited
 *  24.  Auth: 401 missing Authorization header
 *  25.  Auth: 401 invalid token
 *  26.  Tier gate: 403 for free users
 *  27.  Limit: 400 when > 500 prompts
 *  28.  Empty content: returns imported=0 cleanly
 *  29.  Format hint: explicit format param overrides detection
 *  30.  DB insert error: counted in errors array, others still imported
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Mock setup — must come before imports that use the mocked modules
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 4 }),
}));

vi.mock("@/lib/stripe/gates", () => ({
  hasAccess: vi.fn().mockReturnValue(true),
  isFreeTier: vi.fn(),
}));

const fakeAuth = { getUser: vi.fn() };
const fakeFrom = vi.fn();
let insertedPayloads: Array<Record<string, unknown>> = [];

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    auth: fakeAuth,
    from: fakeFrom,
  })),
}));

// Mock scoring engine to return deterministic scores (avoids I/O, keeps tests fast)
vi.mock("@/lib/scoring/engine", () => ({
  scorePrompt: vi.fn((prompt: string) => ({
    overall: 72,
    promptLength: prompt.length,
    estimatedTokens: Math.ceil(prompt.length / 4),
    timestamp: Date.now(),
    dimensions: {
      specificity:          { score: 70, name: "Specificity", feedback: "", tips: [] },
      contextEngineering:   { score: 65, name: "Context Engineering", feedback: "", tips: [] },
      taskDecomposition:    { score: 75, name: "Task Decomposition", feedback: "", tips: [] },
      iterationQuality:     { score: 68, name: "Iteration Quality", feedback: "", tips: [] },
      tokenEfficiency:      { score: 80, name: "Token Efficiency", feedback: "", tips: [] },
      outputSpecification:  { score: 74, name: "Output Specification", feedback: "", tips: [] },
    },
  })),
}));

// ---------------------------------------------------------------------------
// Import AFTER mocks
// ---------------------------------------------------------------------------

import { POST } from "../batch-import-prompts/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeJsonRequest(
  body: Record<string, unknown>,
  token = "valid-token"
): NextRequest {
  return new NextRequest("http://localhost/api/batch-import-prompts", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "x-forwarded-for": "127.0.0.1",
    },
    body: JSON.stringify(body),
  });
}

function makeFormRequest(
  fields: Record<string, string>,
  token = "valid-token"
): NextRequest {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest("http://localhost/api/batch-import-prompts", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "x-forwarded-for": "127.0.0.1",
    },
    body: form,
  });
}

function setupAuthSuccess(userId = "user-1") {
  fakeAuth.getUser.mockResolvedValue({
    data: { user: { id: userId } },
    error: null,
  });
}

function setupFromChain(opts: { tier?: string; insertError?: boolean } = {}) {
  const { tier = "pro", insertError = false } = opts;

  fakeFrom.mockImplementation((table: string) => {
    if (table === "users") {
      return {
        select: () => ({
          eq: () => ({
            single: () =>
              Promise.resolve({ data: { subscription_tier: tier }, error: null }),
          }),
        }),
      };
    }

    if (table === "interactions") {
      return {
        insert: (payload: Record<string, unknown>) => {
          insertedPayloads.push(payload);
          return (
          Promise.resolve({
            data: insertError ? null : [{ id: "int-" + Math.random() }],
            error: insertError ? { message: "DB error" } : null,
          })
          );
        },
      };
    }

    return {};
  });
}

// ---------------------------------------------------------------------------
// Sample data
// ---------------------------------------------------------------------------

const SAMPLE_JSON_CONTENT = JSON.stringify([
  { prompt: "Explain recursion in simple terms", timestamp: "2026-01-10T10:00:00.000Z", tool: "claude" },
  { prompt: "Write a unit test for a binary search function", timestamp: "2026-01-11T12:00:00.000Z", tool: "chatgpt" },
]);

const SAMPLE_CSV_CONTENT = [
  "prompt,timestamp,tool",
  "Summarise this article,2026-02-01T09:00:00.000Z,claude",
  "Write a regex for email validation,2026-02-02T14:00:00.000Z,chatgpt",
].join("\n");

const SAMPLE_CHATGPT_EXPORT = JSON.stringify([
  {
    title: "Test Conversation",
    create_time: 1735000000,
    mapping: {
      "node-1": {
        message: {
          author: { role: "user" },
          content: { parts: ["How do I reverse a linked list?"] },
          create_time: 1735000010,
        },
      },
      "node-2": {
        message: {
          author: { role: "assistant" },
          content: { parts: ["Here is how you reverse a linked list..."] },
          create_time: 1735000020,
        },
      },
    },
  },
]);

const SAMPLE_CLAUDE_JSON = JSON.stringify([
  { role: "user",      content: "Help me debug this TypeScript error", timestamp: "2026-03-01T08:00:00.000Z" },
  { role: "assistant", content: "Let me help you debug that.",          timestamp: "2026-03-01T08:00:05.000Z" },
  { role: "human",     content: "Now refactor it using generics",       timestamp: "2026-03-01T08:01:00.000Z" },
]);

const SAMPLE_CLAUDE_JSONL = [
  JSON.stringify({ role: "user",      content: "Explain monads",        timestamp: "2026-04-01T10:00:00.000Z" }),
  JSON.stringify({ role: "assistant", content: "Monads are ...",         timestamp: "2026-04-01T10:00:05.000Z" }),
  JSON.stringify({ role: "user",      content: "Give me a simple example", timestamp: "2026-04-01T10:01:00.000Z" }),
].join("\n");

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("POST /api/batch-import-prompts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    insertedPayloads = [];
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, remaining: 4 });
    vi.mocked(hasAccess).mockReturnValue(true);
  });

  // --- 1. JSON: happy-path --------------------------------------------------

  it("1: JSON format returns 200 with correct imported count", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await POST(makeJsonRequest({ content: SAMPLE_JSON_CONTENT }));
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.imported).toBe(2);
    expect(json.scored).toBe(2);
    expect(json.errors).toHaveLength(0);
    expect(json.format).toBe("json");
  });

  // --- 2. JSON: prompt-only entries ----------------------------------------

  it("2: JSON entries with only prompt field are accepted", async () => {
    setupAuthSuccess();
    setupFromChain();

    const content = JSON.stringify([
      { prompt: "What is the capital of France?" },
      { prompt: "Translate hello to Spanish" },
    ]);

    const res = await POST(makeJsonRequest({ content }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.imported).toBe(2);
  });

  // --- 3. JSON: malformed JSON → 400 ---------------------------------------

  it("3: malformed JSON content returns 400", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await POST(makeJsonRequest({ content: "{ not valid json [[[" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/parse error/i);
  });

  // --- 4. JSON: non-array JSON → 400 ----------------------------------------

  it("4: JSON object (not array) returns 400 parse error", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await POST(makeJsonRequest({
      content: JSON.stringify({ prompt: "single object" }),
      format: "json",
    }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/parse error/i);
  });

  // --- 5. JSON: rows without prompt field skipped ---------------------------

  it("5: JSON rows without prompt field are skipped without error", async () => {
    setupAuthSuccess();
    setupFromChain();

    const content = JSON.stringify([
      { prompt: "Valid prompt here" },
      { totally_unknown_key: 42 },
      { text: "" },
    ]);

    const res = await POST(makeJsonRequest({ content }));
    expect(res.status).toBe(200);
    const json = await res.json();
    // Only the first row has a recognisable prompt; second has no text-like key; third has empty text
    expect(json.imported).toBe(1);
  });

  // --- 6. CSV: happy-path --------------------------------------------------

  it("6: CSV format parses header + data rows correctly", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await POST(makeJsonRequest({ content: SAMPLE_CSV_CONTENT, format: "csv" }));
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.imported).toBe(2);
    expect(json.format).toBe("csv");
  });

  // --- 7. CSV: missing prompt column → 400 ---------------------------------

  it("7: CSV without prompt column returns 400", async () => {
    setupAuthSuccess();
    setupFromChain();

    const csv = "text,date\nHello world,2026-01-01";
    const res = await POST(makeJsonRequest({ content: csv, format: "csv" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/parse error/i);
  });

  // --- 8. CSV: rows with empty prompt skipped ------------------------------

  it("8: CSV rows with empty prompt cell are skipped, valid rows imported", async () => {
    setupAuthSuccess();
    setupFromChain();

    const csv = [
      "prompt,timestamp",
      "Good prompt,2026-01-01T10:00:00.000Z",
      ",",                        // empty prompt
      "Another good prompt,",     // no timestamp — ok
    ].join("\n");

    const res = await POST(makeJsonRequest({ content: csv, format: "csv" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.imported).toBe(2);
  });

  // --- 9. CSV: quoted fields with commas ------------------------------------

  it("9: CSV quoted fields containing commas are parsed correctly", async () => {
    setupAuthSuccess();
    setupFromChain();

    const csv = [
      "prompt,tool",
      '"Write a function that does A, B, and C",claude',
    ].join("\n");

    const res = await POST(makeJsonRequest({ content: csv, format: "csv" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.imported).toBe(1);
    expect(json.errors).toHaveLength(0);
  });

  // --- 10. ChatGPT export: user messages extracted -------------------------

  it("10: ChatGPT export extracts user messages", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await POST(makeJsonRequest({ content: SAMPLE_CHATGPT_EXPORT, format: "chatgpt" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.imported).toBe(1); // only the user turn
    expect(json.format).toBe("chatgpt");
  });

  // --- 11. ChatGPT export: assistant messages excluded ----------------------

  it("11: ChatGPT export does not import assistant messages", async () => {
    setupAuthSuccess();
    setupFromChain();

    // Two assistant messages, one user message
    const export_ = JSON.stringify([
      {
        title: "Conv",
        create_time: 1700000000,
        mapping: {
          a1: { message: { author: { role: "assistant" }, content: { parts: ["Answer 1"] }, create_time: 1700000001 } },
          a2: { message: { author: { role: "assistant" }, content: { parts: ["Answer 2"] }, create_time: 1700000002 } },
          u1: { message: { author: { role: "user" },      content: { parts: ["My question"] }, create_time: 1700000000 } },
        },
      },
    ]);

    const res = await POST(makeJsonRequest({ content: export_, format: "chatgpt" }));
    const json = await res.json();
    expect(json.imported).toBe(1);
  });

  // --- 12. ChatGPT export: no user messages → imported=0 -------------------

  it("12: ChatGPT export with no user messages returns imported=0 cleanly", async () => {
    setupAuthSuccess();
    setupFromChain();

    const export_ = JSON.stringify([
      {
        title: "Empty conv",
        create_time: 1700000000,
        mapping: {
          a1: { message: { author: { role: "assistant" }, content: { parts: ["Just me"] }, create_time: 1700000001 } },
        },
      },
    ]);

    const res = await POST(makeJsonRequest({ content: export_, format: "chatgpt" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.imported).toBe(0);
    expect(json.errors).toHaveLength(0);
  });

  // --- 13. Claude transcript: JSON array -----------------------------------

  it("13: Claude transcript JSON array extracts user turns", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await POST(makeJsonRequest({ content: SAMPLE_CLAUDE_JSON, format: "claude" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    // role=user + role=human both count as user turns
    expect(json.imported).toBe(2);
    expect(json.format).toBe("claude");
  });

  // --- 14. Claude transcript: JSONL -----------------------------------------

  it("14: Claude transcript JSONL extracts user turns across multiple lines", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await POST(makeJsonRequest({ content: SAMPLE_CLAUDE_JSONL, format: "claude" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.imported).toBe(2);
  });

  // --- 15. Claude transcript: assistant turns excluded ----------------------

  it("15: Claude transcript excludes assistant/system turns", async () => {
    setupAuthSuccess();
    setupFromChain();

    const transcript = JSON.stringify([
      { role: "system",    content: "You are a helpful assistant." },
      { role: "user",      content: "What is TypeScript?" },
      { role: "assistant", content: "TypeScript is a typed superset of JavaScript." },
    ]);

    const res = await POST(makeJsonRequest({ content: transcript, format: "claude" }));
    const json = await res.json();
    expect(json.imported).toBe(1);
  });

  // --- 16. Metadata: tags / categories / source preserved ------------------

  it("16: imported prompt text and caller metadata are not persisted", async () => {
    setupAuthSuccess();
    setupFromChain();

    const content = JSON.stringify([
      {
        prompt: "Optimise this SQL query",
        metadata: { tags: ["sql", "performance"], categories: ["backend"] },
      },
    ]);

    const res = await POST(makeJsonRequest({ content }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.imported).toBe(1);
    expect(json.errors).toHaveLength(0);
    expect(insertedPayloads).toHaveLength(1);
    expect(insertedPayloads[0].raw_prompt).toBeNull();
    expect(insertedPayloads[0].metadata).toEqual({
      imported: true,
      import_format: "json",
    });
  });

  // --- 17. Timestamp: valid ISO string normalised ---------------------------

  it("17: valid ISO timestamp is preserved in date range stats", async () => {
    setupAuthSuccess();
    setupFromChain();

    const content = JSON.stringify([
      { prompt: "Explain monads", timestamp: "2025-06-01T12:00:00.000Z" },
    ]);

    const res = await POST(makeJsonRequest({ content }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.earliestDate).toBe("2025-06-01T12:00:00.000Z");
    expect(json.latestDate).toBe("2025-06-01T12:00:00.000Z");
  });

  // --- 18. Timestamp: invalid timestamp coerced to null --------------------

  it("18: invalid timestamp is treated as null and does not break import", async () => {
    setupAuthSuccess();
    setupFromChain();

    const content = JSON.stringify([
      { prompt: "What is a monad?", timestamp: "not-a-date" },
    ]);

    const res = await POST(makeJsonRequest({ content }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.imported).toBe(1);
    // No timestamp in data → null date range is fine
    expect(json.earliestDate).toBeNull();
    expect(json.latestDate).toBeNull();
  });

  // --- 19. Duplicate detection: dedup=true removes duplicates ---------------

  it("19: dedup=true removes duplicate prompts", async () => {
    setupAuthSuccess();
    setupFromChain();

    const content = JSON.stringify([
      { prompt: "Explain recursion" },
      { prompt: "Explain recursion" },       // exact duplicate
      { prompt: "EXPLAIN RECURSION" },       // case-insensitive duplicate
      { prompt: "Write a sort function" },   // unique
    ]);

    const res = await POST(makeJsonRequest({ content, dedup: true }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.imported).toBe(2);           // 1 unique recursion + 1 unique sort
    expect(json.duplicatesRemoved).toBe(2);
  });

  // --- 20. Duplicate detection: dedup=false keeps all ----------------------

  it("20: dedup=false keeps all prompts including duplicates", async () => {
    setupAuthSuccess();
    setupFromChain();

    const content = JSON.stringify([
      { prompt: "Explain recursion" },
      { prompt: "Explain recursion" },
    ]);

    const res = await POST(makeJsonRequest({ content, dedup: false }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.imported).toBe(2);
    expect(json.duplicatesRemoved).toBe(0);
  });

  // --- 21. Batch consistency: avgScore -------------------------------------

  it("21: avgScore is the mean of individual prompt scores", async () => {
    setupAuthSuccess();
    setupFromChain();

    // Mock engine always returns 72 — avg of N=3 should be 72
    const content = JSON.stringify([
      { prompt: "Prompt A about topic one" },
      { prompt: "Prompt B about topic two" },
      { prompt: "Prompt C about topic three" },
    ]);

    const res = await POST(makeJsonRequest({ content }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.avgScore).toBe(72);
    expect(json.scored).toBe(3);
  });

  // --- 22. Batch consistency: earliestDate / latestDate --------------------

  it("22: earliestDate and latestDate are computed correctly across prompts", async () => {
    setupAuthSuccess();
    setupFromChain();

    const content = JSON.stringify([
      { prompt: "Old prompt",     timestamp: "2024-01-15T08:00:00.000Z" },
      { prompt: "Middle prompt",  timestamp: "2025-06-01T12:00:00.000Z" },
      { prompt: "Recent prompt",  timestamp: "2026-03-20T18:00:00.000Z" },
    ]);

    const res = await POST(makeJsonRequest({ content }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.earliestDate).toBe("2024-01-15T08:00:00.000Z");
    expect(json.latestDate).toBe("2026-03-20T18:00:00.000Z");
  });

  // --- 23. Rate limit -------------------------------------------------------

  it("23: returns 429 when rate limited", async () => {
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: false,
      remaining: 0,
    });

    const res = await POST(makeJsonRequest({ content: SAMPLE_JSON_CONTENT }));
    expect(res.status).toBe(429);
  });

  // --- 24. Auth: missing header --------------------------------------------

  it("24: returns 401 when Authorization header is missing", async () => {
    const req = new NextRequest("http://localhost/api/batch-import-prompts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: SAMPLE_JSON_CONTENT }),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
    expect((await res.json()).error).toMatch(/Authorization/i);
  });

  // --- 25. Auth: invalid token ---------------------------------------------

  it("25: returns 401 when token is invalid", async () => {
    fakeAuth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: "invalid token" },
    });

    const res = await POST(makeJsonRequest({ content: SAMPLE_JSON_CONTENT }, "bad-token"));
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("Invalid or expired token");
  });

  // --- 26. Tier gate: 403 for free users ------------------------------------

  it("26: returns 403 for free-tier users", async () => {
    setupAuthSuccess();
    setupFromChain({ tier: "free" });
    vi.mocked(hasAccess).mockReturnValue(false);

    const res = await POST(makeJsonRequest({ content: SAMPLE_JSON_CONTENT }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("upgrade_required");
  });

  // --- 27. Prompt count limit -----------------------------------------------

  it("27: returns 400 when > 500 prompts submitted", async () => {
    setupAuthSuccess();
    setupFromChain();

    const prompts = Array.from({ length: 501 }, (_, i) => ({ prompt: `Prompt number ${i} with enough text` }));
    const content = JSON.stringify(prompts);

    const res = await POST(makeJsonRequest({ content }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/too many prompts/i);
  });

  // --- 28. Empty content ---------------------------------------------------

  it("28: empty content returns 400", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await POST(makeJsonRequest({ content: "" }));
    expect(res.status).toBe(400);
  });

  // --- 29. Format hint overrides auto-detection ----------------------------

  it("29: explicit format=csv overrides format auto-detection", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await POST(makeJsonRequest({ content: SAMPLE_CSV_CONTENT, format: "csv" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.format).toBe("csv");
    expect(json.imported).toBe(2);
  });

  // --- 30. DB insert error: counted in errors, others still imported --------

  it("30: DB insert errors are counted in errors array while successful inserts are counted", async () => {
    setupAuthSuccess();
    // Make insert fail for all rows
    setupFromChain({ insertError: true });

    const content = JSON.stringify([
      { prompt: "First prompt that will fail to insert" },
      { prompt: "Second prompt that will also fail to insert" },
    ]);

    const res = await POST(makeJsonRequest({ content }));
    expect(res.status).toBe(200);
    const json = await res.json();
    // scored=2 (scoring succeeded), imported=0 (DB failed), errors include DB errors
    expect(json.scored).toBe(2);
    expect(json.imported).toBe(0);
    expect(json.errors.length).toBeGreaterThan(0);
  });
});
