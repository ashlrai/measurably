/**
 * Tests for achievements-v2.ts — Comprehensive Gamification Achievement System
 *
 * Suites:
 *  1.  Dimension mastery (6) — score ≥ 85 unlocks, partial progress below
 *  2.  Velocity badges (4) — 7-day AES improvement thresholds
 *  3.  Consistency streaks (3) — streak length + AES ≥ 75 gating
 *  4.  Pattern badges (5) — each pattern type unlocks its badge
 *  5.  Leaderboard tiers (5) — division ordering + partial progress
 *  6.  Collaboration badges (2) — team score thresholds
 *  7.  Extreme outliers (2) — perfectionist ≥95 / equilibrium exactly 50
 *  8.  Analyst badges (3) — analytics API / export / A/B test counts
 *  9.  checkAchievementsV2 — merge with persisted rows, timestamps
 *  10. findNewUnlocksV2 — only returns achievements not yet persisted
 *  11. checkAchievementUnlocks — end-to-end: stats → new unlocks
 *  12. buildAchievementGraph — shape, sorting, shareUrl construction
 *  13. No false positives — zero-stat user unlocks nothing
 *  14. getTotalAchievementCountV2 — exactly 30 achievements defined
 *  15. Tier constants — TIER_ORDER_V2 ordering, color maps present
 */

import { describe, it, expect } from "vitest";
import {
  checkAchievementsV2,
  findNewUnlocksV2,
  checkAchievementUnlocks,
  buildAchievementGraph,
  getTotalAchievementCountV2,
  getAllAchievementDefs,
  TIER_ORDER_V2,
  TIER_COLORS_V2,
  TIER_BG_V2,
  TIER_BORDER_V2,
  type UserStatsV2,
  type UserAchievementRow,
} from "../achievements-v2";

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** Baseline stats with every condition at zero / false */
function zeroStats(): UserStatsV2 {
  return {
    currentAes: 0,
    highestAes: 0,
    averageAes: 0,
    dimensionAvgScores: {
      specificity: 0,
      contextEngineering: 0,
      taskDecomposition: 0,
      iterationQuality: 0,
      tokenEfficiency: 0,
      outputSpecification: 0,
    },
    aesImprovement7d: 0,
    consistencyStreak7d: false,
    consistencyStreak30d: false,
    consistencyStreak90d: false,
    unlockedPatternTypes: [],
    currentDivision: null,
    collectiveTeamScore: 0,
    sharedTemplateContributions: 0,
    hasScored95Plus: false,
    hasExactly50: false,
    analyticsApiCallCount: 0,
    exportCount: 0,
    abTestCount: 0,
    totalPrompts: 0,
    totalSuggestionsAccepted: 0,
  };
}

function makeRow(achievementId: string): UserAchievementRow {
  return {
    id: `row-${achievementId}`,
    user_id: "user-test",
    achievement_id: achievementId,
    unlocked_at: "2025-01-01T00:00:00Z",
    visibility: "public",
    progress_percent: 100,
  };
}

// ---------------------------------------------------------------------------
// Suite 1: Dimension mastery (6)
// ---------------------------------------------------------------------------

