/**
 * Tests for POST /api/analytics/portability + portability-engine utilities
 *
 * Covers:
 *   1. hashPrompt — SHA-256 normalisation and consistency
 *   2. computePortabilityScore — variance-based formula edge cases
 *   3. analyzePortability — full analysis (2–5 tools)
 *   4. POST /api/analytics/portability — input validation
 *   5. POST — correct portability_score in response
 *   6. POST — tool_strength_matrix shape
 *   7. POST — DB upsert (best-effort, non-blocking)
 *   8. POST — rate limiting
 *   9. POST — duplicate tool_name rejection
 *  10. POST — dimension_scores (optional explicit per-dim scores)
 *  11. GET  — hash lookup validation
 *  12. GET  — 404 when not found
 *  13. Edge cases: 1 tool, 5 tools, perfect spread, zero spread
 *  14. summary string format
 *  15. patterns_found array shape
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makePostRequest(body: unknown, ip = "127.0.0.1"): NextRequest {
  return new NextRequest("http://localhost/api/analytics/portability", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
    },
    body: JSON.stringify(body),
  });
}

function makeGetRequest(hash: string): NextRequest {
  return new NextRequest(
    `http://localhost/api/analytics/portability?hash=${encodeURIComponent(hash)}`,
    { method: "GET" }
  );
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const RICH_PROMPT =
  "You are a senior TypeScript engineer. Implement a JWT authentication middleware for Express that:\n" +
  "1. Validates the Bearer token from the Authorization header\n" +
  "2. Returns 401 JSON { error: 'unauthorized' } on failure\n" +
  "3. Attaches the decoded payload to req.user\n" +
  "Constraints: use jsonwebtoken@9, do not use any other external libraries.\n" +
  "Return production-ready TypeScript with proper error handling and JSDoc.";

const VAGUE_PROMPT = "help me fix this thing";

const ANALYSIS_PROMPT =
  "Analyze the trade-offs between SSR and CSR for a high-traffic e-commerce site. " +
  "Compare performance metrics, SEO implications, and developer experience. " +
  "Summarize your findings in a structured report.";

/** Two tools within 5 points → portability should be 100 */
const PERFECT_SCORES = [
  { tool_name: "ChatGPT", score: 82 },
  { tool_name: "Claude", score: 85 },
];

/** Spread exactly 5 → portability = 100 */
const BOUNDARY_PERFECT = [
  { tool_name: "ChatGPT", score: 80 },
  { tool_name: "Claude", score: 85 },
];

/** Spread exactly 50 → portability = 0 */
const BOUNDARY_ZERO = [
  { tool_name: "ChatGPT", score: 30 },
  { tool_name: "Claude", score: 80 },
];

/** Spread > 50 → portability = 0 */
const OVER_ZERO = [
  { tool_name: "ChatGPT", score: 20 },
  { tool_name: "Claude", score: 80 },
];

/** Spread = 25 → midpoint, linear decay */
const MID_SCORES = [
  { tool_name: "ChatGPT", score: 60 },
  { tool_name: "Claude", score: 85 },
];

/** Five tools */
const FIVE_TOOLS = [
  { tool_name: "ChatGPT", score: 85 },
  { tool_name: "Claude", score: 82 },
  { tool_name: "Copilot", score: 79 },
  { tool_name: "Gemini", score: 80 },
  { tool_name: "Llama", score: 75 },
];

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const { mockUpsert, mockSingle, mockEq, mockSelect, mockFrom } = vi.hoisted(() => {
  const mockUpsert = vi.fn().mockResolvedValue({ data: null, error: null });
  const mockSingle = vi.fn().mockResolvedValue({ data: null, error: { message: "not found" } });
  const mockEq = vi.fn().mockReturnValue({ single: mockSingle });
  const mockSelect = vi.fn().mockReturnValue({ eq: mockEq });
  const mockFrom = vi.fn().mockReturnValue({ upsert: mockUpsert, select: mockSelect });
  return { mockUpsert, mockSingle, mockEq, mockSelect, mockFrom };
});

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 9 }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerClient: vi.fn().mockReturnValue({ from: mockFrom }),
}));

