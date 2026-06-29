/**
 * @measurably/sdk — Mock client for offline testing.
 *
 * The mock client returns deterministic in-memory responses without making
 * any HTTP calls. Use it in unit tests or CI environments where a live
 * Measurably API is not available.
 *
 * @example
 * ```ts
 * import { createMockClient } from "@measurably/sdk/mock";
 *
 * const client = createMockClient();
 * const result = await client.score.scorePrompt({ prompt: "Test prompt" });
 * // result.overall === 75 (deterministic mock value)
 * ```
 */

import { MeasurablyClient } from "./index.js";
import type {
  ScoreResponse,
  BatchScoreResponse,
  LeaderboardResponse,
  DimensionComparison,
  DimensionTrendsResponse,
  TemplatesListResponse,
  ScoringProfilesResponse,
  AiUsageResponse,
  BatchScoreHistoryResponse,
} from "./types.js";

// ---------------------------------------------------------------------------
// Mock response factories
// ---------------------------------------------------------------------------

function mockScoreResponse(prompt: string): ScoreResponse {
  const len = prompt.length;
  // Deterministic score based on prompt length for predictable tests
  const base = Math.min(90, Math.max(20, Math.round((len / 500) * 60 + 20)));
  return {
    overall: base,
    specificity: base + 3,
    contextEngineering: base - 5,
    taskDecomposition: base + 1,
    iterationQuality: base - 2,
    tokenEfficiency: base + 4,
    outputSpecification: base - 8,
    feedback: "Mock feedback: This is a test response from the mock client.",
  };
}

function mockBatchScoreResponse(prompts: string[]): BatchScoreResponse {
  const results = prompts.map((p, i) => {
    const score = mockScoreResponse(p);
    return {
      index: i,
      prompt: p,
      overall: score.overall,
      dimensions: {
        specificity: score.specificity,
        contextEngineering: score.contextEngineering,
        taskDecomposition: score.taskDecomposition,
        iterationQuality: score.iterationQuality,
        tokenEfficiency: score.tokenEfficiency,
        outputSpecification: score.outputSpecification,
      },
      estimatedTokens: Math.ceil(p.length / 4),
      feedback: score.feedback,
    };
  });

  const overalls = results.map((r) => r.overall);
  const avg = overalls.reduce((a, b) => a + b, 0) / overalls.length;

  return {
    batchId: "mock-batch-id-" + Date.now(),
    promptCount: prompts.length,
    results,
    aggregates: {
      overall: { avg: Math.round(avg * 100) / 100, median: avg, stddev: 5 },
      dimensions: {
        specificity: { avg, median: avg, stddev: 3 },
        contextEngineering: { avg: avg - 5, median: avg - 5, stddev: 4 },
        taskDecomposition: { avg: avg + 1, median: avg + 1, stddev: 2 },
        iterationQuality: { avg: avg - 2, median: avg - 2, stddev: 6 },
        tokenEfficiency: { avg: avg + 4, median: avg + 4, stddev: 3 },
        outputSpecification: { avg: avg - 8, median: avg - 8, stddev: 7 },
      },
      correlationMatrix: {},
      scoreDistribution: [
        { bucket: "60-69", count: Math.floor(prompts.length * 0.4) },
        { bucket: "70-79", count: Math.floor(prompts.length * 0.4) },
        { bucket: "80-89", count: Math.floor(prompts.length * 0.2) },
      ],
    },
    antiPatterns: [],
    cohortPercentile: {
      batchAvg: Math.round(avg * 100) / 100,
      userHistoricalAvg: null,
      percentileRank: null,
      historicalBatchCount: 0,
    },
  };
}

function mockLeaderboardResponse(): LeaderboardResponse {
  return {
    entries: [
      { handle: "alice", avg_aes: 88, prompt_count: 42, momentum_score: 95.5 },
      { handle: "bob", avg_aes: 82, prompt_count: 31, momentum_score: 87.2 },
      { handle: "carol", avg_aes: 79, prompt_count: 25, momentum_score: 80.1 },
    ],
    userEntry: { handle: "mock_user", avg_aes: 75, prompt_count: 10, momentum_score: 72.0 },
    nearby: [],
    meta: {
      period: "current",
      dimension: "overall",
      scoreMinimum: 0,
      limit: 100,
      streakFilter: "none",
    },
  };
}

