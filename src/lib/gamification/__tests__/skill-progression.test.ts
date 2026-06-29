/**
 * Tests for Dimension Skill Progression System
 *
 * 8 suites:
 *  1. getSkillLevelForScore — correct level for each threshold boundary
 *  2. computeSkillState — full state shape, progress, next threshold
 *  3. threshold crossing — boundary values (exact min/max of each level)
 *  4. multi-dimension computeAllSkillStates
 *  5. level-up event detection — detectLevelUps
 *  6. no level-up when score unchanged or decreased
 *  7. computeSkillLevelWeight — 0 at all L1, 25 at all L5, mid values
 *  8. getDimensionLevels / DIMENSION_LEVEL_DEFS structural invariants
 */

import { describe, it, expect } from "vitest";
import {
  getSkillLevelForScore,
  computeSkillState,
  computeAllSkillStates,
  detectLevelUps,
  computeSkillLevelWeight,
  getDimensionLevels,
  DIMENSION_LEVEL_DEFS,
  SKILL_DIMENSIONS,
  type SkillDimension,
  type SkillLevel,
} from "../skill-progression";

// ---------------------------------------------------------------------------
// Suite 1: getSkillLevelForScore — threshold boundaries
// ---------------------------------------------------------------------------

describe("getSkillLevelForScore", () => {
  it("returns L1 for score 0", () => {
    expect(getSkillLevelForScore("specificity", 0).level).toBe(1);
  });

  it("returns L1 for score 29 (top of L1 band)", () => {
    expect(getSkillLevelForScore("specificity", 29).level).toBe(1);
  });

  it("returns L2 for score 30 (exact L2 min)", () => {
    expect(getSkillLevelForScore("specificity", 30).level).toBe(2);
  });

  it("returns L2 for score 50 (top of L2 band)", () => {
    expect(getSkillLevelForScore("specificity", 50).level).toBe(2);
  });

  it("returns L3 for score 51 (exact L3 min)", () => {
    expect(getSkillLevelForScore("specificity", 51).level).toBe(3);
  });

  it("returns L4 for score 66 (exact L4 min)", () => {
    expect(getSkillLevelForScore("specificity", 66).level).toBe(4);
  });

  it("returns L5 for score 76 (exact L5 min)", () => {
    expect(getSkillLevelForScore("specificity", 76).level).toBe(5);
  });

  it("returns L5 for score 100 (maximum)", () => {
    expect(getSkillLevelForScore("specificity", 100).level).toBe(5);
  });

  it("applies same threshold logic to all dimensions", () => {
    for (const dim of SKILL_DIMENSIONS) {
      expect(getSkillLevelForScore(dim, 0).level).toBe(1);
      expect(getSkillLevelForScore(dim, 76).level).toBe(5);
    }
  });
});

// ---------------------------------------------------------------------------
// Suite 2: computeSkillState — full state shape
// ---------------------------------------------------------------------------

describe("computeSkillState", () => {
  it("returns correct shape with all required fields", () => {
    const state = computeSkillState("specificity", 55);
    expect(state).toMatchObject({
      dimension: "specificity",
      currentScore: 55,
      currentLevel: 3,
      levelTitle: "Practitioner",
      nextThreshold: 66,
      progressInLevel: expect.any(Number),
      unlockedChallengeIds: expect.any(Array),
      allLevels: expect.any(Array),
    });
    expect(state.badge).toMatchObject({
      name: expect.any(String),
      icon: expect.any(String),
      rarity: expect.any(String),
    });
  });

  it("sets pointsToNext correctly at L3 score=55 (next threshold=66)", () => {
    const state = computeSkillState("specificity", 55);
    expect(state.pointsToNext).toBe(11); // 66 - 55
  });

  it("sets nextThreshold to null at L5 (Expert)", () => {
    const state = computeSkillState("specificity", 90);
    expect(state.nextThreshold).toBeNull();
    expect(state.pointsToNext).toBeNull();
  });

  it("progressInLevel is 100 at max level", () => {
    const state = computeSkillState("tokenEfficiency", 100);
    expect(state.progressInLevel).toBe(100);
  });

  it("progressInLevel is 0 at bottom of band (L2, score=30)", () => {
    const state = computeSkillState("specificity", 30);
    // position=0, bandSize=21 → 0%
    expect(state.progressInLevel).toBe(0);
  });

  it("includes cumulative challenge IDs from all unlocked levels", () => {
    // L3 specificity should include L2 + L3 challenges
    const stateL3 = computeSkillState("specificity", 60);
    expect(stateL3.unlockedChallengeIds).toContain("ch_role_play"); // L2
    expect(stateL3.unlockedChallengeIds).toContain("ch_specificity_sprint"); // L3

    // L1 should have no unlocked challenges
    const stateL1 = computeSkillState("specificity", 10);
    expect(stateL1.unlockedChallengeIds).toHaveLength(0);
  });

  it("clamps score below 0 to 0", () => {
    const state = computeSkillState("specificity", -5);
    expect(state.currentScore).toBe(0);
    expect(state.currentLevel).toBe(1);
  });

  it("clamps score above 100 to 100", () => {
    const state = computeSkillState("specificity", 120);
    expect(state.currentScore).toBe(100);
    expect(state.currentLevel).toBe(5);
  });
});