// Import after mocks
import { POST, GET } from "../analytics/portability/route";
import {
  hashPrompt,
  computePortabilityScore,
  analyzePortability,
} from "@/lib/scoring/portability-engine";
import { rateLimitDb } from "@/lib/rate-limit-db";

// ---------------------------------------------------------------------------
// 1. hashPrompt
// ---------------------------------------------------------------------------

describe("1. hashPrompt", () => {
  it("returns a 64-character lowercase hex string", () => {
    const h = hashPrompt("Hello world");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is deterministic for the same input", () => {
    const p = "Implement a JWT auth middleware";
    expect(hashPrompt(p)).toBe(hashPrompt(p));
  });

  it("produces different hashes for different prompts", () => {
    expect(hashPrompt("Prompt A")).not.toBe(hashPrompt("Prompt B"));
  });

  it("normalises case — same hash for mixed-case variants", () => {
    expect(hashPrompt("Hello World")).toBe(hashPrompt("hello world"));
  });

  it("normalises leading/trailing whitespace", () => {
    expect(hashPrompt("  hello  ")).toBe(hashPrompt("hello"));
  });

  it("is case-insensitive but content-sensitive (different content → different hash)", () => {
    expect(hashPrompt("foo")).not.toBe(hashPrompt("bar"));
  });
});

// ---------------------------------------------------------------------------
// 2. computePortabilityScore
// ---------------------------------------------------------------------------

describe("2. computePortabilityScore", () => {
  it("returns 100 for a single tool", () => {
    expect(computePortabilityScore({ ChatGPT: 80 })).toBe(100);
  });

  it("returns 100 when all tools score identically", () => {
    expect(computePortabilityScore({ ChatGPT: 75, Claude: 75, Copilot: 75 })).toBe(100);
  });

  it("returns 100 when spread ≤ 5", () => {
    expect(computePortabilityScore({ ChatGPT: 80, Claude: 85 })).toBe(100);
  });

  it("returns 100 when spread = 5 exactly (boundary)", () => {
    expect(computePortabilityScore({ A: 80, B: 85 })).toBe(100);
  });

  it("returns 0 when spread = 50 exactly (boundary)", () => {
    expect(computePortabilityScore({ A: 30, B: 80 })).toBe(0);
  });

  it("returns 0 when spread > 50", () => {
    expect(computePortabilityScore({ A: 20, B: 80 })).toBe(0);
  });

  it("returns 0 for empty scores map", () => {
    expect(computePortabilityScore({})).toBe(0);
  });

  it("returns ~55.6 for spread of 30 (midpoint linear decay)", () => {
    // spread=30 → 100*(1-(30-5)/45) = 100*(1-25/45) = 100*20/45 ≈ 44.44
    const score = computePortabilityScore({ A: 50, B: 80 });
    // spread is 30 here: 100*(1-(30-5)/45) = 44.44…
    expect(score).toBeGreaterThan(40);
    expect(score).toBeLessThan(50);
  });

  it("returns ~55.6 for spread of 25", () => {
    // spread=25: 100*(1-(25-5)/45) = 100*(25/45) ≈ 55.56
    const score = computePortabilityScore({ A: 60, B: 85 });
    expect(score).toBeGreaterThan(50);
    expect(score).toBeLessThan(60);
  });

  it("score decreases monotonically as spread increases", () => {
    const spreads = [0, 5, 10, 20, 30, 40, 50, 60];
    const scores = spreads.map((s) =>
      computePortabilityScore({ A: 50, B: 50 + s })
    );
    for (let i = 1; i < scores.length; i++) {
      expect(scores[i]).toBeLessThanOrEqual(scores[i - 1]);
    }
  });

  it("uses max/min regardless of tool order", () => {
    const s1 = computePortabilityScore({ A: 85, B: 60 });
    const s2 = computePortabilityScore({ B: 60, A: 85 });
    expect(s1).toBe(s2);
  });

  it("is symmetric across tools", () => {
    const s1 = computePortabilityScore({ ChatGPT: 70, Claude: 90 });
    const s2 = computePortabilityScore({ Claude: 90, ChatGPT: 70 });
    expect(s1).toBe(s2);
  });
});

// ---------------------------------------------------------------------------
// 3. analyzePortability (engine unit tests)
// ---------------------------------------------------------------------------

