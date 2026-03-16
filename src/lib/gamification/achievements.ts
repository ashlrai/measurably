export type AchievementTier = "bronze" | "silver" | "gold" | "platinum";

export interface Achievement {
  id: string;
  name: string;
  description: string;
  icon: string;
  tier: AchievementTier;
  unlockedAt?: string;
  progress: number; // 0-100
  requirement: string;
}

export interface AchievementDef {
  id: string;
  name: string;
  description: string;
  icon: string;
  tier: AchievementTier;
  requirement: string;
  /** Return progress 0-100 given user stats */
  check: (stats: UserStats) => number;
}

export interface UserStats {
  currentStreak: number;
  longestStreak: number;
  totalPrompts: number;
  currentPes: number;
  highestPes: number;
  dimensionScores: {
    specificity: number;
    contextEngineering: number;
    taskDecomposition: number;
    iterationQuality: number;
    tokenEfficiency: number;
    outputSpecification: number;
  };
  pesImprovement30d: number; // AES change in last 30 days
  pesImprovementTotal: number;
  toolsUsed: string[];
  hasPerfect100: boolean;
  // Leaderboard & personal records extensions
  personalRecords: { dimension: string; score: number; setAt: string }[];
  suggestionAcceptanceRate: number;
  totalSuggestionsAccepted: number;
  leaderboardRank: number | null;
  leaderboardPercentile: number | null;
  // Time-scoped stats for goals
  dailyPromptCount: number;   // prompts scored today
  weeklyPromptCount: number;  // prompts scored this week
  todayHighScore: number;     // highest individual prompt score today
  weeklyAvgAes: number;       // average AES this week
}

