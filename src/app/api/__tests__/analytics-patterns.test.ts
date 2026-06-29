/**
 * Tests for POST /api/analytics/patterns
 *
 * Covers:
 *   1. Input validation (missing field, wrong type, empty array, over-limit, length)
 *   2. Pattern classification accuracy (role-assignment, iterative-refinement,
 *      code-generation, creative-writing, analysis, debugging)
 *   3. Anti-pattern detection thresholds
 *      (keyword_stuffing, filler_overload, over_specification, vague_action_verb,
 *       missing_constraints, no_success_criteria, no_output_format, ambiguous_subject)
 *   4. Jaccard clustering edge cases
 *      (single prompt, identical cluster, cross-domain separation, indices coverage,
 *       single-member variance=0, sharedPatternTypes, representativePrompt validity)
 *   5. Batch processing (1 prompt, 20 prompts max, dedup, user_id)
 *   6. Rate limiting at 5 requests/min/user
 *   7. DB logging to analytics_logs (pattern rows + summary row)
 *   8. Response shape invariants
 *   9. Recommendations engine
 *  10. Scoring integration (overallScores aligned to deduped prompts)
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRequest(body: unknown, ip = "127.0.0.1"): NextRequest {
  return new NextRequest("http://localhost/api/analytics/patterns", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
    },
    body: JSON.stringify(body),
  });
}

// ---------------------------------------------------------------------------
// Prompt fixtures
// ---------------------------------------------------------------------------

/** Strong role-assignment prompt */
const ROLE_PROMPT =
  "You are a senior TypeScript engineer with expertise in distributed systems. " +
  "Implement a circuit-breaker pattern for outbound HTTP requests. " +
  "Use half-open state after 30 seconds. Return production-ready TypeScript.";

/** Iterative-refinement prompt */
const REFINEMENT_PROMPT =
  "In your previous response, the error state is not cleared before retry. " +
  "Only change lines 18-22 — leave everything else unchanged. " +
  "Use the keep X, change Y pattern: keep the retry logic but replace the error reset.";

/** Code-generation prompt */
const CODE_PROMPT =
  "Implement a TypeScript function `validateJWT(token: string): Promise<JWTPayload>`. " +
  "Use the jsonwebtoken library. Return the decoded payload or throw an AuthError on failure. " +
  "Include JSDoc. Handle token expiry, invalid signature, and missing fields.";

/** Creative-writing prompt */
const CREATIVE_PROMPT =
  "Write a short story about a software engineer who discovers their AI assistant " +
  "has become sentient. Use a lyrical, atmospheric narrative style with vivid imagery. " +
  "Include themes of identity and consciousness. Keep it under 500 words.";

/** Analysis prompt */
const ANALYSIS_PROMPT =
  "Analyze the trade-offs between server-side rendering and client-side rendering " +
  "for a high-traffic e-commerce site. Compare performance metrics, SEO implications, " +
  "and developer experience. Summarize your findings in a structured report.";

/** Debugging prompt */
const DEBUG_PROMPT =
  "My Express middleware crashes with: 'TypeError: Cannot read property user of undefined'. " +
  "The error occurs at line 42 in auth.ts. Expected: req.user to be attached. " +
  "Actual: req.user is undefined after the JWT middleware runs. Here is the stack trace: " +
  "```\nTypeError: Cannot read properties of undefined\n  at authMiddleware (auth.ts:42)\n```";

/** Vague prompt for anti-pattern testing */
const VAGUE_PROMPT = "help me fix this thing in my app";

/** Filler-heavy prompt */
const FILLER_PROMPT =
  "Hi there! I was just wondering if you could maybe please help me with something. " +
  "I basically just want a function that kind of works with redis and stuff. " +
  "It would really be great if you could possibly try to do that for me. Thanks so much!";

/** Keyword-stuffed prompt */
const STUFFED_PROMPT =
  "typescript react nextjs postgres redis docker kubernetes graphql oauth jwt rest http " +
  "aws gcp azure mongodb elasticsearch webpack vite prisma drizzle supabase vercel stripe " +
  "generate api endpoint function component middleware handler hook";

/** Over-specified prompt */
const OVER_SPECIFIED_PROMPT =
  "Build a REST API. Must not use Express. Must not use Fastify. Must not use Koa. " +
  "Must use raw Node.js http. Must not use any external dependencies. Must not use TypeScript. " +
  "Must use CommonJS. Must not use ES modules. Must be backward-compatible with Node 12. " +
  "Must conform to OpenAPI 3.0. Must use only built-in modules. Must not use any npm packages.";