describe("Dimension mastery badges", () => {
  const dimensions: Array<{
    id: string;
    field: keyof UserStatsV2["dimensionAvgScores"];
  }> = [
    { id: "specificity_master", field: "specificity" },
    { id: "context_master", field: "contextEngineering" },
    { id: "decomposition_master", field: "taskDecomposition" },
    { id: "iteration_master", field: "iterationQuality" },
    { id: "token_master", field: "tokenEfficiency" },
    { id: "output_master", field: "outputSpecification" },
  ];

  it.each(dimensions)(
    "$id unlocks at score ≥ 85 ($field)",
    ({ id, field }) => {
      const stats: UserStatsV2 = {
        ...zeroStats(),
        dimensionAvgScores: { ...zeroStats().dimensionAvgScores, [field]: 85 },
      };
      const results = checkAchievementsV2(stats);
      const ach = results.find((a) => a.id === id)!;
      expect(ach.isUnlocked).toBe(true);
      expect(ach.progress).toBe(100);
    }
  );

  it.each(dimensions)(
    "$id is NOT unlocked at score 84 ($field)",
    ({ id, field }) => {
      const stats: UserStatsV2 = {
        ...zeroStats(),
        dimensionAvgScores: { ...zeroStats().dimensionAvgScores, [field]: 84 },
      };
      const results = checkAchievementsV2(stats);
      const ach = results.find((a) => a.id === id)!;
      expect(ach.isUnlocked).toBe(false);
      expect(ach.progress).toBeLessThan(100);
    }
  );

  it("progress is proportional at score 42.5 (50% of 85)", () => {
    const stats: UserStatsV2 = {
      ...zeroStats(),
      dimensionAvgScores: { ...zeroStats().dimensionAvgScores, specificity: 42 },
    };
    const results = checkAchievementsV2(stats);
    const ach = results.find((a) => a.id === "specificity_master")!;
    // Math.round(42/85*100) = Math.round(49.4) = 49
    expect(ach.progress).toBe(49);
    expect(ach.isUnlocked).toBe(false);
  });

  it("all 6 mastery badges unlock when all dimensions hit 85", () => {
    const stats: UserStatsV2 = {
      ...zeroStats(),
      dimensionAvgScores: {
        specificity: 85,
        contextEngineering: 85,
        taskDecomposition: 85,
        iterationQuality: 85,
        tokenEfficiency: 85,
        outputSpecification: 85,
      },
    };
    const results = checkAchievementsV2(stats);
    const masteryIds = dimensions.map((d) => d.id);
    for (const id of masteryIds) {
      expect(results.find((a) => a.id === id)?.isUnlocked).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Suite 2: Velocity badges (4)
// ---------------------------------------------------------------------------

describe("Velocity badges (7-day improvement)", () => {
  const velocityBadges = [
    { id: "velocity_5", threshold: 5 },
    { id: "velocity_10", threshold: 10 },
    { id: "velocity_15", threshold: 15 },
    { id: "velocity_20", threshold: 20 },
  ];

  it.each(velocityBadges)(
    "$id unlocks at exactly $threshold points improvement",
    ({ id, threshold }) => {
      const stats: UserStatsV2 = { ...zeroStats(), aesImprovement7d: threshold };
      const results = checkAchievementsV2(stats);
      expect(results.find((a) => a.id === id)?.isUnlocked).toBe(true);
    }
  );

  it.each(velocityBadges)(
    "$id does NOT unlock at $threshold - 1 points improvement",
    ({ id, threshold }) => {
      const stats: UserStatsV2 = {
        ...zeroStats(),
        aesImprovement7d: threshold - 1,
      };
      const results = checkAchievementsV2(stats);
      expect(results.find((a) => a.id === id)?.isUnlocked).toBe(false);
    }
  );

  it("negative improvement gives 0 progress on all velocity badges", () => {
    const stats: UserStatsV2 = { ...zeroStats(), aesImprovement7d: -5 };
    const results = checkAchievementsV2(stats);
    for (const { id } of velocityBadges) {
      expect(results.find((a) => a.id === id)?.progress).toBe(0);
    }
  });

  it("improvement of 22 unlocks all 4 velocity badges", () => {
    const stats: UserStatsV2 = { ...zeroStats(), aesImprovement7d: 22 };
    const results = checkAchievementsV2(stats);
    for (const { id } of velocityBadges) {
      expect(results.find((a) => a.id === id)?.isUnlocked).toBe(true);
    }
  });

  it("progress is capped at 100 even with very high improvement", () => {
    const stats: UserStatsV2 = { ...zeroStats(), aesImprovement7d: 100 };
    const results = checkAchievementsV2(stats);
    for (const { id } of velocityBadges) {
      expect(results.find((a) => a.id === id)?.progress).toBe(100);
    }
  });
});

// ---------------------------------------------------------------------------
// Suite 3: Consistency streaks (3)
// ---------------------------------------------------------------------------

describe("Consistency streak badges", () => {
  it("consistency_7d unlocks when consistencyStreak7d=true", () => {
    const stats: UserStatsV2 = { ...zeroStats(), consistencyStreak7d: true };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "consistency_7d")?.isUnlocked).toBe(true);
  });

  it("consistency_7d does NOT unlock when consistencyStreak7d=false", () => {
    const results = checkAchievementsV2(zeroStats());
    expect(results.find((a) => a.id === "consistency_7d")?.isUnlocked).toBe(false);
  });

  it("consistency_30d unlocks when consistencyStreak30d=true", () => {
    const stats: UserStatsV2 = { ...zeroStats(), consistencyStreak30d: true };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "consistency_30d")?.isUnlocked).toBe(true);
  });

  it("consistency_30d does NOT unlock from 7d streak alone", () => {
    const stats: UserStatsV2 = {
      ...zeroStats(),
      consistencyStreak7d: true,
      consistencyStreak30d: false,
    };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "consistency_30d")?.isUnlocked).toBe(false);
  });

  it("consistency_90d unlocks when consistencyStreak90d=true", () => {
    const stats: UserStatsV2 = { ...zeroStats(), consistencyStreak90d: true };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "consistency_90d")?.isUnlocked).toBe(true);
  });

  it("all 3 streak badges unlock together when all flags true", () => {
    const stats: UserStatsV2 = {
      ...zeroStats(),
      consistencyStreak7d: true,
      consistencyStreak30d: true,
      consistencyStreak90d: true,
    };
    const results = checkAchievementsV2(stats);
    for (const id of ["consistency_7d", "consistency_30d", "consistency_90d"]) {
      expect(results.find((a) => a.id === id)?.isUnlocked).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Suite 4: Pattern badges (5)
// ---------------------------------------------------------------------------

describe("Pattern badges", () => {
  const patterns: Array<{ id: string; pattern: string }> = [
    { id: "pattern_code_gen", pattern: "code-gen" },
    { id: "pattern_creative_writing", pattern: "creative-writing" },
    { id: "pattern_debugging", pattern: "debugging" },
    { id: "pattern_role_assignment", pattern: "role-assignment" },
    { id: "pattern_iterative_refinement", pattern: "iterative-refinement" },
  ];

  it.each(patterns)(
    "$id unlocks when $pattern is in unlockedPatternTypes",
    ({ id, pattern }) => {
      const stats: UserStatsV2 = {
        ...zeroStats(),
        unlockedPatternTypes: [pattern as UserStatsV2["unlockedPatternTypes"][number]],
      };
      const results = checkAchievementsV2(stats);
      expect(results.find((a) => a.id === id)?.isUnlocked).toBe(true);
    }
  );

  it.each(patterns)(
    "$id does NOT unlock when $pattern is absent",
    ({ id, pattern }) => {
      // Include all other patterns, exclude this one
      const otherPatterns = patterns
        .map((p) => p.pattern)
        .filter((p) => p !== pattern) as UserStatsV2["unlockedPatternTypes"];
      const stats: UserStatsV2 = {
        ...zeroStats(),
        unlockedPatternTypes: otherPatterns,
      };
      const results = checkAchievementsV2(stats);
      expect(results.find((a) => a.id === id)?.isUnlocked).toBe(false);
    }
  );

  it("all 5 pattern badges unlock when all patterns are present", () => {
    const stats: UserStatsV2 = {
      ...zeroStats(),
      unlockedPatternTypes: [
        "code-gen",
        "creative-writing",
        "debugging",
        "role-assignment",
        "iterative-refinement",
      ],
    };
    const results = checkAchievementsV2(stats);
    for (const { id } of patterns) {
      expect(results.find((a) => a.id === id)?.isUnlocked).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Suite 5: Leaderboard tiers (5)
// ---------------------------------------------------------------------------

describe("Leaderboard tier badges", () => {
  it("lb_bronze unlocks at bronze division", () => {
    const stats: UserStatsV2 = { ...zeroStats(), currentDivision: "bronze" };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "lb_bronze")?.isUnlocked).toBe(true);
  });

  it("lb_silver unlocks at silver division", () => {
    const stats: UserStatsV2 = { ...zeroStats(), currentDivision: "silver" };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "lb_silver")?.isUnlocked).toBe(true);
  });

  it("lb_gold unlocks at gold division", () => {
    const stats: UserStatsV2 = { ...zeroStats(), currentDivision: "gold" };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "lb_gold")?.isUnlocked).toBe(true);
  });

  it("lb_platinum unlocks at platinum division", () => {
    const stats: UserStatsV2 = { ...zeroStats(), currentDivision: "platinum" };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "lb_platinum")?.isUnlocked).toBe(true);
  });

  it("lb_diamond unlocks at diamond division", () => {
    const stats: UserStatsV2 = { ...zeroStats(), currentDivision: "diamond" };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "lb_diamond")?.isUnlocked).toBe(true);
  });

  it("higher division unlocks all lower tier badges too", () => {
    const stats: UserStatsV2 = { ...zeroStats(), currentDivision: "diamond" };
    const results = checkAchievementsV2(stats);
    for (const id of ["lb_bronze", "lb_silver", "lb_gold", "lb_platinum", "lb_diamond"]) {
      expect(results.find((a) => a.id === id)?.isUnlocked).toBe(true);
    }
  });

  it("no division unlocks nothing", () => {
    const results = checkAchievementsV2(zeroStats());
    for (const id of ["lb_bronze", "lb_silver", "lb_gold", "lb_platinum", "lb_diamond"]) {
      expect(results.find((a) => a.id === id)?.isUnlocked).toBe(false);
    }
  });

  it("lb_silver has partial progress at bronze division", () => {
    const stats: UserStatsV2 = { ...zeroStats(), currentDivision: "bronze" };
    const results = checkAchievementsV2(stats);
    const ach = results.find((a) => a.id === "lb_silver")!;
    expect(ach.isUnlocked).toBe(false);
    expect(ach.progress).toBeGreaterThan(0);
    expect(ach.progress).toBeLessThan(100);
  });
});

