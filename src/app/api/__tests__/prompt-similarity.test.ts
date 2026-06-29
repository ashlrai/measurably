/**
 * Tests for POST /api/analytics/prompt-similarity
 *
 * Covers:
 *  1.  Input validation — missing/wrong-type fields, empty array, over-limit,
 *      empty string prompts, invalid context
 *  2.  Duplicate detection — identical prompts, near-identical prompts (>85%),
 *      false negatives at ~80% similarity, distinct prompts
 *  3.  Similarity matrix shape and symmetry invariants
 *  4.  Integrity score semantics (1=all-unique, approaches 0 with many dupes)
 *  5.  Edge cases — single prompt, two prompts, empty tokens after stop-word removal
 *  6.  Rate limiting (429)
 *  7.  Response shape invariants
 *  8.  Pure-engine unit tests: tokenize, cosineSimilarity, computeSimilarity
 *  9.  Context field variants (duel / leaderboard)
 * 10.  Performance guard — 50-prompt batch completes within 500 ms
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

// ---------------------------------------------------------------------------
// Mocks (must precede dynamic imports)
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 19 }),
}));

// Route now requires a valid Bearer token before the CPU-bound compute.
// Mock the auth helper so happy-path tests run as an authenticated user.
vi.mock("@/lib/ai/auth", () => ({
  authenticateAiUser: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import { POST } from "../analytics/prompt-similarity/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateAiUser } from "@/lib/ai/auth";
import {
  tokenize,
  cosineSimilarity,
  computeSimilarity,
} from "@/lib/analytics/similarity-engine";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRequest(body: unknown, ip = "127.0.0.1"): NextRequest {
  return new NextRequest("http://localhost/api/analytics/prompt-similarity", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
      authorization: "Bearer test-token",
    },
    body: JSON.stringify(body),
  });
}

// Default authenticated response for the mocked auth helper. The verified
// user id (not the body's user_id) is what the route uses for logging.
const AUTH_USER_ID = "auth-user-xyz";
function mockAuthenticated() {
  vi.mocked(authenticateAiUser).mockResolvedValue({
    ok: true,
    userId: AUTH_USER_ID,
    tier: "pro",
    accessToken: "test-token",
    isFreeUse: false,
  });
}

const VALID_BASE = {
  user_id: "user-abc",
  context: "leaderboard" as const,
};

// Fixtures
const PROMPT_A =
  "You are a senior TypeScript engineer. Implement a binary search tree with " +
  "insert, delete, and in-order traversal. Return production-ready TypeScript with tests.";

const PROMPT_B =
  "You are a senior TypeScript engineer. Implement a binary search tree with " +
  "insert, delete, and in-order traversal. Return production-ready TypeScript with tests.";

const PROMPT_B_PARAPHRASED =
  "Act as an expert TypeScript developer. Build a BST data structure supporting " +
  "insertion, deletion, and in-order walk. Provide complete TypeScript code with unit tests.";

const PROMPT_C =
  "Write a haiku about the ocean at sunset with vivid imagery and a seasonal reference.";

const PROMPT_D =
  "Explain the economic causes of the 1929 Great Depression in three concise paragraphs.";

// ---------------------------------------------------------------------------
// Unit tests — tokenize()
// ---------------------------------------------------------------------------

describe("tokenize()", () => {
  it("lowercases and removes punctuation", () => {
    const tokens = tokenize("Hello, World!");
    expect(tokens).toContain("hello");
    expect(tokens).toContain("world");
  });

  it("strips stop words", () => {
    const tokens = tokenize("the cat sat on the mat");
    expect(tokens).not.toContain("the");
    expect(tokens).not.toContain("on");
    expect(tokens).toContain("cat");
    expect(tokens).toContain("sat");
    expect(tokens).toContain("mat");
  });

  it("removes single-character tokens", () => {
    const tokens = tokenize("a b c abc");
    expect(tokens).not.toContain("b");
    expect(tokens).not.toContain("c");
    expect(tokens).toContain("abc");
  });

  it("returns empty array for stop-word-only text", () => {
    expect(tokenize("the a an and or")).toEqual([]);
  });

  it("handles empty string", () => {
    expect(tokenize("")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Unit tests — cosineSimilarity()
// ---------------------------------------------------------------------------

describe("cosineSimilarity()", () => {
  it("returns 1 for identical vectors", () => {
    expect(cosineSimilarity([1, 2, 3], [1, 2, 3])).toBe(1);
  });

  it("returns 0 for orthogonal vectors", () => {
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
  });

  it("returns 1 for two zero vectors (both empty)", () => {
    expect(cosineSimilarity([0, 0], [0, 0])).toBe(1);
  });

  it("returns 0 when one vector is zero", () => {
    expect(cosineSimilarity([1, 2], [0, 0])).toBe(0);
  });

  it("result is in [0, 1] for typical positive-integer vectors", () => {
    const sim = cosineSimilarity([3, 1, 4], [1, 5, 9]);
    expect(sim).toBeGreaterThanOrEqual(0);
    expect(sim).toBeLessThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// Unit tests — computeSimilarity()
// ---------------------------------------------------------------------------

describe("computeSimilarity() — pure engine", () => {
  it("returns empty matrix for empty input", () => {
    const r = computeSimilarity([]);
    expect(r.similarity_matrix).toEqual([]);
    expect(r.duplicates).toEqual([]);
    expect(r.integrity_score).toBe(1);
  });

  it("returns [[1]] for a single prompt", () => {
    const r = computeSimilarity([PROMPT_A]);
    expect(r.similarity_matrix).toEqual([[1]]);
    expect(r.duplicates).toEqual([]);
    expect(r.integrity_score).toBe(1);
  });

  it("matrix is symmetric", () => {
    const r = computeSimilarity([PROMPT_A, PROMPT_C, PROMPT_D]);
    const m = r.similarity_matrix;
    expect(m[0][1]).toBe(m[1][0]);
    expect(m[0][2]).toBe(m[2][0]);
    expect(m[1][2]).toBe(m[2][1]);
  });

  it("diagonal is always 1", () => {
    const r = computeSimilarity([PROMPT_A, PROMPT_C, PROMPT_D]);
    for (let i = 0; i < 3; i++) expect(r.similarity_matrix[i][i]).toBe(1);
  });

  it("detects identical prompts as duplicates", () => {
    const r = computeSimilarity([PROMPT_A, PROMPT_B]);
    expect(r.duplicates).toHaveLength(1);
    expect(r.duplicates[0].indices).toEqual([0, 1]);
    expect(r.duplicates[0].similarity).toBe(1);
    expect(r.integrity_score).toBeLessThan(1);
  });

  it("duplicate indices are always sorted ascending (i < j)", () => {
    const r = computeSimilarity([PROMPT_A, PROMPT_B, PROMPT_A]);
    for (const d of r.duplicates) {
      expect(d.indices[0]).toBeLessThan(d.indices[1]);
    }
  });

  it("flags prompts with shared rare vocabulary above 85% threshold", () => {
    // Craft two prompts that share the exact same rare tokens to guarantee >85% similarity
    const base =
      "cryptographic merkle patricia trie ethereum solidity blockchain consensus finality sharding validator";
    const copy = base + " extra";
    const r = computeSimilarity([base, copy], 0.85);
    const sim = r.similarity_matrix[0][1];
    expect(sim).toBeGreaterThan(0.85);
    expect(r.duplicates).toHaveLength(1);
    // Matrix symmetry holds for this case too
    expect(r.similarity_matrix[0][1]).toBe(r.similarity_matrix[1][0]);
  });

  it("does NOT flag semantically different prompts as duplicates (false-negative guard)", () => {
    // PROMPT_C (haiku) and PROMPT_D (economics) share almost no vocabulary
    const r = computeSimilarity([PROMPT_C, PROMPT_D], 0.85);
    expect(r.duplicates).toHaveLength(0);
    expect(r.similarity_matrix[0][1]).toBeLessThan(0.8);
  });

  it("does NOT flag moderately similar prompts below 85% threshold", () => {
    // Slightly related prompts that share a few words but are distinct
    const p1 = "Describe the steps to deploy a Node.js application to AWS EC2 in detail.";
    const p2 = "Explain how to configure an AWS Lambda function using the Node.js runtime.";
    const r = computeSimilarity([p1, p2], 0.85);
    // These share Node.js and AWS but are different tasks — should be < 0.85
    expect(r.similarity_matrix[0][1]).toBeLessThan(0.85);
    expect(r.duplicates).toHaveLength(0);
  });

  it("integrity_score is 1 when no duplicates", () => {
    const r = computeSimilarity([PROMPT_A, PROMPT_C, PROMPT_D]);
    expect(r.integrity_score).toBe(1);
  });

  it("integrity_score decreases with more duplicates", () => {
    const allSame = [PROMPT_A, PROMPT_A, PROMPT_A];
    const r = computeSimilarity(allSame);
    expect(r.integrity_score).toBeLessThan(1);
    expect(r.integrity_score).toBeGreaterThanOrEqual(0);
  });

  it("similarity values are in [0, 1]", () => {
    const r = computeSimilarity([PROMPT_A, PROMPT_B, PROMPT_C, PROMPT_D]);
    for (const row of r.similarity_matrix) {
      for (const val of row) {
        expect(val).toBeGreaterThanOrEqual(0);
        expect(val).toBeLessThanOrEqual(1);
      }
    }
  });

  it("custom threshold of 0.99 does not flag near-identical as duplicate", () => {
    const r = computeSimilarity([PROMPT_A, PROMPT_B_PARAPHRASED], 0.99);
    // With a very strict threshold, paraphrased text should not be flagged
    expect(r.duplicates).toHaveLength(0);
  });

  it("suggestion text is non-empty for every duplicate", () => {
    const r = computeSimilarity([PROMPT_A, PROMPT_A]);
    expect(r.duplicates[0].suggestion.length).toBeGreaterThan(0);
  });

  it("handles prompts that become empty after tokenisation (stop-word-only)", () => {
    // Two stop-word-only prompts → both empty vectors → cosine = 1
    const r = computeSimilarity(["the and or", "a an the"], 0.85);
    // Both vectorise to zeros; cosineSimilarity([0,..],[0,..]) = 1 → flagged
    expect(r.similarity_matrix[0][1]).toBe(1);
    expect(r.duplicates).toHaveLength(1);
  });

  it("matrix dimensions match number of prompts", () => {
    const prompts = [PROMPT_A, PROMPT_B, PROMPT_C, PROMPT_D];
    const r = computeSimilarity(prompts);
    expect(r.similarity_matrix).toHaveLength(prompts.length);
    for (const row of r.similarity_matrix) {
      expect(row).toHaveLength(prompts.length);
    }
  });
});

// ---------------------------------------------------------------------------
// HTTP endpoint tests — POST /api/analytics/prompt-similarity
// ---------------------------------------------------------------------------

describe("POST /api/analytics/prompt-similarity — authentication", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 19 });
  });

  it("returns 401 when the Bearer token is missing/invalid", async () => {
    // Simulate the auth helper rejecting an unauthenticated request — the
    // CPU-bound compute must not run for anonymous callers.
    vi.mocked(authenticateAiUser).mockResolvedValue({
      ok: false,
      response: NextResponse.json({ error: "not_authenticated" }, { status: 401 }),
    });
    const res = await POST(
      makeRequest({ ...VALID_BASE, prompts: [PROMPT_A, PROMPT_B] })
    );
    expect(res.status).toBe(401);
  });
});

describe("POST /api/analytics/prompt-similarity — input validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 19 });
    mockAuthenticated();
  });

  it("returns 400 for missing prompts field", async () => {
    const res = await POST(makeRequest({ user_id: "u1", context: "duel" }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/prompts/i);
  });

  it("returns 400 when prompts is not an array", async () => {
    const res = await POST(makeRequest({ ...VALID_BASE, prompts: "not-array" }));
    expect(res.status).toBe(400);
  });

  it("returns 400 for empty prompts array", async () => {
    const res = await POST(makeRequest({ ...VALID_BASE, prompts: [] }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/at least one/i);
  });

  it("returns 400 when prompts array exceeds 50 items", async () => {
    const prompts = Array.from({ length: 51 }, (_, i) => `prompt ${i}`);
    const res = await POST(makeRequest({ ...VALID_BASE, prompts }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/50/);
  });

  it("returns 400 when a prompt entry is not a string", async () => {
    const res = await POST(makeRequest({ ...VALID_BASE, prompts: [123, "valid"] }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/prompts\[0\]/i);
  });

  it("returns 400 when a prompt entry is an empty string", async () => {
    const res = await POST(makeRequest({ ...VALID_BASE, prompts: ["", "valid"] }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/empty/i);
  });

  it("returns 400 when user_id is missing", async () => {
    const res = await POST(makeRequest({ prompts: [PROMPT_A], context: "duel" }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/user_id/i);
  });

  it("returns 400 when user_id is an empty string", async () => {
    const res = await POST(makeRequest({ prompts: [PROMPT_A], user_id: "  ", context: "duel" }));
    expect(res.status).toBe(400);
  });

  it("returns 400 when context is missing", async () => {
    const res = await POST(makeRequest({ prompts: [PROMPT_A], user_id: "u1" }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/context/i);
  });

  it("returns 400 for an invalid context value", async () => {
    const res = await POST(makeRequest({ ...VALID_BASE, prompts: [PROMPT_A], context: "tournament" }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/duel|leaderboard/i);
  });

  it("returns 400 for malformed JSON body", async () => {
    const req = new NextRequest("http://localhost/api/analytics/prompt-similarity", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "127.0.0.1" },
      body: "{ invalid json }",
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/prompt-similarity — rate limiting", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns 429 when rate limit exceeded", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await POST(makeRequest({ ...VALID_BASE, prompts: [PROMPT_A] }));
    expect(res.status).toBe(429);
    const json = await res.json();
    expect(json.error).toMatch(/too many/i);
  });
});

describe("POST /api/analytics/prompt-similarity — response shape", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 19 });
    mockAuthenticated();
  });

  it("returns 200 with correct shape for valid request (duel context)", async () => {
    const res = await POST(
      makeRequest({ prompts: [PROMPT_A, PROMPT_C], user_id: "u1", context: "duel" })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toHaveProperty("similarity_matrix");
    expect(json).toHaveProperty("duplicates");
    expect(json).toHaveProperty("integrity_score");
    expect(Array.isArray(json.similarity_matrix)).toBe(true);
    expect(Array.isArray(json.duplicates)).toBe(true);
    expect(typeof json.integrity_score).toBe("number");
  });

  it("returns 200 with correct shape for leaderboard context", async () => {
    const res = await POST(
      makeRequest({ prompts: [PROMPT_A, PROMPT_D], user_id: "u2", context: "leaderboard" })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.similarity_matrix).toHaveLength(2);
    expect(json.similarity_matrix[0]).toHaveLength(2);
  });

  it("flags identical prompts via the endpoint", async () => {
    const res = await POST(
      makeRequest({ prompts: [PROMPT_A, PROMPT_B], user_id: "u3", context: "leaderboard" })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.duplicates).toHaveLength(1);
    expect(json.duplicates[0].similarity).toBe(1);
    expect(json.integrity_score).toBeLessThan(1);
  });

  it("returns integrity_score of 1 for distinct prompts", async () => {
    const res = await POST(
      makeRequest({ prompts: [PROMPT_A, PROMPT_C, PROMPT_D], user_id: "u4", context: "duel" })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.integrity_score).toBe(1);
    expect(json.duplicates).toHaveLength(0);
  });

  it("accepts exactly 50 prompts without error", async () => {
    const prompts = Array.from({ length: 50 }, (_, i) => `unique topic ${i} with distinct content`);
    const res = await POST(makeRequest({ ...VALID_BASE, prompts }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.similarity_matrix).toHaveLength(50);
  });

  it("each duplicate entry has indices, similarity, and suggestion fields", async () => {
    const res = await POST(
      makeRequest({ prompts: [PROMPT_A, PROMPT_A], user_id: "u5", context: "duel" })
    );
    const json = await res.json();
    expect(json.duplicates[0]).toHaveProperty("indices");
    expect(json.duplicates[0]).toHaveProperty("similarity");
    expect(json.duplicates[0]).toHaveProperty("suggestion");
    expect(Array.isArray(json.duplicates[0].indices)).toBe(true);
    expect(json.duplicates[0].indices).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// Performance guard
// ---------------------------------------------------------------------------

describe("POST /api/analytics/prompt-similarity — performance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 19 });
    mockAuthenticated();
  });

  it("processes 50 prompts within 500 ms", async () => {
    const prompts = Array.from(
      { length: 50 },
      (_, i) =>
        `Prompt number ${i}: explain the concept of machine learning model ${i} ` +
        `with emphasis on training data, validation techniques, and deployment considerations.`
    );
    const start = Date.now();
    const res = await POST(makeRequest({ ...VALID_BASE, prompts }));
    const elapsed = Date.now() - start;
    expect(res.status).toBe(200);
    expect(elapsed).toBeLessThan(500);
  });
});