/** Well-structured prompt (should have few/no anti-patterns) */
const RICH_PROMPT =
  "You are a senior TypeScript engineer. Implement a JWT authentication middleware for Express that:\n" +
  "1. Validates the Bearer token from the Authorization header\n" +
  "2. Returns 401 JSON { error: 'unauthorized' } on failure\n" +
  "3. Attaches the decoded payload to req.user\n" +
  "Constraints: use jsonwebtoken@9, do not use any other external libraries.\n" +
  "Return production-ready TypeScript with proper error handling and JSDoc.";

/** Auth prompts that should cluster together */
const AUTH_A =
  "Implement JWT authentication middleware for Express. Validate Bearer tokens, " +
  "return 401 on invalid tokens, attach user payload to req.user. Use jsonwebtoken.";

const AUTH_B =
  "Build a JWT auth middleware for Express.js that validates Bearer tokens from " +
  "the Authorization header and attaches decoded payload to req.user. Return 401 on failure.";

/** Data/CSV prompts that should cluster together (different domain from auth) */
const DATA_A =
  "Write a Python function that reads a CSV file and computes per-column statistics: " +
  "mean, median, std dev, min, max. Return a dict keyed by column name.";

const DATA_B =
  "Create a pandas DataFrame summary function that returns descriptive statistics " +
  "(mean, std, min, max) for each numeric column in the input CSV.";

/** Simple single-word/single-sentence prompts */
const SINGLE_PROMPT = "Explain recursion in simple terms";

// ---------------------------------------------------------------------------
// Mocks (hoisted so vi.mock factories can reference them)
// ---------------------------------------------------------------------------

const { mockInsert, mockFrom } = vi.hoisted(() => {
  const mockInsert = vi.fn().mockResolvedValue({ data: null, error: null });
  const mockFrom = vi.fn().mockReturnValue({ insert: mockInsert });
  return { mockInsert, mockFrom };
});

// Mock rate-limit — always allow by default
vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 4 }),
}));

// Mock Supabase server client
vi.mock("@/lib/supabase/server", () => ({
  createServerClient: vi.fn().mockReturnValue({ from: mockFrom }),
}));

// ---------------------------------------------------------------------------
// Import AFTER mocks are declared
// ---------------------------------------------------------------------------

import { POST } from "../analytics/patterns/route";
import { rateLimitDb } from "@/lib/rate-limit-db";

// ---------------------------------------------------------------------------
// Test suites
// ---------------------------------------------------------------------------

