/**
 * Tests for the A/B Testing Framework
 *
 * Coverage:
 *  Section A — ab-test-engine pure functions (56 cases)
 *    A1. mean()                                        (4)
 *    A2. sampleStdDev()                                (5)
 *    A3. welchTStat()                                  (6)
 *    A4. tTestPValue()                                 (5)
 *    A5. cohensD()                                     (6)
 *    A6. classifyEffectSize()                          (5)
 *    A7. confidenceInterval()                          (5)
 *    A8. computeVariantStats()                         (5)
 *    A9. compareVariants() — core                      (9)
 *    A10. batchCompareVariants()                       (6)
 *
 *  Section B — validateABTestInput() / validateBatchABTestInput() (14 cases)
 *    B1. Token validation                              (3)
 *    B2. Variants array validation                     (5)
 *    B3. Observation validation                        (4)
 *    B4. Batch-specific validation                     (2)
 *
 *  Section C — POST /api/analytics/ab-test-framework route (18 cases)
 *    C1. Auth / tier gates                             (4)
 *    C2. Input validation                              (4)
 *    C3. Happy paths                                   (7)
 *    C4. Edge cases                                    (3)
 *
 *  Section D — POST /api/analytics/ab-test/batch route (12 cases)
 *    D1. Auth / tier gates                             (3)
 *    D2. Input validation                              (3)
 *    D3. Happy paths                                   (4)
 *    D4. Edge cases                                    (2)
 *
 * Total: 100 test cases
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Pure-function imports (no mocking required)
// ---------------------------------------------------------------------------

import {
  mean,
  sampleStdDev,
  welchTStat,
  tTestPValue,
  cohensD,
  classifyEffectSize,
  confidenceInterval,
  computeVariantStats,
  compareVariants,
  batchCompareVariants,
  validateABTestInput,
  validateBatchABTestInput,
  ALPHA,
  MIN_SAMPLE_SIZE,
  DIMENSION_KEYS,
  type VariantInput,
  type VariantObservation,
  type DimensionKey,
} from "@/lib/analytics/ab-test-engine";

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

const mockGetUser = vi.fn().mockResolvedValue({
  data: { user: { id: "user-abc" } },
  error: null,
});

const mockSelect = vi.fn();
const mockFrom = vi.fn();
const mockInsert = vi.fn();

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    auth: { getUser: mockGetUser },
    from: mockFrom,
  })),
}));

// Lazy imports after mocks
import { POST as postABTest } from "../analytics/ab-test-framework/route";
import { POST as postBatch } from "../analytics/ab-test/batch/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeDims(
  overrides: Partial<Record<DimensionKey, number>> = {}
): Record<DimensionKey, number> {
  return {
    specificity: 70,
    contextEngineering: 65,
    taskDecomposition: 60,
    iterationQuality: 55,
    tokenEfficiency: 72,
    outputSpecification: 68,
    ...overrides,
  };
}

function makeObs(
  overallScore: number,
  dims?: Partial<Record<DimensionKey, number>>
): VariantObservation {
  return {
    overallScore,
    dimensions: dims ? makeDims(dims) : makeDims(),
  };
}

/** n observations with identical overall score */
function makeObsArray(n: number, score: number): VariantObservation[] {
  return Array.from({ length: n }, () => makeObs(score));
}

/** n observations with scores drawn from a simple incrementing pattern */
function makeObsRange(
  n: number,
  start: number,
  step = 1
): VariantObservation[] {
  return Array.from({ length: n }, (_, i) => makeObs(start + i * step));
}

function makeVariant(
  label: string,
  observations: VariantObservation[]
): VariantInput {
  return {
    label,
    prompt: `Prompt for variant ${label}`,
    observations,
  };
}

function makeRequest(
  url: string,
  body: Record<string, unknown>
): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "127.0.0.1",
    },
    body: JSON.stringify(body),
  });
}

