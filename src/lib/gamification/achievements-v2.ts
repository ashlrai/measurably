/**
 * achievements-v2.ts — Comprehensive Gamification Achievement System
 *
 * 30+ achievements across 8 categories:
 *   1. Dimension mastery (6) — score ≥ 85 on each dimension
 *   2. Velocity badges (4) — improve avg score by 5/10/15/20 pts in 7 days
 *   3. Consistency streaks (3) — 7/30/90 day streaks at ≥75 AES
 *   4. Pattern badges (5) — unlock 5 different prompt pattern types
 *   5. Leaderboard tiers (5) — Bronze/Silver/Gold/Platinum/Diamond
 *   6. Collaboration badges (2) — collective team score / shared templates
 *   7. Extreme outliers (2) — perfectionist (≥95) / equilibrium (exactly 50)
 *   8. Analyst badges (3) — analytics API usage / exports / A/B tests
 *
 * Replaces the lightweight achievements.ts for achievement-graph queries.
 * The original achievements.ts is retained for backward compatibility.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AchievementTierV2 =
  | "bronze"
  | "silver"
  | "gold"
  | "platinum"
  | "diamond";

export type AchievementCategory =
  | "dimension_mastery"
  | "velocity"
  | "consistency_streak"
  | "pattern"
  | "leaderboard_tier"
  | "collaboration"
  | "extreme_outlier"
  | "analyst";

export type PromptPatternType =
  | "code-gen"
  | "creative-writing"
  | "debugging"
  | "role-assignment"
  | "iterative-refinement";

export const ALL_PROMPT_PATTERNS: PromptPatternType[] = [
  "code-gen",
  "creative-writing",
  "debugging",
  "role-assignment",
  "iterative-refinement",
];

export type LeaderboardDivision =
  | "bronze"
  | "silver"
  | "gold"
  | "platinum"
  | "diamond";

/** Extended user stats required for v2 achievement checks */
export interface UserStatsV2 {
  // Core scores
  currentAes: number;
  highestAes: number;
  averageAes: number;

  // Dimension average scores (0–100 each)
  dimensionAvgScores: {
    specificity: number;
    contextEngineering: number;
    taskDecomposition: number;
    iterationQuality: number;
    tokenEfficiency: number;
    outputSpecification: number;
  };

  // Velocity: AES improvement over the past 7 days
  aesImprovement7d: number;

  // Consistency: days with ≥75 AES in current streak
  consistencyStreak7d: boolean;   // maintained 7+ day streak at ≥75 AES
  consistencyStreak30d: boolean;
  consistencyStreak90d: boolean;

  // Pattern usage
  unlockedPatternTypes: PromptPatternType[];

  // Leaderboard division
  currentDivision: LeaderboardDivision | null;

  // Collaboration
  collectiveTeamScore: number;
  sharedTemplateContributions: number;

  // Extreme outlier conditions
  hasScored95Plus: boolean;
  hasExactly50: boolean; // has a prompt with score exactly 50

  // Analyst conditions
  analyticsApiCallCount: number;
  exportCount: number;
  abTestCount: number;

  // Totals for progress computation
  totalPrompts: number;
  totalSuggestionsAccepted: number;
}

/** A fully resolved achievement (display + progress) */
export interface AchievementV2 {
  id: string;
  name: string;
  description: string;
  icon: string;
  tier: AchievementTierV2;
  category: AchievementCategory;
  requirement: string;
  /** 0–100 progress toward unlock */
  progress: number;
  /** ISO timestamp when unlocked; undefined if not yet unlocked */
  unlockedAt?: string;
  /** Whether progress ≥ 100 */
  isUnlocked: boolean;
  /** Shareability URL stub (filled in by API layer) */
  shareUrl?: string;
}

/** Internal definition — `check` returns 0–100 progress */
export interface AchievementDefV2 {
  id: string;
  name: string;
  description: string;
  icon: string;
  tier: AchievementTierV2;
  category: AchievementCategory;
  requirement: string;
  check: (stats: UserStatsV2) => number;
}

/** DB row shape for the user_achievements table */
export interface UserAchievementRow {
  id: string;
  user_id: string;
  achievement_id: string;
  unlocked_at: string;
  visibility: "public" | "private";
  progress_percent: number;
}