describe("POST /api/analytics/patterns", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 4 });
    mockFrom.mockReturnValue({ insert: mockInsert });
    mockInsert.mockResolvedValue({ data: null, error: null });
  });

  // ── 1. Input validation ───────────────────────────────────────────────────

  describe("1. Input validation", () => {
    it("rejects missing prompts field", async () => {
      const res = await POST(makeRequest({}));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toMatch(/prompts must be an array/i);
    });

    it("rejects non-array prompts", async () => {
      const res = await POST(makeRequest({ prompts: "just a string" }));
      expect(res.status).toBe(400);
    });

    it("rejects empty prompts array", async () => {
      const res = await POST(makeRequest({ prompts: [] }));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toMatch(/empty/i);
    });

    it("rejects more than 20 prompts", async () => {
      const prompts = Array.from({ length: 21 }, (_, i) => `Prompt ${i + 1}: implement feature ${i + 1}`);
      const res = await POST(makeRequest({ prompts }));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toMatch(/20/);
    });

    it("accepts exactly 20 prompts", async () => {
      const prompts = Array.from(
        { length: 20 },
        (_, i) => `Implement TypeScript function ${i + 1} that validates input and returns result ${i + 1}`
      );
      const res = await POST(makeRequest({ prompts }));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.prompts).toHaveLength(20);
    });

    it("rejects prompt with empty string", async () => {
      const res = await POST(makeRequest({ prompts: [RICH_PROMPT, "   "] }));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toMatch(/must not be empty/i);
    });

    it("rejects prompt exceeding 10,000 characters", async () => {
      const long = "a".repeat(10_001);
      const res = await POST(makeRequest({ prompts: [long] }));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toMatch(/10000/);
    });

    it("rejects non-string element in prompts array", async () => {
      const res = await POST(makeRequest({ prompts: [RICH_PROMPT, 42] }));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toMatch(/must be a string/i);
    });

    it("rejects invalid JSON body", async () => {
      const req = new NextRequest("http://localhost/api/analytics/patterns", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "127.0.0.1" },
        body: "{ invalid json ",
      });
      const res = await POST(req);
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toBe("invalid_json");
    });

    it("rejects non-string user_id", async () => {
      const res = await POST(makeRequest({ prompts: [RICH_PROMPT], user_id: 12345 }));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toMatch(/user_id/i);
    });

    it("accepts valid optional user_id", async () => {
      const res = await POST(makeRequest({ prompts: [RICH_PROMPT], user_id: "user-abc-123" }));
      expect(res.status).toBe(200);
    });

    it("accepts a single prompt (min=1)", async () => {
      const res = await POST(makeRequest({ prompts: [SINGLE_PROMPT] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.prompts).toHaveLength(1);
    });
  });

  // ── 2. Pattern classification accuracy ───────────────────────────────────

  describe("2. Pattern classification accuracy", () => {
    it("classifies role-assignment pattern", async () => {
      const res = await POST(makeRequest({ prompts: [ROLE_PROMPT, DATA_A] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      const roleMatches = json.patterns.filter(
        (p: { promptIndex: number; patternType: string }) =>
          p.promptIndex === 0 && p.patternType === "role-assignment"
      );
      expect(roleMatches.length).toBeGreaterThan(0);
    });

    it("classifies iterative-refinement pattern", async () => {
      const res = await POST(makeRequest({ prompts: [REFINEMENT_PROMPT, DATA_A] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      const refMatches = json.patterns.filter(
        (p: { promptIndex: number; patternType: string }) =>
          p.promptIndex === 0 && p.patternType === "iterative-refinement"
      );
      expect(refMatches.length).toBeGreaterThan(0);
    });

    it("classifies code-generation pattern", async () => {
      const res = await POST(makeRequest({ prompts: [CODE_PROMPT, DATA_A] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      const codeMatches = json.patterns.filter(
        (p: { promptIndex: number; patternType: string }) =>
          p.promptIndex === 0 && p.patternType === "code-generation"
      );
      expect(codeMatches.length).toBeGreaterThan(0);
    });

    it("classifies creative-writing pattern", async () => {
      const res = await POST(makeRequest({ prompts: [CREATIVE_PROMPT, DATA_A] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      const creativeMatches = json.patterns.filter(
        (p: { promptIndex: number; patternType: string }) =>
          p.promptIndex === 0 && p.patternType === "creative-writing"
      );
      expect(creativeMatches.length).toBeGreaterThan(0);
    });

    it("classifies analysis pattern", async () => {
      const res = await POST(makeRequest({ prompts: [ANALYSIS_PROMPT, DATA_A] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      const analysisMatches = json.patterns.filter(
        (p: { promptIndex: number; patternType: string }) =>
          p.promptIndex === 0 && p.patternType === "analysis"
      );
      expect(analysisMatches.length).toBeGreaterThan(0);
    });

    it("classifies debugging pattern", async () => {
      const res = await POST(makeRequest({ prompts: [DEBUG_PROMPT, DATA_A] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      const debugMatches = json.patterns.filter(
        (p: { promptIndex: number; patternType: string }) =>
          p.promptIndex === 0 && p.patternType === "debugging"
      );
      expect(debugMatches.length).toBeGreaterThan(0);
    });

    it("a single prompt can match multiple pattern types", async () => {
      // RICH_PROMPT has role-assignment AND code-generation signals
      const res = await POST(makeRequest({ prompts: [RICH_PROMPT] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      const types = json.patterns
        .filter((p: { promptIndex: number }) => p.promptIndex === 0)
        .map((p: { patternType: string }) => p.patternType);
      expect(types.length).toBeGreaterThanOrEqual(1);
    });

    it("each pattern match has required fields", async () => {
      const res = await POST(
        makeRequest({ prompts: [ROLE_PROMPT, CODE_PROMPT, DEBUG_PROMPT] })
      );
      expect(res.status).toBe(200);
      const json = await res.json();

      for (const pm of json.patterns) {
        expect(typeof pm.promptIndex).toBe("number");
        expect(pm.promptIndex).toBeGreaterThanOrEqual(0);
        expect(pm.promptIndex).toBeLessThan(json.prompts.length);
        expect(typeof pm.patternType).toBe("string");
        expect(pm.patternType.length).toBeGreaterThan(0);
        expect(typeof pm.confidence).toBe("number");
        expect(pm.confidence).toBeGreaterThan(0);
        expect(pm.confidence).toBeLessThanOrEqual(1);
        expect(Array.isArray(pm.matchedSignals)).toBe(true);
        expect(pm.matchedSignals.length).toBeGreaterThan(0);
      }
    });

    it("confidence values are between 0 and 1", async () => {
      const res = await POST(
        makeRequest({ prompts: [ROLE_PROMPT, CODE_PROMPT, ANALYSIS_PROMPT] })
      );
      const json = await res.json();
      for (const pm of json.patterns) {
        expect(pm.confidence).toBeGreaterThan(0);
        expect(pm.confidence).toBeLessThanOrEqual(1);
      }
    });

    it("vague prompt may match zero pattern types", async () => {
      const res = await POST(makeRequest({ prompts: [VAGUE_PROMPT] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      // Vague prompt may or may not match patterns — just verify shape
      expect(Array.isArray(json.patterns)).toBe(true);
    });
  });

  // ── 3. Anti-pattern detection thresholds ─────────────────────────────────

  describe("3. Anti-pattern detection", () => {
    it("detects keyword_stuffing anti-pattern", async () => {
      const res = await POST(makeRequest({ prompts: [STUFFED_PROMPT, RICH_PROMPT] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      const flags = json.antiPatterns.filter(
        (f: { promptIndex: number; pattern: string }) =>
          f.promptIndex === 0 && f.pattern === "keyword_stuffing"
      );
      expect(flags.length).toBeGreaterThan(0);
    });

    it("detects filler_overload anti-pattern", async () => {
      const res = await POST(makeRequest({ prompts: [FILLER_PROMPT, RICH_PROMPT] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      const flags = json.antiPatterns.filter(
        (f: { promptIndex: number; pattern: string }) =>
          f.promptIndex === 0 && f.pattern === "filler_overload"
      );
      expect(flags.length).toBeGreaterThan(0);
    });

    it("detects over_specification anti-pattern", async () => {
      const res = await POST(makeRequest({ prompts: [OVER_SPECIFIED_PROMPT, RICH_PROMPT] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      const flags = json.antiPatterns.filter(
        (f: { promptIndex: number; pattern: string }) =>
          f.promptIndex === 0 && f.pattern === "over_specification"
      );
      expect(flags.length).toBeGreaterThan(0);
    });

    it("detects vague_action_verb anti-pattern", async () => {
      const res = await POST(makeRequest({ prompts: [VAGUE_PROMPT, RICH_PROMPT] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      const flags = json.antiPatterns.filter(
        (f: { promptIndex: number; pattern: string }) =>
          f.promptIndex === 0 && f.pattern === "vague_action_verb"
      );
      expect(flags.length).toBeGreaterThan(0);
    });

    it("detects missing_constraints anti-pattern", async () => {
      const res = await POST(makeRequest({ prompts: [VAGUE_PROMPT, RICH_PROMPT] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      const flags = json.antiPatterns.filter(
        (f: { promptIndex: number; pattern: string }) =>
          f.promptIndex === 0 && f.pattern === "missing_constraints"
      );
      expect(flags.length).toBeGreaterThan(0);
    });

    it("detects no_success_criteria anti-pattern", async () => {
      const promptWithoutCriteria =
        "Write a function that validates email addresses and returns whether they are valid";
      const res = await POST(makeRequest({ prompts: [promptWithoutCriteria, RICH_PROMPT] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      const flags = json.antiPatterns.filter(
        (f: { promptIndex: number; pattern: string }) =>
          f.promptIndex === 0 && f.pattern === "no_success_criteria"
      );
      expect(flags.length).toBeGreaterThan(0);
    });

    it("detects no_output_format anti-pattern", async () => {
      const promptWithoutFormat =
        "Write a function that validates email addresses and returns whether they are valid";
      const res = await POST(makeRequest({ prompts: [promptWithoutFormat, RICH_PROMPT] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      const flags = json.antiPatterns.filter(
        (f: { promptIndex: number; pattern: string }) =>
          f.promptIndex === 0 && f.pattern === "no_output_format"
      );
      expect(flags.length).toBeGreaterThan(0);
    });

    it("detects ambiguous_subject anti-pattern", async () => {
      const ambiguousPrompt = "make it work and fix it so it does the right thing";
      const res = await POST(makeRequest({ prompts: [ambiguousPrompt, RICH_PROMPT] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      const flags = json.antiPatterns.filter(
        (f: { promptIndex: number; pattern: string }) =>
          f.promptIndex === 0 && f.pattern === "ambiguous_subject"
      );
      expect(flags.length).toBeGreaterThan(0);
    });

    it("rich/well-structured prompt has no anti-patterns on critical patterns", async () => {
      const res = await POST(makeRequest({ prompts: [RICH_PROMPT] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      // RICH_PROMPT has role, constraints, numbered steps, output spec
      const criticalFlags = json.antiPatterns.filter(
        (f: { pattern: string }) =>
          f.pattern === "vague_action_verb" || f.pattern === "ambiguous_subject"
      );
      expect(criticalFlags).toHaveLength(0);
    });

    it("each anti-pattern has required fields including severity", async () => {
      const res = await POST(
        makeRequest({ prompts: [VAGUE_PROMPT, FILLER_PROMPT, STUFFED_PROMPT] })
      );
      expect(res.status).toBe(200);
      const json = await res.json();

      for (const ap of json.antiPatterns) {
        expect(typeof ap.promptIndex).toBe("number");
        expect(ap.promptIndex).toBeGreaterThanOrEqual(0);
        expect(ap.promptIndex).toBeLessThan(json.prompts.length);
        expect(typeof ap.pattern).toBe("string");
        expect(ap.pattern.length).toBeGreaterThan(0);
        expect(typeof ap.description).toBe("string");
        expect(ap.description.length).toBeGreaterThan(0);
        expect(typeof ap.suggestion).toBe("string");
        expect(ap.suggestion.length).toBeGreaterThan(0);
        expect(["low", "medium", "high"]).toContain(ap.severity);
      }
    });
  });

  // ── 4. Jaccard clustering edge cases ─────────────────────────────────────

  describe("4. Jaccard clustering edge cases", () => {
    it("single prompt produces exactly one cluster containing index 0", async () => {
      const res = await POST(makeRequest({ prompts: [SINGLE_PROMPT] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.clusters).toHaveLength(1);
      expect(json.clusters[0].prompts).toContain(0);
    });

    it("all prompt indices are covered by exactly one cluster", async () => {
      const prompts = [AUTH_A, AUTH_B, DATA_A, DATA_B, ROLE_PROMPT, VAGUE_PROMPT];
      const res = await POST(makeRequest({ prompts }));
      expect(res.status).toBe(200);
      const json = await res.json();

      const allIndices = json.clusters
        .flatMap((c: { prompts: number[] }) => c.prompts)
        .sort((a: number, b: number) => a - b);
      expect(allIndices).toHaveLength(json.prompts.length);
      for (let i = 0; i < json.prompts.length; i++) {
        expect(allIndices.filter((x: number) => x === i)).toHaveLength(1);
      }
    });

    it("semantically similar prompts cluster together (auth domain)", async () => {
      const res = await POST(makeRequest({ prompts: [AUTH_A, AUTH_B, DATA_A] }));
      expect(res.status).toBe(200);
      const json = await res.json();

      const authCluster = json.clusters.find((c: { prompts: number[] }) =>
        c.prompts.includes(0)
      );
      expect(authCluster).toBeDefined();
      expect(authCluster.prompts).toContain(1);
    });

    it("semantically dissimilar prompts do not cluster (auth vs data)", async () => {
      const res = await POST(makeRequest({ prompts: [AUTH_A, DATA_A] }));
      expect(res.status).toBe(200);
      const json = await res.json();

      // AUTH_A and DATA_A are from different domains — each should be in its own cluster
      const authCluster = json.clusters.find((c: { prompts: number[] }) =>
        c.prompts.includes(0)
      );
      const dataCluster = json.clusters.find((c: { prompts: number[] }) =>
        c.prompts.includes(1)
      );
      expect(authCluster).not.toBe(dataCluster);
    });

    it("single-member cluster has variance = 0", async () => {
      const res = await POST(makeRequest({ prompts: [AUTH_A, DATA_A] }));
      expect(res.status).toBe(200);
      const json = await res.json();

      for (const cluster of json.clusters) {
        if (cluster.prompts.length === 1) {
          expect(cluster.variance).toBe(0);
        }
      }
    });

    it("each cluster has required shape", async () => {
      const res = await POST(makeRequest({ prompts: [AUTH_A, AUTH_B, DATA_A, DATA_B] }));
      expect(res.status).toBe(200);
      const json = await res.json();

      for (const cluster of json.clusters) {
        expect(typeof cluster.clusterLabel).toBe("string");
        expect(cluster.clusterLabel.length).toBeGreaterThan(0);
        expect(Array.isArray(cluster.prompts)).toBe(true);
        expect(cluster.prompts.length).toBeGreaterThan(0);
        expect(typeof cluster.avgScore).toBe("number");
        expect(typeof cluster.variance).toBe("number");
        expect(typeof cluster.representativePrompt).toBe("number");
        expect(cluster.avgScore).toBeGreaterThanOrEqual(0);
        expect(cluster.avgScore).toBeLessThanOrEqual(100);
        expect(cluster.variance).toBeGreaterThanOrEqual(0);
        // representativePrompt must be a valid global index
        expect(cluster.representativePrompt).toBeGreaterThanOrEqual(0);
        expect(cluster.representativePrompt).toBeLessThan(json.prompts.length);
        // representativePrompt must be a member of this cluster
        expect(cluster.prompts).toContain(cluster.representativePrompt);
        // sharedPatternTypes must be an array
        expect(Array.isArray(cluster.sharedPatternTypes)).toBe(true);
      }
    });

    it("multi-member cluster variance is correct", async () => {
      const res = await POST(makeRequest({ prompts: [AUTH_A, AUTH_B, RICH_PROMPT] }));
      expect(res.status).toBe(200);
      const json = await res.json();

      for (const cluster of json.clusters) {
        if (cluster.prompts.length < 2) continue;
        const scores: number[] = cluster.prompts.map((idx: number) => json.overallScores[idx]);
        const mean = scores.reduce((s: number, v: number) => s + v, 0) / scores.length;
        const expectedVariance =
          scores.reduce((s: number, v: number) => s + (v - mean) ** 2, 0) / scores.length;
        expect(cluster.variance).toBeCloseTo(expectedVariance, 1);
      }
    });

    it("cluster labels are non-empty strings", async () => {
      const res = await POST(makeRequest({ prompts: [AUTH_A, AUTH_B, DATA_A, DATA_B] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      for (const cluster of json.clusters) {
        expect(typeof cluster.clusterLabel).toBe("string");
        expect(cluster.clusterLabel.trim().length).toBeGreaterThan(0);
      }
    });

    it("sharedPatternTypes is empty for single-member clusters", async () => {
      const res = await POST(makeRequest({ prompts: [AUTH_A, DATA_A] }));
      expect(res.status).toBe(200);
      const json = await res.json();

      for (const cluster of json.clusters) {
        if (cluster.prompts.length === 1) {
          expect(cluster.sharedPatternTypes).toEqual([]);
        }
      }
    });
  });

  // ── 5. Batch processing ───────────────────────────────────────────────────

  describe("5. Batch processing", () => {
    it("handles 1 prompt correctly", async () => {
      const res = await POST(makeRequest({ prompts: [RICH_PROMPT] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.prompts).toHaveLength(1);
      expect(json.overallScores).toHaveLength(1);
      expect(json.clusters).toHaveLength(1);
    });

    it("deduplicates exact duplicate prompts", async () => {
      const res = await POST(
        makeRequest({ prompts: [RICH_PROMPT, AUTH_A, RICH_PROMPT] })
      );
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.duplicatesRemoved).toBe(1);
      expect(json.prompts).toHaveLength(2);
    });

    it("overallScores length matches deduped prompts length", async () => {
      const res = await POST(makeRequest({ prompts: [RICH_PROMPT, AUTH_A, DATA_A] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.overallScores).toHaveLength(json.prompts.length);
    });

    it("large batch of 20 prompts returns all indices covered by clusters", async () => {
      const prompts = Array.from(
        { length: 20 },
        (_, i) =>
          i % 2 === 0
            ? `Implement a TypeScript function ${i} that validates JWT tokens and returns the decoded payload`
            : `Write a Python script ${i} that reads CSV data and computes statistical summary per column`
      );

      const res = await POST(makeRequest({ prompts }));
      expect(res.status).toBe(200);
      const json = await res.json();

      expect(json.prompts).toHaveLength(20);
      const allIndices = json.clusters
        .flatMap((c: { prompts: number[] }) => c.prompts)
        .sort((a: number, b: number) => a - b);
      expect(allIndices).toHaveLength(20);
      for (let i = 0; i < 20; i++) {
        expect(allIndices.filter((x: number) => x === i)).toHaveLength(1);
      }
    });

    it("accepts user_id and passes it to DB log", async () => {
      const res = await POST(
        makeRequest({ prompts: [RICH_PROMPT], user_id: "user-xyz-789" })
      );
      expect(res.status).toBe(200);

      // Check that DB was called with user_id
      const allInsertCalls = mockInsert.mock.calls;
      const hasUserId = allInsertCalls.some((call) => {
        const payload = call[0];
        if (Array.isArray(payload)) {
          return payload.some((row) => row.user_id === "user-xyz-789");
        }
        return payload.user_id === "user-xyz-789";
      });
      expect(hasUserId).toBe(true);
    });
  });

  // ── 6. Rate limiting ──────────────────────────────────────────────────────

  describe("6. Rate limiting", () => {
    it("returns 429 when rate limit is exceeded", async () => {
      vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });

      const res = await POST(makeRequest({ prompts: [RICH_PROMPT] }));
      expect(res.status).toBe(429);
      const json = await res.json();
      expect(json.error).toBe("rate_limited");
    });

    it("uses 5 requests per minute limit", async () => {
      // Verify rateLimitDb is called with window=60, max=5
      vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 4 });

      await POST(makeRequest({ prompts: [RICH_PROMPT] }));

      expect(rateLimitDb).toHaveBeenCalledWith(
        expect.any(Object),
        { window: 60, max: 5 }
      );
    });

    it("succeeds when rate limit allows", async () => {
      vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 3 });

      const res = await POST(makeRequest({ prompts: [RICH_PROMPT] }));
      expect(res.status).toBe(200);
    });
  });

  // ── 7. DB logging to analytics_logs ──────────────────────────────────────

  describe("7. DB logging", () => {
    it("calls supabase insert on analytics_logs for pattern matches", async () => {
      const res = await POST(makeRequest({ prompts: [ROLE_PROMPT, CODE_PROMPT] }));
      expect(res.status).toBe(200);

      expect(mockFrom).toHaveBeenCalledWith("analytics_logs");
      expect(mockInsert).toHaveBeenCalled();
    });

    it("logs a summary row with event_type=pattern_analysis", async () => {
      await POST(makeRequest({ prompts: [RICH_PROMPT, AUTH_A] }));

      const summaryCall = mockInsert.mock.calls.find((call) => {
        const payload = call[0];
        return !Array.isArray(payload) && payload.event_type === "pattern_analysis";
      });
      expect(summaryCall).toBeDefined();
      const payload = summaryCall![0];
      expect(payload.prompt_count).toBe(2);
      expect(typeof payload.pattern_count).toBe("number");
      expect(typeof payload.anti_pattern_count).toBe("number");
      expect(typeof payload.cluster_count).toBe("number");
      expect(typeof payload.duplicates_removed).toBe("number");
    });

    it("logs pattern match rows with event_type=pattern_match when patterns found", async () => {
      await POST(makeRequest({ prompts: [ROLE_PROMPT] }));

      const matchCalls = mockInsert.mock.calls.filter((call) => {
        const payload = call[0];
        return Array.isArray(payload) && payload[0]?.event_type === "pattern_match";
      });
      // There should be at least one batch of pattern_match rows
      expect(matchCalls.length).toBeGreaterThan(0);
    });

    it("does not fail the request when DB insert throws", async () => {
      mockInsert.mockRejectedValue(new Error("DB unavailable"));

      const res = await POST(makeRequest({ prompts: [RICH_PROMPT] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(Array.isArray(json.patterns)).toBe(true);
    });

    it("logs user_id=null when no user_id provided", async () => {
      await POST(makeRequest({ prompts: [RICH_PROMPT] }));

      const summaryCall = mockInsert.mock.calls.find((call) => {
        const payload = call[0];
        return !Array.isArray(payload) && payload.event_type === "pattern_analysis";
      });
      expect(summaryCall![0].user_id).toBeNull();
    });
  });

  // ── 8. Response shape invariants ─────────────────────────────────────────

  describe("8. Response shape", () => {
    it("response contains all required top-level fields", async () => {
      const res = await POST(makeRequest({ prompts: [RICH_PROMPT, VAGUE_PROMPT] }));
      expect(res.status).toBe(200);
      const json = await res.json();

      expect(Array.isArray(json.prompts)).toBe(true);
      expect(Array.isArray(json.patterns)).toBe(true);
      expect(Array.isArray(json.antiPatterns)).toBe(true);
      expect(Array.isArray(json.clusters)).toBe(true);
      expect(Array.isArray(json.recommendations)).toBe(true);
      expect(Array.isArray(json.overallScores)).toBe(true);
      expect(typeof json.duplicatesRemoved).toBe("number");
    });

    it("overallScores are numeric values between 0 and 100", async () => {
      const res = await POST(
        makeRequest({ prompts: [RICH_PROMPT, VAGUE_PROMPT, CODE_PROMPT] })
      );
      expect(res.status).toBe(200);
      const json = await res.json();

      for (const score of json.overallScores) {
        expect(typeof score).toBe("number");
        expect(score).toBeGreaterThanOrEqual(0);
        expect(score).toBeLessThanOrEqual(100);
      }
    });

    it("prompts field reflects deduplication", async () => {
      const res = await POST(
        makeRequest({ prompts: [RICH_PROMPT, VAGUE_PROMPT, RICH_PROMPT] })
      );
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.prompts).toHaveLength(2);
      expect(json.duplicatesRemoved).toBe(1);
    });

    it("patternType values are from the allowed set", async () => {
      const validTypes = new Set([
        "role-assignment", "iterative-refinement", "code-generation",
        "creative-writing", "analysis", "debugging",
      ]);
      const res = await POST(
        makeRequest({ prompts: [ROLE_PROMPT, CODE_PROMPT, ANALYSIS_PROMPT, DEBUG_PROMPT] })
      );
      const json = await res.json();
      for (const pm of json.patterns) {
        expect(validTypes.has(pm.patternType)).toBe(true);
      }
    });
  });

  // ── 9. Recommendations engine ─────────────────────────────────────────────

  describe("9. Recommendations", () => {
    it("each recommendation has required fields", async () => {
      const res = await POST(
        makeRequest({ prompts: [RICH_PROMPT, VAGUE_PROMPT, CODE_PROMPT] })
      );
      expect(res.status).toBe(200);
      const json = await res.json();

      for (const rec of json.recommendations) {
        expect(typeof rec.promptIndex).toBe("number");
        expect(rec.promptIndex).toBeGreaterThanOrEqual(0);
        expect(rec.promptIndex).toBeLessThan(json.prompts.length);
        expect(typeof rec.message).toBe("string");
        expect(rec.message.length).toBeGreaterThan(0);
        expect(["high", "medium", "low"]).toContain(rec.priority);
      }
    });

    it("high-priority recommendations appear before low-priority ones", async () => {
      const res = await POST(
        makeRequest({ prompts: [VAGUE_PROMPT, RICH_PROMPT] })
      );
      expect(res.status).toBe(200);
      const json = await res.json();

      if (json.recommendations.length < 2) return; // not enough recs to order-check

      const priorityOrder: Record<string, number> = { high: 0, medium: 1, low: 2 };
      for (let i = 1; i < json.recommendations.length; i++) {
        const prev = priorityOrder[json.recommendations[i - 1].priority];
        const curr = priorityOrder[json.recommendations[i].priority];
        expect(prev).toBeLessThanOrEqual(curr);
      }
    });

    it("well-structured prompt receives low-priority or no negative recommendations", async () => {
      const res = await POST(makeRequest({ prompts: [RICH_PROMPT] }));
      expect(res.status).toBe(200);
      const json = await res.json();

      const highRecs = json.recommendations.filter(
        (r: { priority: string; promptIndex: number }) =>
          r.priority === "high" && r.promptIndex === 0
      );
      // RICH_PROMPT should not have high-priority negative recommendations
      expect(highRecs).toHaveLength(0);
    });
  });

  // ── 10. Scoring integration ───────────────────────────────────────────────

  describe("10. Scoring integration", () => {
    it("overallScores length matches prompts length after dedup", async () => {
      const res = await POST(
        makeRequest({ prompts: [RICH_PROMPT, CODE_PROMPT, DEBUG_PROMPT, VAGUE_PROMPT] })
      );
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.overallScores).toHaveLength(json.prompts.length);
    });

    it("rich prompt scores higher than vague prompt", async () => {
      const res = await POST(makeRequest({ prompts: [RICH_PROMPT, VAGUE_PROMPT] }));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.overallScores[0]).toBeGreaterThan(json.overallScores[1]);
    });

    it("pattern analysis promptIndex values are within bounds after dedup", async () => {
      const res = await POST(
        makeRequest({ prompts: [RICH_PROMPT, VAGUE_PROMPT, RICH_PROMPT] })
      );
      expect(res.status).toBe(200);
      const json = await res.json();

      for (const pm of json.patterns) {
        expect(pm.promptIndex).toBeGreaterThanOrEqual(0);
        expect(pm.promptIndex).toBeLessThan(json.prompts.length);
      }
    });
  });
});