const ACHIEVEMENTS: AchievementDef[] = [
  // --- Streak achievements ---
  {
    id: "streak_3",
    name: "Getting Started",
    description: "3-day prompt streak",
    icon: "Flame",
    tier: "bronze",
    requirement: "Maintain a 3-day streak (5+ scored prompts/day)",
    check: (s) => Math.min(100, Math.round((s.longestStreak / 3) * 100)),
  },
  {
    id: "streak_7",
    name: "Week Warrior",
    description: "7-day prompt streak",
    icon: "Flame",
    tier: "silver",
    requirement: "Maintain a 7-day streak",
    check: (s) => Math.min(100, Math.round((s.longestStreak / 7) * 100)),
  },
  {
    id: "streak_30",
    name: "Monthly Master",
    description: "30-day prompt streak",
    icon: "Flame",
    tier: "gold",
    requirement: "Maintain a 30-day streak",
    check: (s) => Math.min(100, Math.round((s.longestStreak / 30) * 100)),
  },
  {
    id: "streak_100",
    name: "Centurion",
    description: "100-day prompt streak",
    icon: "Crown",
    tier: "platinum",
    requirement: "Maintain a 100-day streak",
    check: (s) => Math.min(100, Math.round((s.longestStreak / 100) * 100)),
  },

  // --- Score achievements ---
  {
    id: "pes_50",
    name: "Above Average",
    description: "Reach AES score of 50",
    icon: "TrendingUp",
    tier: "bronze",
    requirement: "Reach an AES score of 50",
    check: (s) => Math.min(100, Math.round((s.highestPes / 50) * 100)),
  },
  {
    id: "pes_70",
    name: "Skilled Prompter",
    description: "Reach AES score of 70",
    icon: "Star",
    tier: "silver",
    requirement: "Reach an AES score of 70",
    check: (s) => Math.min(100, Math.round((s.highestPes / 70) * 100)),
  },
  {
    id: "pes_85",
    name: "Prompt Architect",
    description: "Reach AES score of 85",
    icon: "Award",
    tier: "gold",
    requirement: "Reach an AES score of 85",
    check: (s) => Math.min(100, Math.round((s.highestPes / 85) * 100)),
  },
  {
    id: "pes_95",
    name: "Prompt Grandmaster",
    description: "Reach AES score of 95",
    icon: "Crown",
    tier: "platinum",
    requirement: "Reach an AES score of 95",
    check: (s) => Math.min(100, Math.round((s.highestPes / 95) * 100)),
  },

  // --- Volume achievements ---
  {
    id: "prompts_100",
    name: "Centenarian",
    description: "Score 100 prompts",
    icon: "MessageSquare",
    tier: "bronze",
    requirement: "Score 100 total prompts",
    check: (s) => Math.min(100, Math.round((s.totalPrompts / 100) * 100)),
  },
  {
    id: "prompts_1000",
    name: "Thousand Club",
    description: "Score 1,000 prompts",
    icon: "MessageSquare",
    tier: "silver",
    requirement: "Score 1,000 total prompts",
    check: (s) => Math.min(100, Math.round((s.totalPrompts / 1000) * 100)),
  },

  // --- Dimension mastery ---
  {
    id: "dim_specificity_80",
    name: "Sharp Shooter",
    description: "Specificity score above 80",
    icon: "Target",
    tier: "silver",
    requirement: "Achieve a Specificity dimension score above 80",
    check: (s) =>
      Math.min(100, Math.round((s.dimensionScores.specificity / 80) * 100)),
  },
  {
    id: "dim_context_80",
    name: "Context King",
    description: "Context Engineering above 80",
    icon: "Shield",
    tier: "silver",
    requirement: "Achieve a Context dimension score above 80",
    check: (s) =>
      Math.min(100, Math.round((s.dimensionScores.contextEngineering / 80) * 100)),
  },
  {
    id: "dim_all_70",
    name: "Well Rounded",
    description: "All 6 dimensions above 70",
    icon: "Sparkles",
    tier: "gold",
    requirement: "Score above 70 in all 6 prompt dimensions",
    check: (s) => {
      const dims = Object.values(s.dimensionScores);
      const above70 = dims.filter((d) => d >= 70).length;
      return Math.min(100, Math.round((above70 / 6) * 100));
    },
  },

  // --- Improvement achievements ---
  {
    id: "improve_10",
    name: "Growing",
    description: "Improve AES by 10 points in a month",
    icon: "TrendingUp",
    tier: "silver",
    requirement: "Improve your average AES by 10 points within 30 days",
    check: (s) =>
      Math.min(100, Math.round((Math.max(0, s.pesImprovement30d) / 10) * 100)),
  },
  {
    id: "improve_25",
    name: "Transformation",
    description: "Improve AES by 25 points total",
    icon: "Zap",
    tier: "gold",
    requirement: "Improve your all-time AES by 25 points from your starting score",
    check: (s) =>
      Math.min(
        100,
        Math.round((Math.max(0, s.pesImprovementTotal) / 25) * 100)
      ),
  },

  // --- Tool diversity ---
  {
    id: "tools_3",
    name: "Polyglot",
    description: "Use 3+ AI tools tracked",
    icon: "Medal",
    tier: "silver",
    requirement: "Track prompts from 3 or more different AI tools",
    check: (s) => Math.min(100, Math.round((s.toolsUsed.length / 3) * 100)),
  },
  {
    id: "tools_claude_code",
    name: "Terminal Operator",
    description: "Track prompts from Claude Code CLI",
    icon: "Zap",
    tier: "bronze",
    requirement: "Score at least one prompt from the Claude Code CLI",
    check: (s) =>
      s.toolsUsed.some(
        (t) => t === "claude-code" || t === "claude_code" || t === "cli"
      )
        ? 100
        : 0,
  },

  // --- Special ---
  {
    id: "first_prompt",
    name: "First Steps",
    description: "Score your first prompt",
    icon: "Star",
    tier: "bronze",
    requirement: "Score your very first prompt",
    check: (s) => (s.totalPrompts >= 1 ? 100 : 0),
  },
  {
    id: "perfect_100",
    name: "Perfection",
    description: "Score a perfect 100 AES",
    icon: "Crown",
    tier: "platinum",
    requirement: "Achieve a perfect AES score of 100 on a single prompt",
    check: (s) => (s.hasPerfect100 ? 100 : Math.min(99, s.highestPes)),
  },

  // --- Personal records & leaderboard achievements ---
  {
    id: "record_breaker",
    name: "Record Breaker",
    description: "Set 3 personal records",
    icon: "Trophy",
    tier: "silver",
    requirement: "Set personal records in 3 different dimensions",
    check: (s) => Math.min(100, Math.round((s.personalRecords.length / 3) * 100)),
  },
  {
    id: "dimension_master",
    name: "Dimension Master",
    description: "Set a PR above 90 in any dimension",
    icon: "Award",
    tier: "gold",
    requirement: "Set a personal record above 90 in any scoring dimension",
    check: (s) => {
      const best = s.personalRecords.reduce((max, pr) => Math.max(max, pr.score), 0);
      return best >= 90 ? 100 : Math.min(99, Math.round((best / 90) * 100));
    },
  },
  {
    id: "suggestion_savant",
    name: "Suggestion Savant",
    description: "Accept 10 coaching suggestions",
    icon: "Lightbulb",
    tier: "silver",
    requirement: "Accept 10 coaching suggestions to improve your prompts",
    check: (s) => Math.min(100, Math.round((s.totalSuggestionsAccepted / 10) * 100)),
  },
  {
    id: "score_climber",
    name: "Score Climber",
    description: "Improve your AES by 15+ points while actively using suggestions",
    icon: "TrendingUp",
    tier: "gold",
    requirement: "Improve your AES by 15+ points while actively using suggestions",
    check: (s) => {
      if (s.totalSuggestionsAccepted === 0) return 0;
      // Gradual progress: partial credit for partial improvement + suggestion usage
      const improvementScore = Math.min(s.pesImprovement30d, 20);
      const suggestionFactor = Math.min(s.totalSuggestionsAccepted / 5, 1); // normalize to 0-1 over 5 suggestions
      return Math.min(100, Math.round((improvementScore / 15) * suggestionFactor * 100));
    },
  },
  {
    id: "top_10_percent",
    name: "Top 10%",
    description: "Reach top 10% on weekly leaderboard",
    icon: "Star",
    tier: "gold",
    requirement: "Reach the top 10% on the weekly leaderboard",
    check: (s) => {
      if (s.leaderboardPercentile === null) return 0;
      return s.leaderboardPercentile >= 90 ? 100 : Math.round((s.leaderboardPercentile / 90) * 100);
    },
  },
  {
    id: "podium_finish",
    name: "Podium Finish",
    description: "Reach top 3 on weekly leaderboard",
    icon: "Crown",
    tier: "platinum",
    requirement: "Finish in the top 3 on the weekly leaderboard",
    check: (s) => {
      if (s.leaderboardRank === null) return 0;
      return s.leaderboardRank <= 3 ? 100 : Math.max(0, Math.round(((10 - s.leaderboardRank) / 7) * 100));
    },
  },
];