// ---------------------------------------------------------------------------
// Suite 6: Collaboration badges (2)
// ---------------------------------------------------------------------------

describe("Collaboration badges", () => {
  it("collab_team_100 unlocks at collectiveTeamScore = 100", () => {
    const stats: UserStatsV2 = { ...zeroStats(), collectiveTeamScore: 100 };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "collab_team_100")?.isUnlocked).toBe(true);
  });

  it("collab_team_100 does NOT unlock at score 99", () => {
    const stats: UserStatsV2 = { ...zeroStats(), collectiveTeamScore: 99 };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "collab_team_100")?.isUnlocked).toBe(false);
  });

  it("collab_team_500 unlocks at collectiveTeamScore = 500", () => {
    const stats: UserStatsV2 = { ...zeroStats(), collectiveTeamScore: 500 };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "collab_team_500")?.isUnlocked).toBe(true);
  });

  it("collab_team_500 does NOT unlock at score 100", () => {
    const stats: UserStatsV2 = { ...zeroStats(), collectiveTeamScore: 100 };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "collab_team_500")?.isUnlocked).toBe(false);
  });

  it("collab_team_500 progress is proportional at score 250 (50%)", () => {
    const stats: UserStatsV2 = { ...zeroStats(), collectiveTeamScore: 250 };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "collab_team_500")?.progress).toBe(50);
  });
});

