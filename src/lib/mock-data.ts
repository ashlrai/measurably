// Mock data for dashboard development
// Realistic demo data for Measurably dashboard

export type DailyMetric = {
  date: string;
  avgPes: number;
  promptCount: number;
  tokenUsage: number;
  costEstimate: number;
};

export type ToolType =
  | "chatgpt"
  | "claude"
  | "gemini"
  | "grok"
  | "deepseek"
  | "perplexity"
  | "github-copilot"
  | "microsoft-copilot"
  | "openai-codex"
  | "custom";

export type Interaction = {
  id: string;
  time: string;
  tool: ToolType;
  pesScore: number;
  topDimension: string;
  tip: string;
  prompt: string;
  tokenCount: number;
  rawPrompt?: string | null;
  scoringMethod?: "heuristic" | "llm";
};

export type Session = {
  id: string;
  date: string;
  tool: ToolType;
  startTime: string;
  endTime: string;
  promptCount: number;
  avgPes: number;
  dimensions: DimensionScores;
  interactions: Interaction[];
};

export type DimensionScores = {
  specificity: number;
  contextEngineering: number;
  taskDecomposition: number;
  iterationQuality: number;
  tokenEfficiency: number;
  outputSpecification: number;
};

export type WeeklyInsight = {
  summary: string;
  topPatterns: string[];
  growthOpportunities: { area: string; tip: string; percentile: number }[];
  comparisons: { dimension: string; percentile: number; trend: "up" | "down" | "stable" }[];
};

// Generate 30 days of daily metrics with slight upward trend
function generateDailyMetrics(): DailyMetric[] {
  const metrics: DailyMetric[] = [];
  const today = new Date();
  for (let i = 29; i >= 0; i--) {
    const date = new Date(today);
    date.setDate(date.getDate() - i);
    const base = 48 + (29 - i) * 0.8; // trending upward from ~48 to ~72
    const noise = (Math.sin(i * 1.7) * 8) + (Math.cos(i * 0.9) * 5);
    const avgPes = Math.round(Math.min(95, Math.max(35, base + noise)));
    const promptCount = Math.round(12 + Math.sin(i * 0.8) * 8 + Math.random() * 5);
    const tokenUsage = promptCount * (280 + Math.round(Math.random() * 180));
    metrics.push({
      date: date.toISOString().split("T")[0],
      avgPes,
      promptCount,
      tokenUsage,
      costEstimate: Math.round(tokenUsage * 0.003 * 100) / 100,
    });
  }
  return metrics;
}

export const dailyMetrics: DailyMetric[] = generateDailyMetrics();

export const todayMetrics = {
  pesScore: dailyMetrics[dailyMetrics.length - 1].avgPes,
  totalPrompts: dailyMetrics[dailyMetrics.length - 1].promptCount,
  tokenEfficiency: 82,
  weekOverWeekChange: 7,
};

export const dimensionScores: DimensionScores = {
  specificity: 74,
  contextEngineering: 68,
  taskDecomposition: 55,
  iterationQuality: 42,
  tokenEfficiency: 71,
  outputSpecification: 63,
};

export const dimensionLabels: Record<keyof DimensionScores, string> = {
  specificity: "Specificity",
  contextEngineering: "Context Engineering",
  taskDecomposition: "Task Decomposition",
  iterationQuality: "Iteration Quality",
  tokenEfficiency: "Token Efficiency",
  outputSpecification: "Output Specification",
};

const tools: ToolType[] = ["chatgpt", "claude", "gemini", "grok", "deepseek", "perplexity"];
const dimensions = ["Specificity", "Context Engineering", "Task Decomposition", "Iteration Quality", "Token Efficiency", "Output Specification"];
const tips = [
  "Try specifying the exact output format you need",
  "Add more context about your project goals",
  "Include constraints like word count or tone",
  "Provide an example of your desired output",
  "Set a clear role for the AI assistant",
  "Break complex requests into smaller steps",
  "Mention what you've already tried",
  "Specify the audience for the output",
  "Include success criteria in your prompt",
  "Reference specific frameworks or methodologies",
];