// ---------------------------------------------------------------------------
// Achievement definitions — 30 total
// ---------------------------------------------------------------------------

const ACHIEVEMENTS_V2: AchievementDefV2[] = [
  // -------------------------------------------------------------------------
  // 1. Dimension mastery (6) — avg score ≥ 85 on each dimension
  // -------------------------------------------------------------------------
  {
    id: "specificity_master",
    name: "Specificity Master",
    description: "Achieve an average Specificity score of 85 or higher",
    icon: "Crosshair",
    tier: "gold",
    category: "dimension_mastery",
    requirement: "Average Specificity dimension score ≥ 85",
    check: (s) =>
      Math.min(100, Math.round((s.dimensionAvgScores.specificity / 85) * 100)),
  },
  {
    id: "context_master",
    name: "Context Master",
    description: "Achieve an average Context Engineering score of 85 or higher",
    icon: "Brain",
    tier: "gold",
    category: "dimension_mastery",
    requirement: "Average Context Engineering dimension score ≥ 85",
    check: (s) =>
      Math.min(
        100,
        Math.round((s.dimensionAvgScores.contextEngineering / 85) * 100)
      ),
  },
  {
    id: "decomposition_master",
    name: "Decomposition Master",
    description: "Achieve an average Task Decomposition score of 85 or higher",
    icon: "Workflow",
    tier: "gold",
    category: "dimension_mastery",
    requirement: "Average Task Decomposition dimension score ≥ 85",
    check: (s) =>
      Math.min(
        100,
        Math.round((s.dimensionAvgScores.taskDecomposition / 85) * 100)
      ),
  },
  {
    id: "iteration_master",
    name: "Iteration Master",
    description: "Achieve an average Iteration Quality score of 85 or higher",
    icon: "Infinity",
    tier: "gold",
    category: "dimension_mastery",
    requirement: "Average Iteration Quality dimension score ≥ 85",
    check: (s) =>
      Math.min(
        100,
        Math.round((s.dimensionAvgScores.iterationQuality / 85) * 100)
      ),
  },
  {
    id: "token_master",
    name: "Token Efficiency Master",
    description: "Achieve an average Token Efficiency score of 85 or higher",
    icon: "Gauge",
    tier: "gold",
    category: "dimension_mastery",
    requirement: "Average Token Efficiency dimension score ≥ 85",
    check: (s) =>
      Math.min(
        100,
        Math.round((s.dimensionAvgScores.tokenEfficiency / 85) * 100)
      ),
  },
  {
    id: "output_master",
    name: "Output Specification Master",
    description:
      "Achieve an average Output Specification score of 85 or higher",
    icon: "CheckSquare",
    tier: "gold",
    category: "dimension_mastery",
    requirement: "Average Output Specification dimension score ≥ 85",
    check: (s) =>
      Math.min(
        100,
        Math.round((s.dimensionAvgScores.outputSpecification / 85) * 100)
      ),
  },

  // -------------------------------------------------------------------------
  // 2. Velocity badges (4) — improve avg score by X pts in 7 days
  // -------------------------------------------------------------------------
  {
    id: "velocity_5",
    name: "Rising Star",
    description: "Improve your average AES by 5 points within 7 days",
    icon: "TrendingUp",
    tier: "bronze",
    category: "velocity",
    requirement: "Improve average AES by ≥ 5 points in 7 days",
    check: (s) =>
      Math.min(
        100,
        Math.round((Math.max(0, s.aesImprovement7d) / 5) * 100)
      ),
  },
  {
    id: "velocity_10",
    name: "Fast Climber",
    description: "Improve your average AES by 10 points within 7 days",
    icon: "Rocket",
    tier: "silver",
    category: "velocity",
    requirement: "Improve average AES by ≥ 10 points in 7 days",
    check: (s) =>
      Math.min(
        100,
        Math.round((Math.max(0, s.aesImprovement7d) / 10) * 100)
      ),
  },
  {
    id: "velocity_15",
    name: "Turbo Mode",
    description: "Improve your average AES by 15 points within 7 days",
    icon: "Zap",
    tier: "gold",
    category: "velocity",
    requirement: "Improve average AES by ≥ 15 points in 7 days",
    check: (s) =>
      Math.min(
        100,
        Math.round((Math.max(0, s.aesImprovement7d) / 15) * 100)
      ),
  },
  {
    id: "velocity_20",
    name: "Hyperdrive",
    description: "Improve your average AES by 20 points within 7 days",
    icon: "Flame",
    tier: "platinum",
    category: "velocity",
    requirement: "Improve average AES by ≥ 20 points in 7 days",
    check: (s) =>
      Math.min(
        100,
        Math.round((Math.max(0, s.aesImprovement7d) / 20) * 100)
      ),
  },

  // -------------------------------------------------------------------------
  // 3. Consistency streaks (3) — X-day streak at ≥75 AES
  // -------------------------------------------------------------------------
  {
    id: "consistency_7d",
    name: "Weekly Consistent",
    description: "Maintain a 7-day scoring streak with average AES ≥ 75",
    icon: "Calendar",
    tier: "bronze",
    category: "consistency_streak",
    requirement: "7 consecutive days of scoring with average AES ≥ 75",
    check: (s) => (s.consistencyStreak7d ? 100 : 0),
  },
  {
    id: "consistency_30d",
    name: "Monthly Consistent",
    description: "Maintain a 30-day scoring streak with average AES ≥ 75",
    icon: "CalendarDays",
    tier: "silver",
    category: "consistency_streak",
    requirement: "30 consecutive days of scoring with average AES ≥ 75",
    check: (s) => (s.consistencyStreak30d ? 100 : 0),
  },
  {
    id: "consistency_90d",
    name: "Quarter-Year Consistent",
    description: "Maintain a 90-day scoring streak with average AES ≥ 75",
    icon: "Medal",
    tier: "gold",
    category: "consistency_streak",
    requirement: "90 consecutive days of scoring with average AES ≥ 75",
    check: (s) => (s.consistencyStreak90d ? 100 : 0),
  },

  // -------------------------------------------------------------------------
  // 4. Pattern badges (5) — unlock 5 different prompt pattern types
  // -------------------------------------------------------------------------
  {
    id: "pattern_code_gen",
    name: "Code Craftsman",
    description: "Use the code-generation prompt pattern",
    icon: "Code",
    tier: "bronze",
    category: "pattern",
    requirement: "Score a prompt classified as the 'code-gen' pattern",
    check: (s) =>
      s.unlockedPatternTypes.includes("code-gen") ? 100 : 0,
  },
  {
    id: "pattern_creative_writing",
    name: "Creative Voice",
    description: "Use the creative-writing prompt pattern",
    icon: "PenLine",
    tier: "bronze",
    category: "pattern",
    requirement: "Score a prompt classified as the 'creative-writing' pattern",
    check: (s) =>
      s.unlockedPatternTypes.includes("creative-writing") ? 100 : 0,
  },
  {
    id: "pattern_debugging",
    name: "Bug Hunter",
    description: "Use the debugging prompt pattern",
    icon: "Bug",
    tier: "bronze",
    category: "pattern",
    requirement: "Score a prompt classified as the 'debugging' pattern",
    check: (s) =>
      s.unlockedPatternTypes.includes("debugging") ? 100 : 0,
  },
  {
    id: "pattern_role_assignment",
    name: "Director",
    description: "Use the role-assignment prompt pattern",
    icon: "UserCheck",
    tier: "bronze",
    category: "pattern",
    requirement: "Score a prompt classified as the 'role-assignment' pattern",
    check: (s) =>
      s.unlockedPatternTypes.includes("role-assignment") ? 100 : 0,
  },
  {
    id: "pattern_iterative_refinement",
    name: "Refiner",
    description: "Use the iterative-refinement prompt pattern",
    icon: "IterationCcw",
    tier: "bronze",
    category: "pattern",
    requirement:
      "Score a prompt classified as the 'iterative-refinement' pattern",
    check: (s) =>
      s.unlockedPatternTypes.includes("iterative-refinement") ? 100 : 0,
  },

  // -------------------------------------------------------------------------
  // 5. Leaderboard tiers (5) — reach each division
  // -------------------------------------------------------------------------
  {
    id: "lb_bronze",
    name: "Bronze Division",
    description: "Reach Bronze division on the leaderboard",
    icon: "Shield",
    tier: "bronze",
    category: "leaderboard_tier",
    requirement: "Attain Bronze division ranking",
    check: (s) => {
      const divisionOrder: (LeaderboardDivision | null)[] = [
        null, "bronze", "silver", "gold", "platinum", "diamond",
      ];
      const idx = divisionOrder.indexOf(s.currentDivision);
      return idx >= 1 ? 100 : 0;
    },
  },
  {
    id: "lb_silver",
    name: "Silver Division",
    description: "Reach Silver division on the leaderboard",
    icon: "Shield",
    tier: "silver",
    category: "leaderboard_tier",
    requirement: "Attain Silver division ranking",
    check: (s) => {
      const divisionOrder: (LeaderboardDivision | null)[] = [
        null, "bronze", "silver", "gold", "platinum", "diamond",
      ];
      const idx = divisionOrder.indexOf(s.currentDivision);
      return idx >= 2 ? 100 : idx === 1 ? 50 : 0;
    },
  },
  {
    id: "lb_gold",
    name: "Gold Division",
    description: "Reach Gold division on the leaderboard",
    icon: "Trophy",
    tier: "gold",
    category: "leaderboard_tier",
    requirement: "Attain Gold division ranking",
    check: (s) => {
      const divisionOrder: (LeaderboardDivision | null)[] = [
        null, "bronze", "silver", "gold", "platinum", "diamond",
      ];
      const idx = divisionOrder.indexOf(s.currentDivision);
      return idx >= 3 ? 100 : idx > 0 ? Math.round((idx / 3) * 100) : 0;
    },
  },
  {
    id: "lb_platinum",
    name: "Platinum Division",
    description: "Reach Platinum division on the leaderboard",
    icon: "Crown",
    tier: "platinum",
    category: "leaderboard_tier",
    requirement: "Attain Platinum division ranking",
    check: (s) => {
      const divisionOrder: (LeaderboardDivision | null)[] = [
        null, "bronze", "silver", "gold", "platinum", "diamond",
      ];
      const idx = divisionOrder.indexOf(s.currentDivision);
      return idx >= 4 ? 100 : idx > 0 ? Math.round((idx / 4) * 100) : 0;
    },
  },
  {
    id: "lb_diamond",
    name: "Diamond Division",
    description: "Reach Diamond division — the pinnacle of the leaderboard",
    icon: "Gem",
    tier: "diamond",
    category: "leaderboard_tier",
    requirement: "Attain Diamond division ranking",
    check: (s) => {
      const divisionOrder: (LeaderboardDivision | null)[] = [
        null, "bronze", "silver", "gold", "platinum", "diamond",
      ];
      const idx = divisionOrder.indexOf(s.currentDivision);
      return idx >= 5 ? 100 : idx > 0 ? Math.round((idx / 5) * 100) : 0;
    },
  },

  // -------------------------------------------------------------------------
  // 6. Collaboration badges (2)
  // -------------------------------------------------------------------------
  {
    id: "collab_team_100",
    name: "Team Player",
    description: "Reach a collective team score of 100",
    icon: "Users",
    tier: "silver",
    category: "collaboration",
    requirement: "Collectively contribute to a team score of ≥ 100",
    check: (s) =>
      Math.min(100, Math.round((s.collectiveTeamScore / 100) * 100)),
  },
  {
    id: "collab_team_500",
    name: "Team MVP",
    description: "Reach a collective team score of 500",
    icon: "UsersRound",
    tier: "gold",
    category: "collaboration",
    requirement: "Collectively contribute to a team score of ≥ 500",
    check: (s) =>
      Math.min(100, Math.round((s.collectiveTeamScore / 500) * 100)),
  },

  // -------------------------------------------------------------------------
  // 7. Extreme outliers (2)
  // -------------------------------------------------------------------------
  {
    id: "perfectionist",
    name: "Perfectionist",
    description: "Score 95 or above on an overall prompt score",
    icon: "Star",
    tier: "platinum",
    category: "extreme_outlier",
    requirement: "Achieve an overall AES of ≥ 95 on a single prompt",
    check: (s) => {
      if (s.hasScored95Plus) return 100;
      return Math.min(99, Math.round((s.highestAes / 95) * 100));
    },
  },
  {
    id: "equilibrium",
    name: "Equilibrium",
    description: "Score exactly 50 on an overall prompt — perfectly balanced",
    icon: "Scale",
    tier: "silver",
    category: "extreme_outlier",
    requirement: "Achieve an overall AES of exactly 50 on a single prompt",
    check: (s) => (s.hasExactly50 ? 100 : 0),
  },

  // -------------------------------------------------------------------------
  // 8. Analyst badges (3)
  // -------------------------------------------------------------------------
  {
    id: "analyst_api",
    name: "Data Explorer",
    description: "Use 5 or more distinct analytics API endpoints",
    icon: "BarChart2",
    tier: "silver",
    category: "analyst",
    requirement: "Call 5+ distinct analytics API endpoints",
    check: (s) =>
      Math.min(100, Math.round((s.analyticsApiCallCount / 5) * 100)),
  },
  {
    id: "analyst_export",
    name: "Data Exporter",
    description: "Export your scoring data 3 or more times",
    icon: "Download",
    tier: "bronze",
    category: "analyst",
    requirement: "Export data 3+ times",
    check: (s) =>
      Math.min(100, Math.round((s.exportCount / 3) * 100)),
  },
  {
    id: "analyst_ab_test",
    name: "Experimenter",
    description: "Run 10 or more A/B prompt tests",
    icon: "FlaskConical",
    tier: "gold",
    category: "analyst",
    requirement: "Run 10+ A/B prompt tests",
    check: (s) =>
      Math.min(100, Math.round((s.abTestCount / 10) * 100)),
  },
];