// ---------------------------------------------------------------------------
// Suite 3: threshold crossing — exact boundary values
// ---------------------------------------------------------------------------

describe("threshold crossing (boundary values)", () => {
  const thresholds: [number, SkillLevel, SkillLevel][] = [
    [29, 1, 1], // top of L1 — still L1
    [30, 2, 2], // exact L2 min — crosses to L2
    [50, 2, 2], // top of L2
    [51, 3, 3], // exact L3 min
    [65, 3, 3], // top of L3
    [66, 4, 4], // exact L4 min
    [75, 4, 4], // top of L4
    [76, 5, 5], // exact L5 min
  ];

  it.each(thresholds)(
    "score %i → level %i (expected %i)",
    (score, _expectedOld, expectedLevel) => {
      for (const dim of SKILL_DIMENSIONS) {
        expect(getSkillLevelForScore(dim, score).level).toBe(expectedLevel);
      }
    }
  );

  it("crossing from L1→L2 at score 30 emits level-up event", () => {
    const prev = Object.fromEntries(SKILL_DIMENSIONS.map((d) => [d, 29])) as Record<SkillDimension, number>;
    const next = Object.fromEntries(SKILL_DIMENSIONS.map((d) => [d, 30])) as Record<SkillDimension, number>;
    const events = detectLevelUps("user-abc", prev, next);
    expect(events).toHaveLength(6); // all 6 dimensions level up simultaneously
    for (const ev of events) {
      expect(ev.previousLevel).toBe(1);
      expect(ev.newLevel).toBe(2);
    }
  });
});

// ---------------------------------------------------------------------------
// Suite 4: multi-dimension computeAllSkillStates
// ---------------------------------------------------------------------------

describe("computeAllSkillStates", () => {
  it("returns a state for each of the 6 dimensions", () => {
    const scores = {
      specificity: 55,
      contextEngineering: 70,
      taskDecomposition: 30,
      iterationQuality: 0,
      tokenEfficiency: 80,
      outputSpecification: 65,
    };
    const allStates = computeAllSkillStates(scores);
    expect(Object.keys(allStates)).toHaveLength(6);
    expect(allStates.specificity.currentLevel).toBe(3);
    expect(allStates.contextEngineering.currentLevel).toBe(4);
    expect(allStates.taskDecomposition.currentLevel).toBe(2);
    expect(allStates.iterationQuality.currentLevel).toBe(1);
    expect(allStates.tokenEfficiency.currentLevel).toBe(5);
    expect(allStates.outputSpecification.currentLevel).toBe(3);
  });

  it("defaults missing dimension to score 0 (L1)", () => {
    const allStates = computeAllSkillStates({});
    for (const dim of SKILL_DIMENSIONS) {
      expect(allStates[dim].currentLevel).toBe(1);
    }
  });

  it("each state carries the correct dimension label", () => {
    const allStates = computeAllSkillStates({ specificity: 50, contextEngineering: 50 });
    expect(allStates.specificity.dimension).toBe("specificity");
    expect(allStates.contextEngineering.dimension).toBe("contextEngineering");
  });
});

// ---------------------------------------------------------------------------
// Suite 5: detectLevelUps — level-up events emitted
// ---------------------------------------------------------------------------