function makeABBody(
  overrides: Partial<{
    token: unknown;
    experimentId: unknown;
    hypothesis: unknown;
    variants: unknown;
  }> = {}
): Record<string, unknown> {
  return {
    token: "tok-valid",
    experimentId: "exp-001",
    variants: [
      makeVariant("A", makeObsRange(8, 60, 2)),
      makeVariant("B", makeObsRange(8, 70, 2)),
    ],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Supabase mock helpers
// ---------------------------------------------------------------------------

function setupSupabaseMocks(opts: {
  tier?: string;
  insertError?: boolean;
} = {}) {
  const { tier = "pro", insertError = false } = opts;

  mockGetUser.mockResolvedValue({
    data: { user: { id: "user-abc" } },
    error: null,
  });

  // Chain: .from(...).select(...).eq(...).single()
  const mockSingle = vi.fn().mockResolvedValue({
    data: { subscription_tier: tier },
    error: null,
  });
  const mockEq = vi.fn().mockReturnValue({ single: mockSingle });
  mockSelect.mockReturnValue({ eq: mockEq });

  // Chain for insert: .from(...).insert(...).select(...).single()
  const mockInsertSingle = vi.fn().mockResolvedValue({
    data: insertError ? null : { id: "run-uuid-001" },
    error: insertError ? { message: "insert failed" } : null,
  });
  const mockInsertSelect = vi.fn().mockReturnValue({ single: mockInsertSingle });
  mockInsert.mockReturnValue({ select: mockInsertSelect });

  mockFrom.mockImplementation((table: string) => {
    if (table === "users") return { select: mockSelect };
    if (table === "experiment_runs") return { insert: mockInsert };
    return { select: mockSelect };
  });
}

// ---------------------------------------------------------------------------
// Section A: Pure function tests
// ---------------------------------------------------------------------------

describe("A1. mean()", () => {
  it("computes mean of positive numbers", () => {
    expect(mean([10, 20, 30])).toBe(20);
  });

  it("returns 0 for empty array", () => {
    expect(mean([])).toBe(0);
  });

  it("handles single element", () => {
    expect(mean([42])).toBe(42);
  });

  it("handles decimals correctly", () => {
    expect(mean([1, 2, 3, 4])).toBeCloseTo(2.5, 5);
  });
});

describe("A2. sampleStdDev()", () => {
  it("returns 0 for single element", () => {
    expect(sampleStdDev([5])).toBe(0);
  });

  it("returns 0 for empty array", () => {
    expect(sampleStdDev([])).toBe(0);
  });

  it("computes std dev for identical values", () => {
    expect(sampleStdDev([5, 5, 5])).toBe(0);
  });

  it("computes correct std dev", () => {
    // [2, 4, 4, 4, 5, 5, 7, 9] sample sd = sqrt(33/7) ≈ 2.138
    expect(sampleStdDev([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2.138, 2);
  });

  it("is always non-negative", () => {
    expect(sampleStdDev([100, 1, 50])).toBeGreaterThan(0);
  });
});

describe("A3. welchTStat()", () => {
  it("returns null when n1 < 2", () => {
    expect(welchTStat(70, 5, 1, 80, 5, 10)).toBeNull();
  });

  it("returns null when n2 < 2", () => {
    expect(welchTStat(70, 5, 10, 80, 5, 1)).toBeNull();
  });

  it("returns 0 when means are equal", () => {
    expect(welchTStat(70, 5, 10, 70, 5, 10)).toBe(0);
  });

  it("returns 0 when SE is 0 (zero variance, equal means)", () => {
    // Both sd=0, mean equal → SE=0 → t=0
    expect(welchTStat(70, 0, 10, 70, 0, 10)).toBe(0);
  });

  it("returns positive t when mean2 > mean1", () => {
    const t = welchTStat(60, 5, 10, 80, 5, 10);
    expect(t).not.toBeNull();
    expect(t!).toBeGreaterThan(0);
  });

  it("returns negative t when mean2 < mean1", () => {
    const t = welchTStat(80, 5, 10, 60, 5, 10);
    expect(t).not.toBeNull();
    expect(t!).toBeLessThan(0);
  });
});

describe("A4. tTestPValue()", () => {
  it("returns 1 for t=0", () => {
    expect(tTestPValue(0, 20)).toBe(1);
  });

  it("returns 1 for invalid df", () => {
    expect(tTestPValue(3, 0)).toBe(1);
  });

  it("returns value in [0,1]", () => {
    const p = tTestPValue(2.5, 30);
    expect(p).toBeGreaterThanOrEqual(0);
    expect(p).toBeLessThanOrEqual(1);
  });

  it("large |t| gives small p-value", () => {
    // t=5, df=30 should be very significant
    expect(tTestPValue(5, 30)).toBeLessThan(0.01);
  });

  it("small |t| gives large p-value", () => {
    // t=0.5, df=30 should not be significant
    expect(tTestPValue(0.5, 30)).toBeGreaterThan(0.05);
  });
});

describe("A5. cohensD()", () => {
  it("returns null when n1 < 2", () => {
    expect(cohensD(70, 5, 1, 80, 5, 10)).toBeNull();
  });

  it("returns null when n2 < 2", () => {
    expect(cohensD(70, 5, 10, 80, 5, 1)).toBeNull();
  });

  it("returns 0 when means are equal and sd > 0", () => {
    expect(cohensD(70, 5, 10, 70, 5, 10)).toBe(0);
  });

  it("returns 0 when pooled sd is 0", () => {
    expect(cohensD(70, 0, 10, 70, 0, 10)).toBe(0);
  });

  it("computes positive d when mean2 > mean1", () => {
    const d = cohensD(60, 10, 10, 80, 10, 10);
    expect(d).not.toBeNull();
    expect(d!).toBeGreaterThan(0);
  });

  it("magnitude is proportional to difference", () => {
    const d1 = cohensD(60, 10, 10, 70, 10, 10);
    const d2 = cohensD(60, 10, 10, 80, 10, 10);
    expect(Math.abs(d2!)).toBeGreaterThan(Math.abs(d1!));
  });
});

describe("A6. classifyEffectSize()", () => {
  it("returns negligible for null d", () => {
    expect(classifyEffectSize(null)).toBe("negligible");
  });

  it("returns negligible for |d| < 0.2", () => {
    expect(classifyEffectSize(0.1)).toBe("negligible");
  });

  it("returns small for 0.2 <= |d| < 0.5", () => {
    expect(classifyEffectSize(0.35)).toBe("small");
  });

  it("returns medium for 0.5 <= |d| < 0.8", () => {
    expect(classifyEffectSize(0.65)).toBe("medium");
  });

  it("returns large for |d| >= 0.8", () => {
    expect(classifyEffectSize(1.2)).toBe("large");
  });
});

describe("A7. confidenceInterval()", () => {
  it("returns point interval when n1 < 2", () => {
    const ci = confidenceInterval(70, 5, 1, 80, 5, 10);
    expect(ci.lower).toBe(ci.upper);
    expect(ci.lower).toBe(10); // delta = 80-70
  });

  it("returns point interval when n2 < 2", () => {
    const ci = confidenceInterval(70, 5, 10, 80, 5, 1);
    expect(ci.lower).toBe(ci.upper);
  });

  it("CI lower < delta < CI upper for valid input", () => {
    const ci = confidenceInterval(60, 10, 20, 80, 10, 20);
    expect(ci.lower).toBeLessThan(20);
    expect(ci.upper).toBeGreaterThan(20);
  });

  it("CI is symmetric around delta", () => {
    const ci = confidenceInterval(70, 5, 10, 80, 5, 10);
    const delta = 10;
    const halfWidth = ci.upper - delta;
    expect(Math.abs(ci.lower - (delta - halfWidth))).toBeLessThan(0.01);
  });

  it("CI is narrower with larger samples", () => {
    const ci10 = confidenceInterval(70, 5, 10, 80, 5, 10);
    const ci100 = confidenceInterval(70, 5, 100, 80, 5, 100);
    const width10 = ci10.upper - ci10.lower;
    const width100 = ci100.upper - ci100.lower;
    expect(width100).toBeLessThan(width10);
  });
});

describe("A8. computeVariantStats()", () => {
  it("computes correct mean from observations", () => {
    const variant = makeVariant("A", [makeObs(60), makeObs(80)]);
    const stats = computeVariantStats(variant);
    expect(stats.meanScore).toBe(70);
  });

  it("handles single observation", () => {
    const variant = makeVariant("A", [makeObs(75)]);
    const stats = computeVariantStats(variant);
    expect(stats.n).toBe(1);
    expect(stats.meanScore).toBe(75);
    expect(stats.stdDev).toBe(0);
  });

  it("computes correct min/max", () => {
    const variant = makeVariant("A", makeObsRange(5, 50, 10));
    const stats = computeVariantStats(variant);
    expect(stats.minScore).toBe(50);
    expect(stats.maxScore).toBe(90);
  });

  it("includes all 6 dimension means", () => {
    const variant = makeVariant("A", makeObsArray(3, 70));
    const stats = computeVariantStats(variant);
    for (const dim of DIMENSION_KEYS) {
      expect(typeof stats.dimensionMeans[dim]).toBe("number");
    }
  });

  it("handles empty observations array", () => {
    const variant = makeVariant("A", []);
    const stats = computeVariantStats(variant);
    expect(stats.n).toBe(0);
    expect(stats.meanScore).toBe(0);
  });
});

describe("A9. compareVariants() — core", () => {
  it("winner is 'b' when B is significantly better", () => {
    // Large clear difference with enough samples
    const a = makeVariant("A", makeObsRange(10, 50, 1));  // 50-59
    const b = makeVariant("B", makeObsRange(10, 80, 1));  // 80-89
    const result = compareVariants(a, b);
    expect(result.scoreDelta).toBeGreaterThan(0);
    expect(result.isSignificant).toBe(true);
    expect(result.winner).toBe("b");
  });

  it("winner is 'a' when A is significantly better", () => {
    const a = makeVariant("A", makeObsRange(10, 80, 1));  // 80-89
    const b = makeVariant("B", makeObsRange(10, 50, 1));  // 50-59
    const result = compareVariants(a, b);
    expect(result.scoreDelta).toBeLessThan(0);
    expect(result.winner).toBe("a");
  });

  it("returns 'tie' when not significant", () => {
    // Nearly identical scores
    const obs = makeObsArray(3, 70);
    const a = makeVariant("A", obs);
    const b = makeVariant("B", obs);
    const result = compareVariants(a, b);
    expect(result.winner).toBe("tie");
    expect(result.isSignificant).toBe(false);
  });

  it("sets isPowered=false when samples are too small", () => {
    const a = makeVariant("A", [makeObs(60), makeObs(65)]);
    const b = makeVariant("B", [makeObs(75), makeObs(80)]);
    const result = compareVariants(a, b);
    expect(result.isPowered).toBe(false);
    expect(result.powerWarning).not.toBeNull();
  });

  it("sets isPowered=true with MIN_SAMPLE_SIZE observations", () => {
    const a = makeVariant("A", makeObsArray(MIN_SAMPLE_SIZE, 65));
    const b = makeVariant("B", makeObsArray(MIN_SAMPLE_SIZE, 75));
    const result = compareVariants(a, b);
    expect(result.isPowered).toBe(true);
  });

  it("includes dimensionDeltas for all 6 dimensions", () => {
    const a = makeVariant("A", makeObsArray(5, 65));
    const b = makeVariant("B", makeObsArray(5, 75));
    const result = compareVariants(a, b);
    expect(result.dimensionDeltas).toHaveLength(6);
    for (const dim of DIMENSION_KEYS) {
      const dd = result.dimensionDeltas.find((d) => d.dimension === dim);
      expect(dd).toBeDefined();
    }
  });

  it("recommendation string is non-empty", () => {
    const a = makeVariant("A", makeObsArray(5, 65));
    const b = makeVariant("B", makeObsArray(5, 75));
    const result = compareVariants(a, b);
    expect(result.recommendation.length).toBeGreaterThan(0);
  });

  it("tied scores produce zero delta", () => {
    const obs = makeObsArray(8, 70);
    const result = compareVariants(makeVariant("A", obs), makeVariant("B", obs));
    expect(result.scoreDelta).toBe(0);
  });

  it("pValue is null when one variant has < 2 observations", () => {
    const a = makeVariant("A", [makeObs(70)]);
    const b = makeVariant("B", makeObsArray(8, 80));
    const result = compareVariants(a, b);
    expect(result.pValue).toBeNull();
  });
});

describe("A10. batchCompareVariants()", () => {
  it("produces N*(N-1)/2 pairwise comparisons for N variants", () => {
    const variants = ["A", "B", "C"].map((l) =>
      makeVariant(l, makeObsArray(5, 60 + DIMENSION_KEYS.indexOf("specificity") * 5))
    );
    const result = batchCompareVariants({
      experimentId: "batch-01",
      variants,
    });
    expect(result.comparisonCount).toBe(3);
    expect(result.pairwiseResults).toHaveLength(3);
  });

  it("overallWinner is null when all pairs are ties", () => {
    const obs = makeObsArray(5, 70);
    const variants = ["A", "B", "C"].map((l) => makeVariant(l, obs));
    const result = batchCompareVariants({ experimentId: "e1", variants });
    expect(result.overallWinner).toBeNull();
  });

  it("returns variantCount correctly", () => {
    const variants = ["A", "B"].map((l) => makeVariant(l, makeObsArray(5, 70)));
    const result = batchCompareVariants({ experimentId: "e1", variants });
    expect(result.variantCount).toBe(2);
  });

  it("experimentId is propagated to result", () => {
    const variants = ["A", "B"].map((l) => makeVariant(l, makeObsArray(5, 70)));
    const result = batchCompareVariants({
      experimentId: "my-exp",
      variants,
    });
    expect(result.experimentId).toBe("my-exp");
  });

  it("clear winner is detected across multiple variants", () => {
    const variants = [
      makeVariant("A", makeObsRange(10, 50, 1)), // ~55
      makeVariant("B", makeObsRange(10, 60, 1)), // ~65
      makeVariant("C", makeObsRange(10, 80, 1)), // ~85 — clear winner
    ];
    const result = batchCompareVariants({ experimentId: "e2", variants });
    expect(result.overallWinner).toBe("C");
  });

  it("handles exactly 2 variants", () => {
    const variants = ["A", "B"].map((l) =>
      makeVariant(l, makeObsRange(8, l === "A" ? 60 : 80, 1))
    );
    const result = batchCompareVariants({ experimentId: "e3", variants });
    expect(result.comparisonCount).toBe(1);
    expect(result.pairwiseResults[0].labelA).toBe("A");
    expect(result.pairwiseResults[0].labelB).toBe("B");
  });
});

// ---------------------------------------------------------------------------
// Section B: Validation tests
// ---------------------------------------------------------------------------

describe("B1. validateABTestInput() — token", () => {
  it("rejects missing token", () => {
    const { valid, errors } = validateABTestInput({
      variants: [makeVariant("A", []), makeVariant("B", [])],
    });
    expect(valid).toBe(false);
    expect(errors.some((e) => e.includes("token"))).toBe(true);
  });

  it("rejects non-string token", () => {
    const { valid } = validateABTestInput({
      token: 123,
      variants: [makeVariant("A", []), makeVariant("B", [])],
    });
    expect(valid).toBe(false);
  });

  it("accepts valid token with valid variants", () => {
    const { valid } = validateABTestInput({
      token: "tok",
      variants: [makeVariant("A", []), makeVariant("B", [])],
    });
    expect(valid).toBe(true);
  });
});

describe("B2. validateABTestInput() — variants", () => {
  it("rejects missing variants", () => {
    const { valid, errors } = validateABTestInput({ token: "t" });
    expect(valid).toBe(false);
    expect(errors.some((e) => e.includes("variants"))).toBe(true);
  });

  it("rejects variants with fewer than 2 elements", () => {
    const { valid } = validateABTestInput({
      token: "t",
      variants: [makeVariant("A", [])],
    });
    expect(valid).toBe(false);
  });

  it("rejects variant with missing label", () => {
    const { valid, errors } = validateABTestInput({
      token: "t",
      variants: [{ prompt: "p", observations: [] }, makeVariant("B", [])],
    });
    expect(valid).toBe(false);
    expect(errors.some((e) => e.includes("label"))).toBe(true);
  });

  it("rejects variant with missing prompt", () => {
    const { valid, errors } = validateABTestInput({
      token: "t",
      variants: [{ label: "A", observations: [] }, makeVariant("B", [])],
    });
    expect(valid).toBe(false);
    expect(errors.some((e) => e.includes("prompt"))).toBe(true);
  });

  it("rejects variant with non-array observations", () => {
    const { valid, errors } = validateABTestInput({
      token: "t",
      variants: [
        { label: "A", prompt: "p", observations: "bad" },
        makeVariant("B", []),
      ],
    });
    expect(valid).toBe(false);
    expect(errors.some((e) => e.includes("observations"))).toBe(true);
  });
});

describe("B3. validateABTestInput() — observations", () => {
  it("rejects observation with non-number overallScore", () => {
    const { valid, errors } = validateABTestInput({
      token: "t",
      variants: [
        { label: "A", prompt: "p", observations: [{ overallScore: "bad" }] },
        makeVariant("B", []),
      ],
    });
    expect(valid).toBe(false);
    expect(errors.some((e) => e.includes("overallScore"))).toBe(true);
  });

  it("rejects overallScore > 100", () => {
    const { valid, errors } = validateABTestInput({
      token: "t",
      variants: [
        { label: "A", prompt: "p", observations: [{ overallScore: 101 }] },
        makeVariant("B", []),
      ],
    });
    expect(valid).toBe(false);
    expect(errors.some((e) => e.includes("100"))).toBe(true);
  });

  it("rejects overallScore < 0", () => {
    const { valid, errors } = validateABTestInput({
      token: "t",
      variants: [
        { label: "A", prompt: "p", observations: [{ overallScore: -1 }] },
        makeVariant("B", []),
      ],
    });
    expect(valid).toBe(false);
    expect(errors.some((e) => e.includes("0"))).toBe(true);
  });

  it("accepts valid observations", () => {
    const { valid } = validateABTestInput({
      token: "t",
      variants: [
        makeVariant("A", [makeObs(70)]),
        makeVariant("B", [makeObs(80)]),
      ],
    });
    expect(valid).toBe(true);
  });
});

describe("B4. validateBatchABTestInput()", () => {
  it("rejects missing experimentId", () => {
    const { valid, errors } = validateBatchABTestInput({
      token: "t",
      variants: [makeVariant("A", []), makeVariant("B", [])],
    });
    expect(valid).toBe(false);
    expect(errors.some((e) => e.includes("experimentId"))).toBe(true);
  });

  it("accepts valid batch input", () => {
    const { valid } = validateBatchABTestInput({
      token: "t",
      experimentId: "exp-1",
      variants: [makeVariant("A", [makeObs(70)]), makeVariant("B", [makeObs(80)])],
    });
    expect(valid).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Section C: POST /api/analytics/ab-test-framework route
// ---------------------------------------------------------------------------

describe("C1. Auth / tier gates", () => {
  beforeEach(() => {
    setupSupabaseMocks();
  });

  it("returns 401 for invalid token", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: null },
      error: { message: "Invalid token" },
    });
    const req = makeRequest(
      "http://localhost/api/analytics/ab-test-framework",
      makeABBody()
    );
    const res = await postABTest(req);
    expect(res.status).toBe(401);
  });

  it("returns 403 when tier lacks analytics access", async () => {
    vi.mocked(hasAccess).mockReturnValueOnce(false);
    const req = makeRequest(
      "http://localhost/api/analytics/ab-test-framework",
      makeABBody()
    );
    const res = await postABTest(req);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe("upgrade_required");
  });

  it("returns 429 when rate-limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValueOnce({
      success: false,
      remaining: 0,
    });
    const req = makeRequest(
      "http://localhost/api/analytics/ab-test-framework",
      makeABBody()
    );
    const res = await postABTest(req);
    expect(res.status).toBe(429);
  });

  it("returns 400 when user not found in db", async () => {
    mockFrom.mockImplementationOnce(() => ({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: null, error: { message: "not found" } }),
        }),
      }),
    }));
    const req = makeRequest(
      "http://localhost/api/analytics/ab-test-framework",
      makeABBody()
    );
    const res = await postABTest(req);
    expect(res.status).toBe(400);
  });
});

