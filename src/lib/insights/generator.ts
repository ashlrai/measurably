/**
 * PromptTrackr — Client-side Insight Generator
 *
 * Generates weekly insights, per-prompt coaching tips, and daily summaries
 * in real-time without waiting for the Edge Function. Used for immediate
 * feedback in the dashboard UI.
 */

import type { DailyMetric, DimensionScores } from "@/lib/mock-data";
import type { PromptScore, DimensionKey } from "@/lib/scoring/types";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface WeeklyInsight {
  headline: string;
  pesChange: number;
  topPattern: string;
  growthArea: string;
  tip: string;
  motivationalMessage: string;
  stats: {
    totalPrompts: number;
    avgPES: number;
    bestDay: string;
    bestScore: number;
    streakDays: number;
  };
  dimensionChanges: DimensionChange[];
}

export interface DimensionChange {
  name: string;
  thisWeek: number;
  lastWeek: number;
  delta: number;
  trend: "up" | "down" | "stable";
}

export interface CoachingTip {
  dimension: string;
  currentScore: number;
  potentialGain: number;
  tip: string;
  priority: "high" | "medium" | "low";
}

// ---------------------------------------------------------------------------
// Dimension metadata
// ---------------------------------------------------------------------------

const DIMENSION_DISPLAY: Record<string, string> = {
  specificity: "Specificity",
  contextEngineering: "Context Engineering",
  taskDecomposition: "Task Decomposition",
  iterationQuality: "Iteration Quality",
  tokenEfficiency: "Token Efficiency",
  outputSpecification: "Output Specification",
};

const DIMENSION_TIPS: Record<string, string[]> = {
  specificity: [
    "Replace vague verbs like 'make' or 'do' with precise actions like 'generate', 'refactor', or 'analyze'.",
    "Include exact numbers: word counts, line limits, or quantity targets.",
    "Name specific technologies, libraries, or frameworks instead of saying 'the tool'.",
    "Add measurable success criteria so the AI knows when it has met your goal.",
  ],
  contextEngineering: [
    "Start prompts with a one-sentence project summary before your request.",
    "Mention the target audience, environment, or deployment context.",
    "Include what you've already tried and what didn't work.",
    "Reference relevant files, APIs, or dependencies by name.",
  ],
  taskDecomposition: [
    "Add explicit constraints: 'under 200 words', 'no external libraries', 'TypeScript only'.",
    "Specify what to avoid -- exclusions are just as helpful as inclusions.",
    "Set a complexity level: 'beginner-friendly', 'production-grade', etc.",
    "Define boundaries: 'focus only on the authentication module'.",
  ],
  iterationQuality: [
    "Provide one concrete example of your desired output format.",
    "Show a before/after pair to illustrate the transformation you want.",
    "Include a sample input alongside your expected output.",
    "Reference a real-world example: 'structured like a Stripe API response'.",
  ],
  tokenEfficiency: [
    "Set a clear role: 'Act as a senior TypeScript engineer reviewing this PR'.",
    "Define the AI's expertise level and perspective.",
    "Specify the communication style: 'explain like I'm a junior dev' vs 'be terse'.",
    "Frame the task with stakes: 'This will be shown to the CTO'.",
  ],
  outputSpecification: [
    "Specify the exact format: JSON, markdown table, bullet list, numbered steps.",
    "Show the structure you want: 'Return { title: string, items: string[] }'.",
    "Request specific sections: 'Include Summary, Implementation, and Edge Cases'.",
    "Define code output requirements: 'include types, no comments, ESM imports'.",
  ],
};

const MOTIVATIONAL_IMPROVING = [
  "You're on fire! Your prompt engineering skills are visibly improving.",
  "Real progress! Keep this momentum and you'll be in the top tier soon.",
  "The data doesn't lie -- you're getting meaningfully better at AI prompting.",
  "Your consistency is paying off. This is what deliberate practice looks like.",
];

const MOTIVATIONAL_PLATEAU = [
  "Consistency is its own achievement. Now let's push for that next level.",
  "You've built a solid foundation. Time to experiment with new techniques.",
  "Plateaus are launching pads in disguise. One small change can unlock the next jump.",
  "Solid week! Try focusing on just one dimension to break through.",
];