// ---------------------------------------------------------------------------
// Core evaluation functions
// ---------------------------------------------------------------------------

/**
 * Evaluate all 30 achievements against the given user stats.
 * Returns fully resolved AchievementV2 objects (progress + unlock status).
 *
 * `persistedRows` are merged so that already-unlocked achievements
 * preserve their original `unlocked_at` timestamp from the DB.
 */
export function checkAchievementsV2(
  stats: UserStatsV2,
  persistedRows: UserAchievementRow[] = []
): AchievementV2[] {
  const rowMap = new Map(persistedRows.map((r) => [r.achievement_id, r]));

  return ACHIEVEMENTS_V2.map((def) => {
    const persisted = rowMap.get(def.id);

    // If already recorded in DB, honour the stored unlock time
    if (persisted) {
      return {
        id: def.id,
        name: def.name,
        description: def.description,
        icon: def.icon,
        tier: def.tier,
        category: def.category,
        requirement: def.requirement,
        progress: 100,
        unlockedAt: persisted.unlocked_at,
        isUnlocked: true,
      };
    }

    // Otherwise compute live progress
    const progress = def.check(stats);
    const isUnlocked = progress >= 100;
    return {
      id: def.id,
      name: def.name,
      description: def.description,
      icon: def.icon,
      tier: def.tier,
      category: def.category,
      requirement: def.requirement,
      progress,
      unlockedAt: isUnlocked ? new Date().toISOString() : undefined,
      isUnlocked,
    };
  });
}

