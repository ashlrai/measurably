/**
 * Tests for clustering + anti-pattern features added to
 * POST /api/analytics/compare-dimensions
 *
 * Covers:
 *  - Batch limit expanded to 50 prompts
 *  - Jaccard n-gram semantic similarity clustering shape + invariants
 *  - Within-cluster variance and representative prompt selection
 *  - Anti-pattern detection: vague verbs, missing constraints,
 *    no success criteria, excessive filler, ambiguous subject, no output format
 *  - DB persistence mock (best-effort, non-blocking)
 *  - Backward-compat: existing fields still present alongside new ones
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

// ---------------------------------------------------------------------------
// Prompt fixtures
// ---------------------------------------------------------------------------

const RICH_PROMPT =
  "You are a senior TypeScript engineer. Implement a JWT authentication middleware for Express that:\n" +
  "1. Validates the Bearer token from the Authorization header\n" +
  "2. Returns 401 JSON { error: 'unauthorized' } on failure\n" +
  "3. Attaches the decoded payload to req.user\n" +
  "Constraints: use jsonwebtoken@9, do not use any other external libraries.\n" +
  "Return production-ready TypeScript with proper error handling and JSDoc.";

const VAGUE_PROMPT = "make an auth thing for my app please";

// Prompts that share vocabulary — should cluster together
const AUTH_A =
  "Implement JWT authentication middleware for Express. Validate Bearer tokens, " +
  "return 401 on invalid tokens, attach user payload to req.user. Use jsonwebtoken.";

const AUTH_B =
  "Build a JWT auth middleware for Express.js that validates Bearer tokens from " +
  "the Authorization header and attaches decoded payload to req.user. Return 401 on failure.";

// Prompts from a completely different domain — should NOT cluster with auth prompts
const DATA_A =
  "Write a Python function that reads a CSV file and computes per-column statistics: " +
  "mean, median, std dev, min, max. Return a dict keyed by column name.";

const DATA_B =
  "Create a pandas DataFrame summary function that returns descriptive statistics " +
  "(mean, std, min, max) for each numeric column in the input CSV.";

// Vague / anti-pattern prompts
const VAGUE_NO_CONSTRAINTS = "help me fix this bug in my code";
const FILLER_HEAVY =
  "Hi there! I was just wondering if you could maybe please help me with something. " +
  "I basically just want a function that kind of works with redis and stuff. " +
  "It would really be great if you could possibly try to do that for me. Thanks so much!";
const AMBIGUOUS_SUBJECT = "make it work and fix it so it does the right thing";
const NO_OUTPUT_FORMAT =
  "Write a function that validates email addresses and returns whether they are valid";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

// vi.mock factories are hoisted to the top of the file by Vitest, so any
// variables they reference must be hoisted too via vi.hoisted().
const { mockInsert, mockFrom } = vi.hoisted(() => {
  const mockInsert = vi.fn().mockResolvedValue({ data: null, error: null });
  const mockFrom = vi.fn().mockReturnValue({ insert: mockInsert });
  return { mockInsert, mockFrom };
});

// Mock rate-limit — always allow
vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 29 }),
}));

// Mock Supabase server client — capture insert calls
vi.mock("@/lib/supabase/server", () => ({
  createServerClient: vi.fn().mockReturnValue({ from: mockFrom }),
}));

// ---------------------------------------------------------------------------
// Import AFTER mocks
// ---------------------------------------------------------------------------

import { POST } from "../analytics/compare-dimensions/route";
import { rateLimitDb } from "@/lib/rate-limit-db";

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("POST /api/analytics/compare-dimensions — clustering & anti-patterns", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
    mockFrom.mockReturnValue({ insert: mockInsert });
    mockInsert.mockResolvedValue({ data: null, error: null });
  });

  // ── 1. Batch limit: 50 prompts ────────────────────────────────────────────

  it("accepts exactly 50 distinct prompts (new max)", async () => {
    const prompts = Array.from(
      { length: 50 },
      (_, i) => `Implement feature ${i + 1}: write a TypeScript function that processes item-${i + 1} and returns result-${i + 1}`
    );
    const res = await POST(makeRequest({ prompts }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.prompts).toHaveLength(50);
    expect(json.overallScores).toHaveLength(50);
  });

  it("rejects 51 prompts (exceeds new max of 50)", async () => {
    const prompts = Array.from(
      { length: 51 },
      (_, i) => `Unique prompt number ${i + 1}: implement function that handles case ${i + 1} with TypeScript`
    );
    const res = await POST(makeRequest({ prompts }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/50/);
  });

  it("still rejects 11 prompts that were previously over the old limit of 10", async () => {
    // Regression: the old limit was 10. Now 11 should be fine (under 50).
    const prompts = Array.from(
      { length: 11 },
      (_, i) => `Implement function ${i + 1}: validate and transform input-${i + 1} in TypeScript`
    );
    const res = await POST(makeRequest({ prompts }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.prompts).toHaveLength(11);
  });

  // ── 2. Response shape includes new fields ─────────────────────────────────

  it("response includes clusters and antiPatterns alongside existing fields", async () => {
    const res = await POST(makeRequest({ prompts: [RICH_PROMPT, VAGUE_PROMPT] }));
    expect(res.status).toBe(200);
    const json = await res.json();

    // Existing fields still present (backward compat)
    expect(Array.isArray(json.prompts)).toBe(true);
    expect(Array.isArray(json.overallScores)).toBe(true);
    expect(Array.isArray(json.dimensionMatrix)).toBe(true);
    expect(Array.isArray(json.keywordDiffs)).toBe(true);
    expect(Array.isArray(json.patternHeuristics)).toBe(true);
    expect(typeof json.bestOverallIndex).toBe("number");
    expect(typeof json.duplicatesRemoved).toBe("number");

    // New fields
    expect(Array.isArray(json.clusters)).toBe(true);
    expect(Array.isArray(json.antiPatterns)).toBe(true);
  });

  // ── 3. Cluster shape invariants ───────────────────────────────────────────

  it("each cluster has the required shape", async () => {
    const res = await POST(makeRequest({ prompts: [AUTH_A, AUTH_B, DATA_A, DATA_B] }));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.clusters.length).toBeGreaterThan(0);

    for (const cluster of json.clusters) {
      expect(typeof cluster.clusterLabel).toBe("string");
      expect(cluster.clusterLabel.length).toBeGreaterThan(0);
      expect(Array.isArray(cluster.prompts)).toBe(true);
      expect(cluster.prompts.length).toBeGreaterThan(0);
      expect(typeof cluster.avgScore).toBe("number");
      expect(typeof cluster.variance).toBe("number");
      expect(typeof cluster.representativePrompt).toBe("number");

      // avgScore in valid range
      expect(cluster.avgScore).toBeGreaterThanOrEqual(0);
      expect(cluster.avgScore).toBeLessThanOrEqual(100);

      // variance is non-negative
      expect(cluster.variance).toBeGreaterThanOrEqual(0);

      // representativePrompt must be a valid index into the de-duped prompts array
      expect(cluster.representativePrompt).toBeGreaterThanOrEqual(0);
      expect(cluster.representativePrompt).toBeLessThan(json.prompts.length);

      // representativePrompt must be a member of the cluster
      expect(cluster.prompts).toContain(cluster.representativePrompt);
    }
  });

  it("all prompt indices are covered by exactly one cluster", async () => {
    const prompts = [AUTH_A, AUTH_B, DATA_A, DATA_B, RICH_PROMPT, VAGUE_PROMPT];
    const res = await POST(makeRequest({ prompts }));
    expect(res.status).toBe(200);
    const json = await res.json();

    const allIndices = json.clusters.flatMap((c: { prompts: number[] }) => c.prompts);
    allIndices.sort((a: number, b: number) => a - b);

    // Every prompt index must appear exactly once across all clusters
    expect(allIndices).toHaveLength(json.prompts.length);
    for (let i = 0; i < json.prompts.length; i++) {
      expect(allIndices.filter((idx: number) => idx === i)).toHaveLength(1);
    }
  });

  it("single-member cluster has variance = 0", async () => {
    // Two very different prompts (auth vs data) should end up in separate clusters
    const res = await POST(makeRequest({ prompts: [AUTH_A, DATA_A] }));
    expect(res.status).toBe(200);
    const json = await res.json();

    for (const cluster of json.clusters) {
      if (cluster.prompts.length === 1) {
        expect(cluster.variance).toBe(0);
      }
    }
  });

  it("semantically similar prompts cluster together (auth domain)", async () => {
    // AUTH_A and AUTH_B share JWT/auth vocabulary → should be in same cluster
    const res = await POST(makeRequest({ prompts: [AUTH_A, AUTH_B, DATA_A] }));
    expect(res.status).toBe(200);
    const json = await res.json();

    // Find the cluster containing index 0 (AUTH_A)
    const authCluster = json.clusters.find((c: { prompts: number[] }) =>
      c.prompts.includes(0)
    );
    expect(authCluster).toBeDefined();
    // AUTH_B (index 1) should be in the same cluster as AUTH_A
    expect(authCluster.prompts).toContain(1);
  });

  it("within-cluster variance is correct for known scores", async () => {
    // Use prompts that are similar enough to cluster but produce different scores
    const res = await POST(makeRequest({ prompts: [AUTH_A, AUTH_B, RICH_PROMPT] }));
    expect(res.status).toBe(200);
    const json = await res.json();

    // For each multi-member cluster, verify variance manually
    for (const cluster of json.clusters) {
      if (cluster.prompts.length < 2) continue;
      const scores: number[] = cluster.prompts.map((idx: number) => json.overallScores[idx]);
      const mean = scores.reduce((s: number, v: number) => s + v, 0) / scores.length;
      const expectedVariance =
        scores.reduce((s: number, v: number) => s + (v - mean) ** 2, 0) / scores.length;
      // Allow rounding to 2 decimal places
      expect(cluster.variance).toBeCloseTo(expectedVariance, 1);
    }
  });

  // ── 4. Anti-pattern detection ─────────────────────────────────────────────

  it("antiPatterns array is empty for a well-structured prompt", async () => {
    // RICH_PROMPT has role assignment, constraints, numbered steps, output spec
    const res = await POST(makeRequest({ prompts: [RICH_PROMPT, AUTH_A] }));
    expect(res.status).toBe(200);
    const json = await res.json();

    // RICH_PROMPT (index 0) should have no anti-patterns
    const richFlags = json.antiPatterns.filter(
      (f: { promptIndex: number }) => f.promptIndex === 0
    );
    expect(richFlags).toHaveLength(0);
  });

  it("detects vague_action_verb anti-pattern", async () => {
    const res = await POST(makeRequest({ prompts: [RICH_PROMPT, VAGUE_NO_CONSTRAINTS] }));
    expect(res.status).toBe(200);
    const json = await res.json();

    const flags = json.antiPatterns.filter(
      (f: { promptIndex: number; pattern: string }) =>
        f.promptIndex === 1 && f.pattern === "vague_action_verb"
    );
    expect(flags.length).toBeGreaterThan(0);
    expect(flags[0].suggestion).toBeTruthy();
  });

  it("detects missing_constraints anti-pattern", async () => {
    const res = await POST(makeRequest({ prompts: [RICH_PROMPT, VAGUE_NO_CONSTRAINTS] }));
    expect(res.status).toBe(200);
    const json = await res.json();

    const flags = json.antiPatterns.filter(
      (f: { promptIndex: number; pattern: string }) =>
        f.promptIndex === 1 && f.pattern === "missing_constraints"
    );
    expect(flags.length).toBeGreaterThan(0);
  });

  it("detects no_success_criteria anti-pattern", async () => {
    const res = await POST(makeRequest({ prompts: [RICH_PROMPT, NO_OUTPUT_FORMAT] }));
    expect(res.status).toBe(200);
    const json = await res.json();

    const flags = json.antiPatterns.filter(
      (f: { promptIndex: number; pattern: string }) =>
        f.promptIndex === 1 && f.pattern === "no_success_criteria"
    );
    expect(flags.length).toBeGreaterThan(0);
  });

  it("detects excessive_filler anti-pattern", async () => {
    const res = await POST(makeRequest({ prompts: [RICH_PROMPT, FILLER_HEAVY] }));
    expect(res.status).toBe(200);
    const json = await res.json();

    const flags = json.antiPatterns.filter(
      (f: { promptIndex: number; pattern: string }) =>
        f.promptIndex === 1 && f.pattern === "excessive_filler"
    );
    expect(flags.length).toBeGreaterThan(0);
    expect(flags[0].description).toMatch(/filler/i);
  });

  it("detects ambiguous_subject anti-pattern", async () => {
    const res = await POST(makeRequest({ prompts: [RICH_PROMPT, AMBIGUOUS_SUBJECT] }));
    expect(res.status).toBe(200);
    const json = await res.json();

    const flags = json.antiPatterns.filter(
      (f: { promptIndex: number; pattern: string }) =>
        f.promptIndex === 1 && f.pattern === "ambiguous_subject"
    );
    expect(flags.length).toBeGreaterThan(0);
  });

  it("detects no_output_format anti-pattern", async () => {
    const res = await POST(makeRequest({ prompts: [RICH_PROMPT, NO_OUTPUT_FORMAT] }));
    expect(res.status).toBe(200);
    const json = await res.json();

    const flags = json.antiPatterns.filter(
      (f: { promptIndex: number; pattern: string }) =>
        f.promptIndex === 1 && f.pattern === "no_output_format"
    );
    expect(flags.length).toBeGreaterThan(0);
  });

  it("each anti-pattern flag has required fields", async () => {
    const res = await POST(makeRequest({ prompts: [RICH_PROMPT, VAGUE_NO_CONSTRAINTS, FILLER_HEAVY] }));
    expect(res.status).toBe(200);
    const json = await res.json();

    for (const flag of json.antiPatterns) {
      expect(typeof flag.promptIndex).toBe("number");
      expect(flag.promptIndex).toBeGreaterThanOrEqual(0);
      expect(flag.promptIndex).toBeLessThan(json.prompts.length);
      expect(typeof flag.pattern).toBe("string");
      expect(flag.pattern.length).toBeGreaterThan(0);
      expect(typeof flag.description).toBe("string");
      expect(flag.description.length).toBeGreaterThan(0);
      expect(typeof flag.suggestion).toBe("string");
      expect(flag.suggestion.length).toBeGreaterThan(0);
    }
  });

  // ── 5. DB persistence (best-effort, non-blocking) ─────────────────────────

  it("calls supabase insert with clustering results", async () => {
    const res = await POST(makeRequest({ prompts: [RICH_PROMPT, VAGUE_PROMPT] }));
    expect(res.status).toBe(200);

    expect(mockFrom).toHaveBeenCalledWith("analytics_comparisons");
    expect(mockInsert).toHaveBeenCalledTimes(1);

    const insertPayload = mockInsert.mock.calls[0][0];
    expect(insertPayload.prompt_count).toBe(2);
    expect(Array.isArray(insertPayload.prompts)).toBe(true);
    expect(Array.isArray(insertPayload.overall_scores)).toBe(true);
    expect(Array.isArray(insertPayload.clusters)).toBe(true);
    expect(typeof insertPayload.duplicates_removed).toBe("number");
  });

  it("does not fail the request when DB insert errors", async () => {
    mockInsert.mockRejectedValueOnce(new Error("DB unavailable"));

    const res = await POST(makeRequest({ prompts: [RICH_PROMPT, VAGUE_PROMPT] }));
    // Should still return 200 — DB write is best-effort
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(Array.isArray(json.clusters)).toBe(true);
  });

  // ── 6. Backward compatibility: existing tests still hold ──────────────────

  it("delta for baseline (index 0) is always 0 across all dimensions", async () => {
    const res = await POST(makeRequest({ prompts: [RICH_PROMPT, VAGUE_PROMPT] }));
    expect(res.status).toBe(200);
    const json = await res.json();

    for (const row of json.dimensionMatrix) {
      expect(row.deltas[0]).toBe(0);
    }
  });

  it("duplicatesRemoved is reported correctly when prompts are deduplicated", async () => {
    const res = await POST(
      makeRequest({ prompts: [RICH_PROMPT, VAGUE_PROMPT, RICH_PROMPT] })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.duplicatesRemoved).toBe(1);
    expect(json.prompts).toHaveLength(2);
  });

  // ── 7. Cluster label sanity ───────────────────────────────────────────────

  it("cluster labels are non-empty strings", async () => {
    const res = await POST(makeRequest({ prompts: [AUTH_A, AUTH_B, DATA_A, DATA_B, RICH_PROMPT] }));
    expect(res.status).toBe(200);
    const json = await res.json();

    for (const cluster of json.clusters) {
      expect(typeof cluster.clusterLabel).toBe("string");
      expect(cluster.clusterLabel.trim().length).toBeGreaterThan(0);
    }
  });

  it("large batch (25 prompts) produces valid clusters covering all indices", async () => {
    const prompts = Array.from(
      { length: 25 },
      (_, i) =>
        i % 2 === 0
          ? `Implement a TypeScript function ${i} that validates JWT tokens and returns the decoded payload`
          : `Write a Python script ${i} that reads CSV data and computes statistical summary per column`
    );

    const res = await POST(makeRequest({ prompts }));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.prompts).toHaveLength(25);
    expect(Array.isArray(json.clusters)).toBe(true);

    // All indices covered exactly once
    const allIndices = json.clusters.flatMap((c: { prompts: number[] }) => c.prompts).sort((a: number, b: number) => a - b);
    expect(allIndices).toHaveLength(25);
    for (let i = 0; i < 25; i++) {
      expect(allIndices.filter((x: number) => x === i)).toHaveLength(1);
    }
  });
});