export const recentInteractions: Interaction[] = Array.from({ length: 10 }, (_, i) => {
  const time = new Date();
  time.setMinutes(time.getMinutes() - i * 23 - Math.round(Math.random() * 15));
  const score = Math.round(40 + Math.random() * 45);
  return {
    id: `int-${i}`,
    time: time.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }),
    tool: tools[i % 2],
    pesScore: score,
    topDimension: dimensions[i % 6],
    tip: tips[i % tips.length],
    prompt: `Sample prompt interaction ${i + 1}`,
    tokenCount: 180 + Math.round(Math.random() * 350),
  };
});

// Sessions grouped by day
function generateSessions(): Session[] {
  const sessions: Session[] = [];
  const today = new Date();
  for (let day = 0; day < 7; day++) {
    const date = new Date(today);
    date.setDate(date.getDate() - day);
    const sessionsPerDay = day === 0 ? 3 : 1 + Math.round(Math.random() * 2);
    for (let s = 0; s < sessionsPerDay; s++) {
      const tool = tools[(day + s) % 2];
      const promptCount = 3 + Math.round(Math.random() * 8);
      const avgPes = Math.round(45 + Math.random() * 35);
      const startHour = 8 + s * 3 + Math.round(Math.random() * 2);
      const duration = 15 + Math.round(Math.random() * 45);
      const interactions: Interaction[] = Array.from({ length: promptCount }, (_, pi) => ({
        id: `sess-${day}-${s}-int-${pi}`,
        time: `${startHour}:${String(pi * 5 + 10).padStart(2, "0")}`,
        tool,
        pesScore: Math.round(35 + Math.random() * 50),
        topDimension: dimensions[pi % 6],
        tip: tips[pi % tips.length],
        prompt: `Prompt ${pi + 1} in session`,
        tokenCount: 150 + Math.round(Math.random() * 400),
      }));
      sessions.push({
        id: `sess-${day}-${s}`,
        date: date.toISOString().split("T")[0],
        tool,
        startTime: `${startHour}:00`,
        endTime: `${startHour}:${String(duration).padStart(2, "0")}`,
        promptCount,
        avgPes,
        dimensions: {
          specificity: Math.round(40 + Math.random() * 45),
          contextEngineering: Math.round(40 + Math.random() * 45),
          taskDecomposition: Math.round(30 + Math.random() * 45),
          iterationQuality: Math.round(25 + Math.random() * 45),
          tokenEfficiency: Math.round(45 + Math.random() * 40),
          outputSpecification: Math.round(35 + Math.random() * 45),
        },
        interactions,
      });
    }
  }
  return sessions;
}

export const sessions: Session[] = generateSessions();

export const weeklyInsight: WeeklyInsight = {
  summary:
    "Your specificity improved 12% this week. Try adding more output format specifications to push your AES above 75 consistently.",
  topPatterns: [
    "Strong role framing — you consistently set context for the AI",
    "Good use of follow-up prompts to refine outputs",
    "Effective at breaking complex tasks into steps",
    "Above-average context inclusion in technical prompts",
  ],
  growthOpportunities: [
    {
      area: "Iteration Quality",
      tip: "Include 1-2 concrete examples in your prompts. Users who provide examples score 23% higher on average.",
      percentile: 35,
    },
    {
      area: "Task Decomposition",
      tip: "Add specific constraints like word count, format, or tone. This narrows the AI's output space dramatically.",
      percentile: 42,
    },
    {
      area: "Output Specification",
      tip: "Specify whether you want bullet points, JSON, prose, tables, etc. Be explicit about structure.",
      percentile: 48,
    },
  ],
  comparisons: [
    { dimension: "Specificity", percentile: 72, trend: "up" },
    { dimension: "Context Engineering", percentile: 65, trend: "up" },
    { dimension: "Task Decomposition", percentile: 42, trend: "stable" },
    { dimension: "Iteration Quality", percentile: 35, trend: "down" },
    { dimension: "Token Efficiency", percentile: 70, trend: "up" },
    { dimension: "Output Specification", percentile: 48, trend: "stable" },
  ],
};

export const toolComparison = {
  chatgpt: {
    avgPes: 62,
    totalPrompts: 87,
    avgTokens: 340,
    topDimension: "Context Engineering",
    weakDimension: "Iteration Quality",
    trend: dailyMetrics.map((d, i) => ({
      date: d.date,
      value: Math.round(d.avgPes + (Math.sin(i * 0.5) * 6) - 3),
    })),
  },
  claude: {
    avgPes: 68,
    totalPrompts: 64,
    avgTokens: 290,
    topDimension: "Specificity",
    weakDimension: "Task Decomposition",
    trend: dailyMetrics.map((d, i) => ({
      date: d.date,
      value: Math.round(d.avgPes + (Math.cos(i * 0.5) * 5) + 2),
    })),
  },
};