/**
 * Find achievements that are newly unlocked (progress ≥ 100) but
 * have no corresponding DB row yet — these need to be persisted.
 */
export function findNewUnlocksV2(
  evaluated: AchievementV2[],
  persistedRows: UserAchievementRow[]
): AchievementV2[] {
  const persisted = new Set(persistedRows.map((r) => r.achievement_id));
  return evaluated.filter((a) => a.isUnlocked && !persisted.has(a.id));
}

// ---------------------------------------------------------------------------
// Achievement-graph API shape
// ---------------------------------------------------------------------------

export interface NextMilestone {
  achievementId: string;
  name: string;
  category: AchievementCategory;
  progressPercent: number;
  /** Estimated days remaining (heuristic; null when not computable) */
  daysRemaining: number | null;
}

export interface RecentUnlock {
  achievementId: string;
  name: string;
  tier: AchievementTierV2;
  icon: string;
  unlockedAt: string;
  shareUrl: string;
}

export interface AchievementGraph {
  totalUnlocked: number;
  totalAvailable: number;
  /** Locked achievements closest to completion, top 5 by progress */
  nextMilestones: NextMilestone[];
  /** Most recently unlocked achievements, newest first, up to 10 */
  recentUnlocks: RecentUnlock[];
  /** Full list when requested */
  allAchievements?: AchievementV2[];
}

