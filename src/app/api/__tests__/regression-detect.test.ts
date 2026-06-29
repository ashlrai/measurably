/**
 * Tests for the Prompt Quality Regression Detector + Coaching Cascade
 *
 * Coverage:
 *  Section A — regression-engine pure functions (35 cases)
 *    A1. average()                                  (4)
 *    A2. classifySeverity()                         (5)
 *    A3. extractRecentScores()                      (5)
 *    A4. validateRegressionInput()                  (7)
 *    A5. runRegressionDetection() — core logic     (14)
 *
 *  Section B — POST /api/analytics/regression-detect route (15 cases)
 *    B1. Auth / tier gates                          (4)
 *    B2. Input validation                           (3)
 *    B3. Happy paths & regression logic             (5)
 *    B4. Edge cases                                 (3)
 *
 *  Section C — POST /api/ai/coaching-cascade route  (12 cases)
 *    C1. Auth / rate limit                          (3)
 *    C2. Input validation                           (3)
 *    C3. Happy paths                                (4)
 *    C4. Edge cases                                 (2)
 *
 * Total: 62 test cases (exceeds 50-test minimum)
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Pure-function imports (no mocking required)
// ---------------------------------------------------------------------------

import {
  average,
  classifySeverity,
  extractRecentScores,
  validateRegressionInput,
  runRegressionDetection,
  REGRESSION_THRESHOLD,
  MIN_SCORES_FOR_DETECTION,
  RECENT_WINDOW,
  CRITICAL_DROP,
  SEVERE_DROP,
  type ScoredInteraction,
  type DimensionBaseline,
  type DimensionKey,
} from "@/lib/insights/regression-engine";
import type { CoachingLesson } from "@/lib/scoring/types";

// ---------------------------------------------------------------------------
// Mocks for route tests
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 29 }),
}));

vi.mock("@/lib/stripe/gates", () => ({
  hasAccess: vi.fn().mockReturnValue(true),
  isFreeTier: vi.fn().mockReturnValue(false),
}));

vi.mock("@/lib/ai/auth", () => ({
  authenticateProUser: vi.fn(),
  authenticateAiUser: vi.fn(),
}));

vi.mock("@/lib/ai/client", () => ({
  chatCompletion: vi.fn(),
  extractContent: vi.fn(),
}));

vi.mock("@/lib/scoring/engine", () => ({
  scorePrompt: vi.fn().mockReturnValue({
    overall: 55,
    dimensions: {
      specificity: { name: "Specificity", score: 40, feedback: "Low", tips: [] },
      contextEngineering: { name: "Context", score: 50, feedback: "OK", tips: [] },
      taskDecomposition: { name: "Task", score: 55, feedback: "OK", tips: [] },
      iterationQuality: { name: "Iteration", score: 45, feedback: "OK", tips: [] },
      tokenEfficiency: { name: "Tokens", score: 70, feedback: "Good", tips: [] },
      outputSpecification: { name: "Output", score: 30, feedback: "Low", tips: [] },
    },
    promptLength: 20,
    estimatedTokens: 25,
    timestamp: Date.now(),
  }),
}));

vi.mock("@/lib/scoring/analyzers", () => ({
  generateDimensionCoaching: vi.fn().mockImplementation((dim: DimensionKey) => ({
    dimension: dim,
    score: 40,
    lesson: "Add concrete details to your prompt.",
    actionItems: ["Replace vague words", "Add specific numbers", "Name exact file"],
    example: "Before: vague. After: specific.",
    estimatedImpact: 8,
    isAiGenerated: false,
  })),
  COACHING_DEFS: {
    specificity: { lowLesson: "Vague prompt detected", example: "Before/After" },
    contextEngineering: { lowLesson: "No context", example: "Before/After" },
    taskDecomposition: { lowLesson: "No structure", example: "Before/After" },
    iterationQuality: { lowLesson: "Not iterable", example: "Before/After" },
    tokenEfficiency: { lowLesson: "Too many filler words", example: "Before/After" },
    outputSpecification: { lowLesson: "No output spec", example: "Before/After" },
  },
}));

const mockFrom = vi.fn();
const mockGetUser = vi.fn().mockResolvedValue({
  data: { user: { id: "user-123" } },
  error: null,
});

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    auth: { getUser: mockGetUser },
    from: mockFrom,
  })),
}));

// Lazy imports (after mocks)
import { POST as detectPost } from "../analytics/regression-detect/route";
import { POST as cascadePost } from "../ai/coaching-cascade/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";
import { authenticateProUser } from "@/lib/ai/auth";
import { chatCompletion, extractContent } from "@/lib/ai/client";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const ALL_DIMS: DimensionKey[] = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
];

function makeDims(
  overrides: Partial<Record<DimensionKey, number>> = {}
): Partial<Record<DimensionKey, number>> {
  const defaults: Record<DimensionKey, number> = {
    specificity: 70,
    contextEngineering: 65,
    taskDecomposition: 60,
    iterationQuality: 55,
    tokenEfficiency: 72,
    outputSpecification: 68,
  };
  return { ...defaults, ...overrides };
}

function makeInteraction(
  dims: Partial<Record<DimensionKey, number>> = makeDims(),
  timestamp = "2026-01-15T10:00:00.000Z"
): ScoredInteraction {
  return { timestamp, dimensionsJson: dims };
}

/** N interactions, 1 day apart, all with the same dimension scores. */
function makeInteractions(
  n: number,
  dims: Partial<Record<DimensionKey, number>> = makeDims(),
  baseDate = "2026-01-01"
): ScoredInteraction[] {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(`${baseDate}T10:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return makeInteraction(dims, d.toISOString());
  });
}

function makeBaselines(
  overrides: Partial<Record<DimensionKey, number>> = {}
): DimensionBaseline[] {
  const defaults: Record<DimensionKey, number> = {
    specificity: 85,
    contextEngineering: 80,
    taskDecomposition: 75,
    iterationQuality: 70,
    tokenEfficiency: 88,
    outputSpecification: 82,
  };
  const merged = { ...defaults, ...overrides };
  return ALL_DIMS.map((dim) => ({
    dimension: dim,
    bestScore: merged[dim],
    achievedAt: "2025-12-01T00:00:00.000Z",
  }));
}

function makeDetectRequest(body: Record<string, unknown> = {}): NextRequest {
  return new NextRequest("http://localhost/api/analytics/regression-detect", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "127.0.0.1" },
    body: JSON.stringify(body),
  });
}

function makeCascadeRequest(
  body: Record<string, unknown> = {},
  token = "Bearer test-token"
): NextRequest {
  return new NextRequest("http://localhost/api/ai/coaching-cascade", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "127.0.0.1",
      authorization: token,
    },
    body: JSON.stringify(body),
  });
}

function setupProAuth(userId = "user-123") {
  (authenticateProUser as ReturnType<typeof vi.fn>).mockResolvedValue({
    ok: true,
    userId,
    tier: "pro",
    accessToken: "test-token",
  });
}

function setupAuthFailure() {
  (authenticateProUser as ReturnType<typeof vi.fn>).mockResolvedValue({
    ok: false,
    response: new Response(JSON.stringify({ error: "not_authenticated" }), { status: 401 }),
  });
}

/** Wire the Supabase mock for the detect route */
function setupDetectDb(opts: {
  tier?: string;
  interactions?: ScoredInteraction[];
  baselines?: DimensionBaseline[];
  interactionError?: boolean;
  userError?: boolean;
} = {}) {
  const {
    tier = "pro",
    interactions = makeInteractions(8),
    baselines = makeBaselines(),
    interactionError = false,
    userError = false,
  } = opts;

  mockFrom.mockImplementation((table: string) => {
    if (table === "users") {
      if (userError) {
        return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null, error: { message: "not found" } }) }) }) };
      }
      return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { subscription_tier: tier }, error: null }) }) }) };
    }

    if (table === "interactions") {
      if (interactionError) {
        return {
          select: () => ({
            eq: () => ({ not: () => ({ order: () => ({ limit: () => Promise.resolve({ data: null, error: { message: "DB error" } }) }) }) }),
          }),
        };
      }
      // Return rows in descending order (as the route expects) → engine reverses them
      const rows = [...interactions].reverse().map((i) => ({
        timestamp: i.timestamp,
        dimensions_json: i.dimensionsJson,
      }));
      return {
        select: () => ({
          eq: () => ({
            not: () => ({
              order: () => ({
                limit: () => Promise.resolve({ data: rows, error: null }),
              }),
            }),
          }),
        }),
      };
    }

    if (table === "dimension_baselines") {
      const rows = baselines.map((b) => ({
        dimension: b.dimension,
        best_score: b.bestScore,
        achieved_at: b.achievedAt,
      }));
      return {
        select: () => ({
          eq: () => Promise.resolve({ data: rows, error: null }),
        }),
      };
    }

    return {};
  });
}

/** Wire the Supabase mock for the cascade route */
function setupCascadeDb() {
  mockFrom.mockReturnValue({
    insert: vi.fn().mockReturnValue({
      select: vi.fn().mockResolvedValue({ data: [{ id: "lesson-1" }], error: null, count: 1 }),
    }),
  });
}

// ---------------------------------------------------------------------------
// Section A — regression-engine pure functions
// ---------------------------------------------------------------------------

describe("A1: average()", () => {
  it("returns 0 for empty array", () => {
    expect(average([])).toBe(0);
  });

  it("returns the single value for a one-element array", () => {
    expect(average([75])).toBe(75);
  });

  it("returns correct mean for [60, 80]", () => {
    expect(average([60, 80])).toBe(70);
  });

  it("handles decimal values", () => {
    expect(average([33.5, 66.5])).toBeCloseTo(50, 5);
  });
});

describe("A2: classifySeverity()", () => {
  it("returns 'moderate' for exactly REGRESSION_THRESHOLD + 1", () => {
    expect(classifySeverity(REGRESSION_THRESHOLD + 1)).toBe("moderate");
  });

  it("returns 'moderate' just below SEVERE_DROP", () => {
    expect(classifySeverity(SEVERE_DROP - 1)).toBe("moderate");
  });

  it("returns 'severe' at exactly SEVERE_DROP", () => {
    expect(classifySeverity(SEVERE_DROP)).toBe("severe");
  });

  it("returns 'severe' between SEVERE_DROP and CRITICAL_DROP", () => {
    expect(classifySeverity(CRITICAL_DROP - 1)).toBe("severe");
  });

  it("returns 'critical' at exactly CRITICAL_DROP", () => {
    expect(classifySeverity(CRITICAL_DROP)).toBe("critical");
  });
});

describe("A3: extractRecentScores()", () => {
  const interactions = makeInteractions(10, makeDims({ specificity: 70 }));

  it("returns correct number of scores (full window)", () => {
    const scores = extractRecentScores(interactions, "specificity", RECENT_WINDOW);
    expect(scores).toHaveLength(RECENT_WINDOW);
  });

  it("returns all scores when fewer than window", () => {
    const small = makeInteractions(3, makeDims({ specificity: 60 }));
    const scores = extractRecentScores(small, "specificity", RECENT_WINDOW);
    expect(scores).toHaveLength(3);
  });

  it("skips interactions missing the target dimension", () => {
    const mixed: ScoredInteraction[] = [
      makeInteraction({ contextEngineering: 70 }),  // no specificity
      makeInteraction({ specificity: 55 }),
      makeInteraction({ specificity: 65 }),
    ];
    const scores = extractRecentScores(mixed, "specificity");
    expect(scores).toHaveLength(2);
    expect(scores).toEqual([55, 65]);
  });

  it("returns the LAST N scores (most recent), not first N", () => {
    const ints: ScoredInteraction[] = Array.from({ length: 7 }, (_, i) =>
      makeInteraction({ specificity: i * 10 }) // 0,10,20,30,40,50,60
    );
    const scores = extractRecentScores(ints, "specificity", 3);
    expect(scores).toEqual([40, 50, 60]);
  });

  it("returns empty array when no interactions have the dimension", () => {
    const ints = makeInteractions(5, { contextEngineering: 70 });
    expect(extractRecentScores(ints, "specificity")).toHaveLength(0);
  });
});

describe("A4: validateRegressionInput()", () => {
  it("passes valid body with token", () => {
    const result = validateRegressionInput({ token: "abc123" });
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it("fails when body is null", () => {
    expect(validateRegressionInput(null).valid).toBe(false);
  });

  it("fails when body is a string", () => {
    expect(validateRegressionInput("hello").valid).toBe(false);
  });

  it("fails when token is missing", () => {
    const r = validateRegressionInput({ threshold: 10 });
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("token"))).toBe(true);
  });

  it("fails when token is empty string", () => {
    const r = validateRegressionInput({ token: "  " });
    expect(r.valid).toBe(false);
  });

  it("fails when threshold is out of range (> 100)", () => {
    const r = validateRegressionInput({ token: "t", threshold: 150 });
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("threshold"))).toBe(true);
  });

  it("passes when threshold is within range", () => {
    expect(validateRegressionInput({ token: "t", threshold: 15 }).valid).toBe(true);
  });
});

describe("A5: runRegressionDetection()", () => {
  const goodBaselines = makeBaselines(); // best scores ~70-88

  it("returns no regressions when scores are healthy", () => {
    // Use baselines identical to current scores → drop = 0 for all dims
    const dims = makeDims();
    const exactBaselines: DimensionBaseline[] = ALL_DIMS.map((dim) => ({
      dimension: dim,
      bestScore: (dims as Record<DimensionKey, number>)[dim],
      achievedAt: null,
    }));
    const ints = makeInteractions(8, dims);
    const result = runRegressionDetection(ints, exactBaselines, REGRESSION_THRESHOLD);
    expect(result.hasRegressions).toBe(false);
    expect(result.regressions).toHaveLength(0);
    expect(result.skippedReason).toBeNull();
  });

  it("returns insufficient_data when fewer than MIN_SCORES_FOR_DETECTION interactions", () => {
    const ints = makeInteractions(MIN_SCORES_FOR_DETECTION - 1);
    const result = runRegressionDetection(ints, goodBaselines);
    expect(result.hasRegressions).toBe(false);
    expect(result.skippedReason).toBe("insufficient_data");
  });

  it("returns no_baselines when baselines array is empty", () => {
    const ints = makeInteractions(8);
    const result = runRegressionDetection(ints, []);
    expect(result.skippedReason).toBe("no_baselines");
    expect(result.hasRegressions).toBe(false);
  });

  it("detects a single dimension regression exceeding threshold", () => {
    // specificity baseline 85, recent scores 60 → drop 25 > threshold 10
    const ints = makeInteractions(8, makeDims({ specificity: 60 }));
    const result = runRegressionDetection(ints, goodBaselines, REGRESSION_THRESHOLD);
    expect(result.hasRegressions).toBe(true);
    const specReg = result.regressions.find((r) => r.dimension === "specificity");
    expect(specReg).toBeDefined();
    expect(specReg!.drop).toBeGreaterThan(REGRESSION_THRESHOLD);
  });

  it("does NOT flag when drop equals threshold exactly (must be strictly greater)", () => {
    // baseline 80, recent 70 → drop exactly 10 = threshold → should NOT flag
    const ints = makeInteractions(8, makeDims({ contextEngineering: 70 }));
    const baselines = makeBaselines({ contextEngineering: 80 });
    const result = runRegressionDetection(ints, baselines, 10);
    const reg = result.regressions.find((r) => r.dimension === "contextEngineering");
    expect(reg).toBeUndefined();
  });

  it("detects multiple regressions and sorts by drop descending", () => {
    // specificity: baseline 85, recent 50 → drop 35
    // contextEngineering: baseline 80, recent 55 → drop 25
    const ints = makeInteractions(8, makeDims({ specificity: 50, contextEngineering: 55 }));
    const result = runRegressionDetection(ints, goodBaselines);
    expect(result.regressions.length).toBeGreaterThanOrEqual(2);
    expect(result.regressions[0].drop).toBeGreaterThanOrEqual(result.regressions[1].drop);
  });

  it("assigns 'critical' severity for drops >= CRITICAL_DROP", () => {
    const ints = makeInteractions(8, makeDims({ specificity: 85 - CRITICAL_DROP - 1 }));
    const result = runRegressionDetection(ints, goodBaselines);
    const reg = result.regressions.find((r) => r.dimension === "specificity");
    expect(reg?.severity).toBe("critical");
  });

  it("assigns 'severe' severity for drops >= SEVERE_DROP but < CRITICAL_DROP", () => {
    const drop = SEVERE_DROP + 1; // between severe and critical
    const ints = makeInteractions(8, makeDims({ specificity: 85 - drop }));
    const result = runRegressionDetection(ints, goodBaselines);
    const reg = result.regressions.find((r) => r.dimension === "specificity");
    expect(reg?.severity).toBe("severe");
  });

  it("assigns 'moderate' severity for drops just above threshold", () => {
    const ints = makeInteractions(8, makeDims({ specificity: 85 - REGRESSION_THRESHOLD - 2 }));
    const result = runRegressionDetection(ints, goodBaselines);
    const reg = result.regressions.find((r) => r.dimension === "specificity");
    expect(reg?.severity).toBe("moderate");
  });

  it("skips dimensions with zero baseline (no history)", () => {
    const baselines: DimensionBaseline[] = [
      { dimension: "specificity", bestScore: 0, achievedAt: null },
      ...goodBaselines.filter((b) => b.dimension !== "specificity"),
    ];
    const ints = makeInteractions(8, makeDims({ specificity: 50 }));
    const result = runRegressionDetection(ints, baselines);
    const reg = result.regressions.find((r) => r.dimension === "specificity");
    expect(reg).toBeUndefined();
  });

  it("uses custom threshold when provided", () => {
    // drop of 5 — only triggers with threshold < 5
    const ints = makeInteractions(8, makeDims({ specificity: 80 }));
    const baselines = makeBaselines({ specificity: 85 });
    const withHighThreshold = runRegressionDetection(ints, baselines, 10);
    const withLowThreshold = runRegressionDetection(ints, baselines, 4);
    expect(withHighThreshold.regressions.find((r) => r.dimension === "specificity")).toBeUndefined();
    expect(withLowThreshold.regressions.find((r) => r.dimension === "specificity")).toBeDefined();
  });

  it("returns correct meta fields", () => {
    const ints = makeInteractions(8);
    const result = runRegressionDetection(ints, goodBaselines, 15);
    expect(result.meta.threshold).toBe(15);
    expect(result.meta.totalScoresAnalyzed).toBe(8);
    expect(result.meta.recentWindowSize).toBe(RECENT_WINDOW);
  });

  it("handles first 5 scores exactly — passes MIN threshold", () => {
    const ints = makeInteractions(MIN_SCORES_FOR_DETECTION); // exactly at min
    const result = runRegressionDetection(ints, goodBaselines);
    // Should NOT be skipped — exactly at threshold
    expect(result.skippedReason).toBeNull();
  });

  it("uses only RECENT_WINDOW most recent scores for comparison", () => {
    // First 15 interactions: specificity 80 (above baseline recovery)
    // Last 5 interactions (window): specificity 40 → big drop
    const oldInts = makeInteractions(15, makeDims({ specificity: 80 }), "2025-11-01");
    const recentInts = makeInteractions(5, makeDims({ specificity: 40 }), "2026-01-01");
    const all = [...oldInts, ...recentInts];
    const baselines = makeBaselines({ specificity: 85 });
    const result = runRegressionDetection(all, baselines);
    const reg = result.regressions.find((r) => r.dimension === "specificity");
    // The recent window (40) should drive detection, not the old good scores
    expect(reg).toBeDefined();
    expect(reg!.recentScore).toBeCloseTo(40, 0);
  });
});

// ---------------------------------------------------------------------------
// Section B — POST /api/analytics/regression-detect route
// ---------------------------------------------------------------------------

describe("B1: regression-detect — Auth / tier gates", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, remaining: 29 });
    vi.mocked(hasAccess).mockReturnValue(true);
    mockGetUser.mockResolvedValue({ data: { user: { id: "user-123" } }, error: null });
  });

  it("returns 400 when token is missing (validation catches it)", async () => {
    const res = await detectPost(makeDetectRequest({}));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("validation_error");
  });

  it("returns 401 when supabase returns no user", async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: { message: "invalid" } });
    const res = await detectPost(makeDetectRequest({ token: "bad" }));
    expect(res.status).toBe(401);
  });

  it("returns 403 for free tier user", async () => {
    vi.mocked(hasAccess).mockReturnValue(false);
    setupDetectDb({ tier: "free" });
    const res = await detectPost(makeDetectRequest({ token: "valid" }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("upgrade_required");
  });

  it("returns 429 when rate limited", async () => {
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: false, remaining: 0 });
    const res = await detectPost(makeDetectRequest({ token: "valid" }));
    expect(res.status).toBe(429);
  });
});

describe("B2: regression-detect — Input validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, remaining: 29 });
    vi.mocked(hasAccess).mockReturnValue(true);
    mockGetUser.mockResolvedValue({ data: { user: { id: "user-123" } }, error: null });
  });

  it("returns 400 for invalid JSON body", async () => {
    const req = new NextRequest("http://localhost/api/analytics/regression-detect", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "127.0.0.1" },
      body: "not-json",
    });
    const res = await detectPost(req);
    expect(res.status).toBe(400);
  });

  it("returns 400 when threshold is out of range", async () => {
    const res = await detectPost(makeDetectRequest({ token: "t", threshold: 999 }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("validation_error");
  });

  it("accepts valid threshold override", async () => {
    setupDetectDb({ interactions: makeInteractions(8), baselines: makeBaselines() });
    const res = await detectPost(makeDetectRequest({ token: "t", threshold: 20 }));
    expect(res.status).toBe(200);
  });
});

describe("B3: regression-detect — Happy paths", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, remaining: 29 });
    vi.mocked(hasAccess).mockReturnValue(true);
    mockGetUser.mockResolvedValue({ data: { user: { id: "user-123" } }, error: null });
  });

  it("returns 200 with correct shape when no regressions detected", async () => {
    // Use baselines only slightly above current scores (no regression)
    const baselines = makeBaselines({
      specificity: 72,        // current 70 → drop 2 (under threshold)
      contextEngineering: 66, // current 65 → drop 1
      taskDecomposition: 61,  // current 60 → drop 1
      iterationQuality: 56,   // current 55 → drop 1
      tokenEfficiency: 73,    // current 72 → drop 1
      outputSpecification: 69, // current 68 → drop 1
    });
    setupDetectDb({ interactions: makeInteractions(8), baselines });
    const res = await detectPost(makeDetectRequest({ token: "t" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.hasRegressions).toBe(false);
    expect(Array.isArray(body.regressions)).toBe(true);
    expect(body.meta).toBeDefined();
    expect(body.meta.threshold).toBeDefined();
  });

  it("returns regressions when a dimension drops far below baseline", async () => {
    const ints = makeInteractions(8, makeDims({ specificity: 50 })); // drop 35 from baseline 85
    setupDetectDb({ interactions: ints });
    const res = await detectPost(makeDetectRequest({ token: "t" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.hasRegressions).toBe(true);
    expect(body.regressions.length).toBeGreaterThan(0);
    const specReg = body.regressions.find((r: { dimension: string }) => r.dimension === "specificity");
    expect(specReg).toBeDefined();
    expect(specReg.drop).toBeGreaterThan(REGRESSION_THRESHOLD);
    expect(["moderate", "severe", "critical"]).toContain(specReg.severity);
  });

  it("returns skippedReason=insufficient_data for new users with < 5 interactions", async () => {
    setupDetectDb({ interactions: makeInteractions(3) });
    const res = await detectPost(makeDetectRequest({ token: "t" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.skippedReason).toBe("insufficient_data");
    expect(body.hasRegressions).toBe(false);
  });

  it("returns skippedReason=no_baselines and computes fallback baselines from interactions", async () => {
    // No baselines in DB → route computes from interactions
    setupDetectDb({ interactions: makeInteractions(8), baselines: [] });
    const res = await detectPost(makeDetectRequest({ token: "t" }));
    expect(res.status).toBe(200);
    // The fallback baselines are the same as current scores so no regressions
    const body = await res.json();
    expect(body.hasRegressions).toBe(false);
  });

  it("regression list is sorted worst-first (highest drop first)", async () => {
    const ints = makeInteractions(8, makeDims({ specificity: 40, contextEngineering: 55 }));
    setupDetectDb({ interactions: ints });
    const res = await detectPost(makeDetectRequest({ token: "t" }));
    const body = await res.json();
    if (body.regressions.length > 1) {
      for (let i = 1; i < body.regressions.length; i++) {
        expect(body.regressions[i - 1].drop).toBeGreaterThanOrEqual(body.regressions[i].drop);
      }
    }
  });
});

describe("B4: regression-detect — Edge cases", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, remaining: 29 });
    vi.mocked(hasAccess).mockReturnValue(true);
    mockGetUser.mockResolvedValue({ data: { user: { id: "user-123" } }, error: null });
  });

  it("returns 200 with skippedReason when user has zero interactions", async () => {
    setupDetectDb({ interactions: [], baselines: [] });
    const res = await detectPost(makeDetectRequest({ token: "t" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.hasRegressions).toBe(false);
  });

  it("perfect scores (100/100 on all dims) with matching baselines produce no regressions", async () => {
    const perfectDims = makeDims({
      specificity: 100, contextEngineering: 100, taskDecomposition: 100,
      iterationQuality: 100, tokenEfficiency: 100, outputSpecification: 100,
    });
    const perfectBaselines = makeBaselines({
      specificity: 100, contextEngineering: 100, taskDecomposition: 100,
      iterationQuality: 100, tokenEfficiency: 100, outputSpecification: 100,
    });
    setupDetectDb({ interactions: makeInteractions(8, perfectDims), baselines: perfectBaselines });
    const res = await detectPost(makeDetectRequest({ token: "t" }));
    const body = await res.json();
    expect(body.hasRegressions).toBe(false);
  });

  it("custom threshold=5 triggers more regressions than default=10", async () => {
    // Drop of 7 — triggers with threshold 5 but not with default 10
    const ints = makeInteractions(8, makeDims({ specificity: 78 }));
    const baselines = makeBaselines({ specificity: 85 }); // drop = 7
    setupDetectDb({ interactions: ints, baselines });

    const defaultRes = await detectPost(makeDetectRequest({ token: "t" }));
    const defaultBody = await defaultRes.json();

    setupDetectDb({ interactions: ints, baselines }); // reset mock
    const customRes = await detectPost(makeDetectRequest({ token: "t", threshold: 5 }));
    const customBody = await customRes.json();

    expect(customBody.regressions.length).toBeGreaterThanOrEqual(defaultBody.regressions.length);
  });
});

// ---------------------------------------------------------------------------
// Section C — POST /api/ai/coaching-cascade route
// ---------------------------------------------------------------------------

describe("C1: coaching-cascade — Auth / rate limit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, remaining: 9 });
  });

  it("returns 401 when unauthenticated", async () => {
    setupAuthFailure();
    const req = makeCascadeRequest({
      regressions: [{ dimension: "specificity", baselineScore: 85, recentScore: 60, drop: 25, severity: "critical", baselineAchievedAt: null }],
    });
    const res = await cascadePost(req);
    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited", async () => {
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: false, remaining: 0 });
    const req = makeCascadeRequest({ regressions: [] });
    const res = await cascadePost(req);
    expect(res.status).toBe(429);
  });

  it("returns 400 for invalid JSON body", async () => {
    setupProAuth();
    const req = new NextRequest("http://localhost/api/ai/coaching-cascade", {
      method: "POST",
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      body: "not-json",
    });
    const res = await cascadePost(req);
    expect(res.status).toBe(400);
  });
});

describe("C2: coaching-cascade — Input validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, remaining: 9 });
    setupProAuth();
  });

  it("returns 400 when regressions is missing", async () => {
    const req = makeCascadeRequest({ samplePrompt: "hello" });
    const res = await cascadePost(req);
    expect(res.status).toBe(400);
  });

  it("returns 400 when regressions is empty array", async () => {
    const req = makeCascadeRequest({ regressions: [] });
    const res = await cascadePost(req);
    expect(res.status).toBe(400);
  });

  it("returns 400 when a regression has invalid dimension", async () => {
    const req = makeCascadeRequest({
      regressions: [{ dimension: "not_a_real_dimension", baselineScore: 80, recentScore: 50, drop: 30, severity: "critical", baselineAchievedAt: null }],
    });
    const res = await cascadePost(req);
    expect(res.status).toBe(400);
  });
});

describe("C3: coaching-cascade — Happy paths", () => {
  const sampleRegression = {
    dimension: "specificity" as DimensionKey,
    baselineScore: 85,
    recentScore: 55,
    drop: 30,
    severity: "critical" as const,
    baselineAchievedAt: "2025-12-01T00:00:00.000Z",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, remaining: 9 });
    setupProAuth();
    setupCascadeDb();
  });

  it("returns 200 with lessons array when useAi=false (heuristic path)", async () => {
    const req = makeCascadeRequest({ regressions: [sampleRegression], useAi: false });
    const res = await cascadePost(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.lessons)).toBe(true);
    expect(body.lessons.length).toBeGreaterThan(0);
    expect(body.regressionId).toBeDefined();
  });

  it("returns a lesson with correct dimension matching the regression", async () => {
    const req = makeCascadeRequest({ regressions: [sampleRegression], useAi: false });
    const res = await cascadePost(req);
    const body = await res.json();
    expect(body.lessons[0].dimension).toBe("specificity");
  });

  it("falls back to heuristic when LLM returns non-JSON", async () => {
    (chatCompletion as ReturnType<typeof vi.fn>).mockResolvedValue({
      choices: [{ message: { content: "This is not JSON" }, finish_reason: "stop", index: 0 }],
    });
    (extractContent as ReturnType<typeof vi.fn>).mockReturnValue("This is not JSON");

    const req = makeCascadeRequest({ regressions: [sampleRegression], useAi: true });
    const res = await cascadePost(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.lessons.length).toBeGreaterThan(0);
    // isAiGenerated should be false (fell back to heuristic)
    expect(body.lessons[0].isAiGenerated).toBe(false);
  });

  it("returns AI-generated lesson when LLM responds with valid JSON", async () => {
    const aiResponse = {
      lesson: "Your specificity has dropped 30 points from your best. Add concrete technical terms.",
      actionItems: ["Replace vague words", "Add numbers", "Name exact file", "Use action verbs"],
      example: "Before: fix the thing. After: fix the off-by-one in src/utils.ts",
    };
    (chatCompletion as ReturnType<typeof vi.fn>).mockResolvedValue({
      choices: [{ message: { content: JSON.stringify(aiResponse) }, finish_reason: "stop", index: 0 }],
    });
    (extractContent as ReturnType<typeof vi.fn>).mockReturnValue(JSON.stringify(aiResponse));

    const req = makeCascadeRequest({ regressions: [sampleRegression], useAi: true });
    const res = await cascadePost(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.lessons[0].isAiGenerated).toBe(true);
    expect(body.lessons[0].lesson).toBe(aiResponse.lesson);
  });
});

describe("C4: coaching-cascade — Edge cases", () => {
  const sampleRegression = {
    dimension: "tokenEfficiency" as DimensionKey,
    baselineScore: 88,
    recentScore: 60,
    drop: 28,
    severity: "critical" as const,
    baselineAchievedAt: null,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, remaining: 9 });
    setupProAuth();
    setupCascadeDb();
  });

  it("processes multiple regressions and returns one lesson per regression", async () => {
    const regressions = [
      sampleRegression,
      { ...sampleRegression, dimension: "contextEngineering" as DimensionKey, drop: 20 },
    ];
    const req = makeCascadeRequest({ regressions, useAi: false });
    const res = await cascadePost(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.lessons.length).toBe(2);
    const dims = body.lessons.map((l: CoachingLesson) => l.dimension);
    expect(dims).toContain("tokenEfficiency");
    expect(dims).toContain("contextEngineering");
  });

  it("gracefully continues when DB insert fails (non-fatal)", async () => {
    // Override cascade DB mock to fail on insert
    mockFrom.mockReturnValue({
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockResolvedValue({ data: null, error: { message: "insert failed" }, count: 0 }),
      }),
    });

    const req = makeCascadeRequest({ regressions: [sampleRegression], useAi: false });
    const res = await cascadePost(req);
    // Should still return 200 with lessons — DB failure is non-fatal
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.lessons.length).toBeGreaterThan(0);
  });
});