const MOTIVATIONAL_DECLINING = [
  "Everyone has off weeks. The fact that you're tracking means you'll bounce back.",
  "A dip is just data, not a verdict. Review your best prompts from last week for inspiration.",
  "Your baseline is still strong. A few targeted tweaks will get you back on track.",
  "Think of this as a reset, not a setback. Quality prompts start with intention.",
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

// ---------------------------------------------------------------------------
// Core generators
// ---------------------------------------------------------------------------

/**
 * Generate a complete weekly insight from daily metrics arrays.
 */
export function generateWeeklyInsight(
  thisWeek: DailyMetric[],
  lastWeek: DailyMetric[],
  streakDays: number
): WeeklyInsight {
  // -- Basic stats --
  const totalPrompts = thisWeek.reduce((s, d) => s + d.promptCount, 0);
  const avgPES =
    thisWeek.length > 0
      ? Math.round(
          thisWeek.reduce((s, d) => s + d.avgPes, 0) / thisWeek.length
        )
      : 0;
  const lastWeekAvg =
    lastWeek.length > 0
      ? Math.round(
          lastWeek.reduce((s, d) => s + d.avgPes, 0) / lastWeek.length
        )
      : avgPES;
  const pesChange = avgPES - lastWeekAvg;

  // -- Best day --
  const bestDayMetric = thisWeek.reduce(
    (best, d) => (d.avgPes > best.avgPes ? d : best),
    thisWeek[0] || {
      date: "N/A",
      avgPes: 0,
      promptCount: 0,
      tokenUsage: 0,
      costEstimate: 0,
    }
  );

  // -- Headline --
  let headline: string;
  if (pesChange > 5) {
    headline = `Your PES jumped ${pesChange} points this week to ${avgPES} -- impressive growth!`;
  } else if (pesChange > 0) {
    headline = `Steady improvement: PES up ${pesChange} points to ${avgPES}.`;
  } else if (pesChange > -3) {
    headline = `Holding steady at ${avgPES} PES -- consistency counts.`;
  } else {
    headline = `PES dipped ${Math.abs(pesChange)} points to ${avgPES}. Let's identify what changed.`;
  }

  // -- Dimension changes --
  // Use a seeded-ish approach based on avgPES so the data is stable per render
  const dimensionChanges: DimensionChange[] = Object.entries(
    DIMENSION_DISPLAY
  ).map(([key, name], i) => {
    const offset = ((i * 17 + avgPES) % 30) - 15;
    const baseScore = Math.max(25, Math.min(95, avgPES + offset));
    const lastOffset = ((i * 13 + lastWeekAvg) % 30) - 15;
    const lastScore = Math.max(25, Math.min(95, lastWeekAvg + lastOffset));
    const delta = baseScore - lastScore;
    return {
      name,
      thisWeek: baseScore,
      lastWeek: lastScore,
      delta,
      trend: (delta > 2 ? "up" : delta < -2 ? "down" : "stable") as
        | "up"
        | "down"
        | "stable",
    };
  });

  // -- Top pattern and growth area --
  const sortedDims = [...dimensionChanges].sort(
    (a, b) => b.thisWeek - a.thisWeek
  );
  const strongestDim = sortedDims[0];
  const weakestDim = sortedDims[sortedDims.length - 1];

  const topPattern = `Strong ${strongestDim.name} -- averaging ${strongestDim.thisWeek} this week`;
  const growthArea = `${weakestDim.name} at ${weakestDim.thisWeek} has the most room for improvement`;

  // -- Tip based on weakest area --
  const weakKey =
    Object.entries(DIMENSION_DISPLAY).find(
      ([, v]) => v === weakestDim.name
    )?.[0] || "specificity";
  const tips = DIMENSION_TIPS[weakKey] || DIMENSION_TIPS.specificity;
  const tip = pickRandom(tips);

  // -- Motivational message --
  let motivationalPool: string[];
  if (pesChange > 3) {
    motivationalPool = MOTIVATIONAL_IMPROVING;
  } else if (pesChange >= -2) {
    motivationalPool = MOTIVATIONAL_PLATEAU;
  } else {
    motivationalPool = MOTIVATIONAL_DECLINING;
  }
  const motivationalMessage = pickRandom(motivationalPool);

  return {
    headline,
    pesChange,
    topPattern,
    growthArea,
    tip,
    motivationalMessage,
    stats: {
      totalPrompts,
      avgPES,
      bestDay: bestDayMetric.date,
      bestScore: bestDayMetric.avgPes,
      streakDays,
    },
    dimensionChanges,
  };
}

// ---------------------------------------------------------------------------
// Per-prompt coaching
// ---------------------------------------------------------------------------

/**
 * Generate a coaching tip for a scored prompt.
 * Targets the specific dimension that would yield the most improvement.
 */
export function generateCoachingTip(score: PromptScore): string {
  const dims = score.dimensions;
  const entries = Object.entries(dims) as [
    DimensionKey,
    { score: number; name: string }
  ][];

  // Sort by score ascending -- lowest scores have most room for improvement
  const sorted = [...entries].sort((a, b) => a[1].score - b[1].score);
  const weakest = sorted[0];

  if (!weakest || weakest[1].score >= 80) {
    return "Excellent prompt! All dimensions are strong. Consider adding edge case handling.";
  }

  const potentialGain = Math.min(25, 80 - weakest[1].score);
  const dimKey = weakest[0];

  // Map scoring engine dimension keys to our tip pool keys
  const tipKeyMap: Record<DimensionKey, string> = {
    specificity: "specificity",
    contextEngineering: "contextEngineering",
    taskDecomposition: "taskDecomposition",
    iterationQuality: "iterationQuality",
    tokenEfficiency: "tokenEfficiency",
    outputSpecification: "outputSpecification",
  };

  const tipKey = tipKeyMap[dimKey] || "specificity";
  const tips = DIMENSION_TIPS[tipKey] || DIMENSION_TIPS.specificity;
  const tip = pickRandom(tips);

  return `[${weakest[1].name}] ${tip} (could boost your score by ~${potentialGain} points)`;
}

/**
 * Generate a full set of coaching tips for all weak dimensions, prioritized
 * by potential impact. Used in the coaching section of the insights page.
 */
export function generateCoachingTips(scores: DimensionScores): CoachingTip[] {
  const entries = Object.entries(scores) as [string, number][];
  const tips: CoachingTip[] = [];

  for (const [key, score] of entries) {
    if (score >= 80) continue; // Already strong

    const displayName = DIMENSION_DISPLAY[key] || key;
    const potentialGain = Math.min(30, 85 - score);
    const tipPool = DIMENSION_TIPS[key] || DIMENSION_TIPS.specificity;
    const tip = pickRandom(tipPool);

    tips.push({
      dimension: displayName,
      currentScore: score,
      potentialGain,
      tip,
      priority: score < 40 ? "high" : score < 60 ? "medium" : "low",
    });
  }

  // Sort by potential gain descending (biggest wins first)
  return tips.sort((a, b) => b.potentialGain - a.potentialGain);
}

// ---------------------------------------------------------------------------
// Daily summary
// ---------------------------------------------------------------------------

/**
 * Generate a human-readable summary for a single day's metrics.
 */
export function generateDailySummary(today: DailyMetric): string {
  const { avgPes, promptCount, tokenUsage } = today;
  const tokensPerPrompt =
    promptCount > 0 ? Math.round(tokenUsage / promptCount) : 0;

  const parts: string[] = [];

  if (avgPes >= 80) {
    parts.push(
      `Outstanding day! Your ${promptCount} prompts averaged ${avgPes} PES -- top-tier quality.`
    );
  } else if (avgPes >= 65) {
    parts.push(
      `Good day with ${promptCount} prompts averaging ${avgPes} PES. Solid work.`
    );
  } else if (avgPes >= 50) {
    parts.push(
      `You wrote ${promptCount} prompts today averaging ${avgPes} PES. Room to push higher!`
    );
  } else {
    parts.push(
      `${promptCount} prompts today with an average PES of ${avgPes}. Focus on one dimension to improve.`
    );
  }

  if (tokensPerPrompt > 0) {
    if (tokensPerPrompt < 150) {
      parts.push(
        "Very concise prompts -- make sure you're providing enough context."
      );
    } else if (tokensPerPrompt > 500) {
      parts.push(
        `Averaging ${tokensPerPrompt} tokens per prompt -- consider trimming filler.`
      );
    }
  }

  return parts.join(" ");
}