// Per-dimension trend data
export const dimensionTrends: Record<string, { date: string; value: number }[]> = {
  Specificity: dailyMetrics.map((d, i) => ({ date: d.date, value: Math.round(55 + i * 0.7 + Math.sin(i) * 8) })),
  "Context Engineering": dailyMetrics.map((d, i) => ({ date: d.date, value: Math.round(50 + i * 0.5 + Math.cos(i * 0.8) * 7) })),
  "Task Decomposition": dailyMetrics.map((d, i) => ({ date: d.date, value: Math.round(38 + i * 0.6 + Math.sin(i * 1.2) * 6) })),
  "Iteration Quality": dailyMetrics.map((d, i) => ({ date: d.date, value: Math.round(30 + i * 0.4 + Math.cos(i * 0.6) * 8) })),
  "Token Efficiency": dailyMetrics.map((d, i) => ({ date: d.date, value: Math.round(52 + i * 0.6 + Math.sin(i * 0.9) * 5) })),
  "Output Specification": dailyMetrics.map((d, i) => ({ date: d.date, value: Math.round(42 + i * 0.5 + Math.cos(i * 1.1) * 7) })),
};

// Mock goals — mix of completed and in-progress
import type { Goal } from "@/lib/gamification/goals";

function mockDailyDeadline(): string {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d.toISOString();
}

function mockWeeklyDeadline(): string {
  const now = new Date();
  const dayOfWeek = now.getDay();
  const daysUntilSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;
  const sunday = new Date(now);
  sunday.setDate(sunday.getDate() + daysUntilSunday);
  sunday.setHours(23, 59, 59, 999);
  return sunday.toISOString();
}

// Notification types and mock data
export type NotificationType =
  | "achievement_unlocked"
  | "score_milestone"
  | "streak_update"
  | "weekly_digest"
  | "coaching_tip"
  | "goal_completed";

export type MockNotification = {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  timestamp: string;
  read: boolean;
};

function hoursAgo(h: number): string {
  const d = new Date();
  d.setHours(d.getHours() - h);
  return d.toISOString();
}

function daysAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString();
}

export const mockNotifications: MockNotification[] = [
  {
    id: "notif-1",
    type: "achievement_unlocked",
    title: "Achievement Unlocked: 7-Day Streak",
    message: "You've scored prompts for 7 consecutive days. Keep it going to earn the 14-day badge!",
    timestamp: hoursAgo(1),
    read: false,
  },
  {
    id: "notif-2",
    type: "score_milestone",
    title: "New Personal Best: AES 82",
    message: "Your prompt about API refactoring scored 82 — your highest yet. Strong specificity and context engineering.",
    timestamp: hoursAgo(3),
    read: false,
  },
  {
    id: "notif-3",
    type: "coaching_tip",
    title: "Tip: Boost Your Output Specification",
    message: "Your Output Specification score averages 48. Try specifying format (JSON, table, bullet points) to improve by ~20%.",
    timestamp: hoursAgo(5),
    read: false,
  },
  {
    id: "notif-4",
    type: "goal_completed",
    title: "Goal Complete: Score 3 Prompts Today",
    message: "You hit your daily goal with 4 scored prompts. +5 Bonus XP earned.",
    timestamp: hoursAgo(8),
    read: true,
  },
  {
    id: "notif-5",
    type: "streak_update",
    title: "Streak at Risk Tomorrow",
    message: "You haven't scored a prompt yet today. Log at least one to keep your 7-day streak alive.",
    timestamp: hoursAgo(14),
    read: true,
  },
  {
    id: "notif-6",
    type: "weekly_digest",
    title: "Your Week in Review",
    message: "17 prompts scored, avg AES 64 (+7 vs last week). Specificity improved 12%. Check Insights for the full breakdown.",
    timestamp: daysAgo(1),
    read: true,
  },
  {
    id: "notif-7",
    type: "achievement_unlocked",
    title: "Achievement Unlocked: Polyglot",
    message: "You've now scored prompts from 3 different AI tools. Try 3 more to earn the full Polyglot badge.",
    timestamp: daysAgo(2),
    read: true,
  },
  {
    id: "notif-8",
    type: "score_milestone",
    title: "You Crossed the 50-Prompt Mark",
    message: "Lifetime total: 64 scored prompts. You're 36 away from the Centenarian badge.",
    timestamp: daysAgo(3),
    read: true,
  },
  {
    id: "notif-9",
    type: "coaching_tip",
    title: "Tip: Include Examples in Prompts",
    message: "Users who include 1-2 concrete examples score 23% higher on Iteration Quality. Give it a try.",
    timestamp: daysAgo(4),
    read: true,
  },
  {
    id: "notif-10",
    type: "goal_completed",
    title: "Goal Complete: Improve Weakest Dimension",
    message: "Your Iteration Quality rose 5 points this week. Growth Badge earned!",
    timestamp: daysAgo(5),
    read: true,
  },
];