describe("3. analyzePortability engine", () => {
  it("returns a raw_prompt_hash that matches hashPrompt()", () => {
    const result = analyzePortability(RICH_PROMPT, [
      { tool_name: "ChatGPT", score: 85 },
    ]);
    expect(result.raw_prompt_hash).toBe(hashPrompt(RICH_PROMPT));
  });

  it("includes all supplied tools in tools_tested", () => {
    const result = analyzePortability(RICH_PROMPT, FIVE_TOOLS);
    expect(result.tools_tested).toHaveLength(5);
    expect(result.tools_tested).toContain("ChatGPT");
    expect(result.tools_tested).toContain("Claude");
    expect(result.tools_tested).toContain("Copilot");
    expect(result.tools_tested).toContain("Gemini");
    expect(result.tools_tested).toContain("Llama");
  });

  it("tool_scores map contains correct scores", () => {
    const result = analyzePortability(RICH_PROMPT, FIVE_TOOLS);
    expect(result.tool_scores["ChatGPT"]).toBe(85);
    expect(result.tool_scores["Claude"]).toBe(82);
    expect(result.tool_scores["Copilot"]).toBe(79);
  });

  it("portability_score is 100 for small spread (≤5)", () => {
    const result = analyzePortability(RICH_PROMPT, PERFECT_SCORES);
    expect(result.portability_score).toBe(100);
  });

  it("portability_score is 0 for spread ≥ 50", () => {
    const result = analyzePortability(RICH_PROMPT, BOUNDARY_ZERO);
    expect(result.portability_score).toBe(0);
  });

  it("portability_score is between 0 and 100 for mid spread", () => {
    const result = analyzePortability(RICH_PROMPT, MID_SCORES);
    expect(result.portability_score).toBeGreaterThanOrEqual(0);
    expect(result.portability_score).toBeLessThanOrEqual(100);
  });

  it("tool_strength_matrix has one entry per dimension (6)", () => {
    const result = analyzePortability(RICH_PROMPT, FIVE_TOOLS);
    expect(result.tool_strength_matrix).toHaveLength(6);
  });

  it("each tool_strength_matrix entry has tool, dimension, and strength", () => {
    const result = analyzePortability(RICH_PROMPT, FIVE_TOOLS);
    const validDims = new Set([
      "specificity", "contextEngineering", "taskDecomposition",
      "iterationQuality", "tokenEfficiency", "outputSpecification",
    ]);
    for (const entry of result.tool_strength_matrix) {
      expect(typeof entry.tool).toBe("string");
      expect(entry.tool.length).toBeGreaterThan(0);
      expect(validDims.has(entry.dimension)).toBe(true);
      expect(typeof entry.strength).toBe("number");
      expect(entry.strength).toBeGreaterThanOrEqual(0);
      expect(entry.strength).toBeLessThanOrEqual(100);
    }
  });

  it("patterns_found matches tool_strength_matrix length", () => {
    const result = analyzePortability(RICH_PROMPT, FIVE_TOOLS);
    expect(result.patterns_found).toHaveLength(result.tool_strength_matrix.length);
  });

  it("summary includes tool names and scores", () => {
    const result = analyzePortability(RICH_PROMPT, PERFECT_SCORES);
    expect(result.summary).toContain("ChatGPT");
    expect(result.summary).toContain("Claude");
    expect(result.summary).toContain("Portability:");
  });

  it("summary contains the portability percentage", () => {
    const result = analyzePortability(RICH_PROMPT, PERFECT_SCORES);
    expect(result.summary).toMatch(/Portability:\s*100%/);
  });

  it("throws when toolInputs is empty", () => {
    expect(() => analyzePortability(RICH_PROMPT, [])).toThrow();
  });

  it("respects explicit dimension_scores over heuristic", () => {
    const result = analyzePortability(RICH_PROMPT, [
      {
        tool_name: "ChatGPT",
        score: 80,
        dimension_scores: { specificity: 95 },
      },
      { tool_name: "Claude", score: 80 },
    ]);
    // The entry for specificity should credit ChatGPT
    const specificity = result.tool_strength_matrix.find(
      (e) => e.dimension === "specificity"
    );
    expect(specificity).toBeDefined();
    expect(specificity!.tool).toBe("ChatGPT");
    expect(specificity!.strength).toBe(95);
  });
});

