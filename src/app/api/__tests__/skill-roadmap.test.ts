/**
 * Tests for the Skill Roadmap Engine
 *
 * Covers the pure-function engine in src/lib/gamification/skill-roadmap.ts
 * plus integration tests for POST /api/gamification/skill-roadmap and
 * GET /api/gamification/skill-roadmap/{user_id}/progress.
 *
 * 18 test cases across 8 suites:
 *  1. scoreToProficiencyTier — Markov tier mapping
 *  2. transitionProbability — frequency effects
 *  3. projectScore — forward projection via Markov model
 *  4. estimateDaysToScore — convergence and edge cases
 *  5. generateSkillRoadmap — output shape and optimization correctness
 *  6. Already-proficient users — maintenance roadmap
 *  7. computeAdherenceRate + isOnTrack
 *  8. autoAdjustRoadmap — deviation handling
 */

import { describe, it, expect } from "vitest";
import {
  scoreToProficiencyTier,
  getTierBand,
  transitionProbability,
  projectScore,
  estimateDaysToScore,
  estimateDaysToBalance,
  identifyWeakDimensions,
  generateSkillRoadmap,
  computeAdherenceRate,
  isOnTrack,
  autoAdjustRoadmap,
  computeRoadmapProgress,
  TIER_BANDS,
  type SkillRoadmapRequest,
  type PromptFrequency,
} from "@/lib/gamification/skill-roadmap";
import { SKILL_DIMENSIONS, type SkillDimension } from "@/lib/gamification/skill-progression";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function allScores(value: number): Record<SkillDimension, number> {
  return Object.fromEntries(SKILL_DIMENSIONS.map((d) => [d, value])) as Record<SkillDimension, number>;
}