function mockDimensionComparison(prompts: string[]): DimensionComparison {
  return {
    prompts,
    overallScores: prompts.map((_, i) => 60 + i * 5),
    dimensionMatrix: [
      "specificity",
      "contextEngineering",
      "taskDecomposition",
      "iterationQuality",
      "tokenEfficiency",
      "outputSpecification",
    ].map((dim) => ({
      dimension: dim as import("./types.js").DimensionKey,
      scores: prompts.map((_, i) => 55 + i * 5),
      deltas: prompts.map((_, i) => i * 5),
      percentileRanks: prompts.map((_, i) => Math.round((i / prompts.length) * 100)),
      best: prompts.length - 1,
      worst: 0,
      spread: (prompts.length - 1) * 5,
    })),
    keywordDiffs: prompts.map((_, i) => ({ promptIndex: i, uniqueSignals: [] })),
    patternHeuristics: [],
    bestOverallIndex: prompts.length - 1,
    duplicatesRemoved: 0,
    clusters: [{ clusterLabel: "mock cluster", prompts: prompts.map((_, i) => i), avgScore: 65, variance: 10, representativePrompt: 0 }],
    antiPatterns: [],
  };
}

function mockDimensionTrends(): DimensionTrendsResponse {
  const dims = [
    "specificity",
    "contextEngineering",
    "taskDecomposition",
    "iterationQuality",
    "tokenEfficiency",
    "outputSpecification",
  ] as const;

  return {
    trends: dims.map((dim) => ({
      dimension: dim,
      scores: [60, 65, 70, 68, 72],
      timestamps: [
        "2026-05-01T00:00:00Z",
        "2026-05-08T00:00:00Z",
        "2026-05-15T00:00:00Z",
        "2026-05-22T00:00:00Z",
        "2026-05-29T00:00:00Z",
      ],
      weeklyAverage: [null, null, null, null, 67],
      monthlyAverage: [null, null, null, null, null],
      trendLine: { slope: 2.5, intercept: 60, r2: 0.92 },
      volatility: 4.1,
      bestWeek: { weekStart: "2026-05-27", avg: 72 },
      worstWeek: { weekStart: "2026-04-29", avg: 60 },
    })),
    meta: {
      startDate: "2026-05-01",
      endDate: "2026-05-29",
      totalInteractions: 5,
    },
  };
}

function mockTemplatesList(): TemplatesListResponse {
  return {
    templates: [
      {
        id: "mock-template-1",
        user_id: "mock-user",
        name: "TypeScript Function Generator",
        category: "coding",
        raw_prompt: "You are a TypeScript expert. Write a function that...",
        dimension_weights: {},
        tags: ["coding", "typescript"],
        is_public: true,
        usage_count: 42,
        avg_aes: 78,
        created_at: "2026-01-01T00:00:00Z",
      },
    ],
    total: 1,
    page: 1,
    limit: 20,
  };
}