// ---------------------------------------------------------------------------
// Suite 7: Extreme outliers (2)
// ---------------------------------------------------------------------------

describe("Extreme outlier badges", () => {
  it("perfectionist unlocks when hasScored95Plus=true", () => {
    const stats: UserStatsV2 = { ...zeroStats(), hasScored95Plus: true, highestAes: 95 };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "perfectionist")?.isUnlocked).toBe(true);
  });

  it("perfectionist does NOT unlock when hasScored95Plus=false and highestAes=94", () => {
    const stats: UserStatsV2 = {
      ...zeroStats(),
      hasScored95Plus: false,
      highestAes: 94,
    };
    const results = checkAchievementsV2(stats);
    const ach = results.find((a) => a.id === "perfectionist")!;
    expect(ach.isUnlocked).toBe(false);
    expect(ach.progress).toBeLessThan(100);
  });

  it("perfectionist progress is capped at 99 when score < 95 and flag false", () => {
    const stats: UserStatsV2 = {
      ...zeroStats(),
      hasScored95Plus: false,
      highestAes: 80,
    };
    const results = checkAchievementsV2(stats);
    const ach = results.find((a) => a.id === "perfectionist")!;
    // min(99, round(80/95*100)) = min(99, 84) = 84
    expect(ach.progress).toBe(84);
    expect(ach.progress).toBeLessThan(100);
  });

  it("equilibrium unlocks when hasExactly50=true", () => {
    const stats: UserStatsV2 = { ...zeroStats(), hasExactly50: true };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "equilibrium")?.isUnlocked).toBe(true);
  });

  it("equilibrium does NOT unlock when hasExactly50=false", () => {
    const results = checkAchievementsV2(zeroStats());
    expect(results.find((a) => a.id === "equilibrium")?.isUnlocked).toBe(false);
  });

  it("equilibrium has 0 progress when not set (no partial progress)", () => {
    const stats: UserStatsV2 = { ...zeroStats(), currentAes: 55 };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "equilibrium")?.progress).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Suite 8: Analyst badges (3)