describe("C2. Input validation", () => {
  beforeEach(() => {
    setupSupabaseMocks();
  });

  it("returns 400 for invalid JSON", async () => {
    const req = new NextRequest(
      "http://localhost/api/analytics/ab-test-framework",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "not-json",
      }
    );
    const res = await postABTest(req);
    expect(res.status).toBe(400);
  });

  it("returns 400 for missing token", async () => {
    const req = makeRequest(
      "http://localhost/api/analytics/ab-test-framework",
      { variants: [makeVariant("A", [makeObs(70)]), makeVariant("B", [makeObs(80)])] }
    );
    const res = await postABTest(req);
    expect(res.status).toBe(400);
  });

  it("returns 400 for more than 2 variants", async () => {
    const req = makeRequest(
      "http://localhost/api/analytics/ab-test-framework",
      makeABBody({
        variants: [
          makeVariant("A", [makeObs(70)]),
          makeVariant("B", [makeObs(75)]),
          makeVariant("C", [makeObs(80)]),
        ],
      })
    );
    const res = await postABTest(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.details[0]).toContain("exactly 2");
  });

  it("returns 400 for fewer than 2 variants", async () => {
    const req = makeRequest(
      "http://localhost/api/analytics/ab-test-framework",
      makeABBody({ variants: [makeVariant("A", [makeObs(70)])] })
    );
    const res = await postABTest(req);
    expect(res.status).toBe(400);
  });
});

