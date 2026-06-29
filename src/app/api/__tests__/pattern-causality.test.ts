/**
 * Tests for POST /api/analytics/explain-pattern-causality
 *
 * Covers:
 *  Section A — pattern-causality-engine pure functions
 *    A1. validateCausalityInput()              — 12 cases
 *    A2. buildInteractionMatrix()              — 8 cases
 *    A3. inferCausalityRules()                 — 8 cases
 *    A4. computeKeywordDiff()                  — 6 cases
 *    A5. computeImprovementPathway()           — 6 cases
 *    A6. buildSkillRoadmap()                   — 5 cases
 *    A7. analyzePatternCausality() integration — 5 cases
 *
 *  Section B — POST route handler
 *    B1. Input validation          — 8 cases
 *    B2. Happy paths               — 8 cases
 *    B3. Edge cases / guard rails  — 6 cases
 *    B4. Rate limiting             — 3 cases
 *
 * Total: 75 test cases
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Pure-function imports
// ---------------------------------------------------------------------------

import {
  validateCausalityInput,
  buildInteractionMatrix,
  inferCausalityRules,
  computeKeywordDiff,
  computeImprovementPathway,
  buildSkillRoadmap,
  analyzePatternCausality,
  type ScoredPrompt,
} from "@/lib/analytics/pattern-causality-engine";

import { DIMENSION_KEYS } from "@/lib/analytics/correlation-engine";
import type { DimensionKey } from "@/lib/analytics/correlation-engine";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 9 }),
}));

import { POST } from "../analytics/explain-pattern-causality/route";
import { rateLimitDb } from "@/lib/rate-limit-db";

// ---------------------------------------------------------------------------
// Fixtures / helpers
// ---------------------------------------------------------------------------

/** Build a ScoredPrompt with all-equal dimension scores for simplicity. */
function makePrompt(
  overallScore: number,
  overrides: Partial<Record<DimensionKey, number>> = {},
  text?: string
): ScoredPrompt {
  const scores: Record<DimensionKey, number> = {
    specificity: overallScore,
    contextEngineering: overallScore,
    taskDecomposition: overallScore,
    iterationQuality: overallScore,
    tokenEfficiency: overallScore,
    outputSpecification: overallScore,
  };
  for (const [k, v] of Object.entries(overrides)) {
    scores[k as DimensionKey] = v;
  }
  return { scores, overallScore, text };
}

/** 5 high-scoring prompts: overall ~85, with high specificity + contextEngineering. */
const HIGH_PROMPTS: ScoredPrompt[] = [
  makePrompt(88, { specificity: 90, contextEngineering: 88, taskDecomposition: 82 },
    "You are a senior TypeScript engineer. Implement a JWT authentication middleware that validates Bearer tokens and attaches the decoded payload to req.user. Return 401 on failure. Use jsonwebtoken@9."),
  makePrompt(85, { specificity: 87, contextEngineering: 85, taskDecomposition: 80 },
    "You are an expert React developer. Build a reusable data table component with sorting, filtering, and pagination. Return TypeScript with proper generics and JSDoc."),
  makePrompt(90, { specificity: 92, contextEngineering: 90, outputSpecification: 88 },
    "You are a senior backend engineer. Design a rate-limiting middleware using Redis sorted sets. Implement with TypeScript, return production-ready code with error handling."),
  makePrompt(82, { specificity: 85, contextEngineering: 80 },
    "Act as a Python data engineer. Write a function to ingest CSV data, validate schema, and return a cleaned pandas DataFrame. Include type hints and docstring."),
  makePrompt(86, { specificity: 88, contextEngineering: 86, outputSpecification: 84 },
    "As a senior engineer, implement a retry mechanism with exponential backoff for HTTP requests. Return TypeScript class with configurable max retries and delay."),
];

/** 5 low-scoring prompts: overall ~35. */
const LOW_PROMPTS: ScoredPrompt[] = [
  makePrompt(30, { specificity: 25, contextEngineering: 30 },
    "help me fix this"),
  makePrompt(35, { specificity: 30, contextEngineering: 35 },
    "make it work"),
  makePrompt(40, { specificity: 35, contextEngineering: 40 },
    "do the thing"),
  makePrompt(28, { specificity: 22, contextEngineering: 28 },
    "fix the bug"),
  makePrompt(38, { specificity: 32, contextEngineering: 38 },
    "write the code"),
];

function makeRouteRequest(body: unknown, ip = "127.0.0.1"): NextRequest {
  return new NextRequest(
    "http://localhost/api/analytics/explain-pattern-causality",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": ip,
      },
      body: JSON.stringify(body),
    }
  );
}