// ---------------------------------------------------------------------------
// 4. POST — input validation
// ---------------------------------------------------------------------------

describe("4. POST input validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 9 });
    mockFrom.mockReturnValue({ upsert: mockUpsert, select: mockSelect });
    mockUpsert.mockResolvedValue({ data: null, error: null });
  });

  it("rejects missing raw_prompt", async () => {
    const res = await POST(makePostRequest({ tool_scores: PERFECT_SCORES }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/raw_prompt/i);
  });

  it("rejects non-string raw_prompt", async () => {
    const res = await POST(makePostRequest({ raw_prompt: 42, tool_scores: PERFECT_SCORES }));
    expect(res.status).toBe(400);
  });

  it("rejects empty raw_prompt", async () => {
    const res = await POST(makePostRequest({ raw_prompt: "   ", tool_scores: PERFECT_SCORES }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/empty/i);
  });

  it("rejects raw_prompt exceeding 10000 characters", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: "a".repeat(10_001),
      tool_scores: PERFECT_SCORES,
    }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/10000/);
  });

  it("rejects missing tool_scores", async () => {
    const res = await POST(makePostRequest({ raw_prompt: RICH_PROMPT }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/tool_scores/i);
  });

  it("rejects non-array tool_scores", async () => {
    const res = await POST(makePostRequest({ raw_prompt: RICH_PROMPT, tool_scores: "ChatGPT:85" }));
    expect(res.status).toBe(400);
  });

  it("rejects empty tool_scores array", async () => {
    const res = await POST(makePostRequest({ raw_prompt: RICH_PROMPT, tool_scores: [] }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/empty/i);
  });

  it("rejects more than 10 tool_scores", async () => {
    const tools = Array.from({ length: 11 }, (_, i) => ({ tool_name: `Tool${i}`, score: 80 }));
    const res = await POST(makePostRequest({ raw_prompt: RICH_PROMPT, tool_scores: tools }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/10/);
  });

  it("rejects tool_scores entry missing tool_name", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: [{ score: 85 }],
    }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/tool_name/i);
  });

  it("rejects tool_scores entry with empty tool_name", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: [{ tool_name: "  ", score: 85 }],
    }));
    expect(res.status).toBe(400);
  });

  it("rejects tool_scores entry with non-numeric score", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: [{ tool_name: "ChatGPT", score: "eighty-five" }],
    }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/score/i);
  });

  it("rejects score below 0", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: [{ tool_name: "ChatGPT", score: -1 }],
    }));
    expect(res.status).toBe(400);
  });

  it("rejects score above 100", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: [{ tool_name: "ChatGPT", score: 101 }],
    }));
    expect(res.status).toBe(400);
  });

  it("rejects duplicate tool_name (case-insensitive)", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: [
        { tool_name: "ChatGPT", score: 80 },
        { tool_name: "chatgpt", score: 85 },
      ],
    }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/[Dd]uplicate/i);
  });

  it("rejects invalid JSON body", async () => {
    const req = new NextRequest("http://localhost/api/analytics/portability", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "127.0.0.1" },
      body: "{ bad json",
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("invalid_json");
  });

  it("rejects non-string user_id", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: PERFECT_SCORES,
      user_id: 42,
    }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/user_id/i);
  });

  it("accepts valid user_id string", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: PERFECT_SCORES,
      user_id: "user-abc-123",
    }));
    expect(res.status).toBe(200);
  });

  it("rejects dimension_scores with out-of-range value", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: [{ tool_name: "ChatGPT", score: 80, dimension_scores: { specificity: 150 } }],
    }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/dimension_scores/i);
  });

  it("rejects dimension_scores with unknown dimension key", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: [{ tool_name: "ChatGPT", score: 80, dimension_scores: { unknownDim: 50 } }],
    }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/dimension/i);
  });
});

// ---------------------------------------------------------------------------
// 5. POST — correct portability_score in response
// ---------------------------------------------------------------------------