export const mockGoals: Goal[] = [
  // Daily — completed
  {
    id: "daily_score_3",
    type: "daily",
    title: "Score 3 prompts today",
    description: "Submit and score at least 3 prompts in a single day.",
    target: 3,
    current: 3,
    unit: "prompts",
    deadline: mockDailyDeadline(),
    reward: "+5 Bonus XP",
  },
  // Daily — in progress
  {
    id: "daily_aes_70",
    type: "daily",
    title: "Achieve AES 70+ on a prompt",
    description: "Score at least one prompt with an AES of 70 or higher today.",
    target: 70,
    current: 62,
    unit: "AES",
    deadline: mockDailyDeadline(),
    reward: "Quality Star",
  },
  // Daily — in progress
  {
    id: "daily_tools_2",
    type: "daily",
    title: "Use 2 different AI tools",
    description: "Score prompts from at least 2 different AI tools today.",
    target: 2,
    current: 1,
    unit: "tools",
    deadline: mockDailyDeadline(),
    reward: "+3 Bonus XP",
  },
  // Weekly — in progress
  {
    id: "weekly_avg_65",
    type: "weekly",
    title: "Average AES above 65",
    description: "Maintain a weekly average AES score above 65 across all prompts.",
    target: 65,
    current: 58,
    unit: "AES",
    deadline: mockWeeklyDeadline(),
    reward: "Consistency Badge",
  },
  // Weekly — nearly complete
  {
    id: "weekly_prompts_20",
    type: "weekly",
    title: "Score 20 prompts",
    description: "Score 20 total prompts within the current week.",
    target: 20,
    current: 17,
    unit: "prompts",
    deadline: mockWeeklyDeadline(),
    reward: "+15 Bonus XP",
  },
  // Weekly — completed
  {
    id: "weekly_improve_weakest",
    type: "weekly",
    title: "Improve weakest dimension by 5 points",
    description: "Raise your lowest-scoring dimension by at least 5 points this week.",
    target: 5,
    current: 5,
    unit: "points",
    deadline: mockWeeklyDeadline(),
    reward: "Growth Badge",
  },
  // Milestone — in progress
  {
    id: "milestone_aes_80",
    type: "milestone",
    title: "Hit AES 80 for the first time",
    description: "Achieve an AES score of 80 or higher on any single prompt.",
    target: 80,
    current: 74,
    unit: "AES",
    reward: "Gold Star Achievement",
  },
  // Milestone — completed
  {
    id: "milestone_streak_7",
    type: "milestone",
    title: "7-day streak",
    description: "Maintain an active scoring streak for 7 consecutive days.",
    target: 7,
    current: 7,
    unit: "days",
    reward: "Streak Freeze + 50 XP",
  },
  // Milestone — in progress
  {
    id: "milestone_prompts_100",
    type: "milestone",
    title: "Score 100 prompts total",
    description: "Reach a lifetime total of 100 scored prompts.",
    target: 100,
    current: 64,
    unit: "prompts",
    reward: "Centenarian Badge",
  },
  // Milestone — early progress
  {
    id: "milestone_all_tools",
    type: "milestone",
    title: "Try all supported tools",
    description: "Score at least one prompt from every supported AI tool.",
    target: 6,
    current: 3,
    unit: "tools",
    reward: "Polyglot Badge",
  },
];