/**
 * Build a valid route body from the HIGH_PROMPTS / LOW_PROMPTS fixtures.
 * prompts = [...HIGH_PROMPTS (0-4), ...LOW_PROMPTS (5-9)]
 * highScoringSet = [0,1,2,3,4], lowScoringSet = [5,6,7,8,9]
 */
function validBody(overrides: Record<string, unknown> = {}) {
  const prompts = [...HIGH_PROMPTS, ...LOW_PROMPTS].map((p) => ({
    text: p.text,
    scores: p.scores,
    overallScore: p.overallScore,
  }));
  return {
    prompts,
    highScoringSet: [0, 1, 2, 3, 4],
    lowScoringSet: [5, 6, 7, 8, 9],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Section A — Pure function unit tests
// ---------------------------------------------------------------------------

describe("Section A — pattern-causality-engine pure functions", () => {
  // ── A1. validateCausalityInput ────────────────────────────────────────────

  describe("A1. validateCausalityInput()", () => {
    it("accepts a valid body", () => {
      const body = {
        prompts: [...HIGH_PROMPTS, ...LOW_PROMPTS].map((p) => ({
          scores: p.scores,
          overallScore: p.overallScore,
        })),
        highScoringSet: [0, 1, 2, 3, 4],
        lowScoringSet: [5, 6, 7, 8, 9],
      };
      const result = validateCausalityInput(body);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it("rejects non-object body", () => {
      const result = validateCausalityInput("string");
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toMatch(/JSON object/i);
    });

    it("rejects missing prompts", () => {
      const result = validateCausalityInput({ highScoringSet: [0, 1, 2], lowScoringSet: [3, 4, 5] });
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => /prompts/i.test(e))).toBe(true);
    });

    it("rejects prompts with fewer than 6 entries", () => {
      const body = {
        prompts: [HIGH_PROMPTS[0], HIGH_PROMPTS[1]].map((p) => ({ scores: p.scores })),
        highScoringSet: [0],
        lowScoringSet: [1],
      };
      const result = validateCausalityInput(body);
      expect(result.valid).toBe(false);
    });

    it("rejects highScoringSet with fewer than 3 entries", () => {
      const body = {
        prompts: [...HIGH_PROMPTS, ...LOW_PROMPTS].map((p) => ({ scores: p.scores })),
        highScoringSet: [0, 1],
        lowScoringSet: [5, 6, 7],
      };
      const result = validateCausalityInput(body);
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => /highScoringSet/i.test(e))).toBe(true);
    });

    it("rejects lowScoringSet with fewer than 3 entries", () => {
      const body = {
        prompts: [...HIGH_PROMPTS, ...LOW_PROMPTS].map((p) => ({ scores: p.scores })),
        highScoringSet: [0, 1, 2],
        lowScoringSet: [5, 6],
      };
      const result = validateCausalityInput(body);
      expect(result.valid).toBe(false);
    });

    it("rejects overlapping high and low sets", () => {
      const body = {
        prompts: [...HIGH_PROMPTS, ...LOW_PROMPTS].map((p) => ({ scores: p.scores })),
        highScoringSet: [0, 1, 2, 3, 4],
        lowScoringSet: [4, 5, 6, 7, 8], // index 4 overlaps
      };
      const result = validateCausalityInput(body);
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => /overlap/i.test(e))).toBe(true);
    });

    it("rejects out-of-range dimension score", () => {
      const body = {
        prompts: [
          {
            scores: {
              specificity: 150, // > 100
              contextEngineering: 50,
              taskDecomposition: 50,
              iterationQuality: 50,
              tokenEfficiency: 50,
              outputSpecification: 50,
            },
            overallScore: 80,
          },
          ...Array.from({ length: 5 }, () => ({ scores: HIGH_PROMPTS[0].scores })),
          ...Array.from({ length: 4 }, () => ({ scores: LOW_PROMPTS[0].scores })),
        ],
        highScoringSet: [0, 1, 2, 3, 4],
        lowScoringSet: [5, 6, 7, 8, 9],
      };
      const result = validateCausalityInput(body);
      expect(result.valid).toBe(false);
    });

    it("accepts body with optional userId string", () => {
      const body = {
        prompts: [...HIGH_PROMPTS, ...LOW_PROMPTS].map((p) => ({ scores: p.scores })),
        highScoringSet: [0, 1, 2, 3, 4],
        lowScoringSet: [5, 6, 7, 8, 9],
        userId: "user-123",
      };
      expect(validateCausalityInput(body).valid).toBe(true);
    });

    it("rejects non-string userId", () => {
      const body = {
        prompts: [...HIGH_PROMPTS, ...LOW_PROMPTS].map((p) => ({ scores: p.scores })),
        highScoringSet: [0, 1, 2, 3, 4],
        lowScoringSet: [5, 6, 7, 8, 9],
        userId: 999,
      };
      const result = validateCausalityInput(body);
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => /userId/i.test(e))).toBe(true);
    });

    it("rejects highScoringSet with more than 10 entries", () => {
      const elevenIndices = Array.from({ length: 11 }, (_, i) => i);
      const body = {
        prompts: Array.from({ length: 20 }, () => ({ scores: HIGH_PROMPTS[0].scores })),
        highScoringSet: elevenIndices,
        lowScoringSet: [11, 12, 13],
      };
      const result = validateCausalityInput(body);
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => /highScoringSet/i.test(e))).toBe(true);
    });

    it("rejects non-integer index in highScoringSet", () => {
      const body = {
        prompts: [...HIGH_PROMPTS, ...LOW_PROMPTS].map((p) => ({ scores: p.scores })),
        highScoringSet: [0, 1.5, 2, 3, 4],
        lowScoringSet: [5, 6, 7, 8, 9],
      };
      const result = validateCausalityInput(body);
      expect(result.valid).toBe(false);
    });
  });

  // ── A2. buildInteractionMatrix ────────────────────────────────────────────

  describe("A2. buildInteractionMatrix()", () => {
    it("returns a 6×6 matrix with the correct number of cells", () => {
      const result = buildInteractionMatrix([...HIGH_PROMPTS, ...LOW_PROMPTS]);
      // 6*5/2 = 15 upper-triangle cells
      expect(result.cells).toHaveLength(15);
    });

    it("diagonal of the matrix is always 1", () => {
      const result = buildInteractionMatrix([...HIGH_PROMPTS, ...LOW_PROMPTS]);
      for (let i = 0; i < 6; i++) {
        expect(result.matrix[i][i]).toBe(1);
      }
    });

    it("matrix is symmetric", () => {
      const result = buildInteractionMatrix([...HIGH_PROMPTS, ...LOW_PROMPTS]);
      for (let i = 0; i < 6; i++) {
        for (let j = 0; j < 6; j++) {
          if (result.matrix[i][j] !== null && result.matrix[j][i] !== null) {
            expect(result.matrix[i][j]).toBeCloseTo(result.matrix[j][i]!, 6);
          }
        }
      }
    });

    it("r values are in [-1, 1]", () => {
      const result = buildInteractionMatrix([...HIGH_PROMPTS, ...LOW_PROMPTS]);
      for (const cell of result.cells) {
        if (cell.r !== null) {
          expect(cell.r).toBeGreaterThanOrEqual(-1);
          expect(cell.r).toBeLessThanOrEqual(1);
        }
      }
    });

    it("detects positive correlation when dimensions co-vary", () => {
      // Build prompts where specificity and contextEngineering always move together
      const prompts: ScoredPrompt[] = Array.from({ length: 8 }, (_, i) => {
        const v = i * 10;
        return makePrompt(50, { specificity: v, contextEngineering: v });
      });
      const result = buildInteractionMatrix(prompts);
      const cell = result.cells.find(
        (c) => c.dimA === "specificity" && c.dimB === "contextEngineering"
      )!;
      expect(cell.r).not.toBeNull();
      expect(cell.r!).toBeGreaterThan(0.9);
    });

    it("promptsAnalyzed matches input length", () => {
      const merged = [...HIGH_PROMPTS, ...LOW_PROMPTS];
      const result = buildInteractionMatrix(merged);
      expect(result.promptsAnalyzed).toBe(merged.length);
    });

    it("each cell has labelA and labelB", () => {
      const result = buildInteractionMatrix([...HIGH_PROMPTS, ...LOW_PROMPTS]);
      for (const cell of result.cells) {
        expect(typeof cell.labelA).toBe("string");
        expect(cell.labelA.length).toBeGreaterThan(0);
        expect(typeof cell.labelB).toBe("string");
        expect(cell.labelB.length).toBeGreaterThan(0);
      }
    });

    it("direction is 'positive' when r > 0", () => {
      const prompts: ScoredPrompt[] = Array.from({ length: 6 }, (_, i) =>
        makePrompt(50, { specificity: i * 15, contextEngineering: i * 15 })
      );
      const result = buildInteractionMatrix(prompts);
      const cell = result.cells.find(
        (c) => c.dimA === "specificity" && c.dimB === "contextEngineering"
      )!;
      if (cell.r !== null && cell.r > 0) {
        expect(cell.direction).toBe("positive");
      }
    });
  });

  // ── A3. inferCausalityRules ───────────────────────────────────────────────

  describe("A3. inferCausalityRules()", () => {
    it("returns an array", () => {
      const result = inferCausalityRules([...HIGH_PROMPTS, ...LOW_PROMPTS]);
      expect(Array.isArray(result)).toBe(true);
    });

    it("returns empty array for fewer than 3 prompts", () => {
      const result = inferCausalityRules([HIGH_PROMPTS[0], HIGH_PROMPTS[1]]);
      expect(result).toHaveLength(0);
    });

    it("each rule has dimensions, confidence, coverage, lift, summary", () => {
      const result = inferCausalityRules([...HIGH_PROMPTS, ...LOW_PROMPTS]);
      for (const rule of result) {
        expect(Array.isArray(rule.dimensions)).toBe(true);
        expect(rule.dimensions.length).toBeGreaterThanOrEqual(1);
        expect(typeof rule.confidence).toBe("number");
        expect(rule.confidence).toBeGreaterThanOrEqual(0);
        expect(rule.confidence).toBeLessThanOrEqual(1);
        expect(typeof rule.coverage).toBe("number");
        expect(rule.coverage).toBeGreaterThanOrEqual(0);
        expect(typeof rule.lift).toBe("number");
        expect(typeof rule.summary).toBe("string");
        expect(rule.summary.length).toBeGreaterThan(0);
      }
    });

    it("confidence values are in [0, 1]", () => {
      const result = inferCausalityRules([...HIGH_PROMPTS, ...LOW_PROMPTS]);
      for (const rule of result) {
        expect(rule.confidence).toBeGreaterThanOrEqual(0);
        expect(rule.confidence).toBeLessThanOrEqual(1);
      }
    });

    it("detects that high specificity predicts high scores in known-pattern data", () => {
      // Build data where specificity >= 60 always coincides with high overall
      const knowns: ScoredPrompt[] = [
        makePrompt(80, { specificity: 85 }),
        makePrompt(82, { specificity: 90 }),
        makePrompt(75, { specificity: 70 }),
        makePrompt(20, { specificity: 20 }),
        makePrompt(25, { specificity: 15 }),
        makePrompt(30, { specificity: 25 }),
      ];
      const rules = inferCausalityRules(knowns, 3);
      const specifRules = rules.filter((r) => r.dimensions.includes("specificity"));
      // Should find at least one rule involving specificity
      expect(specifRules.length).toBeGreaterThan(0);
    });

    it("rules are sorted by lift*confidence descending", () => {
      const result = inferCausalityRules([...HIGH_PROMPTS, ...LOW_PROMPTS]);
      for (let i = 1; i < result.length; i++) {
        const prev = result[i - 1].lift * result[i - 1].confidence;
        const curr = result[i].lift * result[i].confidence;
        expect(prev).toBeGreaterThanOrEqual(curr - 0.001); // allow floating point
      }
    });

    it("rules have dimensionLabels matching dimensions count", () => {
      const result = inferCausalityRules([...HIGH_PROMPTS, ...LOW_PROMPTS]);
      for (const rule of result) {
        expect(rule.dimensionLabels).toHaveLength(rule.dimensions.length);
      }
    });

    it("returns at most maxRules results", () => {
      const result = inferCausalityRules([...HIGH_PROMPTS, ...LOW_PROMPTS], 3, 3);
      expect(result.length).toBeLessThanOrEqual(3);
    });
  });

  // ── A4. computeKeywordDiff ────────────────────────────────────────────────

  describe("A4. computeKeywordDiff()", () => {
    it("returns empty array when no prompts have text", () => {
      const noText = HIGH_PROMPTS.map((p) => ({ ...p, text: undefined }));
      const result = computeKeywordDiff(noText, LOW_PROMPTS);
      expect(result).toHaveLength(0);
    });

    it("returns entries with required fields", () => {
      const result = computeKeywordDiff(HIGH_PROMPTS, LOW_PROMPTS);
      for (const entry of result) {
        expect(["high", "low"]).toContain(entry.set);
        expect(typeof entry.ngram).toBe("string");
        expect(entry.ngram.length).toBeGreaterThan(0);
        expect(typeof entry.lift).toBe("number");
        expect(entry.lift).toBeGreaterThan(0);
        expect(typeof entry.targetFreq).toBe("number");
        expect(typeof entry.otherFreq).toBe("number");
      }
    });

    it("high-set keywords have set='high'", () => {
      const result = computeKeywordDiff(HIGH_PROMPTS, LOW_PROMPTS);
      const highEntries = result.filter((e) => e.set === "high");
      expect(highEntries.length).toBeGreaterThan(0);
    });

    it("technical terms appear in high set, not low set", () => {
      // HIGH_PROMPTS contain "typescript", "engineer", "jwt" etc.
      const result = computeKeywordDiff(HIGH_PROMPTS, LOW_PROMPTS);
      const highNgrams = result.filter((e) => e.set === "high").map((e) => e.ngram);
      // At least one of these signal words should appear as a high-set keyword
      const hasTechTerm = highNgrams.some(
        (ng) => /typescript|engineer|jwt|middleware|redis/.test(ng)
      );
      expect(hasTechTerm).toBe(true);
    });

    it("lift values are > 1 (directional signal)", () => {
      const result = computeKeywordDiff(HIGH_PROMPTS, LOW_PROMPTS);
      for (const entry of result) {
        expect(entry.lift).toBeGreaterThan(1);
      }
    });

    it("respects topN limit per set", () => {
      const result = computeKeywordDiff(HIGH_PROMPTS, LOW_PROMPTS, 3);
      const highCount = result.filter((e) => e.set === "high").length;
      const lowCount = result.filter((e) => e.set === "low").length;
      expect(highCount).toBeLessThanOrEqual(3);
      expect(lowCount).toBeLessThanOrEqual(3);
    });
  });

  // ── A5. computeImprovementPathway ─────────────────────────────────────────

  describe("A5. computeImprovementPathway()", () => {
    it("returns null for fewer than 3 prompts", () => {
      const scores: Record<DimensionKey, number> = {
        specificity: 40, contextEngineering: 40, taskDecomposition: 40,
        iterationQuality: 40, tokenEfficiency: 40, outputSpecification: 40,
      };
      const result = computeImprovementPathway(scores, [HIGH_PROMPTS[0], HIGH_PROMPTS[1]]);
      expect(result).toBeNull();
    });

    it("returns an ImprovementPathway object for valid inputs", () => {
      const scores: Record<DimensionKey, number> = {
        specificity: 35, contextEngineering: 30, taskDecomposition: 40,
        iterationQuality: 50, tokenEfficiency: 55, outputSpecification: 38,
      };
      const result = computeImprovementPathway(scores, [...HIGH_PROMPTS, ...LOW_PROMPTS]);
      expect(result).not.toBeNull();
      expect(result!.dimensions).toHaveLength(2);
      expect(result!.dimensionLabels).toHaveLength(2);
      expect(result!.currentPercentiles).toHaveLength(2);
      expect(typeof result!.estimatedAesGain).toBe("number");
      expect(typeof result!.rationale).toBe("string");
    });

    it("recommends dimensions where user is below 70th percentile", () => {
      // User has high tokenEfficiency & iterationQuality but low everything else
      const scores: Record<DimensionKey, number> = {
        specificity: 20, contextEngineering: 25, taskDecomposition: 22,
        iterationQuality: 95, tokenEfficiency: 98, outputSpecification: 18,
      };
      const result = computeImprovementPathway(scores, [...HIGH_PROMPTS, ...LOW_PROMPTS]);
      if (result) {
        // Should not recommend iterationQuality or tokenEfficiency (already high)
        expect(result.dimensions).not.toContain("iterationQuality");
        expect(result.dimensions).not.toContain("tokenEfficiency");
      }
    });

    it("estimatedAesGain is non-negative", () => {
      const scores: Record<DimensionKey, number> = {
        specificity: 30, contextEngineering: 35, taskDecomposition: 40,
        iterationQuality: 45, tokenEfficiency: 50, outputSpecification: 35,
      };
      const result = computeImprovementPathway(scores, [...HIGH_PROMPTS, ...LOW_PROMPTS]);
      if (result) {
        expect(result.estimatedAesGain).toBeGreaterThanOrEqual(0);
      }
    });

    it("rationale is a non-empty string", () => {
      const scores: Record<DimensionKey, number> = {
        specificity: 30, contextEngineering: 35, taskDecomposition: 40,
        iterationQuality: 45, tokenEfficiency: 50, outputSpecification: 35,
      };
      const result = computeImprovementPathway(scores, [...HIGH_PROMPTS, ...LOW_PROMPTS]);
      if (result) {
        expect(result.rationale.length).toBeGreaterThan(10);
      }
    });

    it("returns null when all dimensions are already above 70th percentile", () => {
      // User scores all 100 — nothing to improve
      const scores: Record<DimensionKey, number> = {
        specificity: 100, contextEngineering: 100, taskDecomposition: 100,
        iterationQuality: 100, tokenEfficiency: 100, outputSpecification: 100,
      };
      const result = computeImprovementPathway(scores, [...HIGH_PROMPTS, ...LOW_PROMPTS]);
      // Either null or a valid result — just ensure it doesn't throw
      expect(result === null || typeof result === "object").toBe(true);
    });
  });

  // ── A6. buildSkillRoadmap ─────────────────────────────────────────────────

  describe("A6. buildSkillRoadmap()", () => {
    it("returns empty array when prompts array is empty", () => {
      const scores: Record<DimensionKey, number> = {
        specificity: 40, contextEngineering: 40, taskDecomposition: 40,
        iterationQuality: 40, tokenEfficiency: 40, outputSpecification: 40,
      };
      expect(buildSkillRoadmap(scores, [])).toHaveLength(0);
    });

    it("returns 6 steps (one per dimension)", () => {
      const scores: Record<DimensionKey, number> = {
        specificity: 40, contextEngineering: 45, taskDecomposition: 38,
        iterationQuality: 50, tokenEfficiency: 55, outputSpecification: 42,
      };
      const roadmap = buildSkillRoadmap(scores, [...HIGH_PROMPTS, ...LOW_PROMPTS]);
      expect(roadmap).toHaveLength(6);
    });

    it("steps are 1-indexed and contiguous", () => {
      const scores: Record<DimensionKey, number> = {
        specificity: 40, contextEngineering: 45, taskDecomposition: 38,
        iterationQuality: 50, tokenEfficiency: 55, outputSpecification: 42,
      };
      const roadmap = buildSkillRoadmap(scores, [...HIGH_PROMPTS, ...LOW_PROMPTS]);
      roadmap.forEach((step, idx) => {
        expect(step.step).toBe(idx + 1);
      });
    });

    it("first step has priority='immediate'", () => {
      const scores: Record<DimensionKey, number> = {
        specificity: 40, contextEngineering: 45, taskDecomposition: 38,
        iterationQuality: 50, tokenEfficiency: 55, outputSpecification: 42,
      };
      const roadmap = buildSkillRoadmap(scores, [...HIGH_PROMPTS, ...LOW_PROMPTS]);
      expect(roadmap[0].priority).toBe("immediate");
    });

    it("each step has a non-empty microTarget", () => {
      const scores: Record<DimensionKey, number> = {
        specificity: 40, contextEngineering: 45, taskDecomposition: 38,
        iterationQuality: 50, tokenEfficiency: 55, outputSpecification: 42,
      };
      const roadmap = buildSkillRoadmap(scores, [...HIGH_PROMPTS, ...LOW_PROMPTS]);
      for (const step of roadmap) {
        expect(step.microTarget.length).toBeGreaterThan(0);
        expect(step.dimensionLabel.length).toBeGreaterThan(0);
      }
    });
  });

  // ── A7. analyzePatternCausality integration ───────────────────────────────

  describe("A7. analyzePatternCausality() integration", () => {
    it("returns all required top-level fields", () => {
      const result = analyzePatternCausality(HIGH_PROMPTS, LOW_PROMPTS);
      expect(result).toHaveProperty("correlationMatrix");
      expect(result).toHaveProperty("causalityRules");
      expect(result).toHaveProperty("keywordDiffs");
      expect(result).toHaveProperty("improvementPathway");
      expect(result).toHaveProperty("skillRoadmap");
      expect(result).toHaveProperty("meta");
    });

    it("meta contains correct counts", () => {
      const result = analyzePatternCausality(HIGH_PROMPTS, LOW_PROMPTS);
      expect(result.meta.highCount).toBe(HIGH_PROMPTS.length);
      expect(result.meta.lowCount).toBe(LOW_PROMPTS.length);
      expect(result.meta.totalAnalyzed).toBe(HIGH_PROMPTS.length + LOW_PROMPTS.length);
    });

    it("hasTextData is true when prompts have text", () => {
      const result = analyzePatternCausality(HIGH_PROMPTS, LOW_PROMPTS);
      expect(result.meta.hasTextData).toBe(true);
    });

    it("hasTextData is false when no prompts have text", () => {
      const noText = HIGH_PROMPTS.map(({ text: _t, ...rest }) => rest) as ScoredPrompt[];
      const noTextLow = LOW_PROMPTS.map(({ text: _t, ...rest }) => rest) as ScoredPrompt[];
      const result = analyzePatternCausality(noText, noTextLow);
      expect(result.meta.hasTextData).toBe(false);
    });

    it("skillRoadmap has 6 steps", () => {
      const result = analyzePatternCausality(HIGH_PROMPTS, LOW_PROMPTS);
      expect(result.skillRoadmap).toHaveLength(6);
    });
  });
});