function mockScoringProfiles(): ScoringProfilesResponse {
  return {
    profiles: [
      {
        id: "mock-profile-1",
        name: "Code-Focused",
        description: "Emphasises specificity and output specification",
        dimension_weights: { specificity: 0.4, outputSpecification: 0.35, contextEngineering: 0.25 },
        preset_templates: [],
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ],
  };
}

function mockAiUsage(): AiUsageResponse {
  return {
    used: 5,
    limit: 30,
    tier: "free",
    resetsAt: new Date(Date.now() + 3600_000).toISOString(),
  };
}

function mockBatchHistory(): BatchScoreHistoryResponse {
  return {
    history: [
      {
        batch_id: "mock-batch-1",
        prompt_count: 10,
        avg_score: 72.5,
        created_at: "2026-05-01T00:00:00Z",
      },
    ],
    total: 1,
  };
}

// ---------------------------------------------------------------------------
// MockMeasurablyClient — wraps MeasurablyClient with overridden methods
// ---------------------------------------------------------------------------

/**
 * A fully mock implementation of MeasurablyClient that returns deterministic
 * in-memory data without any HTTP calls. Ideal for unit testing SDK consumers.
 *
 * All methods are overridden on the returned client instance.
 */
export function createMockClient(): MeasurablyClient {
  const client = new MeasurablyClient({ token: "mock-token", mock: true });

  // Override score endpoints
  client.score.scorePrompt = async (req) => mockScoreResponse(req.prompt);
  client.score.batchScore = async (req) => mockBatchScoreResponse(req.prompts);
  client.score.getBatchHistory = async () => mockBatchHistory();
  client.score.getAiUsage = async () => mockAiUsage();

  // Override leaderboard endpoints
  client.leaderboard.getLeaderboard = async () => mockLeaderboardResponse();
  client.leaderboard.fetchLeaderboardEntry = async () => mockLeaderboardResponse().userEntry;
  client.leaderboard.getDivisions = async () => ({
    boundaries: null,
    divisions: {} as never,
    meta: {
      period: "current",
      total_users: 3,
      computed_at: new Date().toISOString(),
      limit: 100,
    },
  });
  client.leaderboard.getPercentiles = async () => ({
    percentile: 72,
    rank: 14,
    totalUsers: 50,
    score: 75,
  });
  client.leaderboard.getSeasons = async () => ({ seasons: [], current: null });

  // Override analytics endpoints
  client.analytics.compareDimensions = async (req) =>
    mockDimensionComparison(req.prompts);
  client.analytics.getDimensionTrends = async () => mockDimensionTrends();
  client.analytics.getPeerPercentiles = async () => ({
    overall: 72,
    dimensions: {
      specificity: 75,
      contextEngineering: 68,
      taskDecomposition: 70,
      iterationQuality: 65,
      tokenEfficiency: 80,
      outputSpecification: 72,
    },
    sampleSize: 120,
    period: "30d",
  });
  client.analytics.getPatterns = async () => ({
    patterns: [],
    totalPrompts: 0,
    dateRange: { start: "2026-05-01", end: "2026-05-29" },
  });
  client.analytics.detectRegression = async () => ({
    hasRegression: false,
    affectedDimensions: [],
    regressionScore: 0,
    baselineAvg: 72,
    recentAvg: 74,
    message: "No regression detected.",
  });
  client.analytics.calibrateDimensions = async () => ({
    calibrations: {
      specificity: { userAvg: 72, globalAvg: 65, delta: 7, recommendation: "Good! Above global average." },
      contextEngineering: { userAvg: 60, globalAvg: 65, delta: -5, recommendation: "Add more context to your prompts." },
      taskDecomposition: { userAvg: 68, globalAvg: 65, delta: 3, recommendation: "Slightly above average." },
      iterationQuality: { userAvg: 55, globalAvg: 62, delta: -7, recommendation: "Consider iterative refinement." },
      tokenEfficiency: { userAvg: 80, globalAvg: 70, delta: 10, recommendation: "Excellent token efficiency." },
      outputSpecification: { userAvg: 58, globalAvg: 60, delta: -2, recommendation: "Specify output formats more clearly." },
    },
  });
  client.analytics.findSimilarPrompts = async () => ({ similar: [], queryHash: "mock-hash" });
  client.analytics.getTemplateBenchmarks = async (req) => ({
    template_id: req.template_id,
    avgScore: 74,
    p50: 72,
    p90: 88,
    sampleCount: 25,
    dimensionBreakdown: {
      specificity: 75,
      contextEngineering: 68,
      taskDecomposition: 70,
      iterationQuality: 65,
      tokenEfficiency: 80,
      outputSpecification: 72,
    },
  });

  // Override templates endpoints
  client.templates.list = async () => mockTemplatesList();
  client.templates.get = async (id) => ({ ...mockTemplatesList().templates[0], id });
  client.templates.create = async (req) => ({
    success: true,
    template: { ...mockTemplatesList().templates[0], name: req.name, raw_prompt: req.raw_prompt },
  });
  client.templates.getMarketplace = async () => mockTemplatesList();
  client.templates.search = async () => mockTemplatesList();
  client.templates.publish = async (id) => ({
    success: true,
    template: { ...mockTemplatesList().templates[0], id, is_public: true },
  });
  client.templates.rate = async () => ({ success: true, newAvg: 4.5, ratingCount: 12 });

  // Override profiles endpoints
  client.profiles.list = async () => mockScoringProfiles();
  client.profiles.listTeamProfiles = async () => ({ profiles: [] });
  client.profiles.createProfile = async (req) => ({
    profile: {
      id: "mock-profile-new",
      name: req.name,
      description: req.description,
      dimension_weights: req.dimension_weights,
      preset_templates: req.preset_templates ?? [],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  });
  client.profiles.createTeamProfile = async (req) => ({
    profile: {
      id: "mock-team-profile-new",
      team_id: req.team_id,
      role: req.role,
      label: req.label,
      description: req.description,
      dimension_weights: req.dimension_weights,
      is_default: req.is_default ?? false,
      created_by: "mock-user",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  });

  // Override AI endpoints
  client.ai.rewrite = async (req) => ({
    rewritten: `[REWRITTEN] ${req.prompt}`,
    explanation: "Mock rewrite for testing.",
    scoreBefore: 55,
    scoreAfter: 78,
  });
  client.ai.getCoachingTip = async () => ({
    tip: "Add specific constraints to improve clarity.",
    dimension: "specificity",
    estimatedImpact: 12,
  });
  client.ai.submitCoachingFeedback = async () => ({ success: true });
  client.ai.forecastDimension = async (req) => ({
    dimension: req.dimension,
    forecast: Array.from({ length: req.horizon ?? 7 }, (_, i) => ({
      date: new Date(Date.now() + i * 86400_000).toISOString().split("T")[0],
      predicted: 70 + i * 0.5,
      confidence: 0.85,
    })),
    trend: "improving",
  });
  client.ai.coachingCascade = async () => ({
    steps: [
      { dimension: "specificity", suggestion: "Add concrete examples.", estimatedImpact: 15 },
      { dimension: "outputSpecification", suggestion: "Specify output format.", estimatedImpact: 12 },
    ],
  });

  return client;
}
