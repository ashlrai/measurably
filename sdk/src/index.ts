/**
 * @measurably/sdk
 *
 * Type-safe HTTP client for the Measurably REST API.
 *
 * @example
 * ```ts
 * import { MeasurablyClient } from "@measurably/sdk";
 *
 * const client = new MeasurablyClient({ token: "sbp_..." });
 *
 * // Score a single prompt
 * const score = await client.score.scorePrompt({
 *   prompt: "You are a TypeScript expert. Implement a binary search function with O(log n)...",
 * });
 * console.log(score.overall); // e.g. 78
 *
 * // Get batch analytics
 * const batch = await client.score.batchScore({ prompts: [...] });
 * console.log(batch.aggregates.overall.avg);
 *
 * // Fetch leaderboard entry
 * const entry = await client.leaderboard.fetchLeaderboardEntry("current");
 * console.log(entry?.avg_aes);
 *
 * // Stream dimension coaching
 * for await (const event of client.analytics.streamDimensionInsights({
 *   prompt: "...",
 *   dimension: "specificity",
 * })) {
 *   if (event.type === "delta") process.stdout.write(event.data.token);
 *   if (event.type === "done") break;
 * }
 * ```
 */

export { MeasurablyHttpClient } from "./client.js";

// Endpoint namespaces
export { ScoreEndpoints } from "./endpoints/score.js";
export { LeaderboardEndpoints } from "./endpoints/leaderboard.js";
export { AnalyticsEndpoints } from "./endpoints/analytics.js";
export { TemplatesEndpoints } from "./endpoints/templates.js";
export { ProfilesEndpoints } from "./endpoints/profiles.js";
export { AiEndpoints } from "./endpoints/ai.js";
export { ImportEndpoints } from "./endpoints/import.js";

// All public types
export type {
  // Primitives
  DimensionKey,
  LeaderboardPeriod,
  LeaderboardDimension,
  StreakFilter,
  TemplateCategory,
  Division,
  TeamRole,
  SubscriptionTier,
  DimensionScores,
  // Score
  ScoreRequest,
  ScoreResponse,
  BatchScoreRequest,
  BatchScoreResponse,
  BatchScoreResultItem,
  DimStats,
  AntiPattern,
  AggregateAnalytics,
  CohortPercentile,
  // SSE / stream
  DimensionInsightsStreamRequest,
  SSEDeltaEvent,
  SSEScoresEvent,
  SSETipsEvent,
  SSEDoneEvent,
  SSEErrorEvent,
  SSEEvent,
  // Leaderboard
  LeaderboardEntry,
  LeaderboardResponse,
  LeaderboardQuery,
  UserDivisionEntry,
  DivisionBoundaries,
  LeaderboardDivisionsResponse,
  LeaderboardDivisionsQuery,
  LeaderboardPercentilesResponse,
  LeaderboardSeason,
  LeaderboardSeasonsResponse,
  // Analytics
  DimensionComparisonRow,
  KeywordDiff,
  PatternHeuristic,
  ClusterResult,
  AntiPatternFlag,
  DimensionComparison,
  CompareDimensionsRequest,
  TrendLine,
  WeekStat,
  DimensionTrend,
  DimensionTrendsResponse,
  DimensionTrendsRequest,
  PeerPercentilesResponse,
  PeerPercentilesRequest,
  AnalyticsPatternsResponse,
  RegressionDetectRequest,
  RegressionDetectResponse,
  CalibrateDimensionsRequest,
  CalibrateDimensionsResponse,
  PromptSimilarityRequest,
  SimilarPrompt,
  PromptSimilarityResponse,
  TemplateBenchmarksRequest,
  TemplateBenchmarksResponse,
  // Templates
  PromptTemplate,
  TemplatesListResponse,
  TemplatesListQuery,
  CreateTemplateRequest,
  CreateTemplateResponse,
  // Profiles
  ScoringProfile,
  TeamScoringProfile,
  ScoringProfilesResponse,
  CreateScoringProfileRequest,
  CreateTeamScoringProfileRequest,
  // AI
  RewriteRequest,
  RewriteResponse,
  CoachingTipRequest,
  CoachingTipResponse,
  CoachingFeedbackRequest,
  CoachingFeedbackResponse,
  ForecastDimensionRequest,
  ForecastDimensionResponse,
  // Import/Export
  BatchImportItem,
  BatchImportRequest,
  BatchImportResponse,
  ExportQuery,
  // Batch history / usage
  BatchScoreHistoryRecord,
  BatchScoreHistoryResponse,
  AiUsageResponse,
  // Duels
  Duel,
  CreateDuelRequest,
  CreateDuelResponse,
  // Collaborative scoring
  CollaborativeDimensionVote,
  CollaborativeDimensionAggregate,
  CollaborativeAdjustmentApplied,
  CollaborativeVoteInput,
  CollaborativeAdjustmentInput,
  CollaborativeScoreRequest,
  CollaborativeScoreResponse,
  // Config
  MeasurablyClientConfig,
} from "./types.js";

