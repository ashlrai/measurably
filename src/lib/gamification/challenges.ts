import type { UserStats } from "./achievements";

export type ChallengeDifficulty = 1 | 2 | 3;

export type ChallengeDimension =
  | "specificity"
  | "contextEngineering"
  | "taskDecomposition"
  | "iterationQuality"
  | "tokenEfficiency"
  | "outputSpecification"
  | "overall";

export interface DailyChallenge {
  id: string;
  title: string;
  description: string;
  dimension: ChallengeDimension;
  targetScore: number;
  reward: string;
  difficulty: ChallengeDifficulty;
}

// ---------------------------------------------------------------------------
// 15 unique daily challenges
// ---------------------------------------------------------------------------

const DAILY_CHALLENGES: DailyChallenge[] = [
  {
    id: "ch_specificity_sprint",
    title: "Specificity Sprint",
    description: "Score 70+ on specificity in your next 3 prompts.",
    dimension: "specificity",
    targetScore: 70,
    reward: "+10 XP & Precision Badge",
    difficulty: 2,
  },
  {
    id: "ch_context_master",
    title: "Context Master",
    description: "Provide background context in every prompt today.",
    dimension: "contextEngineering",
    targetScore: 75,
    reward: "+15 XP & Context Crown",
    difficulty: 2,
  },
  {
    id: "ch_token_optimizer",
    title: "Token Optimizer",
    description: "Keep all prompts under 100 words while scoring 60+.",
    dimension: "tokenEfficiency",
    targetScore: 60,
    reward: "+10 XP & Efficiency Star",
    difficulty: 2,
  },
  {
    id: "ch_multi_tool_day",
    title: "Multi-Tool Day",
    description: "Use 3 different AI tools today.",
    dimension: "overall",
    targetScore: 50,
    reward: "+12 XP & Polyglot Shard",
    difficulty: 1,
  },
  {
    id: "ch_perfect_prompt",
    title: "Perfect Prompt",
    description: "Score 85+ overall on a single prompt.",
    dimension: "overall",
    targetScore: 85,
    reward: "+25 XP & Diamond Prompt Badge",
    difficulty: 3,
  },
  {
    id: "ch_decomposition_drill",
    title: "Decomposition Drill",
    description: "Break a complex task into 3+ sub-prompts, each scoring 60+.",
    dimension: "taskDecomposition",
    targetScore: 60,
    reward: "+12 XP & Architect Badge",
    difficulty: 2,
  },
  {
    id: "ch_iteration_master",
    title: "Iteration Master",
    description: "Refine a single prompt 3 times and improve by 15+ points.",
    dimension: "iterationQuality",
    targetScore: 65,
    reward: "+15 XP & Refiner Badge",
    difficulty: 2,
  },
  {
    id: "ch_output_architect",
    title: "Output Architect",
    description: "Specify exact output format in every prompt today — JSON, tables, or markdown.",
    dimension: "outputSpecification",
    targetScore: 70,
    reward: "+10 XP & Format Star",
    difficulty: 1,
  },
  {
    id: "ch_consistency_king",
    title: "Consistency King",
    description: "Score above 65 on all 6 dimensions in a single prompt.",
    dimension: "overall",
    targetScore: 65,
    reward: "+20 XP & Balance Badge",
    difficulty: 3,
  },
  {
    id: "ch_five_alive",
    title: "Five Alive",
    description: "Score 5 prompts today, each above 55.",
    dimension: "overall",
    targetScore: 55,
    reward: "+10 XP & Volume Badge",
    difficulty: 1,
  },
  {
    id: "ch_context_chain",
    title: "Context Chain",
    description: "Reference previous outputs in 3 consecutive prompts.",
    dimension: "contextEngineering",
    targetScore: 68,
    reward: "+12 XP & Chain Link Badge",
    difficulty: 2,
  },
  {
    id: "ch_role_play",
    title: "Role Play Pro",
    description: "Assign a specific role or persona in every prompt today.",
    dimension: "specificity",
    targetScore: 72,
    reward: "+10 XP & Director Badge",
    difficulty: 1,
  },
  {
    id: "ch_constraint_crafter",
    title: "Constraint Crafter",
    description: "Include at least 3 constraints (word count, tone, audience) per prompt.",
    dimension: "outputSpecification",
    targetScore: 74,
    reward: "+15 XP & Boundary Badge",
    difficulty: 2,
  },
  {
    id: "ch_speed_demon",
    title: "Speed Demon",
    description: "Score 3 prompts above 60 within 30 minutes.",
    dimension: "tokenEfficiency",
    targetScore: 60,
    reward: "+12 XP & Lightning Badge",
    difficulty: 2,
  },
  {
    id: "ch_grandmaster",
    title: "Grandmaster",
    description: "Achieve an average AES of 80+ across all prompts today (min 3).",
    dimension: "overall",
    targetScore: 80,
    reward: "+30 XP & Grandmaster Crown",
    difficulty: 3,
  },
];

// ---------------------------------------------------------------------------
// Weekly challenge types and data (used by achievements page)
// ---------------------------------------------------------------------------

export interface Challenge {
  id: string;
  name: string;
  description: string;
  type: "score" | "volume" | "dimension" | "streak" | "improvement";
  target: number;
  current: number;
  deadline: string;
  reward: string;
}

interface ChallengeDef {
  id: string;
  name: string;
  description: string;
  type: Challenge["type"];
  compute: (stats: UserStats) => { target: number; current: number };
  reward: string;
}