describe("C3. Happy paths", () => {
  beforeEach(() => {
    setupSupabaseMocks();
  });

  it("returns 200 with valid two-variant input", async () => {
    const req = makeRequest(
      "http://localhost/api/analytics/ab-test-framework",
      makeABBody()
    );
    const res = await postABTest(req);
    expect(res.status).toBe(200);
  });

  it("response contains scoreDelta, pValue, isSignificant", async () => {
    const req = makeRequest(
      "http://localhost/api/analytics/ab-test-framework",
      makeABBody()
    );
    const res = await postABTest(req);
    const body = await res.json();
    expect(typeof body.scoreDelta).toBe("number");
    expect(body.pValue === null || typeof body.pValue === "number").toBe(true);
    expect(typeof body.isSignificant).toBe("boolean");
  });

  it("response contains confidenceInterval with lower/upper", async () => {
    const req = makeRequest(
      "http://localhost/api/analytics/ab-test-framework",
      makeABBody()
    );
    const res = await postABTest(req);
    const body = await res.json();
    expect(body.confidenceInterval).toBeDefined();
    expect(typeof body.confidenceInterval.lower).toBe("number");
    expect(typeof body.confidenceInterval.upper).toBe("number");
  });

  it("response contains dimensionDeltas array", async () => {
    const req = makeRequest(
      "http://localhost/api/analytics/ab-test-framework",
      makeABBody()
    );
    const res = await postABTest(req);
    const body = await res.json();
    expect(Array.isArray(body.dimensionDeltas)).toBe(true);
    expect(body.dimensionDeltas).toHaveLength(6);
  });

  it("response contains recommendation string", async () => {
    const req = makeRequest(
      "http://localhost/api/analytics/ab-test-framework",
      makeABBody()
    );
    const res = await postABTest(req);
    const body = await res.json();
    expect(typeof body.recommendation).toBe("string");
    expect(body.recommendation.length).toBeGreaterThan(0);
  });

  it("experimentId is echoed back in response", async () => {
    const req = makeRequest(
      "http://localhost/api/analytics/ab-test-framework",
      makeABBody({ experimentId: "my-exp-123" })
    );
    const res = await postABTest(req);
    const body = await res.json();
    expect(body.experimentId).toBe("my-exp-123");
  });

  it("storedRunId is returned when persist succeeds", async () => {
    const req = makeRequest(
      "http://localhost/api/analytics/ab-test-framework",
      makeABBody()
    );
    const res = await postABTest(req);
    const body = await res.json();
    expect(body.storedRunId).toBe("run-uuid-001");
    const payload = mockInsert.mock.calls.at(-1)?.[0];
    expect(payload).toBeDefined();
    expect(payload.variants_meta).toEqual([
      { label: "A", n: 8 },
      { label: "B", n: 8 },
    ]);
    expect(
      payload.variants_meta.every(
        (variant: Record<string, unknown>) => !("prompt" in variant)
      )
    ).toBe(true);
  });
});