/**
 * Evaluate all achievements against user stats and return their current state.
 */
export function checkAchievements(userStats: UserStats): Achievement[] {
  return ACHIEVEMENTS.map((def) => {
    const progress = def.check(userStats);
    return {
      id: def.id,
      name: def.name,
      description: def.description,
      icon: def.icon,
      tier: def.tier,
      progress,
      requirement: def.requirement,
      unlockedAt: progress >= 100 ? new Date().toISOString() : undefined,
    };
  });
}

/**
 * Compare two achievement snapshots and return newly-unlocked ones.
 */
export function getNewlyUnlocked(
  before: Achievement[],
  after: Achievement[]
): Achievement[] {
  const beforeUnlocked = new Set(
    before.filter((a) => a.unlockedAt).map((a) => a.id)
  );
  return after.filter((a) => a.unlockedAt && !beforeUnlocked.has(a.id));
}

/** Get the total number of defined achievements */
export function getTotalAchievementCount(): number {
  return ACHIEVEMENTS.length;
}

// ---------------------------------------------------------------------------
// Database persistence types
// ---------------------------------------------------------------------------

/** Row shape returned from the achievements table */
export interface AchievementRow {
  id: string;
  user_id: string;
  achievement_id: string;
  unlocked_at: string;
  progress: number;
}

/**
 * Merge DB-persisted achievements with freshly computed ones.
 * DB records provide the canonical `unlockedAt` timestamp;
 * computed results provide up-to-date progress for locked achievements.
 */
export function mergeWithDbRecords(
  computed: Achievement[],
  dbRows: AchievementRow[]
): Achievement[] {
  const dbMap = new Map(dbRows.map((r) => [r.achievement_id, r]));
  return computed.map((a) => {
    const row = dbMap.get(a.id);
    if (row) {
      // Already persisted — use the stored unlock timestamp
      return { ...a, progress: 100, unlockedAt: row.unlocked_at };
    }
    return a;
  });
}

/**
 * Given the merged list, find achievements that are newly unlocked
 * (progress >= 100 but not yet in DB).
 */
export function findNewUnlocks(
  merged: Achievement[],
  dbRows: AchievementRow[]
): Achievement[] {
  const persisted = new Set(dbRows.map((r) => r.achievement_id));
  return merged.filter((a) => a.progress >= 100 && !persisted.has(a.id));
}

/** Tier sort order for display */
export const TIER_ORDER: Record<AchievementTier, number> = {
  bronze: 0,
  silver: 1,
  gold: 2,
  platinum: 3,
};

/** Tier colors for styling */
export const TIER_COLORS: Record<AchievementTier, string> = {
  bronze: "text-amber-600",
  silver: "text-slate-300",
  gold: "text-yellow-400",
  platinum: "text-cyan-300",
};

export const TIER_BG: Record<AchievementTier, string> = {
  bronze: "bg-amber-600/15",
  silver: "bg-slate-300/15",
  gold: "bg-yellow-400/15",
  platinum: "bg-cyan-300/15",
};

export const TIER_BORDER: Record<AchievementTier, string> = {
  bronze: "border-amber-600/30",
  silver: "border-slate-300/30",
  gold: "border-yellow-400/30",
  platinum: "border-cyan-300/30",
};