// ---------------------------------------------------------------------------

describe("Analyst badges", () => {
  it("analyst_api unlocks at analyticsApiCallCount = 5", () => {
    const stats: UserStatsV2 = { ...zeroStats(), analyticsApiCallCount: 5 };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "analyst_api")?.isUnlocked).toBe(true);
  });

  it("analyst_api does NOT unlock at count 4", () => {
    const stats: UserStatsV2 = { ...zeroStats(), analyticsApiCallCount: 4 };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "analyst_api")?.isUnlocked).toBe(false);
  });

  it("analyst_api progress is 80% at count 4", () => {
    const stats: UserStatsV2 = { ...zeroStats(), analyticsApiCallCount: 4 };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "analyst_api")?.progress).toBe(80);
  });

  it("analyst_export unlocks at exportCount = 3", () => {
    const stats: UserStatsV2 = { ...zeroStats(), exportCount: 3 };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "analyst_export")?.isUnlocked).toBe(true);
  });

  it("analyst_export does NOT unlock at exportCount = 2", () => {
    const stats: UserStatsV2 = { ...zeroStats(), exportCount: 2 };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "analyst_export")?.isUnlocked).toBe(false);
  });

  it("analyst_ab_test unlocks at abTestCount = 10", () => {
    const stats: UserStatsV2 = { ...zeroStats(), abTestCount: 10 };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "analyst_ab_test")?.isUnlocked).toBe(true);
  });

  it("analyst_ab_test does NOT unlock at abTestCount = 9", () => {
    const stats: UserStatsV2 = { ...zeroStats(), abTestCount: 9 };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "analyst_ab_test")?.isUnlocked).toBe(false);
  });

  it("analyst_ab_test progress is 90% at abTestCount = 9", () => {
    const stats: UserStatsV2 = { ...zeroStats(), abTestCount: 9 };
    const results = checkAchievementsV2(stats);
    expect(results.find((a) => a.id === "analyst_ab_test")?.progress).toBe(90);
  });
});

// ---------------------------------------------------------------------------
// Suite 9: checkAchievementsV2 — persistence merge
// ---------------------------------------------------------------------------

describe("checkAchievementsV2 — persisted row merge", () => {
  it("uses stored unlocked_at timestamp for already-persisted achievements", () => {
    const persistedAt = "2024-06-01T12:00:00Z";
    const row = makeRow("specificity_master");
    row.unlocked_at = persistedAt;

    const results = checkAchievementsV2(zeroStats(), [row]);
    const ach = results.find((a) => a.id === "specificity_master")!;
    expect(ach.isUnlocked).toBe(true);
    expect(ach.unlockedAt).toBe(persistedAt);
    expect(ach.progress).toBe(100);
  });

  it("does NOT override persisted unlock even when live stats show 0 progress", () => {
    const row = makeRow("velocity_20");
    // Stats show no improvement — but DB says it was already unlocked
    const results = checkAchievementsV2(zeroStats(), [row]);
    expect(results.find((a) => a.id === "velocity_20")?.isUnlocked).toBe(true);
  });

  it("assigns current timestamp for newly computed unlocks (no persisted row)", () => {
    const before = Date.now();
    const stats: UserStatsV2 = { ...zeroStats(), aesImprovement7d: 20 };
    const results = checkAchievementsV2(stats, []);
    const ach = results.find((a) => a.id === "velocity_20")!;
    expect(ach.isUnlocked).toBe(true);
    expect(ach.unlockedAt).toBeDefined();
    const unlockTime = new Date(ach.unlockedAt!).getTime();
    expect(unlockTime).toBeGreaterThanOrEqual(before);
  });

  it("unlockedAt is undefined for locked achievements", () => {
    const results = checkAchievementsV2(zeroStats(), []);
    const locked = results.filter((a) => !a.isUnlocked);
    for (const a of locked) {
      expect(a.unlockedAt).toBeUndefined();
    }
  });

  it("all returned achievements have required fields", () => {
    const results = checkAchievementsV2(zeroStats(), []);
    for (const a of results) {
      expect(typeof a.id).toBe("string");
      expect(typeof a.name).toBe("string");
      expect(typeof a.description).toBe("string");
      expect(typeof a.icon).toBe("string");
      expect(typeof a.tier).toBe("string");
      expect(typeof a.category).toBe("string");
      expect(typeof a.requirement).toBe("string");
      expect(typeof a.progress).toBe("number");
      expect(typeof a.isUnlocked).toBe("boolean");
      expect(a.progress).toBeGreaterThanOrEqual(0);
      expect(a.progress).toBeLessThanOrEqual(100);
    }
  });
});