describe("C4. Edge cases", () => {
  beforeEach(() => {
    setupSupabaseMocks();
  });

  it("still returns 200 when insert fails (non-fatal)", async () => {
    setupSupabaseMocks({ insertError: true });
    const req = makeRequest(
      "http://localhost/api/analytics/ab-test-framework",
      makeABBody()
    );
    const res = await postABTest(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.storedRunId).toBeNull();
  });

  it("handles underpowered sample sizes gracefully", async () => {
    const req = makeRequest(
      "http://localhost/api/analytics/ab-test-framework",
      makeABBody({
        variants: [
          makeVariant("A", [makeObs(60)]),
          makeVariant("B", [makeObs(80)]),
        ],
      })
    );
    const res = await postABTest(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.isPowered).toBe(false);
    expect(body.powerWarning).not.toBeNull();
  });

  it("handles tied scores without error", async () => {
    const obs = makeObsArray(8, 70);
    const req = makeRequest(
      "http://localhost/api/analytics/ab-test-framework",
      makeABBody({
        variants: [makeVariant("A", obs), makeVariant("B", obs)],
      })
    );
    const res = await postABTest(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.scoreDelta).toBe(0);
    expect(body.winner).toBe("tie");
  });
});

// ---------------------------------------------------------------------------
// Section D: POST /api/analytics/ab-test/batch route
// ---------------------------------------------------------------------------