describe("detectLevelUps — emits events on level crossings", () => {
  it("emits a level-up event for a single dimension crossing", () => {
    const prev: Record<SkillDimension, number> = {
      specificity: 50,
      contextEngineering: 50,
      taskDecomposition: 50,
      iterationQuality: 50,
      tokenEfficiency: 50,
      outputSpecification: 50,
    };
    const next: Record<SkillDimension, number> = {
      ...prev,
      specificity: 51, // L2→L3
    };
    const events = detectLevelUps("user-1", prev, next, "2024-01-01T00:00:00Z");
    expect(events).toHaveLength(1);
    expect(events[0].dimension).toBe("specificity");
    expect(events[0].previousLevel).toBe(2);
    expect(events[0].newLevel).toBe(3);
    expect(events[0].userId).toBe("user-1");
    expect(events[0].occurredAt).toBe("2024-01-01T00:00:00Z");
  });

  it("emits correct newly-unlocked challenge IDs on level-up", () => {
    const prev: Record<SkillDimension, number> = {
      specificity: 50,
      contextEngineering: 50,
      taskDecomposition: 50,
      iterationQuality: 50,
      tokenEfficiency: 50,
      outputSpecification: 50,
    };
    const next: Record<SkillDimension, number> = {
      ...prev,
      specificity: 51, // crosses to L3 — ch_specificity_sprint unlocked at L3
    };
    const events = detectLevelUps("user-1", prev, next);
    expect(events[0].newlyUnlockedChallengeIds).toContain("ch_specificity_sprint");
    // ch_role_play is L2 — already unlocked, should NOT be in newlyUnlocked
    expect(events[0].newlyUnlockedChallengeIds).not.toContain("ch_role_play");
  });

  it("emits events for multiple dimensions in one call", () => {
    const prev: Record<SkillDimension, number> = {
      specificity: 50,
      contextEngineering: 50,
      taskDecomposition: 50,
      iterationQuality: 50,
      tokenEfficiency: 50,
      outputSpecification: 50,
    };
    const next: Record<SkillDimension, number> = {
      specificity: 66,           // L2→L4
      contextEngineering: 76,    // L2→L5
      taskDecomposition: 50,     // no change
      iterationQuality: 50,      // no change
      tokenEfficiency: 50,       // no change
      outputSpecification: 50,   // no change
    };
    const events = detectLevelUps("user-2", prev, next);
    expect(events).toHaveLength(2);
    const dims = events.map((e) => e.dimension);
    expect(dims).toContain("specificity");
    expect(dims).toContain("contextEngineering");
  });

  it("event badge corresponds to new level definition", () => {
    const prev: Record<SkillDimension, number> = {
      specificity: 65,
      contextEngineering: 0,
      taskDecomposition: 0,
      iterationQuality: 0,
      tokenEfficiency: 0,
      outputSpecification: 0,
    };
    const next: Record<SkillDimension, number> = { ...prev, specificity: 66 }; // L3→L4
    const events = detectLevelUps("user-3", prev, next);
    expect(events[0].badge.rarity).toBe("rare"); // L4 is "rare"
  });
});

// ---------------------------------------------------------------------------
// Suite 6: no level-up when score unchanged or decreased
// ---------------------------------------------------------------------------