const WEEKLY_CHALLENGE_POOL: ChallengeDef[] = [
  {
    id: "weekly_score_above_60",
    name: "Quality Week",
    description: "Score 20 prompts above AES 60 this week",
    type: "score",
    compute: (s) => ({
      target: 20,
      current: s.currentPes >= 60 ? Math.min(20, Math.round(s.totalPrompts * 0.3)) : 0,
    }),
    reward: "Quality Badge",
  },
  {
    id: "weekly_streak_5",
    name: "Consistent Contributor",
    description: "Maintain a 5-day streak this week",
    type: "streak",
    compute: (s) => ({
      target: 5,
      current: Math.min(5, s.currentStreak),
    }),
    reward: "Streak Freeze",
  },
  {
    id: "weekly_prompts_50",
    name: "Volume Challenge",
    description: "Score 50 prompts this week",
    type: "volume",
    compute: (s) => ({
      target: 50,
      current: Math.min(50, Math.round(s.totalPrompts * 0.08)),
    }),
    reward: "Volume Badge",
  },
  {
    id: "weekly_improve_specificity",
    name: "Precision Focus",
    description: "Improve your Specificity score by 5 points",
    type: "dimension",
    compute: (s) => ({
      target: 5,
      current: Math.min(5, Math.max(0, Math.round(s.pesImprovement30d * 0.4))),
    }),
    reward: "Sharp Shooter Progress",
  },
  {
    id: "weekly_improve_output",
    name: "Output Mastery",
    description: "Improve your Output Specification score by 5 points",
    type: "dimension",
    compute: (s) => ({
      target: 5,
      current: Math.min(5, Math.max(0, Math.round(s.pesImprovement30d * 0.3))),
    }),
    reward: "Format Expert Progress",
  },
  {
    id: "weekly_daily_prompt",
    name: "Daily Commitment",
    description: "Score at least one prompt every day this week",
    type: "streak",
    compute: (s) => ({
      target: 7,
      current: Math.min(7, s.currentStreak),
    }),
    reward: "Streak Freeze",
  },
  {
    id: "weekly_pes_above_70",
    name: "High Standards",
    description: "Score 10 prompts with AES above 70",
    type: "score",
    compute: (s) => ({
      target: 10,
      current: s.currentPes >= 70 ? Math.min(10, Math.round(s.totalPrompts * 0.15)) : 0,
    }),
    reward: "High Standards Badge",
  },
  {
    id: "weekly_all_dims_above_50",
    name: "Balance Check",
    description: "Get all 6 dimensions above 50 this week",
    type: "dimension",
    compute: (s) => {
      const dims = Object.values(s.dimensionScores);
      return {
        target: 6,
        current: dims.filter((d) => d >= 50).length,
      };
    },
    reward: "Well Rounded Progress",
  },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getWeekDeadline(): string {
  const now = new Date();
  const dayOfWeek = now.getDay();
  const daysUntilSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;
  const sunday = new Date(now);
  sunday.setDate(sunday.getDate() + daysUntilSunday);
  sunday.setHours(23, 59, 59, 999);
  return sunday.toISOString();
}

function getWeekSeed(): number {
  const now = new Date();
  const start = new Date(now.getFullYear(), 0, 1);
  const diff = now.getTime() - start.getTime();
  const oneWeek = 7 * 24 * 60 * 60 * 1000;
  return Math.floor(diff / oneWeek);
}

// ---------------------------------------------------------------------------
// Public API — Daily Challenges
// ---------------------------------------------------------------------------

/**
 * Deterministic challenge for a given date. Uses a simple hash of the
 * date string so the same day always returns the same challenge.
 */
export function getTodayChallenge(date: Date = new Date()): DailyChallenge {
  const dateStr = date.toISOString().split("T")[0];
  let hash = 0;
  for (let i = 0; i < dateStr.length; i++) {
    hash = (hash * 31 + dateStr.charCodeAt(i)) | 0;
  }
  const index = Math.abs(hash) % DAILY_CHALLENGES.length;
  return DAILY_CHALLENGES[index];
}

/**
 * Return 7 challenges for the current week (Mon-Sun). Each day gets a
 * deterministic pick.
 */
export function getWeekChallenges(referenceDate: Date = new Date()): DailyChallenge[] {
  const day = referenceDate.getDay();
  const monday = new Date(referenceDate);
  monday.setDate(monday.getDate() - ((day + 6) % 7));

  const week: DailyChallenge[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    d.setDate(d.getDate() + i);
    week.push(getTodayChallenge(d));
  }
  return week;
}

/**
 * Look up a challenge by its id.
 */
export function getChallengeById(id: string): DailyChallenge | undefined {
  return DAILY_CHALLENGES.find((c) => c.id === id);
}

// ---------------------------------------------------------------------------
// Public API — Weekly Challenges (legacy)
// ---------------------------------------------------------------------------

/**
 * Generate this week's challenges tailored to user stats.
 * Returns 3 challenges from the pool, rotated weekly.
 */
export function getWeeklyChallenges(userStats: UserStats): Challenge[] {
  const seed = getWeekSeed();
  const deadline = getWeekDeadline();
  const count = 3;

  const selected: Challenge[] = [];
  for (let i = 0; i < count; i++) {
    const idx = (seed + i) % WEEKLY_CHALLENGE_POOL.length;
    const def = WEEKLY_CHALLENGE_POOL[idx];
    const { target, current } = def.compute(userStats);
    selected.push({
      id: def.id,
      name: def.name,
      description: def.description,
      type: def.type,
      target,
      current: Math.min(current, target),
      deadline,
      reward: def.reward,
    });
  }

  return selected;
}