describe("D1. Auth / tier gates (batch)", () => {
  beforeEach(() => {
    setupSupabaseMocks();
  });

  it("returns 401 for invalid token", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: null },
      error: { message: "Invalid" },
    });
    const req = makeRequest("http://localhost/api/analytics/ab-test/batch", {
      token: "bad",
      experimentId: "e1",
      variants: [makeVariant("A", [makeObs(70)]), makeVariant("B", [makeObs(80)])],
    });
    const res = await postBatch(req);
    expect(res.status).toBe(401);
  });

  it("returns 403 when tier lacks analytics access", async () => {
    vi.mocked(hasAccess).mockReturnValueOnce(false);
    const req = makeRequest("http://localhost/api/analytics/ab-test/batch", {
      token: "tok",
      experimentId: "e1",
      variants: [makeVariant("A", [makeObs(70)]), makeVariant("B", [makeObs(80)])],
    });
    const res = await postBatch(req);
    expect(res.status).toBe(403);
  });

  it("returns 429 when rate-limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValueOnce({ success: false, remaining: 0 });
    const req = makeRequest("http://localhost/api/analytics/ab-test/batch", {
      token: "tok",
      experimentId: "e1",
      variants: [makeVariant("A", [makeObs(70)]), makeVariant("B", [makeObs(80)])],
    });
    const res = await postBatch(req);
    expect(res.status).toBe(429);
  });
});