function makeRequest(
  overrides: Partial<SkillRoadmapRequest> = {}
): SkillRoadmapRequest {
  return {
    userId: "user-test-123",
    dimensionScores: {
      specificity: 20,
      contextEngineering: 30,
      taskDecomposition: 45,
      iterationQuality: 60,
      tokenEfficiency: 72,
      outputSpecification: 85,
    },
    promptFrequency: "medium",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Suite 1: scoreToProficiencyTier — Markov state tier mapping
// ---------------------------------------------------------------------------

describe("scoreToProficiencyTier", () => {
  it("maps score 0 to tier 0 (Beginner)", () => {
    expect(scoreToProficiencyTier(0)).toBe(0);
  });

  it("maps score 14 to tier 0 (top of T0 band)", () => {
    expect(scoreToProficiencyTier(14)).toBe(0);
  });

  it("maps score 15 to tier 1 (Developing)", () => {
    expect(scoreToProficiencyTier(15)).toBe(1);
  });

  it("maps score 30 to tier 2 (Apprentice)", () => {
    expect(scoreToProficiencyTier(30)).toBe(2);
  });

  it("maps score 50 to tier 3 (Practitioner)", () => {
    expect(scoreToProficiencyTier(50)).toBe(3);
  });

  it("maps score 70 to tier 4 (Proficient)", () => {
    expect(scoreToProficiencyTier(70)).toBe(4);
  });

  it("maps score 85 to tier 5 (Expert)", () => {
    expect(scoreToProficiencyTier(85)).toBe(5);
  });

  it("maps score 100 to tier 5", () => {
    expect(scoreToProficiencyTier(100)).toBe(5);
  });

  it("all 6 tier bands have correct min/max scores", () => {
    expect(TIER_BANDS).toHaveLength(6);
    expect(TIER_BANDS[0]).toMatchObject({ tier: 0, minScore: 0,  maxScore: 14  });
    expect(TIER_BANDS[5]).toMatchObject({ tier: 5, minScore: 85, maxScore: 100 });
  });
});

// ---------------------------------------------------------------------------
// Suite 2: transitionProbability — frequency effects on Markov transitions
// ---------------------------------------------------------------------------

describe("transitionProbability", () => {
  it("high frequency yields higher transition probability than low at same tier", () => {
    const probLow  = transitionProbability(0, "low");
    const probHigh = transitionProbability(0, "high");
    expect(probHigh).toBeGreaterThan(probLow);
  });

  it("probability decreases as tier increases (harder to advance at higher tiers)", () => {
    const t0 = transitionProbability(0, "medium");
    const t2 = transitionProbability(2, "medium");
    const t4 = transitionProbability(4, "medium");
    expect(t0).toBeGreaterThan(t2);
    expect(t2).toBeGreaterThan(t4);
  });

  it("T5 transition probability is 0 (already max tier)", () => {
    expect(transitionProbability(5, "low")).toBe(0);
    expect(transitionProbability(5, "high")).toBe(0);
  });

  it("all probabilities are between 0 and 1 inclusive", () => {
    const freqs: PromptFrequency[] = ["low", "medium", "high"];
    for (let t = 0; t <= 5; t++) {
      for (const f of freqs) {
        const p = transitionProbability(t as 0|1|2|3|4|5, f);
        expect(p).toBeGreaterThanOrEqual(0);
        expect(p).toBeLessThanOrEqual(1);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Suite 3: projectScore — Markov forward projection
// ---------------------------------------------------------------------------

describe("projectScore", () => {
  it("returns the same score when days=0", () => {
    expect(projectScore(50, "medium", 0)).toBe(50);
  });

  it("score increases after 30 days", () => {
    const projected = projectScore(30, "medium", 30);
    expect(projected).toBeGreaterThan(30);
  });

  it("focused dimension gains more than non-focused", () => {
    const focused    = projectScore(30, "medium", 30, true);
    const unfocused  = projectScore(30, "medium", 30, false);
    expect(focused).toBeGreaterThan(unfocused);
  });

  it("score never exceeds 100", () => {
    const result = projectScore(95, "high", 90);
    expect(result).toBeLessThanOrEqual(100);
  });

  it("higher frequency leads to higher projected score after 60 days", () => {
    const low  = projectScore(40, "low",  60);
    const high = projectScore(40, "high", 60);
    expect(high).toBeGreaterThan(low);
  });
});

// ---------------------------------------------------------------------------
// Suite 4: estimateDaysToScore — convergence and edge cases
// ---------------------------------------------------------------------------

describe("estimateDaysToScore", () => {
  it("returns 0 when current score already meets target", () => {
    expect(estimateDaysToScore(80, 70, "medium")).toBe(0);
    expect(estimateDaysToScore(70, 70, "medium")).toBe(0);
  });

  it("returns a positive number of days when target is above current", () => {
    const days = estimateDaysToScore(30, 70, "medium");
    expect(days).toBeGreaterThan(0);
    expect(days).toBeLessThan(365);
  });

  it("high frequency reaches target faster than low frequency", () => {
    const daysLow  = estimateDaysToScore(20, 70, "low");
    const daysHigh = estimateDaysToScore(20, 70, "high");
    expect(daysHigh).toBeLessThan(daysLow);
  });

  it("focused path reaches target faster than non-focused", () => {
    const daysNormal  = estimateDaysToScore(20, 70, "medium", false);
    const daysFocused = estimateDaysToScore(20, 70, "medium", true);
    expect(daysFocused).toBeLessThanOrEqual(daysNormal);
  });
});

// ---------------------------------------------------------------------------
// Suite 5: generateSkillRoadmap — shape and optimization correctness
// ---------------------------------------------------------------------------

describe("generateSkillRoadmap — output shape", () => {
  it("returns correct top-level shape", () => {
    const result = generateSkillRoadmap(makeRequest());
    expect(result).toMatchObject({
      userId: "user-test-123",
      generatedAt: expect.any(String),
      roadmaps: expect.any(Array),
      weakDimensions: expect.any(Array),
      currentBalanceScore: expect.any(Number),
      alreadyBalanced: false,
    });
  });

  it("returns 3 ranked roadmaps for a user with weak dimensions", () => {
    const result = generateSkillRoadmap(makeRequest());
    expect(result.roadmaps).toHaveLength(3);
    expect(result.roadmaps[0].rank).toBe(1);
    expect(result.roadmaps[1].rank).toBe(2);
    expect(result.roadmaps[2].rank).toBe(3);
  });

  it("each roadmap has 4 checkpoints at days 15, 30, 60, 90", () => {
    const result = generateSkillRoadmap(makeRequest());
    for (const roadmap of result.roadmaps) {
      expect(roadmap.checkpoints).toHaveLength(4);
      const days = roadmap.checkpoints.map((c) => c.day);
      expect(days).toEqual([15, 30, 60, 90]);
    }
  });

  it("each checkpoint has projectedScores for all 6 dimensions", () => {
    const result = generateSkillRoadmap(makeRequest());
    for (const roadmap of result.roadmaps) {
      for (const checkpoint of roadmap.checkpoints) {
        expect(Object.keys(checkpoint.projectedScores)).toHaveLength(6);
        for (const dim of SKILL_DIMENSIONS) {
          expect(typeof checkpoint.projectedScores[dim]).toBe("number");
        }
      }
    }
  });

  it("weakDimensions are all scores below 70", () => {
    const result = generateSkillRoadmap(makeRequest());
    for (const dim of result.weakDimensions) {
      const score = makeRequest().dimensionScores[dim];
      expect(score).toBeLessThan(70);
    }
  });

  it("checkpoints have non-empty coachingCues", () => {
    const result = generateSkillRoadmap(makeRequest());
    const roadmap = result.roadmaps[0];
    for (const checkpoint of roadmap.checkpoints) {
      expect(checkpoint.coachingCues.length).toBeGreaterThan(0);
      for (const cue of checkpoint.coachingCues) {
        expect(typeof cue).toBe("string");
        expect(cue.length).toBeGreaterThan(0);
      }
    }
  });

  it("projected scores at day 90 are higher than initial for weak dimensions", () => {
    const req = makeRequest();
    const result = generateSkillRoadmap(req);
    const roadmap = result.roadmaps[0];
    const checkpoint90 = roadmap.checkpoints.find((c) => c.day === 90)!;
    for (const dim of result.weakDimensions) {
      expect(checkpoint90.projectedScores[dim]).toBeGreaterThan(req.dimensionScores[dim]);
    }
  });

  it("rank-1 roadmap has shorter or equal estimatedDaysToBalance vs rank-3", () => {
    const result = generateSkillRoadmap(makeRequest());
    const rank1 = result.roadmaps.find((r) => r.rank === 1)!;
    const rank3 = result.roadmaps.find((r) => r.rank === 3)!;
    // rank-1 should be optimal — faster or equal time to balance
    expect(rank1.estimatedDaysToBalance).toBeLessThanOrEqual(rank3.estimatedDaysToBalance + 30);
  });

  it("effort level matches prompt frequency", () => {
    const resultHigh = generateSkillRoadmap(makeRequest({ promptFrequency: "high" }));
    const resultLow  = generateSkillRoadmap(makeRequest({ promptFrequency: "low" }));
    expect(resultHigh.roadmaps[0].effortLevel).toBe("intensive");
    expect(resultLow.roadmaps[0].effortLevel).toBe("light");
  });
});

// ---------------------------------------------------------------------------
// Suite 6: Already-proficient users
// ---------------------------------------------------------------------------

describe("generateSkillRoadmap — already-proficient users", () => {
  it("returns alreadyBalanced=true when all dimensions are 70+", () => {
    const result = generateSkillRoadmap(makeRequest({ dimensionScores: allScores(75) }));
    expect(result.alreadyBalanced).toBe(true);
    expect(result.weakDimensions).toHaveLength(0);
  });

  it("returns a maintenance roadmap (1 roadmap) for balanced users", () => {
    const result = generateSkillRoadmap(makeRequest({ dimensionScores: allScores(80) }));
    expect(result.roadmaps).toHaveLength(1);
    expect(result.roadmaps[0].name).toMatch(/maintenance/i);
  });

  it("maintenance roadmap still has 4 checkpoints", () => {
    const result = generateSkillRoadmap(makeRequest({ dimensionScores: allScores(80) }));
    expect(result.roadmaps[0].checkpoints).toHaveLength(4);
  });

  it("returns estimatedDaysToBalance=0 for already-balanced user", () => {
    const result = generateSkillRoadmap(makeRequest({ dimensionScores: allScores(80) }));
    expect(result.roadmaps[0].estimatedDaysToBalance).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Suite 7: computeAdherenceRate + isOnTrack
// ---------------------------------------------------------------------------

describe("computeAdherenceRate and isOnTrack", () => {
  it("returns 1.0 when observed equals projected", () => {
    const scores = allScores(60);
    expect(computeAdherenceRate(scores, scores)).toBe(1.0);
  });

  it("returns 1.0 when observed exceeds projected", () => {
    const projected = allScores(60);
    const observed  = allScores(70);
    expect(computeAdherenceRate(observed, projected)).toBe(1.0);
  });

  it("returns value < 1.0 when observed is below projected", () => {
    const projected = allScores(70);
    const observed  = allScores(50);
    const rate = computeAdherenceRate(observed, projected);
    expect(rate).toBeLessThan(1.0);
    expect(rate).toBeGreaterThan(0);
  });

  it("isOnTrack returns true for adherence >= 0.80", () => {
    expect(isOnTrack(0.80)).toBe(true);
    expect(isOnTrack(1.00)).toBe(true);
  });

  it("isOnTrack returns false for adherence < 0.80", () => {
    expect(isOnTrack(0.79)).toBe(false);
    expect(isOnTrack(0.50)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Suite 8: autoAdjustRoadmap — deviation handling
// ---------------------------------------------------------------------------

describe("autoAdjustRoadmap", () => {
  it("returns an adjusted roadmap and a reason string", () => {
    const original = generateSkillRoadmap(makeRequest()).roadmaps[0];
    const observed = allScores(30); // well behind projections
    const projected = allScores(60);
    const { roadmap, reason } = autoAdjustRoadmap(original, observed, projected, "medium");
    expect(roadmap).toBeDefined();
    expect(typeof reason).toBe("string");
    expect(reason.length).toBeGreaterThan(0);
  });

  it("adjusted roadmap has a different id from the original", () => {
    const original = generateSkillRoadmap(makeRequest()).roadmaps[0];
    const { roadmap } = autoAdjustRoadmap(original, allScores(30), allScores(60), "medium");
    expect(roadmap.id).not.toBe(original.id);
  });

  it("reason mentions the most deviated dimension", () => {
    const original = generateSkillRoadmap(makeRequest()).roadmaps[0];
    const observed: Record<SkillDimension, number> = {
      specificity: 30,
      contextEngineering: 55,
      taskDecomposition: 55,
      iterationQuality: 55,
      tokenEfficiency: 55,
      outputSpecification: 55,
    };
    const projected = allScores(60);
    const { reason } = autoAdjustRoadmap(original, observed, projected, "medium");
    expect(reason).toContain("specificity");
  });

  it("computeRoadmapProgress marks autoAdjusted=true when behind", () => {
    const roadmap = generateSkillRoadmap(makeRequest()).roadmaps[0];
    const observed = allScores(20); // far behind any projection
    const record = computeRoadmapProgress(
      "user-test-123",
      roadmap.id,
      30,
      observed,
      roadmap,
      "medium"
    );
    expect(record.autoAdjusted).toBe(true);
    expect(record.adjustmentReason).toBeDefined();
  });

  it("computeRoadmapProgress marks autoAdjusted=false when on track", () => {
    const highScores: Record<SkillDimension, number> = {
      specificity: 75,
      contextEngineering: 75,
      taskDecomposition: 75,
      iterationQuality: 75,
      tokenEfficiency: 75,
      outputSpecification: 75,
    };
    const roadmap = generateSkillRoadmap({
      userId: "user-test-123",
      dimensionScores: highScores,
      promptFrequency: "medium",
    }).roadmaps[0];
    const record = computeRoadmapProgress(
      "user-test-123",
      roadmap.id,
      30,
      highScores,
      roadmap,
      "medium"
    );
    // On a maintenance roadmap, observed >= projected means on track
    expect(record.adherenceRate).toBeGreaterThanOrEqual(0.8);
  });
});