describe("5. POST portability_score correctness", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 9 });
    mockFrom.mockReturnValue({ upsert: mockUpsert, select: mockSelect });
    mockUpsert.mockResolvedValue({ data: null, error: null });
  });

  it("returns portability_score = 100 for scores within 5 points", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: PERFECT_SCORES,
    }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.portability_score).toBe(100);
  });

  it("returns portability_score = 100 for boundary spread = 5", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: BOUNDARY_PERFECT,
    }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.portability_score).toBe(100);
  });

  it("returns portability_score = 0 for spread = 50", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: BOUNDARY_ZERO,
    }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.portability_score).toBe(0);
  });

  it("returns portability_score = 0 for spread > 50", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: OVER_ZERO,
    }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.portability_score).toBe(0);
  });

  it("returns portability_score between 0–100 for mid-range spread", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: MID_SCORES,
    }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.portability_score).toBeGreaterThan(0);
    expect(json.portability_score).toBeLessThan(100);
  });

  it("returns portability_score = 100 for a single tool", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: [{ tool_name: "Claude", score: 82 }],
    }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.portability_score).toBe(100);
  });

  it("5-tool analysis produces correct score", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: FIVE_TOOLS,
    }));
    expect(res.status).toBe(200);
    const json = await res.json();
    // Spread = 85 - 75 = 10 → 100*(1-(10-5)/45) = 100*(40/45) ≈ 88.89
    expect(json.portability_score).toBeGreaterThan(80);
    expect(json.portability_score).toBeLessThan(95);
  });
});

// ---------------------------------------------------------------------------
// 6. POST — tool_strength_matrix shape
// ---------------------------------------------------------------------------

describe("6. POST tool_strength_matrix", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 9 });
    mockFrom.mockReturnValue({ upsert: mockUpsert, select: mockSelect });
    mockUpsert.mockResolvedValue({ data: null, error: null });
  });

  it("response contains tool_strength_matrix array", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: PERFECT_SCORES,
    }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(Array.isArray(json.tool_strength_matrix)).toBe(true);
  });

  it("tool_strength_matrix has 6 entries (one per AES dimension)", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: FIVE_TOOLS,
    }));
    const json = await res.json();
    expect(json.tool_strength_matrix).toHaveLength(6);
  });

  it("each matrix entry has tool, dimension, and strength fields", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: ANALYSIS_PROMPT,
      tool_scores: FIVE_TOOLS,
    }));
    const json = await res.json();
    const validDims = new Set([
      "specificity", "contextEngineering", "taskDecomposition",
      "iterationQuality", "tokenEfficiency", "outputSpecification",
    ]);
    for (const entry of json.tool_strength_matrix) {
      expect(typeof entry.tool).toBe("string");
      expect(entry.tool.length).toBeGreaterThan(0);
      expect(validDims.has(entry.dimension)).toBe(true);
      expect(typeof entry.strength).toBe("number");
      expect(entry.strength).toBeGreaterThanOrEqual(0);
      expect(entry.strength).toBeLessThanOrEqual(100);
    }
  });

  it("each dimension appears exactly once in the matrix", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: PERFECT_SCORES,
    }));
    const json = await res.json();
    const dims = json.tool_strength_matrix.map((e: { dimension: string }) => e.dimension);
    const uniqueDims = new Set(dims);
    expect(uniqueDims.size).toBe(6);
  });

  it("tool_name in matrix is one of the supplied tools", async () => {
    const toolNames = new Set(FIVE_TOOLS.map((t) => t.tool_name));
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: FIVE_TOOLS,
    }));
    const json = await res.json();
    for (const entry of json.tool_strength_matrix) {
      expect(toolNames.has(entry.tool)).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// 7. POST — DB upsert
// ---------------------------------------------------------------------------

describe("7. POST DB upsert", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 9 });
    mockFrom.mockReturnValue({ upsert: mockUpsert, select: mockSelect });
    mockUpsert.mockResolvedValue({ data: null, error: null });
  });

  it("calls supabase upsert on prompt_portability", async () => {
    await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: PERFECT_SCORES,
    }));
    expect(mockFrom).toHaveBeenCalledWith("prompt_portability");
    expect(mockUpsert).toHaveBeenCalled();
  });

  it("upsert payload contains raw_prompt_hash", async () => {
    await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: PERFECT_SCORES,
    }));
    const payload = mockUpsert.mock.calls[0][0];
    expect(typeof payload.raw_prompt_hash).toBe("string");
    expect(payload.raw_prompt_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("upsert payload contains tools_tested array", async () => {
    await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: PERFECT_SCORES,
    }));
    const payload = mockUpsert.mock.calls[0][0];
    expect(Array.isArray(payload.tools_tested)).toBe(true);
    expect(payload.tools_tested).toContain("ChatGPT");
    expect(payload.tools_tested).toContain("Claude");
  });

  it("upsert payload contains tool_scores object", async () => {
    await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: PERFECT_SCORES,
    }));
    const payload = mockUpsert.mock.calls[0][0];
    expect(typeof payload.tool_scores).toBe("object");
    expect(payload.tool_scores["ChatGPT"]).toBe(82);
  });

  it("upsert payload contains portability_score", async () => {
    await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: PERFECT_SCORES,
    }));
    const payload = mockUpsert.mock.calls[0][0];
    expect(typeof payload.portability_score).toBe("number");
    expect(payload.portability_score).toBe(100);
  });

  it("does not fail when DB upsert throws", async () => {
    mockUpsert.mockRejectedValueOnce(new Error("DB unavailable"));
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: PERFECT_SCORES,
    }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(typeof json.portability_score).toBe("number");
  });
});