/**
 * Build the full achievement graph for a user.
 *
 * @param evaluated  — output of checkAchievementsV2()
 * @param baseShareUrl — e.g. "https://app.prompttrackr.com/achievements"
 * @param includeAll — whether to include the full list in the response
 * @param dailyVelocity — optional: estimated pts/day improvement for daysRemaining
 */
export function buildAchievementGraph(
  evaluated: AchievementV2[],
  baseShareUrl: string,
  includeAll = false,
  dailyVelocity = 1
): AchievementGraph {
  const unlocked = evaluated.filter((a) => a.isUnlocked);
  const locked = evaluated.filter((a) => !a.isUnlocked);

  // Top-5 closest to completion (highest progress, non-zero)
  const nextMilestones: NextMilestone[] = locked
    .filter((a) => a.progress > 0)
    .sort((a, b) => b.progress - a.progress)
    .slice(0, 5)
    .map((a) => {
      const remaining = 100 - a.progress;
      const daysRemaining =
        dailyVelocity > 0 ? Math.ceil(remaining / dailyVelocity) : null;
      return {
        achievementId: a.id,
        name: a.name,
        category: a.category,
        progressPercent: a.progress,
        daysRemaining,
      };
    });

  // Most recently unlocked (newest first, up to 10)
  const recentUnlocks: RecentUnlock[] = unlocked
    .filter((a) => a.unlockedAt)
    .sort(
      (a, b) =>
        new Date(b.unlockedAt!).getTime() - new Date(a.unlockedAt!).getTime()
    )
    .slice(0, 10)
    .map((a) => ({
      achievementId: a.id,
      name: a.name,
      tier: a.tier,
      icon: a.icon,
      unlockedAt: a.unlockedAt!,
      shareUrl: `${baseShareUrl}/${a.id}`,
    }));

  return {
    totalUnlocked: unlocked.length,
    totalAvailable: evaluated.length,
    nextMilestones,
    recentUnlocks,
    ...(includeAll ? { allAchievements: evaluated } : {}),
  };
}