// ---------------------------------------------------------------------------
// Suite 10: findNewUnlocksV2
// ---------------------------------------------------------------------------

describe("findNewUnlocksV2", () => {
  it("returns achievements that are unlocked but not in DB rows", () => {
    const stats: UserStatsV2 = { ...zeroStats(), aesImprovement7d: 20 };
    const evaluated = checkAchievementsV2(stats, []);
    const newUnlocks = findNewUnlocksV2(evaluated, []);
    const ids = newUnlocks.map((a) => a.id);
    // velocity_5, _10, _15, _20 should all be new unlocks
    expect(ids).toContain("velocity_5");
    expect(ids).toContain("velocity_20");
  });

  it("does NOT return achievements already in DB rows", () => {
    const stats: UserStatsV2 = { ...zeroStats(), aesImprovement7d: 20 };
    const evaluated = checkAchievementsV2(stats, []);
    const alreadyPersisted = [makeRow("velocity_5"), makeRow("velocity_10")];
    const newUnlocks = findNewUnlocksV2(evaluated, alreadyPersisted);
    const ids = newUnlocks.map((a) => a.id);
    expect(ids).not.toContain("velocity_5");
    expect(ids).not.toContain("velocity_10");
    // But _15 and _20 are still new
    expect(ids).toContain("velocity_15");
    expect(ids).toContain("velocity_20");
  });

  it("returns empty array when all unlocked achievements are already persisted", () => {
    const stats: UserStatsV2 = { ...zeroStats(), aesImprovement7d: 5 };
    const evaluated = checkAchievementsV2(stats, []);
    const unlocked = evaluated.filter((a) => a.isUnlocked);
    const allRows = unlocked.map((a) => makeRow(a.id));
    const newUnlocks = findNewUnlocksV2(evaluated, allRows);
    expect(newUnlocks).toHaveLength(0);
  });

  it("returns empty array when nothing is unlocked", () => {
    const evaluated = checkAchievementsV2(zeroStats(), []);
    const newUnlocks = findNewUnlocksV2(evaluated, []);
    expect(newUnlocks).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Suite 11: checkAchievementUnlocks (end-to-end)
// ---------------------------------------------------------------------------

describe("checkAchievementUnlocks", () => {
  it("returns only newly unlocked achievements (not already in DB)", () => {
    const stats: UserStatsV2 = {
      ...zeroStats(),
      hasScored95Plus: true,
      highestAes: 95,
      aesImprovement7d: 5,
    };
    const persisted = [makeRow("velocity_5")]; // velocity_5 already stored
    const newUnlocks = checkAchievementUnlocks(stats, persisted);
    const ids = newUnlocks.map((a) => a.id);
    expect(ids).toContain("perfectionist");
    expect(ids).not.toContain("velocity_5"); // already persisted
  });

  it("returns empty array when stats unlock nothing new", () => {
    const newUnlocks = checkAchievementUnlocks(zeroStats(), []);
    expect(newUnlocks).toHaveLength(0);
  });

  it("all returned unlocks have isUnlocked=true", () => {
    const stats: UserStatsV2 = { ...zeroStats(), aesImprovement7d: 20 };
    const newUnlocks = checkAchievementUnlocks(stats, []);
    for (const a of newUnlocks) {
      expect(a.isUnlocked).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Suite 12: buildAchievementGraph
// ---------------------------------------------------------------------------

describe("buildAchievementGraph", () => {
  it("returns correct totalUnlocked and totalAvailable", () => {
    const stats: UserStatsV2 = { ...zeroStats(), aesImprovement7d: 20 };
    const evaluated = checkAchievementsV2(stats, []);
    const graph = buildAchievementGraph(evaluated, "https://app.example.com/achievements");
    expect(graph.totalAvailable).toBe(getTotalAchievementCountV2());
    expect(graph.totalUnlocked).toBe(evaluated.filter((a) => a.isUnlocked).length);
  });

  it("nextMilestones contains at most 5 entries", () => {
    const stats: UserStatsV2 = {
      ...zeroStats(),
      aesImprovement7d: 3, // partial progress on velocity badges
      analyticsApiCallCount: 2,
      exportCount: 1,
      abTestCount: 5,
      collectiveTeamScore: 50,
    };
    const evaluated = checkAchievementsV2(stats, []);
    const graph = buildAchievementGraph(evaluated, "https://app.example.com/achievements");
    expect(graph.nextMilestones.length).toBeLessThanOrEqual(5);
  });

  it("nextMilestones are sorted by progressPercent descending", () => {
    const stats: UserStatsV2 = {
      ...zeroStats(),
      aesImprovement7d: 8, // velocity_5 unlocked, velocity_10 at 80%
      analyticsApiCallCount: 4, // analyst_api at 80%
      exportCount: 2,
      abTestCount: 9,
    };
    const evaluated = checkAchievementsV2(stats, []);
    const graph = buildAchievementGraph(evaluated, "https://app.example.com/achievements");
    for (let i = 1; i < graph.nextMilestones.length; i++) {
      expect(graph.nextMilestones[i - 1].progressPercent).toBeGreaterThanOrEqual(
        graph.nextMilestones[i].progressPercent
      );
    }
  });

  it("recentUnlocks contains at most 10 entries", () => {
    // Unlock many achievements at once
    const stats: UserStatsV2 = {
      ...zeroStats(),
      aesImprovement7d: 20,
      consistencyStreak7d: true,
      consistencyStreak30d: true,
      consistencyStreak90d: true,
      hasScored95Plus: true,
      highestAes: 95,
      hasExactly50: true,
      analyticsApiCallCount: 5,
      exportCount: 3,
      abTestCount: 10,
      collectiveTeamScore: 500,
      currentDivision: "diamond",
      unlockedPatternTypes: [
        "code-gen",
        "creative-writing",
        "debugging",
        "role-assignment",
        "iterative-refinement",
      ],
    };
    const evaluated = checkAchievementsV2(stats, []);
    const graph = buildAchievementGraph(evaluated, "https://app.example.com/achievements");
    expect(graph.recentUnlocks.length).toBeLessThanOrEqual(10);
  });

  it("recentUnlocks each have a shareUrl containing the base URL and achievement id", () => {
    const stats: UserStatsV2 = { ...zeroStats(), hasExactly50: true };
    const evaluated = checkAchievementsV2(stats, []);
    const graph = buildAchievementGraph(evaluated, "https://app.example.com/achievements");
    for (const unlock of graph.recentUnlocks) {
      expect(unlock.shareUrl).toContain("https://app.example.com/achievements");
      expect(unlock.shareUrl).toContain(unlock.achievementId);
    }
  });

  it("allAchievements is included when includeAll=true", () => {
    const evaluated = checkAchievementsV2(zeroStats(), []);
    const graph = buildAchievementGraph(evaluated, "https://app.example.com/achievements", true);
    expect(graph.allAchievements).toBeDefined();
    expect(graph.allAchievements!.length).toBe(getTotalAchievementCountV2());
  });

  it("allAchievements is undefined when includeAll=false (default)", () => {
    const evaluated = checkAchievementsV2(zeroStats(), []);
    const graph = buildAchievementGraph(evaluated, "https://app.example.com/achievements");
    expect(graph.allAchievements).toBeUndefined();
  });

  it("nextMilestones only includes achievements with progress > 0", () => {
    const evaluated = checkAchievementsV2(zeroStats(), []);
    const graph = buildAchievementGraph(evaluated, "https://app.example.com/achievements");
    for (const m of graph.nextMilestones) {
      expect(m.progressPercent).toBeGreaterThan(0);
    }
  });
});

// ---------------------------------------------------------------------------
// Suite 13: No false positives — zero-stat user
// ---------------------------------------------------------------------------

describe("No false positives with zero stats", () => {
  it("zero-stat user unlocks no achievements", () => {
    const results = checkAchievementsV2(zeroStats(), []);
    const unlocked = results.filter((a) => a.isUnlocked);
    expect(unlocked).toHaveLength(0);
  });

  it("all progress values are 0 for zero-stat user", () => {
    const results = checkAchievementsV2(zeroStats(), []);
    for (const a of results) {
      expect(a.progress).toBe(0);
    }
  });

  it("no achievement has progress > 100", () => {
    // Test with extreme stats to verify capping
    const stats: UserStatsV2 = {
      ...zeroStats(),
      aesImprovement7d: 999,
      analyticsApiCallCount: 999,
      exportCount: 999,
      abTestCount: 999,
      collectiveTeamScore: 9999,
      dimensionAvgScores: {
        specificity: 100,
        contextEngineering: 100,
        taskDecomposition: 100,
        iterationQuality: 100,
        tokenEfficiency: 100,
        outputSpecification: 100,
      },
    };
    const results = checkAchievementsV2(stats, []);
    for (const a of results) {
      expect(a.progress).toBeLessThanOrEqual(100);
    }
  });
});

// ---------------------------------------------------------------------------
// Suite 14: Achievement count
// ---------------------------------------------------------------------------

describe("getTotalAchievementCountV2", () => {
  it("returns exactly 30 achievements", () => {
    expect(getTotalAchievementCountV2()).toBe(30);
  });

  it("getAllAchievementDefs returns the same count", () => {
    expect(getAllAchievementDefs()).toHaveLength(30);
  });

  it("all achievement IDs are unique", () => {
    const defs = getAllAchievementDefs();
    const ids = defs.map((d) => d.id);
    const uniqueIds = new Set(ids);
    expect(uniqueIds.size).toBe(ids.length);
  });

  it("all achievement defs have required fields", () => {
    const defs = getAllAchievementDefs();
    for (const def of defs) {
      expect(def.id).toBeTruthy();
      expect(def.name).toBeTruthy();
      expect(def.description).toBeTruthy();
      expect(def.icon).toBeTruthy();
      expect(def.tier).toBeTruthy();
      expect(def.category).toBeTruthy();
      expect(def.requirement).toBeTruthy();
      expect(typeof def.check).toBe("function");
    }
  });

  it("categories cover all 8 expected types", () => {
    const defs = getAllAchievementDefs();
    const categories = new Set(defs.map((d) => d.category));
    const expected = [
      "dimension_mastery",
      "velocity",
      "consistency_streak",
      "pattern",
      "leaderboard_tier",
      "collaboration",
      "extreme_outlier",
      "analyst",
    ];
    for (const cat of expected) {
      expect(categories.has(cat as never)).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Suite 15: Tier constants
// ---------------------------------------------------------------------------

describe("Tier constants", () => {
  it("TIER_ORDER_V2 orders bronze < silver < gold < platinum < diamond", () => {
    expect(TIER_ORDER_V2.bronze).toBeLessThan(TIER_ORDER_V2.silver);
    expect(TIER_ORDER_V2.silver).toBeLessThan(TIER_ORDER_V2.gold);
    expect(TIER_ORDER_V2.gold).toBeLessThan(TIER_ORDER_V2.platinum);
    expect(TIER_ORDER_V2.platinum).toBeLessThan(TIER_ORDER_V2.diamond);
  });

  it("TIER_COLORS_V2 has entries for all 5 tiers", () => {
    for (const tier of ["bronze", "silver", "gold", "platinum", "diamond"] as const) {
      expect(TIER_COLORS_V2[tier]).toBeTruthy();
    }
  });

  it("TIER_BG_V2 has entries for all 5 tiers", () => {
    for (const tier of ["bronze", "silver", "gold", "platinum", "diamond"] as const) {
      expect(TIER_BG_V2[tier]).toBeTruthy();
    }
  });

  it("TIER_BORDER_V2 has entries for all 5 tiers", () => {
    for (const tier of ["bronze", "silver", "gold", "platinum", "diamond"] as const) {
      expect(TIER_BORDER_V2[tier]).toBeTruthy();
    }
  });
});