// Error class (value export)
export { MeasurablyApiError } from "./types.js";

// ---------------------------------------------------------------------------
// Unified MeasurablyClient — the primary entry point
// ---------------------------------------------------------------------------

import { MeasurablyHttpClient } from "./client.js";
import { ScoreEndpoints } from "./endpoints/score.js";
import { LeaderboardEndpoints } from "./endpoints/leaderboard.js";
import { AnalyticsEndpoints } from "./endpoints/analytics.js";
import { TemplatesEndpoints } from "./endpoints/templates.js";
import { ProfilesEndpoints } from "./endpoints/profiles.js";
import { AiEndpoints } from "./endpoints/ai.js";
import { ImportEndpoints } from "./endpoints/import.js";
import type { MeasurablyClientConfig } from "./types.js";

/**
 * Unified Measurably API client.
 *
 * Provides type-safe access to all Measurably REST APIs through namespaced
 * endpoint groups: `score`, `leaderboard`, `analytics`, `templates`,
 * `profiles`, `ai`, and `import`.
 *
 * Features:
 * - Bearer token auth (static string or async factory)
 * - Automatic retry with exponential backoff + jitter for 429/5xx errors
 * - Rate-limit-aware: respects `Retry-After` response header
 * - Request timeout via AbortController
 * - SSE streaming for dimension-insights-stream endpoint
 * - Built-in request validation before sending
 * - Mock mode for offline testing (pass `mock: true`)
 * - ESM + CJS dual build output
 *
 * @example
 * ```ts
 * import { MeasurablyClient } from "@measurably/sdk";
 *
 * const client = new MeasurablyClient({
 *   token: process.env.MEASURABLY_TOKEN!,
 *   baseUrl: "https://app.measurably.dev",  // optional
 *   maxRetries: 3,                           // optional
 *   timeoutMs: 15000,                        // optional
 * });
 *
 * // Convenience methods
 * const score = await client.scorePrompt("You are a TypeScript expert...");
 * const batch = await client.getBatchAnalytics(["prompt 1", "prompt 2"]);
 * const entry = await client.fetchLeaderboardEntry();
 * ```
 */
export class MeasurablyClient {
  /** Low-level HTTP client (for advanced use cases). */
  readonly http: MeasurablyHttpClient;

  /** Scoring endpoints: scorePrompt, batchScore, getBatchHistory, getAiUsage. */
  readonly score: ScoreEndpoints;

  /** Leaderboard endpoints: getLeaderboard, fetchLeaderboardEntry, getDivisions, getPercentiles, getSeasons. */
  readonly leaderboard: LeaderboardEndpoints;

  /** Analytics endpoints: compareDimensions, getDimensionTrends, streamDimensionInsights, and more. */
  readonly analytics: AnalyticsEndpoints;

  /** Template endpoints: list, get, create, getMarketplace, search, publish, rate. */
  readonly templates: TemplatesEndpoints;

  /** Scoring profile endpoints: list, listTeamProfiles, createProfile, createTeamProfile. */
  readonly profiles: ProfilesEndpoints;