// ---------------------------------------------------------------------------
// checkAchievementUnlocks — called from the scoring API after each prompt
// ---------------------------------------------------------------------------

/**
 * Evaluate which new achievements should be unlocked for a user after a new
 * score is recorded.  This is a lightweight synchronous check; the caller is
 * responsible for persisting the returned rows to the DB.
 *
 * @param stats         — current UserStatsV2 snapshot for the user
 * @param persistedRows — rows already stored in user_achievements
 * @returns             — achievements that are newly unlocked (not yet in DB)
 */
export function checkAchievementUnlocks(
  stats: UserStatsV2,
  persistedRows: UserAchievementRow[]
): AchievementV2[] {
  const evaluated = checkAchievementsV2(stats, persistedRows);
  return findNewUnlocksV2(evaluated, persistedRows);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Return all achievement definitions (useful for seeding / docs) */
export function getAllAchievementDefs(): AchievementDefV2[] {
  return [...ACHIEVEMENTS_V2];
}

/** Total number of defined achievements */
export function getTotalAchievementCountV2(): number {
  return ACHIEVEMENTS_V2.length;
}

/** Tier sort order for display */
export const TIER_ORDER_V2: Record<AchievementTierV2, number> = {
  bronze: 0,
  silver: 1,
  gold: 2,
  platinum: 3,
  diamond: 4,
};

/** Tier colours for styling */
export const TIER_COLORS_V2: Record<AchievementTierV2, string> = {
  bronze: "text-amber-600",
  silver: "text-slate-300",
  gold: "text-yellow-400",
  platinum: "text-cyan-300",
  diamond: "text-sky-400",
};

export const TIER_BG_V2: Record<AchievementTierV2, string> = {
  bronze: "bg-amber-600/15",
  silver: "bg-slate-300/15",
  gold: "bg-yellow-400/15",
  platinum: "bg-cyan-300/15",
  diamond: "bg-sky-400/15",
};

export const TIER_BORDER_V2: Record<AchievementTierV2, string> = {
  bronze: "border-amber-600/30",
  silver: "border-slate-300/30",
  gold: "border-yellow-400/30",
  platinum: "border-cyan-300/30",
  diamond: "border-sky-400/30",
};