describe("D2. Input validation (batch)", () => {
  beforeEach(() => {
    setupSupabaseMocks();
  });

  it("returns 400 for missing experimentId", async () => {
    const req = makeRequest("http://localhost/api/analytics/ab-test/batch", {
      token: "tok",
      variants: [makeVariant("A", [makeObs(70)]), makeVariant("B", [makeObs(80)])],
    });
    const res = await postBatch(req);
    expect(res.status).toBe(400);
  });

  it("returns 400 when more than MAX_VARIANTS variants provided", async () => {
    const variants = Array.from({ length: 11 }, (_, i) =>
      makeVariant(String(i), [makeObs(70)])
    );
    const req = makeRequest("http://localhost/api/analytics/ab-test/batch", {
      token: "tok",
      experimentId: "e1",
      variants,
    });
    const res = await postBatch(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.details[0]).toContain("Maximum");
  });

  it("returns 400 for invalid JSON", async () => {
    const req = new NextRequest("http://localhost/api/analytics/ab-test/batch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{bad}",
    });
    const res = await postBatch(req);
    expect(res.status).toBe(400);
  });
});

describe("D3. Happy paths (batch)", () => {
  beforeEach(() => {
    setupSupabaseMocks();
  });

  it("returns 200 for 3-variant batch", async () => {
    const req = makeRequest("http://localhost/api/analytics/ab-test/batch", {
      token: "tok",
      experimentId: "batch-exp",
      variants: [
        makeVariant("A", makeObsRange(6, 50, 2)),
        makeVariant("B", makeObsRange(6, 65, 2)),
        makeVariant("C", makeObsRange(6, 80, 2)),
      ],
    });
    const res = await postBatch(req);
    expect(res.status).toBe(200);
  });

  it("response has pairwiseResults array", async () => {
    const req = makeRequest("http://localhost/api/analytics/ab-test/batch", {
      token: "tok",
      experimentId: "batch-exp",
      variants: [
        makeVariant("A", makeObsRange(6, 50, 2)),
        makeVariant("B", makeObsRange(6, 80, 2)),
      ],
    });
    const res = await postBatch(req);
    const body = await res.json();
    expect(Array.isArray(body.pairwiseResults)).toBe(true);
    expect(body.pairwiseResults).toHaveLength(1);
  });

  it("response contains comparisonCount and variantCount", async () => {
    const req = makeRequest("http://localhost/api/analytics/ab-test/batch", {
      token: "tok",
      experimentId: "batch-exp",
      variants: ["A", "B", "C"].map((l) => makeVariant(l, makeObsArray(5, 70))),
    });
    const res = await postBatch(req);
    const body = await res.json();
    expect(body.variantCount).toBe(3);
    expect(body.comparisonCount).toBe(3);
  });

  it("storedRunId is included in response", async () => {
    const req = makeRequest("http://localhost/api/analytics/ab-test/batch", {
      token: "tok",
      experimentId: "batch-exp",
      variants: [makeVariant("A", [makeObs(70)]), makeVariant("B", [makeObs(80)])],
    });
    const res = await postBatch(req);
    const body = await res.json();
    expect(body.storedRunId).toBe("run-uuid-001");
    const payload = mockInsert.mock.calls.at(-1)?.[0];
    expect(payload).toBeDefined();
    expect(payload.variants_meta).toEqual([
      { label: "A", n: 1 },
      { label: "B", n: 1 },
    ]);
    expect(
      payload.variants_meta.every(
        (variant: Record<string, unknown>) => !("prompt" in variant)
      )
    ).toBe(true);
  });
});

describe("D4. Edge cases (batch)", () => {
  beforeEach(() => {
    setupSupabaseMocks();
  });

  it("still returns 200 when insert fails", async () => {
    setupSupabaseMocks({ insertError: true });
    const req = makeRequest("http://localhost/api/analytics/ab-test/batch", {
      token: "tok",
      experimentId: "batch-exp",
      variants: [makeVariant("A", [makeObs(70)]), makeVariant("B", [makeObs(80)])],
    });
    const res = await postBatch(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.storedRunId).toBeNull();
  });

  it("handles dimension-level significance flags in pairwise results", async () => {
    const req = makeRequest("http://localhost/api/analytics/ab-test/batch", {
      token: "tok",
      experimentId: "batch-exp",
      variants: [
        makeVariant("A", makeObsRange(10, 50, 2)),
        makeVariant("B", makeObsRange(10, 80, 2)),
      ],
    });
    const res = await postBatch(req);
    const body = await res.json();
    const pair = body.pairwiseResults[0];
    expect(Array.isArray(pair.result.dimensionDeltas)).toBe(true);
    expect(pair.result.dimensionDeltas).toHaveLength(6);
  });
});