// ---------------------------------------------------------------------------
// 8. POST — rate limiting
// ---------------------------------------------------------------------------

describe("8. POST rate limiting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFrom.mockReturnValue({ upsert: mockUpsert, select: mockSelect });
    mockUpsert.mockResolvedValue({ data: null, error: null });
  });

  it("returns 429 when rate limit exceeded", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: PERFECT_SCORES,
    }));
    expect(res.status).toBe(429);
    const json = await res.json();
    expect(json.error).toBe("rate_limited");
  });

  it("passes window=60, max=10 to rateLimitDb", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 9 });
    await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: PERFECT_SCORES,
    }));
    expect(rateLimitDb).toHaveBeenCalledWith(
      expect.any(Object),
      { window: 60, max: 10 }
    );
  });
});

// ---------------------------------------------------------------------------
// 9. POST — response shape invariants
// ---------------------------------------------------------------------------

describe("9. POST response shape", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 9 });
    mockFrom.mockReturnValue({ upsert: mockUpsert, select: mockSelect });
    mockUpsert.mockResolvedValue({ data: null, error: null });
  });

  it("response contains all required fields", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: FIVE_TOOLS,
    }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(typeof json.raw_prompt_hash).toBe("string");
    expect(typeof json.tool_scores).toBe("object");
    expect(typeof json.portability_score).toBe("number");
    expect(Array.isArray(json.tool_strength_matrix)).toBe(true);
    expect(Array.isArray(json.patterns_found)).toBe(true);
    expect(Array.isArray(json.tools_tested)).toBe(true);
    expect(typeof json.summary).toBe("string");
  });

  it("raw_prompt_hash in response is a 64-char hex string", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: PERFECT_SCORES,
    }));
    const json = await res.json();
    expect(json.raw_prompt_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("tools_tested length matches number of supplied tools", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: FIVE_TOOLS,
    }));
    const json = await res.json();
    expect(json.tools_tested).toHaveLength(5);
  });

  it("summary string contains Portability:", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: PERFECT_SCORES,
    }));
    const json = await res.json();
    expect(json.summary).toContain("Portability:");
  });

  it("patterns_found entries have tool, dimension, strength", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: ANALYSIS_PROMPT,
      tool_scores: FIVE_TOOLS,
    }));
    const json = await res.json();
    for (const pf of json.patterns_found) {
      expect(typeof pf.tool).toBe("string");
      expect(typeof pf.dimension).toBe("string");
      expect(typeof pf.strength).toBe("number");
    }
  });
});

// ---------------------------------------------------------------------------
// 11. GET — hash lookup validation
// ---------------------------------------------------------------------------