  /** AI utility endpoints: rewrite, getCoachingTip, submitCoachingFeedback, forecastDimension, coachingCascade. */
  readonly ai: AiEndpoints;

  /** Import/export endpoints: bulkImport, exportData, sync. */
  readonly import: ImportEndpoints;

  constructor(config: MeasurablyClientConfig) {
    this.http = new MeasurablyHttpClient(config);
    this.score = new ScoreEndpoints(this.http);
    this.leaderboard = new LeaderboardEndpoints(this.http);
    this.analytics = new AnalyticsEndpoints(this.http);
    this.templates = new TemplatesEndpoints(this.http);
    this.profiles = new ProfilesEndpoints(this.http);
    this.ai = new AiEndpoints(this.http);
    this.import = new ImportEndpoints(this.http);
  }

  // ---------------------------------------------------------------------------
  // Convenience methods — common patterns
  // ---------------------------------------------------------------------------

  /**
   * Score a single prompt. Convenience alias for `client.score.scorePrompt()`.
   *
   * @param prompt - The prompt text to score (5–10,000 characters)
   * @param options - Optional profile_id, team_id, team_role
   * @returns Full dimension scores and feedback
   *
   * @example
   * ```ts
   * const result = await client.scorePrompt("You are an expert...");
   * console.log(result.overall);
   * ```
   */
  async scorePrompt(
    prompt: string,
    options?: { profile_id?: string; team_id?: string; team_role?: import("./types.js").TeamRole }
  ): Promise<import("./types.js").ScoreResponse> {
    return this.score.scorePrompt({ prompt, ...options });
  }

  /**
   * Score multiple prompts and return aggregate analytics.
   * Convenience alias for `client.score.batchScore()`.
   *
   * @param prompts - Array of 1–50 prompt strings
   * @returns BatchScoreResponse with per-prompt results and aggregates
   *
   * @example
   * ```ts
   * const analytics = await client.getBatchAnalytics(["prompt 1", "prompt 2"]);
   * console.log(analytics.aggregates.overall.avg);
   * ```
   */
  async getBatchAnalytics(
    prompts: string[]
  ): Promise<import("./types.js").BatchScoreResponse> {
    return this.score.batchScore({ prompts });
  }

  /**
   * Fetch the authenticated user's current leaderboard entry.
   * Convenience alias for `client.leaderboard.fetchLeaderboardEntry()`.
   *
   * @param period - Leaderboard period (default: "current")
   * @returns The user's entry or null if not yet on the board
   *
   * @example
   * ```ts
   * const entry = await client.fetchLeaderboardEntry();
   * if (entry) console.log(`Your average score: ${entry.avg_aes}`);
   * ```
   */
  async fetchLeaderboardEntry(
    period: import("./types.js").LeaderboardPeriod = "current"
  ): Promise<import("./types.js").LeaderboardEntry | null> {
    return this.leaderboard.fetchLeaderboardEntry(period);
  }

  /**
   * Compare multiple prompts across all six dimensions.
   * Convenience alias for `client.analytics.compareDimensions()`.
   *
   * @param prompts - 2–50 prompts to compare
   * @returns Full dimension comparison result
   *
   * @example
   * ```ts
   * const cmp = await client.comparePrompts([p1, p2, p3]);
   * ```
   */
  async comparePrompts(
    prompts: string[]
  ): Promise<import("./types.js").DimensionComparison> {
    return this.analytics.compareDimensions({ prompts });
  }

  /**
   * Rewrite a prompt using AI to improve its quality score.
   * Convenience alias for `client.ai.rewrite()`.
   *
   * @param prompt - The prompt to improve
   * @param focus - Optional dimension to focus improvements on
   * @returns Rewritten prompt with explanation and score delta
   *
   * @example
   * ```ts
   * const result = await client.improvePrompt("explain sorting algorithms");
   * console.log(result.rewritten);
   * ```
   */
  async improvePrompt(
    prompt: string,
    focus?: import("./types.js").DimensionKey
  ): Promise<import("./types.js").RewriteResponse> {
    return this.ai.rewrite({ prompt, focus });
  }
}