describe("detectLevelUps — no events when no level change", () => {
  const baseScores: Record<SkillDimension, number> = {
    specificity: 60,
    contextEngineering: 70,
    taskDecomposition: 45,
    iterationQuality: 80,
    tokenEfficiency: 55,
    outputSpecification: 30,
  };

  it("emits no events when all scores are unchanged", () => {
    const events = detectLevelUps("user-4", baseScores, { ...baseScores });
    expect(events).toHaveLength(0);
  });

  it("emits no events when scores decrease within same level", () => {
    const next: Record<SkillDimension, number> = { ...baseScores, specificity: 55 }; // still L3
    const events = detectLevelUps("user-4", baseScores, next);
    expect(events).toHaveLength(0);
  });

  it("emits no events when score drops to a lower level (regression)", () => {
    const prev: Record<SkillDimension, number> = { ...baseScores, specificity: 70 }; // L4
    const next: Record<SkillDimension, number> = { ...baseScores, specificity: 55 }; // L3
    const events = detectLevelUps("user-4", prev, next);
    // detectLevelUps only fires for upgrades, not downgrades
    expect(events).toHaveLength(0);
  });

  it("emits no events when score increases within same level band", () => {
    // specificity L3: 51–65 — moving from 52 to 64 stays in L3
    const prev: Record<SkillDimension, number> = { ...baseScores, specificity: 52 };
    const next: Record<SkillDimension, number> = { ...baseScores, specificity: 64 };
    const events = detectLevelUps("user-4", prev, next);
    expect(events).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Suite 7: computeSkillLevelWeight
// ---------------------------------------------------------------------------

describe("computeSkillLevelWeight", () => {
  it("returns 0 when all dimensions are at L1 (score 0)", () => {
    const scores = Object.fromEntries(SKILL_DIMENSIONS.map((d) => [d, 0]));
    expect(computeSkillLevelWeight(scores)).toBe(0);
  });

  it("returns 25 when all dimensions are at L5 (score 76+)", () => {
    const scores = Object.fromEntries(SKILL_DIMENSIONS.map((d) => [d, 80]));
    expect(computeSkillLevelWeight(scores)).toBe(25);
  });

  it("returns a value between 0 and 25 for mixed levels", () => {
    const scores = {
      specificity: 55,          // L3 → contributes 2
      contextEngineering: 70,   // L4 → contributes 3
      taskDecomposition: 30,    // L2 → contributes 1
      iterationQuality: 0,      // L1 → contributes 0
      tokenEfficiency: 80,      // L5 → contributes 4
      outputSpecification: 65,  // L3 → contributes 2
    };
    const weight = computeSkillLevelWeight(scores);
    expect(weight).toBeGreaterThan(0);
    expect(weight).toBeLessThan(25);
    // levelSum = 2+3+1+0+4+2 = 12, MAX_LEVEL_SUM=24, weight = 12/24 * 25 = 12.5
    expect(weight).toBe(12.5);
  });

  it("defaults missing dimensions to 0 (L1)", () => {
    const weight = computeSkillLevelWeight({});
    expect(weight).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Suite 8: structural invariants on DIMENSION_LEVEL_DEFS
// ---------------------------------------------------------------------------

describe("DIMENSION_LEVEL_DEFS structural invariants", () => {
  it("every dimension has exactly 5 levels", () => {
    for (const dim of SKILL_DIMENSIONS) {
      expect(DIMENSION_LEVEL_DEFS[dim]).toHaveLength(5);
    }
  });

  it("levels are numbered 1–5 consecutively", () => {
    for (const dim of SKILL_DIMENSIONS) {
      const levels = DIMENSION_LEVEL_DEFS[dim];
      levels.forEach((l, i) => {
        expect(l.level).toBe(i + 1);
      });
    }
  });

  it("minScore of each level is one more than maxScore of previous level", () => {
    for (const dim of SKILL_DIMENSIONS) {
      const levels = DIMENSION_LEVEL_DEFS[dim];
      for (let i = 1; i < levels.length; i++) {
        const prev = levels[i - 1];
        const curr = levels[i];
        expect(curr.minScore).toBe((prev.maxScore ?? 0) + 1);
      }
    }
  });

  it("L5 has maxScore null (no upper bound)", () => {
    for (const dim of SKILL_DIMENSIONS) {
      expect(DIMENSION_LEVEL_DEFS[dim][4].maxScore).toBeNull();
    }
  });

  it("every badge has name, icon, rarity, and description", () => {
    for (const dim of SKILL_DIMENSIONS) {
      for (const l of DIMENSION_LEVEL_DEFS[dim]) {
        expect(l.badge.name).toBeTruthy();
        expect(l.badge.icon).toBeTruthy();
        expect(["common", "uncommon", "rare", "epic", "legendary"]).toContain(l.badge.rarity);
        expect(l.badge.description).toBeTruthy();
      }
    }
  });

  it("getDimensionLevels returns the same array as DIMENSION_LEVEL_DEFS", () => {
    for (const dim of SKILL_DIMENSIONS) {
      expect(getDimensionLevels(dim)).toEqual(DIMENSION_LEVEL_DEFS[dim]);
    }
  });
});
