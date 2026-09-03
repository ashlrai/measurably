/**
 * Integration tests for POST /api/analytics/compare-dimensions
 *
 * Mocks:
 *   - @/lib/rate-limit-db   — allow / deny
 *
 * The route uses the local scoring engine (no external deps), so no AI mocks needed.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/analytics/compare-dimensions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "127.0.0.1",
    },
    body: JSON.stringify(body),
  });
}

// Two clearly differentiated prompts — A is richer (role, constraints, format)
const RICH_PROMPT =
  "You are a senior TypeScript engineer. Implement a JWT authentication middleware for Express that:\n" +
  "1. Validates the Bearer token from the Authorization header\n" +
  "2. Returns 401 JSON { error: 'unauthorized' } on failure\n" +
  "3. Attaches the decoded payload to req.user\n" +
  "Constraints: use jsonwebtoken@9, do not use any other external libraries.\n" +
  "Return production-ready TypeScript with proper error handling and JSDoc.";

const VAGUE_PROMPT = "make an auth thing for my app please";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 29 }),
}));

// ---------------------------------------------------------------------------
// Import AFTER mocks
// ---------------------------------------------------------------------------

import { POST } from "../analytics/compare-dimensions/route";
import { rateLimitDb } from "@/lib/rate-limit-db";

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("POST /api/analytics/compare-dimensions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
  });

  // ── Test 1: Valid multi-prompt comparison ─────────────────────────────────

  it("returns 200 with a valid DimensionComparison matrix for 2 distinct prompts", async () => {
    const res = await POST(makeRequest({ prompts: [RICH_PROMPT, VAGUE_PROMPT] }));

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const json = await res.json();

    // Top-level shape
    expect(Array.isArray(json.prompts)).toBe(true);
    expect(json.prompts).toHaveLength(2);
    expect(Array.isArray(json.overallScores)).toBe(true);
    expect(json.overallScores).toHaveLength(2);
    expect(Array.isArray(json.dimensionMatrix)).toBe(true);
    expect(json.dimensionMatrix).toHaveLength(6); // one row per dimension

    // Matrix row shape
    const firstRow = json.dimensionMatrix[0];
    expect(firstRow).toHaveProperty("dimension");
    expect(firstRow.scores).toHaveLength(2);
    expect(firstRow.deltas).toHaveLength(2);
    expect(firstRow.percentileRanks).toHaveLength(2);
    expect(typeof firstRow.best).toBe("number");
    expect(typeof firstRow.worst).toBe("number");
    expect(typeof firstRow.spread).toBe("number");

    // Keyword diffs
    expect(Array.isArray(json.keywordDiffs)).toBe(true);
    expect(json.keywordDiffs).toHaveLength(2);

    // Pattern heuristics
    expect(Array.isArray(json.patternHeuristics)).toBe(true);

    // Best overall index
    expect(typeof json.bestOverallIndex).toBe("number");
    expect(json.bestOverallIndex).toBeGreaterThanOrEqual(0);
    expect(json.bestOverallIndex).toBeLessThan(2);

    // The rich prompt should outperform the vague one overall
    expect(json.overallScores[0]).toBeGreaterThan(json.overallScores[1]);

    // duplicatesRemoved present
    expect(json.duplicatesRemoved).toBe(0);
  });

  // ── Test 2: Dimension outliers ────────────────────────────────────────────

  it("identifies dimension outliers (best/worst indices) correctly", async () => {
    // Three prompts: structured, vague, token-heavy-filler
    const structured =
      "You are a Python expert. Write a Redis-backed rate limiter function that:\n" +
      "1. Accepts (user_id: str, window_seconds: int, max_requests: int)\n" +
      "2. Uses a sliding window algorithm\n" +
      "3. Returns (allowed: bool, remaining: int)\n" +
      "Include type hints, docstring, and example usage.";

    const vague = "write something with redis";

    const fillerHeavy =
      "Hi there! I was just wondering if you could maybe please help me with something. " +
      "I basically just want a function that kind of works with redis and stuff. " +
      "It would really be great if you could possibly do that. Thanks so much!";

    const res = await POST(makeRequest({ prompts: [structured, vague, fillerHeavy] }));
    expect(res.status).toBe(200);
    const json = await res.json();

    // Find specificity row
    const specRow = json.dimensionMatrix.find(
      (r: { dimension: string }) => r.dimension === "specificity"
    );
    expect(specRow).toBeDefined();

    // Structured prompt should be best for specificity
    expect(specRow.best).toBe(0);

    // Token efficiency: fillerHeavy should be the worst
    const effRow = json.dimensionMatrix.find(
      (r: { dimension: string }) => r.dimension === "tokenEfficiency"
    );
    expect(effRow).toBeDefined();
    expect(effRow.worst).toBe(2);

    // bestOverallIndex should be 0 (most complete prompt)
    expect(json.bestOverallIndex).toBe(0);

    // Spread should be > 0 for specificity (wide variation)
    expect(specRow.spread).toBeGreaterThan(0);
  });

  // ── Test 3: Empty array ───────────────────────────────────────────────────

  it("returns 400 when prompts array is empty", async () => {
    const res = await POST(makeRequest({ prompts: [] }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(typeof json.error).toBe("string");
    expect(json.error.length).toBeGreaterThan(0);
  });

  // ── Test 4: Single prompt edge-case ──────────────────────────────────────

  it("returns 400 when only one distinct prompt is provided", async () => {
    const res = await POST(makeRequest({ prompts: [RICH_PROMPT] }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(typeof json.error).toBe("string");
  });

  // ── Test 5: Duplicate filtering ───────────────────────────────────────────

  it("de-duplicates identical prompts and reports duplicatesRemoved", async () => {
    // 3 entries: two identical copies of RICH_PROMPT + one distinct VAGUE_PROMPT
    const res = await POST(
      makeRequest({ prompts: [RICH_PROMPT, VAGUE_PROMPT, RICH_PROMPT] })
    );

    // Should succeed (2 unique prompts remain)
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.prompts).toHaveLength(2);
    expect(json.duplicatesRemoved).toBe(1);
    expect(json.overallScores).toHaveLength(2);
    expect(json.dimensionMatrix[0].scores).toHaveLength(2);
  });

  it("returns 400 when all prompts are duplicates of each other (only 1 unique)", async () => {
    const res = await POST(
      makeRequest({ prompts: [VAGUE_PROMPT, VAGUE_PROMPT, VAGUE_PROMPT] })
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    // Error message should mention duplicates or the minimum requirement
    expect(json.error).toMatch(/distinct|duplicate|required/i);
  });

  // ── Test 6: Rate-limit ────────────────────────────────────────────────────

  it("returns 429 when rate-limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });

    const res = await POST(makeRequest({ prompts: [RICH_PROMPT, VAGUE_PROMPT] }));
    expect(res.status).toBe(429);
    const json = await res.json();
    expect(json.error).toBe("rate_limited");
  });

  // ── Bonus edge-case guards (no change to core 6 above) ───────────────────

  it("returns 400 when prompts field is not an array", async () => {
    const res = await POST(makeRequest({ prompts: "just a string" }));
    expect(res.status).toBe(400);
  });

  it("returns 400 when prompts contains a non-string element", async () => {
    const res = await POST(makeRequest({ prompts: [RICH_PROMPT, 42] }));
    expect(res.status).toBe(400);
  });

  it("returns 400 when a prompt exceeds MAX_PROMPT_LENGTH", async () => {
    const res = await POST(
      makeRequest({ prompts: [RICH_PROMPT, "x".repeat(10_001)] })
    );
    expect(res.status).toBe(400);
  });

  it("returns 400 for more than 50 distinct prompts (new max)", async () => {
    const prompts = Array.from({ length: 51 }, (_, i) => `Prompt number ${i + 1}: write a unique TypeScript function that handles case X${i}`);
    const res = await POST(makeRequest({ prompts }));
    expect(res.status).toBe(400);
  });

  it("delta for baseline (index 0) is always 0 across all dimensions", async () => {
    const res = await POST(makeRequest({ prompts: [RICH_PROMPT, VAGUE_PROMPT] }));
    expect(res.status).toBe(200);
    const json = await res.json();

    for (const row of json.dimensionMatrix) {
      expect(row.deltas[0]).toBe(0); // baseline delta must always be 0
    }
  });
});