describe("11. GET hash lookup validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFrom.mockReturnValue({ upsert: mockUpsert, select: mockSelect });
    mockSelect.mockReturnValue({ eq: mockEq });
    mockEq.mockReturnValue({ single: mockSingle });
    mockSingle.mockResolvedValue({ data: null, error: { message: "not found" } });
  });

  it("returns 400 when hash query param is missing", async () => {
    const req = new NextRequest("http://localhost/api/analytics/portability", {
      method: "GET",
    });
    const res = await GET(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/hash/i);
  });

  it("returns 400 for an invalid (non-hex) hash", async () => {
    const res = await GET(makeGetRequest("not-a-valid-sha256-hash"));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/SHA-256/i);
  });

  it("returns 400 for a hex string that is too short", async () => {
    const res = await GET(makeGetRequest("abc123"));
    expect(res.status).toBe(400);
  });

  it("returns 404 when record not found", async () => {
    const validHash = "a".repeat(64);
    const res = await GET(makeGetRequest(validHash));
    expect(res.status).toBe(404);
    const json = await res.json();
    expect(json.error).toBe("not_found");
  });

  it("returns 200 with data when record found", async () => {
    const validHash = "a".repeat(64);
    const fakeRecord = {
      raw_prompt_hash: validHash,
      portability_score: 92,
      tools_tested: ["ChatGPT", "Claude"],
      tool_scores: { ChatGPT: 85, Claude: 82 },
      patterns_found: [],
      created_at: new Date().toISOString(),
    };
    mockSingle.mockResolvedValueOnce({ data: fakeRecord, error: null });

    const res = await GET(makeGetRequest(validHash));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.raw_prompt_hash).toBe(validHash);
    expect(json.portability_score).toBe(92);
  });
});

// ---------------------------------------------------------------------------
// 13. Edge cases
// ---------------------------------------------------------------------------

describe("13. Edge cases", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 9 });
    mockFrom.mockReturnValue({ upsert: mockUpsert, select: mockSelect });
    mockUpsert.mockResolvedValue({ data: null, error: null });
  });

  it("two tools with identical scores → portability = 100", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: VAGUE_PROMPT,
      tool_scores: [
        { tool_name: "ChatGPT", score: 75 },
        { tool_name: "Claude", score: 75 },
      ],
    }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.portability_score).toBe(100);
  });

  it("score boundary values (0 and 100) are accepted", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: [
        { tool_name: "ChatGPT", score: 0 },
        { tool_name: "Claude", score: 100 },
      ],
    }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.portability_score).toBe(0); // spread = 100 > 50
  });

  it("tool name with spaces and special chars is preserved in response", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: [
        { tool_name: "GPT-4o", score: 85 },
        { tool_name: "Claude 3.5", score: 82 },
      ],
    }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.tools_tested).toContain("GPT-4o");
    expect(json.tools_tested).toContain("Claude 3.5");
  });

  it("three tools produce 6-entry strength matrix", async () => {
    const res = await POST(makePostRequest({
      raw_prompt: ANALYSIS_PROMPT,
      tool_scores: [
        { tool_name: "ChatGPT", score: 85 },
        { tool_name: "Claude", score: 82 },
        { tool_name: "Copilot", score: 79 },
      ],
    }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.tool_strength_matrix).toHaveLength(6);
  });

  it("raw_prompt_hash is consistent across two identical requests", async () => {
    const body = { raw_prompt: RICH_PROMPT, tool_scores: PERFECT_SCORES };
    const res1 = await POST(makePostRequest(body));
    const res2 = await POST(makePostRequest(body));
    const j1 = await res1.json();
    const j2 = await res2.json();
    expect(j1.raw_prompt_hash).toBe(j2.raw_prompt_hash);
  });

  it("raw_prompt_hash differs for different prompts", async () => {
    const res1 = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: PERFECT_SCORES,
    }));
    const res2 = await POST(makePostRequest({
      raw_prompt: VAGUE_PROMPT,
      tool_scores: PERFECT_SCORES,
    }));
    const j1 = await res1.json();
    const j2 = await res2.json();
    expect(j1.raw_prompt_hash).not.toBe(j2.raw_prompt_hash);
  });

  it("accepts exactly 10 tools (max)", async () => {
    const tools = Array.from({ length: 10 }, (_, i) => ({ tool_name: `Tool${i}`, score: 80 }));
    const res = await POST(makePostRequest({
      raw_prompt: RICH_PROMPT,
      tool_scores: tools,
    }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.tools_tested).toHaveLength(10);
  });
});
