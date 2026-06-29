/**
 * Tests for POST /api/ai/batch-score
 *
 * Coverage:
 *   - Happy path: valid batch returns correct shape
 *   - Per-prompt results: overall, 6 dimensions, estimatedTokens, feedback
 *   - Aggregates: avg/median/stddev per dimension
 *   - Correlation matrix shape
 *   - Score distribution histogram
 *   - Anti-pattern detection
 *   - Cohort percentile computation
 *   - Rate limiting (paid vs free tier)
 *   - Auth: missing header, expired token, upgrade_required
 *   - Input validation: not an array, empty array, too many prompts, non-string entries, oversized entries
 *   - Duplicate prompts
 *   - Empty/whitespace prompts (synthetic low score path)
 *   - AI parse errors (one prompt fails, rest succeed)
 *   - All prompts fail
 *   - Abort / timeout
 *   - DB metadata insert failure (best-effort — response still succeeds)
 *   - Cohort percentile with no prior history
 *   - Cohort percentile with prior history
 *   - Free-tier rate limit is stricter (5/min)
 *   - Paid-tier rate limit is 30/min
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const VALID_SCORE = {
  overall: 72,
  specificity: 70,
  contextEngineering: 68,
  taskDecomposition: 65,
  iterationQuality: 60,
  tokenEfficiency: 75,
  outputSpecification: 80,
  feedback: "Good prompt.",
};

const DIMS = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
] as const;

function makePrompt(suffix = ""): string {
  return `You are a senior engineer. Write a well-structured TypeScript function${suffix}.`;
}

function makeRequest(body: unknown, token = "valid-token"): NextRequest {
  return new NextRequest("http://localhost/api/ai/batch-score", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "x-forwarded-for": "127.0.0.1",
    },
    body: JSON.stringify(body),
  });
}

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 29 }),
}));

vi.mock("@/lib/ai/client", () => ({
  chatCompletion: vi.fn(),
  extractContent: vi.fn(),
}));

vi.mock("@/lib/ai/auth", () => ({
  authenticateAiUser: vi.fn(),
  authenticateProUser: vi.fn(),
}));

// Supabase mock — controls batch_score_metadata insert + cohort query
const fakeInsert = vi.fn().mockResolvedValue({ error: null });
const fakeSelect = vi.fn();
const fakeEq = vi.fn();
const fakeOrder = vi.fn();
const fakeLimit = vi.fn();

// Build a fluent chain for select queries
function makeSelectChain(resolveValue: unknown) {
  const chain = {
    eq: () => chain,
    order: () => chain,
    limit: () => Promise.resolve(resolveValue),
  };
  return chain;
}

const fakeFrom = vi.fn().mockImplementation((table: string) => {
  if (table === "batch_score_metadata") {
    return {
      insert: fakeInsert,
      select: () => makeSelectChain({ data: [], error: null }),
    };
  }
  return {};
});

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    from: fakeFrom,
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } }, error: null }) },
  })),
}));

// ---------------------------------------------------------------------------
// Import AFTER mocks
// ---------------------------------------------------------------------------

import { POST } from "../batch-score/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { chatCompletion, extractContent } from "@/lib/ai/client";
import { authenticateAiUser } from "@/lib/ai/auth";

// ---------------------------------------------------------------------------
// Setup helpers
// ---------------------------------------------------------------------------

function setupAuthSuccess(opts: { tier?: string } = {}) {
  vi.mocked(authenticateAiUser).mockResolvedValue({
    ok: true,
    userId: "user-1",
    tier: opts.tier ?? "pro",
    accessToken: "valid-token",
    isFreeUse: false,
  });
}

function setupAuthFailure(status = 401, error = "not_authenticated") {
  vi.mocked(authenticateAiUser).mockResolvedValue({
    ok: false,
    response: NextResponse.json({ error }, { status }),
  });
}

function setupAiSuccess(score = VALID_SCORE) {
  vi.mocked(chatCompletion).mockResolvedValue({
    id: "chat-1",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: JSON.stringify(score) },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 50, completion_tokens: 100, total_tokens: 150 },
  });
  vi.mocked(extractContent).mockReturnValue(JSON.stringify(score));
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("POST /api/ai/batch-score", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
    fakeInsert.mockResolvedValue({ error: null });
    // Default cohort: empty history
    fakeFrom.mockImplementation((table: string) => {
      if (table === "batch_score_metadata") {
        return {
          insert: fakeInsert,
          select: () => makeSelectChain({ data: [], error: null }),
        };
      }
      return {};
    });
  });

  // =========================================================================
  // 1. Happy path
  // =========================================================================

  it("1: returns 200 with correct top-level shape for a valid batch", async () => {
    setupAuthSuccess();
    setupAiSuccess();

    const res = await POST(makeRequest({ prompts: [makePrompt(), makePrompt(" v2")] }));
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(typeof json.batchId).toBe("string");
    expect(json.promptCount).toBe(2);
    expect(Array.isArray(json.results)).toBe(true);
    expect(json.results).toHaveLength(2);
    expect(json.aggregates).toBeDefined();
    expect(Array.isArray(json.antiPatterns)).toBe(true);
    expect(json.cohortPercentile).toBeDefined();
  });

  it("2: each result contains overall, 6 dimensions, estimatedTokens, feedback", async () => {
    setupAuthSuccess();
    setupAiSuccess();

    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    const json = await res.json();
    const r = json.results[0];

    expect(typeof r.overall).toBe("number");
    expect(typeof r.estimatedTokens).toBe("number");
    expect(typeof r.feedback).toBe("string");
    expect(typeof r.index).toBe("number");

    for (const d of DIMS) {
      expect(typeof r.dimensions[d]).toBe("number");
    }
  });

  it("3: result index matches position in input array", async () => {
    setupAuthSuccess();
    setupAiSuccess();

    const prompts = [makePrompt(" A"), makePrompt(" B"), makePrompt(" C")];
    const res = await POST(makeRequest({ prompts }));
    const json = await res.json();

    for (let i = 0; i < 3; i++) {
      expect(json.results[i].index).toBe(i);
    }
  });

  it("4: estimatedTokens is a positive integer proportional to prompt length", async () => {
    setupAuthSuccess();
    setupAiSuccess();

    const short = makePrompt();
    const long = makePrompt(" " + "x".repeat(400));

    const res = await POST(makeRequest({ prompts: [short, long] }));
    const json = await res.json();

    expect(json.results[0].estimatedTokens).toBeGreaterThan(0);
    expect(json.results[1].estimatedTokens).toBeGreaterThan(
      json.results[0].estimatedTokens
    );
  });

  // =========================================================================
  // 2. Aggregates
  // =========================================================================

  it("5: aggregates.overall contains avg, median, stddev", async () => {
    setupAuthSuccess();
    setupAiSuccess();

    const res = await POST(
      makeRequest({ prompts: [makePrompt(" A"), makePrompt(" B")] })
    );
    const json = await res.json();
    const ov = json.aggregates.overall;

    expect(typeof ov.avg).toBe("number");
    expect(typeof ov.median).toBe("number");
    expect(typeof ov.stddev).toBe("number");
  });

  it("6: aggregates.dimensions contains stats for each of the 6 dims", async () => {
    setupAuthSuccess();
    setupAiSuccess();

    const res = await POST(
      makeRequest({ prompts: [makePrompt(" A"), makePrompt(" B")] })
    );
    const json = await res.json();

    for (const d of DIMS) {
      expect(json.aggregates.dimensions[d]).toBeDefined();
      expect(typeof json.aggregates.dimensions[d].avg).toBe("number");
      expect(typeof json.aggregates.dimensions[d].median).toBe("number");
      expect(typeof json.aggregates.dimensions[d].stddev).toBe("number");
    }
  });

  it("7: stddev is 0 when all prompts have identical scores", async () => {
    setupAuthSuccess();
    setupAiSuccess(); // all calls return same score

    const res = await POST(
      makeRequest({ prompts: [makePrompt(" A"), makePrompt(" B"), makePrompt(" C")] })
    );
    const json = await res.json();

    expect(json.aggregates.overall.stddev).toBe(0);
  });

  it("8: aggregates.correlationMatrix is square over all 6 dimensions", async () => {
    setupAuthSuccess();
    setupAiSuccess();

    const res = await POST(
      makeRequest({ prompts: [makePrompt(" A"), makePrompt(" B")] })
    );
    const json = await res.json();
    const matrix = json.aggregates.correlationMatrix;

    for (const da of DIMS) {
      expect(matrix[da]).toBeDefined();
      for (const db of DIMS) {
        expect(typeof matrix[da][db]).toBe("number");
        // Diagonal should be 1 (or 0 if constant)
        if (da === db) {
          // constant series → pearson returns 0 or 1
          expect([0, 1]).toContain(matrix[da][db]);
        }
        // Values in [-1, 1]
        expect(matrix[da][db]).toBeGreaterThanOrEqual(-1);
        expect(matrix[da][db]).toBeLessThanOrEqual(1);
      }
    }
  });

  it("9: aggregates.scoreDistribution is an array of {bucket, count} covering 0-100", async () => {
    setupAuthSuccess();
    setupAiSuccess();

    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    const json = await res.json();
    const dist = json.aggregates.scoreDistribution;

    expect(Array.isArray(dist)).toBe(true);
    expect(dist.length).toBeGreaterThan(0);
    for (const entry of dist) {
      expect(typeof entry.bucket).toBe("string");
      expect(typeof entry.count).toBe("number");
    }
    // Total count across buckets should equal number of successful prompts
    const total = dist.reduce((s: number, e: { count: number }) => s + e.count, 0);
    expect(total).toBe(1);
  });

  it("10: score distribution bucket counts sum to successful prompt count", async () => {
    setupAuthSuccess();
    setupAiSuccess();

    const prompts = Array.from({ length: 5 }, (_, i) => makePrompt(` ${i}`));
    const res = await POST(makeRequest({ prompts }));
    const json = await res.json();
    const dist = json.aggregates.scoreDistribution;
    const total = dist.reduce((s: number, e: { count: number }) => s + e.count, 0);
    expect(total).toBe(5);
  });

  // =========================================================================
  // 3. Anti-pattern detection
  // =========================================================================

  it("11: anti-pattern 'low_specificity' is flagged for low specificity prompts", async () => {
    setupAuthSuccess();
    const lowSpecScore = { ...VALID_SCORE, specificity: 20 };
    vi.mocked(chatCompletion).mockResolvedValue({
      id: "c1",
      choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(lowSpecScore) }, finish_reason: "stop" }],
    });
    vi.mocked(extractContent).mockReturnValue(JSON.stringify(lowSpecScore));

    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    const json = await res.json();

    const ap = json.antiPatterns.find(
      (p: { pattern: string }) => p.pattern === "low_specificity"
    );
    expect(ap).toBeDefined();
    expect(ap.count).toBe(1);
    expect(ap.affectedIndices).toContain(0);
  });

  it("12: anti-pattern 'no_output_spec' is flagged when outputSpecification < 25", async () => {
    setupAuthSuccess();
    const score = { ...VALID_SCORE, outputSpecification: 15 };
    vi.mocked(chatCompletion).mockResolvedValue({
      id: "c1",
      choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(score) }, finish_reason: "stop" }],
    });
    vi.mocked(extractContent).mockReturnValue(JSON.stringify(score));

    const res = await POST(makeRequest({ prompts: [makePrompt(), makePrompt(" B")] }));
    const json = await res.json();

    const ap = json.antiPatterns.find(
      (p: { pattern: string }) => p.pattern === "no_output_spec"
    );
    expect(ap).toBeDefined();
    expect(ap.count).toBe(2); // both prompts use same mock score
  });

  it("13: anti-pattern 'very_short_prompt' is flagged for prompts under 20 chars", async () => {
    setupAuthSuccess();
    setupAiSuccess(); // short prompts skip AI call

    const res = await POST(makeRequest({ prompts: ["hi", makePrompt()] }));
    const json = await res.json();

    const ap = json.antiPatterns.find(
      (p: { pattern: string }) => p.pattern === "very_short_prompt"
    );
    expect(ap).toBeDefined();
    expect(ap.affectedIndices).toContain(0);
    expect(ap.affectedIndices).not.toContain(1);
  });

  it("14: no anti-patterns when all prompts score high across every dimension", async () => {
    setupAuthSuccess();
    const perfectScore = {
      overall: 90,
      specificity: 90,
      contextEngineering: 88,
      taskDecomposition: 85,
      iterationQuality: 82,
      tokenEfficiency: 88,
      outputSpecification: 90,
      feedback: "Excellent.",
    };
    vi.mocked(chatCompletion).mockResolvedValue({
      id: "c1",
      choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(perfectScore) }, finish_reason: "stop" }],
    });
    vi.mocked(extractContent).mockReturnValue(JSON.stringify(perfectScore));

    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    const json = await res.json();

    expect(json.antiPatterns).toHaveLength(0);
  });

  it("15: anti-patterns include count and description fields", async () => {
    setupAuthSuccess();
    const lowScore = {
      ...VALID_SCORE,
      specificity: 10,
      contextEngineering: 10,
      outputSpecification: 10,
    };
    vi.mocked(chatCompletion).mockResolvedValue({
      id: "c1",
      choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(lowScore) }, finish_reason: "stop" }],
    });
    vi.mocked(extractContent).mockReturnValue(JSON.stringify(lowScore));

    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    const json = await res.json();

    for (const ap of json.antiPatterns) {
      expect(typeof ap.pattern).toBe("string");
      expect(typeof ap.description).toBe("string");
      expect(typeof ap.count).toBe("number");
      expect(Array.isArray(ap.affectedIndices)).toBe(true);
    }
  });

  // =========================================================================
  // 4. Cohort percentile
  // =========================================================================

  it("16: cohortPercentile is null when user has no prior history", async () => {
    setupAuthSuccess();
    setupAiSuccess();
    fakeFrom.mockImplementation((table: string) => {
      if (table === "batch_score_metadata") {
        return {
          insert: fakeInsert,
          select: () => makeSelectChain({ data: [], error: null }),
        };
      }
      return {};
    });

    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    const json = await res.json();

    expect(json.cohortPercentile.percentileRank).toBeNull();
    expect(json.cohortPercentile.userHistoricalAvg).toBeNull();
    expect(json.cohortPercentile.historicalBatchCount).toBe(0);
  });

  it("17: cohortPercentile.batchAvg equals avg of per-prompt overall scores", async () => {
    setupAuthSuccess();
    const scoreA = { ...VALID_SCORE, overall: 60 };
    const scoreB = { ...VALID_SCORE, overall: 80 };
    let call = 0;
    vi.mocked(chatCompletion).mockImplementation(async () => {
      const s = call++ === 0 ? scoreA : scoreB;
      return {
        id: "c",
        choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(s) }, finish_reason: "stop" }],
      };
    });
    vi.mocked(extractContent)
      .mockReturnValueOnce(JSON.stringify(scoreA))
      .mockReturnValueOnce(JSON.stringify(scoreB));

    const res = await POST(makeRequest({ prompts: [makePrompt(" A"), makePrompt(" B")] }));
    const json = await res.json();

    expect(json.cohortPercentile.batchAvg).toBe(70); // (60+80)/2
  });

  it("18: cohortPercentile.percentileRank is 100 when batch beats all prior batches", async () => {
    setupAuthSuccess();
    setupAiSuccess({ ...VALID_SCORE, overall: 95 });

    fakeFrom.mockImplementation((table: string) => {
      if (table === "batch_score_metadata") {
        return {
          insert: fakeInsert,
          select: () =>
            makeSelectChain({
              data: [
                { avg_score: 40 },
                { avg_score: 50 },
                { avg_score: 60 },
              ],
              error: null,
            }),
        };
      }
      return {};
    });

    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    const json = await res.json();

    expect(json.cohortPercentile.percentileRank).toBe(100);
    expect(json.cohortPercentile.historicalBatchCount).toBe(3);
  });

  it("19: cohortPercentile.percentileRank is 0 when batch is below all prior batches", async () => {
    setupAuthSuccess();
    setupAiSuccess({ ...VALID_SCORE, overall: 10 });

    fakeFrom.mockImplementation((table: string) => {
      if (table === "batch_score_metadata") {
        return {
          insert: fakeInsert,
          select: () =>
            makeSelectChain({
              data: [{ avg_score: 70 }, { avg_score: 80 }, { avg_score: 90 }],
              error: null,
            }),
        };
      }
      return {};
    });

    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    const json = await res.json();

    expect(json.cohortPercentile.percentileRank).toBe(0);
  });

  it("20: cohortPercentile includes userHistoricalAvg when prior history exists", async () => {
    setupAuthSuccess();
    setupAiSuccess();

    fakeFrom.mockImplementation((table: string) => {
      if (table === "batch_score_metadata") {
        return {
          insert: fakeInsert,
          select: () =>
            makeSelectChain({
              data: [{ avg_score: 60 }, { avg_score: 80 }],
              error: null,
            }),
        };
      }
      return {};
    });

    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    const json = await res.json();

    expect(json.cohortPercentile.userHistoricalAvg).toBe(70);
    expect(json.cohortPercentile.historicalBatchCount).toBe(2);
  });

  // =========================================================================
  // 5. Rate limiting
  // =========================================================================

  it("21: returns 429 when rate limited", async () => {
    setupAuthSuccess();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });

    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe("rate_limited");
  });

  it("22: free tier uses stricter rate limit (5/min)", async () => {
    setupAuthSuccess({ tier: "free" });
    setupAiSuccess();

    // First call succeeds
    vi.mocked(rateLimitDb).mockResolvedValueOnce({ success: true, remaining: 4 });
    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    expect(res.status).toBe(200);

    // Verify rateLimitDb was called with max=5
    expect(vi.mocked(rateLimitDb)).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ max: 5 })
    );
  });

  it("23: paid tier uses 30/min rate limit", async () => {
    setupAuthSuccess({ tier: "pro" });
    setupAiSuccess();

    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    expect(res.status).toBe(200);

    expect(vi.mocked(rateLimitDb)).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ max: 30 })
    );
  });

  it("24: free tier is rate-limited at 5 req/min — returns 429 on 6th call", async () => {
    setupAuthSuccess({ tier: "free" });
    vi.mocked(rateLimitDb).mockResolvedValueOnce({ success: false, remaining: 0 });

    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    expect(res.status).toBe(429);
  });

  // =========================================================================
  // 6. Auth errors
  // =========================================================================

  it("25: returns 401 when Authorization header is missing", async () => {
    setupAuthFailure(401, "not_authenticated");

    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("not_authenticated");
  });

  it("26: returns 401 when token is expired", async () => {
    setupAuthFailure(401, "session_expired");

    const res = await POST(makeRequest({ prompts: [makePrompt()] }, "expired-token"));
    expect(res.status).toBe(401);
  });

  it("27: returns 403 when free uses exhausted", async () => {
    setupAuthFailure(403, "upgrade_required");

    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("upgrade_required");
  });

  // =========================================================================
  // 7. Input validation
  // =========================================================================

  it("28: returns 400 when body is not JSON", async () => {
    setupAuthSuccess();

    const req = new NextRequest("http://localhost/api/ai/batch-score", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer valid-token",
      },
      body: "{{not json",
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/JSON/i);
  });

  it("29: returns 400 when prompts is not an array", async () => {
    setupAuthSuccess();

    const res = await POST(makeRequest({ prompts: "just a string" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/array/i);
  });

  it("30: returns 400 when prompts is an empty array", async () => {
    setupAuthSuccess();

    const res = await POST(makeRequest({ prompts: [] }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/empty/i);
  });

  it("31: returns 400 when prompts count exceeds 50", async () => {
    setupAuthSuccess();

    const prompts = Array.from({ length: 51 }, (_, i) => makePrompt(` ${i}`));
    const res = await POST(makeRequest({ prompts }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/50/);
  });

  it("32: accepts exactly 50 prompts without error", async () => {
    setupAuthSuccess();
    setupAiSuccess();

    const prompts = Array.from({ length: 50 }, (_, i) => makePrompt(` ${i}`));
    const res = await POST(makeRequest({ prompts }));
    expect(res.status).toBe(200);
    expect((await res.json()).promptCount).toBe(50);
  });

  it("33: returns 400 when any prompt entry is not a string", async () => {
    setupAuthSuccess();

    const res = await POST(makeRequest({ prompts: [makePrompt(), 42, makePrompt()] }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.details).toBeDefined();
    expect(json.details[0]).toMatch(/prompts\[1\]/);
  });

  it("34: returns 400 when any prompt exceeds 10,000 characters", async () => {
    setupAuthSuccess();

    const oversized = "x".repeat(10_001);
    const res = await POST(makeRequest({ prompts: [makePrompt(), oversized] }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.details[0]).toMatch(/prompts\[1\]/);
  });

  it("35: returns 400 when prompts field is missing entirely", async () => {
    setupAuthSuccess();

    const res = await POST(makeRequest({}));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/array/i);
  });

  // =========================================================================
  // 8. Duplicate and edge-case prompts
  // =========================================================================

  it("36: duplicate prompts are each scored independently", async () => {
    setupAuthSuccess();
    setupAiSuccess();

    const p = makePrompt();
    const res = await POST(makeRequest({ prompts: [p, p, p] }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.results).toHaveLength(3);
    expect(vi.mocked(chatCompletion)).toHaveBeenCalledTimes(3);
  });

  it("37: empty/whitespace string prompt gets synthetic low score without AI call", async () => {
    setupAuthSuccess();
    setupAiSuccess();

    // "hi" is under 5 chars and under 20 chars — triggers synthetic path
    const res = await POST(makeRequest({ prompts: ["hi", makePrompt()] }));
    const json = await res.json();

    expect(res.status).toBe(200);
    // "hi" takes synthetic path, only makePrompt() calls AI
    expect(vi.mocked(chatCompletion)).toHaveBeenCalledTimes(1);
    expect(json.results[0].overall).toBeLessThan(10);
    expect(json.results[0].index).toBe(0);
  });

  it("38: single-prompt batch returns valid response", async () => {
    setupAuthSuccess();
    setupAiSuccess();

    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.results).toHaveLength(1);
    expect(json.promptCount).toBe(1);
  });

  // =========================================================================
  // 9. Partial and total AI failure
  // =========================================================================

  it("39: one prompt failing AI parse still returns 200 with error field on that result", async () => {
    setupAuthSuccess();

    let call = 0;
    vi.mocked(chatCompletion).mockImplementation(async () => ({
      id: "c",
      choices: [{ index: 0, message: { role: "assistant", content: call++ === 0 ? JSON.stringify(VALID_SCORE) : "bad json{{" }, finish_reason: "stop" }],
    }));
    vi.mocked(extractContent)
      .mockReturnValueOnce(JSON.stringify(VALID_SCORE))
      .mockReturnValueOnce("bad json{{");

    const res = await POST(makeRequest({ prompts: [makePrompt(" A"), makePrompt(" B")] }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.results[0].error).toBeUndefined();
    expect(typeof json.results[1].error).toBe("string");
  });

  it("40: all prompts failing AI returns 200 with errors on each result and zeroed aggregates", async () => {
    setupAuthSuccess();
    vi.mocked(chatCompletion).mockRejectedValue(new Error("AI unavailable"));

    const res = await POST(makeRequest({ prompts: [makePrompt(" A"), makePrompt(" B")] }));
    const json = await res.json();

    expect(res.status).toBe(200);
    for (const r of json.results) {
      expect(typeof r.error).toBe("string");
    }
    // aggregates for empty successful set
    expect(json.aggregates.overall.avg).toBe(0);
  });

  it("41: AbortError (timeout) on a single prompt is captured as per-prompt error", async () => {
    setupAuthSuccess();
    const err = new Error("Request aborted");
    err.name = "AbortError";
    vi.mocked(chatCompletion).mockRejectedValue(err);

    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(typeof json.results[0].error).toBe("string");
  });

  // =========================================================================
  // 10. DB / metadata
  // =========================================================================

  it("42: DB insert failure does not affect response (best-effort)", async () => {
    setupAuthSuccess();
    setupAiSuccess();
    fakeInsert.mockResolvedValueOnce({ error: { message: "DB error" } });

    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    expect(res.status).toBe(200);
  });

  it("43: response includes a batchId UUID string", async () => {
    setupAuthSuccess();
    setupAiSuccess();

    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    const json = await res.json();

    const UUID_RE =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    expect(json.batchId).toMatch(UUID_RE);
  });

  it("44: promptCount in response matches number of submitted prompts", async () => {
    setupAuthSuccess();
    setupAiSuccess();

    const prompts = Array.from({ length: 7 }, (_, i) => makePrompt(` ${i}`));
    const res = await POST(makeRequest({ prompts }));
    const json = await res.json();

    expect(json.promptCount).toBe(7);
  });

  // =========================================================================
  // 11. Score integrity
  // =========================================================================

  it("45: overall scores in results match what the AI returned", async () => {
    setupAuthSuccess();
    const score80 = { ...VALID_SCORE, overall: 80 };
    vi.mocked(chatCompletion).mockResolvedValue({
      id: "c",
      choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(score80) }, finish_reason: "stop" }],
    });
    vi.mocked(extractContent).mockReturnValue(JSON.stringify(score80));

    const res = await POST(makeRequest({ prompts: [makePrompt()] }));
    const json = await res.json();

    expect(json.results[0].overall).toBe(80);
  });

  it("46: aggregate avg matches manual calculation for two prompts", async () => {
    setupAuthSuccess();

    const s60 = { ...VALID_SCORE, overall: 60 };
    const s80 = { ...VALID_SCORE, overall: 80 };

    vi.mocked(chatCompletion)
      .mockResolvedValueOnce({ id: "c1", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(s60) }, finish_reason: "stop" }] })
      .mockResolvedValueOnce({ id: "c2", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(s80) }, finish_reason: "stop" }] });

    vi.mocked(extractContent)
      .mockReturnValueOnce(JSON.stringify(s60))
      .mockReturnValueOnce(JSON.stringify(s80));

    const res = await POST(makeRequest({ prompts: [makePrompt(" A"), makePrompt(" B")] }));
    const json = await res.json();

    expect(json.aggregates.overall.avg).toBe(70); // (60 + 80) / 2
  });

  it("47: aggregate median of [60, 70, 80] = 70", async () => {
    setupAuthSuccess();

    const scores = [60, 70, 80].map((o) => ({ ...VALID_SCORE, overall: o }));
    scores.forEach((s, i) => {
      vi.mocked(chatCompletion).mockResolvedValueOnce({
        id: `c${i}`,
        choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(s) }, finish_reason: "stop" }],
      });
      vi.mocked(extractContent).mockReturnValueOnce(JSON.stringify(s));
    });

    const res = await POST(
      makeRequest({ prompts: [makePrompt(" A"), makePrompt(" B"), makePrompt(" C")] })
    );
    const json = await res.json();

    expect(json.aggregates.overall.median).toBe(70);
  });
});