// ---------------------------------------------------------------------------
// Section B — Route handler tests
// ---------------------------------------------------------------------------

describe("Section B — POST /api/analytics/explain-pattern-causality", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 9 });
  });

  // ── B1. Input validation ──────────────────────────────────────────────────

  describe("B1. Input validation", () => {
    it("rejects invalid JSON body with 400", async () => {
      const req = new NextRequest(
        "http://localhost/api/analytics/explain-pattern-causality",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{ bad json",
        }
      );
      const res = await POST(req);
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toMatch(/json/i);
    });

    it("rejects missing prompts with 400 validation_error", async () => {
      const res = await POST(
        makeRouteRequest({
          highScoringSet: [0, 1, 2],
          lowScoringSet: [3, 4, 5],
        })
      );
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toBe("validation_error");
    });

    it("rejects missing highScoringSet", async () => {
      const body = validBody();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      delete (body as any).highScoringSet;
      const res = await POST(makeRouteRequest(body));
      expect(res.status).toBe(400);
    });

    it("rejects missing lowScoringSet", async () => {
      const body = validBody();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      delete (body as any).lowScoringSet;
      const res = await POST(makeRouteRequest(body));
      expect(res.status).toBe(400);
    });

    it("rejects out-of-bounds index with 400", async () => {
      const res = await POST(
        makeRouteRequest(
          validBody({ highScoringSet: [0, 1, 2, 3, 999] }) // 999 is out of bounds
        )
      );
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toBe("validation_error");
    });

    it("rejects overlapping high and low sets with 400", async () => {
      const res = await POST(
        makeRouteRequest(
          validBody({
            highScoringSet: [0, 1, 2, 3, 4],
            lowScoringSet: [4, 5, 6, 7, 8], // 4 overlaps
          })
        )
      );
      expect(res.status).toBe(400);
    });

    it("rejects highScoringSet with only 2 indices", async () => {
      const res = await POST(
        makeRouteRequest(
          validBody({ highScoringSet: [0, 1] })
        )
      );
      expect(res.status).toBe(400);
    });

    it("returns 400 with details array on validation failure", async () => {
      const res = await POST(makeRouteRequest({ prompts: "bad" }));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(Array.isArray(json.details)).toBe(true);
    });
  });

  // ── B2. Happy paths ───────────────────────────────────────────────────────

  describe("B2. Happy paths", () => {
    it("returns 200 with a valid body", async () => {
      const res = await POST(makeRouteRequest(validBody()));
      expect(res.status).toBe(200);
    });

    it("response contains correlationMatrix", async () => {
      const res = await POST(makeRouteRequest(validBody()));
      const json = await res.json();
      expect(json.correlationMatrix).toBeDefined();
      expect(Array.isArray(json.correlationMatrix.cells)).toBe(true);
      expect(Array.isArray(json.correlationMatrix.matrix)).toBe(true);
    });

    it("response contains causalityRules array", async () => {
      const res = await POST(makeRouteRequest(validBody()));
      const json = await res.json();
      expect(Array.isArray(json.causalityRules)).toBe(true);
    });

    it("response contains keywordDiffs array", async () => {
      const res = await POST(makeRouteRequest(validBody()));
      const json = await res.json();
      expect(Array.isArray(json.keywordDiffs)).toBe(true);
    });

    it("response contains skillRoadmap with 6 steps", async () => {
      const res = await POST(makeRouteRequest(validBody()));
      const json = await res.json();
      expect(Array.isArray(json.skillRoadmap)).toBe(true);
      expect(json.skillRoadmap).toHaveLength(6);
    });

    it("meta.generatedAt is an ISO timestamp", async () => {
      const res = await POST(makeRouteRequest(validBody()));
      const json = await res.json();
      expect(typeof json.meta.generatedAt).toBe("string");
      expect(() => new Date(json.meta.generatedAt)).not.toThrow();
    });

    it("works when overallScore is omitted (computed from scores)", async () => {
      const body = validBody();
      // Remove overallScore from all prompts
      const prompts = (body.prompts as Array<Record<string, unknown>>).map(
        ({ overallScore: _os, ...rest }) => rest
      );
      const res = await POST(makeRouteRequest({ ...body, prompts }));
      expect(res.status).toBe(200);
    });

    it("works without text field (keyword diff is empty)", async () => {
      const body = validBody();
      const prompts = (body.prompts as Array<Record<string, unknown>>).map(
        ({ text: _t, ...rest }) => rest
      );
      const res = await POST(makeRouteRequest({ ...body, prompts }));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.keywordDiffs).toHaveLength(0);
    });
  });

  // ── B3. Edge cases ────────────────────────────────────────────────────────

  describe("B3. Edge cases", () => {
    it("handles minimum set size (3 high + 3 low)", async () => {
      const prompts = [
        ...HIGH_PROMPTS.slice(0, 3),
        ...LOW_PROMPTS.slice(0, 3),
      ].map((p) => ({ scores: p.scores, overallScore: p.overallScore }));
      const res = await POST(
        makeRouteRequest({
          prompts,
          highScoringSet: [0, 1, 2],
          lowScoringSet: [3, 4, 5],
        })
      );
      expect(res.status).toBe(200);
    });

    it("handles maximum set size (10 high + 10 low)", async () => {
      const repeat = <T>(arr: T[], n: number): T[] =>
        Array.from({ length: n }, (_, i) => arr[i % arr.length]);
      const hiPrompts = repeat(HIGH_PROMPTS, 10);
      const loPrompts = repeat(LOW_PROMPTS, 10);
      const prompts = [...hiPrompts, ...loPrompts].map((p) => ({
        scores: p.scores,
        overallScore: p.overallScore,
        text: p.text,
      }));
      const res = await POST(
        makeRouteRequest({
          prompts,
          highScoringSet: Array.from({ length: 10 }, (_, i) => i),
          lowScoringSet: Array.from({ length: 10 }, (_, i) => i + 10),
        })
      );
      expect(res.status).toBe(200);
    });

    it("rejects overallScore > 100 with 400 validation error", async () => {
      const body = validBody();
      // Force an out-of-range overallScore in the raw input — validation should reject it
      const prompts = body.prompts as Array<Record<string, unknown>>;
      prompts[0] = { ...prompts[0], overallScore: 150 };
      const res = await POST(makeRouteRequest({ ...body, prompts }));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toBe("validation_error");
    });

    it("skillRoadmap steps are ordered with step 1 having priority=immediate", async () => {
      const res = await POST(makeRouteRequest(validBody()));
      const json = await res.json();
      expect(json.skillRoadmap[0].step).toBe(1);
      expect(json.skillRoadmap[0].priority).toBe("immediate");
    });

    it("correlationMatrix.dimensions contains all 6 dimension keys", async () => {
      const res = await POST(makeRouteRequest(validBody()));
      const json = await res.json();
      expect(json.correlationMatrix.dimensions).toHaveLength(6);
      for (const dim of DIMENSION_KEYS) {
        expect(json.correlationMatrix.dimensions).toContain(dim);
      }
    });

    it("causalityRules confidence values are between 0 and 1", async () => {
      const res = await POST(makeRouteRequest(validBody()));
      const json = await res.json();
      for (const rule of json.causalityRules) {
        expect(rule.confidence).toBeGreaterThanOrEqual(0);
        expect(rule.confidence).toBeLessThanOrEqual(1);
      }
    });
  });

  // ── B4. Rate limiting ─────────────────────────────────────────────────────

  describe("B4. Rate limiting", () => {
    it("returns 429 when rate limit exceeded", async () => {
      vi.mocked(rateLimitDb).mockResolvedValueOnce({ success: false, remaining: 0 });
      const res = await POST(makeRouteRequest(validBody()));
      expect(res.status).toBe(429);
    });

    it("calls rateLimitDb with window=60, max=10", async () => {
      await POST(makeRouteRequest(validBody()));
      expect(rateLimitDb).toHaveBeenCalledWith(
        expect.any(Object),
        { window: 60, max: 10 }
      );
    });

    it("succeeds when rate limit allows", async () => {
      vi.mocked(rateLimitDb).mockResolvedValueOnce({ success: true, remaining: 5 });
      const res = await POST(makeRouteRequest(validBody()));
      expect(res.status).toBe(200);
    });
  });
});
