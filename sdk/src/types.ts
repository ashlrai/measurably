/**
 * @measurably/sdk — Core TypeScript types for the Measurably REST API.
 *
 * These interfaces mirror the exact request/response shapes of the
 * Measurably Next.js API routes, keeping SDK consumers fully type-safe
 * without needing to import any Next.js or Supabase packages.
 */

// ---------------------------------------------------------------------------
// Shared primitives
// ---------------------------------------------------------------------------

/** The six prompt-quality dimensions scored by Measurably. */
export type DimensionKey =
  | "specificity"
  | "contextEngineering"
  | "taskDecomposition"
  | "iterationQuality"
  | "tokenEfficiency"
  | "outputSpecification";

/** Leaderboard time periods. */
export type LeaderboardPeriod =
  | "current"
  | "prev"
  | "1d"
  | "7d"
  | "30d"
  | "alltime";

/** Leaderboard sort dimensions (overall + all six prompt dimensions). */
export type LeaderboardDimension = "overall" | DimensionKey;

/** Streak filters available on leaderboard queries. */
export type StreakFilter = "none" | "7plus" | "14plus" | "30plus";

/** Template categories. */
export type TemplateCategory =
  | "coding"
  | "writing"
  | "research"
  | "analysis"
  | "creative"
  | "business";

/** Division tiers in the ranked leaderboard system. */
export type Division =
  | "bronze"
  | "silver"
  | "gold"
  | "platinum"
  | "diamond";

/** Team role for team scoring profiles. */
export type TeamRole =
  | "engineer"
  | "pm"
  | "designer"
  | "data_scientist"
  | "marketer"
  | "support"
  | "executive";

/** Subscription tier. */
export type SubscriptionTier = "free" | "pro" | "enterprise";

// ---------------------------------------------------------------------------
// Score types
// ---------------------------------------------------------------------------

/** Per-dimension score map returned by scoring endpoints. */
export type DimensionScores = Record<DimensionKey, number>;

/**
 * Response from POST /api/ai/score.
 * When a profile is applied, the `overall` is re-weighted and
 * `applied_profile` is included.
 */
export interface ScoreResponse {
  overall: number;
  specificity: number;
  contextEngineering: number;
  taskDecomposition: number;
  iterationQuality: number;
  tokenEfficiency: number;
  outputSpecification: number;
  feedback: string;
  /** Present when a scoring profile was used. */
  applied_profile?: {
    profile_id: string;
    profile_name: string;
    normalizedWeights: DimensionScores;
  };
}

/** Request body for POST /api/ai/score. */
export interface ScoreRequest {
  /** The prompt text to score (5–10,000 characters). */
  prompt: string;
  /** Optional personal scoring profile UUID to apply custom dimension weights. */
  profile_id?: string;
  /** Optional team UUID for auto-detecting the default team profile. */
  team_id?: string;
  /** Team role to use when auto-detecting a team profile. */
  team_role?: TeamRole;
}

// ---------------------------------------------------------------------------
// Batch score types
// ---------------------------------------------------------------------------

/** Per-prompt result entry in a batch-score response. */
export interface BatchScoreResultItem {
  index: number;
  prompt: string;
  overall: number;
  dimensions: DimensionScores;
  estimatedTokens: number;
  feedback: string;
  error?: string;
}

/** Statistical summary for a single dimension or overall. */
export interface DimStats {
  avg: number;
  median: number;
  stddev: number;
}

/** Anti-pattern detected across a batch. */
export interface AntiPattern {
  pattern: string;
  count: number;
  affectedIndices: number[];
  description: string;
}

/** Aggregate analytics across a scored batch. */
export interface AggregateAnalytics {
  overall: DimStats;
  dimensions: Record<DimensionKey, DimStats>;
  correlationMatrix: Record<string, Record<string, number>>;
  scoreDistribution: { bucket: string; count: number }[];
}

/** How this batch's average compares to the user's historical batches. */
export interface CohortPercentile {
  batchAvg: number;
  userHistoricalAvg: number | null;
  percentileRank: number | null;
  historicalBatchCount: number;
}

/** Response from POST /api/ai/batch-score. */
export interface BatchScoreResponse {
  batchId: string;
  promptCount: number;
  results: BatchScoreResultItem[];
  aggregates: AggregateAnalytics;
  antiPatterns: AntiPattern[];
  cohortPercentile: CohortPercentile;
}

/** Request body for POST /api/ai/batch-score. */
export interface BatchScoreRequest {
  /** Array of 1–50 prompt strings (each ≤ 10,000 chars). */
  prompts: string[];
}

// ---------------------------------------------------------------------------
// Dimension insights stream (SSE)
// ---------------------------------------------------------------------------

/** Request body for POST /api/ai/dimension-insights-stream. */
export interface DimensionInsightsStreamRequest {
  prompt: string;
  dimension: DimensionKey;
}

/** SSE event: delta — a streaming token chunk. */
export interface SSEDeltaEvent {
  token: string;
  chunkIndex: number;
}

/** SSE event: scores — current dimension score snapshot. */
export interface SSEScoresEvent {
  dimensionScore: number;
  delta: number;
  overallDelta: number;
}

/** SSE event: tips — actionable coaching tips. */
export interface SSETipsEvent {
  tips: string[];
  estimatedImpact: number;
}

/** SSE event: done — stream completed. */
export interface SSEDoneEvent {
  isAiGenerated: boolean;
  totalChunks: number;
}

/** SSE event: error — stream error. */
export interface SSEErrorEvent {
  error: string;
}

/** Discriminated union of all SSE event payloads. */
export type SSEEvent =
  | { type: "delta"; data: SSEDeltaEvent }
  | { type: "scores"; data: SSEScoresEvent }
  | { type: "tips"; data: SSETipsEvent }
  | { type: "done"; data: SSEDoneEvent }
  | { type: "error"; data: SSEErrorEvent };

// ---------------------------------------------------------------------------
// Leaderboard types
// ---------------------------------------------------------------------------

/** A single leaderboard entry (user_id is stripped server-side). */
export interface LeaderboardEntry {
  handle?: string | null;
  avg_aes?: number;
  prompt_count?: number;
  weighted_score?: number;
  current_streak_days?: number;
  momentum_score?: number;
  period_start?: string;
  period_end?: string;
  [key: string]: unknown;
}

/** Response from GET /api/leaderboard. */
export interface LeaderboardResponse {
  entries: LeaderboardEntry[];
  userEntry: LeaderboardEntry | null;
  nearby: LeaderboardEntry[];
  meta: {
    period: LeaderboardPeriod;
    dimension: LeaderboardDimension;
    scoreMinimum: number;
    limit: number;
    streakFilter: StreakFilter;
  };
}

/** Query parameters for GET /api/leaderboard. */
export interface LeaderboardQuery {
  period?: LeaderboardPeriod;
  dimension?: LeaderboardDimension;
  scoreMinimum?: number;
  limit?: number;
  streakFilter?: StreakFilter;
}

// ---------------------------------------------------------------------------
// Leaderboard divisions
// ---------------------------------------------------------------------------

/** A division leaderboard entry. */
export interface UserDivisionEntry {
  handle: string;
  raw_score: number;
  avg_aes: number;
  prompt_count: number;
  momentum_score: number;
  division: Division;
  division_transitions: number;
  division_badge: string;
  division_label: string;
  division_color: string;
}

/** Score boundaries for each division tier. */
export interface DivisionBoundaries {
  bronze: { min: number; max: number };
  silver: { min: number; max: number };
  gold: { min: number; max: number };
  platinum: { min: number; max: number };
  diamond: { min: number; max: number };
}

/** Response from GET/POST /api/leaderboard/divisions. */
export interface LeaderboardDivisionsResponse {
  boundaries: DivisionBoundaries | null;
  divisions: Record<Division, UserDivisionEntry[]>;
  meta: {
    period: LeaderboardPeriod;
    total_users: number;
    computed_at: string;
    season_id?: string | null;
    division_filter?: Division | null;
    limit: number;
  };
}

/** Query/body params for leaderboard divisions. */
export interface LeaderboardDivisionsQuery {
  period?: LeaderboardPeriod;
  division?: Division;
  limit?: number;
  season_id?: string;
}

// ---------------------------------------------------------------------------
// Leaderboard percentiles
// ---------------------------------------------------------------------------

/** Response from GET /api/leaderboard/percentiles. */
export interface LeaderboardPercentilesResponse {
  percentile: number;
  rank: number;
  totalUsers: number;
  score: number;
}

// ---------------------------------------------------------------------------
// Leaderboard seasons
// ---------------------------------------------------------------------------

/** A leaderboard season record. */
export interface LeaderboardSeason {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  is_active: boolean;
  created_at: string;
}

/** Response from GET /api/leaderboard/seasons. */
export interface LeaderboardSeasonsResponse {
  seasons: LeaderboardSeason[];
  current?: LeaderboardSeason | null;
}

// ---------------------------------------------------------------------------
// Dimension comparison types
// ---------------------------------------------------------------------------

/** Per-dimension comparison row for a set of prompts. */
export interface DimensionComparisonRow {
  dimension: DimensionKey;
  scores: number[];
  deltas: number[];
  percentileRanks: number[];
  best: number;
  worst: number;
  spread: number;
}

/** Unique keyword signals per prompt. */
export interface KeywordDiff {
  promptIndex: number;
  uniqueSignals: string[];
}

/** Structural pattern detected in a prompt. */
export interface PatternHeuristic {
  promptIndex: number;
  pattern: string;
  description: string;
}

/** Semantic similarity cluster of related prompts. */
export interface ClusterResult {
  clusterLabel: string;
  prompts: number[];
  avgScore: number;
  variance: number;
  representativePrompt: number;
}

/** Anti-pattern flag for a specific prompt. */
export interface AntiPatternFlag {
  promptIndex: number;
  pattern: string;
  description: string;
  suggestion: string;
}

/** Full dimension comparison result. */
export interface DimensionComparison {
  prompts: string[];
  overallScores: number[];
  dimensionMatrix: DimensionComparisonRow[];
  keywordDiffs: KeywordDiff[];
  patternHeuristics: PatternHeuristic[];
  bestOverallIndex: number;
  duplicatesRemoved: number;
  clusters: ClusterResult[];
  antiPatterns: AntiPatternFlag[];
}

/** Request body for POST /api/analytics/compare-dimensions. */
export interface CompareDimensionsRequest {
  /** 2–50 distinct prompts to compare. */
  prompts: string[];
}

// ---------------------------------------------------------------------------
// Dimension trends types
// ---------------------------------------------------------------------------

/** Trend line computed from OLS regression. */
export interface TrendLine {
  slope: number;
  intercept: number;
  r2: number;
}

/** Best/worst week stats for a dimension. */
export interface WeekStat {
  weekStart: string;
  avg: number;
}

/** Historical trend for one dimension. */
export interface DimensionTrend {
  dimension: DimensionKey;
  scores: number[];
  timestamps: string[];
  weeklyAverage: (number | null)[];
  monthlyAverage: (number | null)[];
  trendLine: TrendLine;
  volatility: number;
  bestWeek: WeekStat | null;
  worstWeek: WeekStat | null;
}

/** Response from POST /api/analytics/dimension-trends. */
export interface DimensionTrendsResponse {
  trends: DimensionTrend[];
  meta: {
    startDate: string;
    endDate: string;
    totalInteractions: number;
  };
}

/** Request body for POST /api/analytics/dimension-trends. */
export interface DimensionTrendsRequest {
  /** Supabase access token (required). */
  token: string;
  /** Start date (YYYY-MM-DD). Defaults to 90 days ago. */
  startDate?: string;
  /** End date (YYYY-MM-DD). Defaults to today. */
  endDate?: string;
}

// ---------------------------------------------------------------------------
// Templates types
// ---------------------------------------------------------------------------

/** A prompt template record. */
export interface PromptTemplate {
  id: string;
  user_id: string;
  name: string;
  category: TemplateCategory | string;
  raw_prompt: string;
  dimension_weights: Partial<Record<DimensionKey, number>>;
  tags: string[];
  is_public: boolean;
  usage_count: number;
  avg_aes: number;
  created_at: string;
}

/** Response from GET /api/templates. */
export interface TemplatesListResponse {
  templates: PromptTemplate[];
  total: number;
  page: number;
  limit: number;
  trending?: boolean;
}

/** Query parameters for GET /api/templates. */
export interface TemplatesListQuery {
  trending?: boolean;
  category?: TemplateCategory;
  tags?: string[];
  public?: boolean;
  sort?: "popular" | "newest" | "highest_score";
  page?: number;
  limit?: number;
}

/** Request body for POST /api/templates. */
export interface CreateTemplateRequest {
  name: string;
  category?: TemplateCategory;
  raw_prompt: string;
  dimension_weights?: Partial<Record<DimensionKey, number>>;
  tags?: string[];
  is_public?: boolean;
}

/** Response from POST /api/templates. */
export interface CreateTemplateResponse {
  success: boolean;
  template: PromptTemplate;
}

// ---------------------------------------------------------------------------
// Scoring profiles types
// ---------------------------------------------------------------------------

/** A personal scoring profile. */
export interface ScoringProfile {
  id: string;
  name: string;
  description?: string;
  dimension_weights: Partial<Record<DimensionKey, number>>;
  preset_templates?: string[];
  created_at: string;
  updated_at: string;
}

/** A team scoring profile. */
export interface TeamScoringProfile {
  id: string;
  team_id: string;
  role: TeamRole;
  label: string;
  description?: string;
  dimension_weights: Partial<Record<DimensionKey, number>>;
  is_default: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
}

/** Response from GET /api/scoring/profiles. */
export interface ScoringProfilesResponse {
  profiles: ScoringProfile[] | TeamScoringProfile[];
}

/** Request body for POST /api/scoring/profiles (personal). */
export interface CreateScoringProfileRequest {
  name: string;
  description?: string;
  dimension_weights: Partial<Record<DimensionKey, number>>;
  preset_templates?: string[];
}

/** Request body for POST /api/scoring/profiles (team). */
export interface CreateTeamScoringProfileRequest {
  team_id: string;
  role: TeamRole;
  label: string;
  description?: string;
  dimension_weights: Partial<Record<DimensionKey, number>>;
  is_default?: boolean;
}

// ---------------------------------------------------------------------------
// Analytics — peer percentiles
// ---------------------------------------------------------------------------

/** Response from POST /api/analytics/peer-percentiles. */
export interface PeerPercentilesResponse {
  overall: number;
  dimensions: Record<DimensionKey, number>;
  sampleSize: number;
  period: string;
}

/** Request body for POST /api/analytics/peer-percentiles. */
export interface PeerPercentilesRequest {
  token: string;
  period?: "7d" | "30d" | "90d" | "alltime";
}

// ---------------------------------------------------------------------------
// Analytics — patterns
// ---------------------------------------------------------------------------

/** Response from GET /api/analytics/patterns. */
export interface AnalyticsPatternsResponse {
  patterns: Array<{
    pattern: string;
    count: number;
    avgScore: number;
    description: string;
  }>;
  totalPrompts: number;
  dateRange: { start: string; end: string };
}

// ---------------------------------------------------------------------------
// Analytics — regression detect
// ---------------------------------------------------------------------------

/** Request body for POST /api/analytics/regression-detect. */
export interface RegressionDetectRequest {
  token: string;
  window?: number;
  threshold?: number;
}

/** Response from POST /api/analytics/regression-detect. */
export interface RegressionDetectResponse {
  hasRegression: boolean;
  affectedDimensions: DimensionKey[];
  regressionScore: number;
  baselineAvg: number;
  recentAvg: number;
  message: string;
}

// ---------------------------------------------------------------------------
// Analytics — calibrate dimensions
// ---------------------------------------------------------------------------

/** Request body for POST /api/analytics/calibrate-dimensions. */
export interface CalibrateDimensionsRequest {
  token: string;
  dimensions?: DimensionKey[];
}

/** Response from POST /api/analytics/calibrate-dimensions. */
export interface CalibrateDimensionsResponse {
  calibrations: Record<
    DimensionKey,
    { userAvg: number; globalAvg: number; delta: number; recommendation: string }
  >;
}

// ---------------------------------------------------------------------------
// Analytics — prompt similarity
// ---------------------------------------------------------------------------

/** Request body for POST /api/analytics/prompt-similarity. */
export interface PromptSimilarityRequest {
  prompt: string;
  topK?: number;
}

/** A similar prompt result. */
export interface SimilarPrompt {
  id: string;
  prompt: string;
  similarity: number;
  score: number;
}

/** Response from POST /api/analytics/prompt-similarity. */
export interface PromptSimilarityResponse {
  similar: SimilarPrompt[];
  queryHash: string;
}

// ---------------------------------------------------------------------------
// Analytics — template benchmarks
// ---------------------------------------------------------------------------

/** Request body for POST /api/analytics/template-benchmarks. */
export interface TemplateBenchmarksRequest {
  template_id: string;
}

/** Response from POST /api/analytics/template-benchmarks. */
export interface TemplateBenchmarksResponse {
  template_id: string;
  avgScore: number;
  p50: number;
  p90: number;
  sampleCount: number;
  dimensionBreakdown: Record<DimensionKey, number>;
}

// ---------------------------------------------------------------------------
// Batch import
// ---------------------------------------------------------------------------

/** A single prompt import item. */
export interface BatchImportItem {
  prompt: string;
  timestamp?: string;
  metadata?: Record<string, unknown>;
}

/** Request body for POST /api/batch-import-prompts. */
export interface BatchImportRequest {
  prompts: BatchImportItem[];
  retroactive_scoring?: boolean;
}

/** Response from POST /api/batch-import-prompts. */
export interface BatchImportResponse {
  imported: number;
  failed: number;
  errors?: string[];
}

// ---------------------------------------------------------------------------
// Batch score history
// ---------------------------------------------------------------------------

/** A historical batch score record. */
export interface BatchScoreHistoryRecord {
  batch_id: string;
  prompt_count: number;
  avg_score: number;
  created_at: string;
}

/** Response from GET /api/batch-score-history. */
export interface BatchScoreHistoryResponse {
  history: BatchScoreHistoryRecord[];
  total: number;
}

// ---------------------------------------------------------------------------
// AI usage
// ---------------------------------------------------------------------------

/** Response from GET /api/ai/usage. */
export interface AiUsageResponse {
  used: number;
  limit: number;
  tier: SubscriptionTier;
  resetsAt: string;
}

// ---------------------------------------------------------------------------
// AI rewrite
// ---------------------------------------------------------------------------

/** Request body for POST /api/ai/rewrite. */
export interface RewriteRequest {
  prompt: string;
  focus?: DimensionKey;
  instructions?: string;
}

/** Response from POST /api/ai/rewrite. */
export interface RewriteResponse {
  rewritten: string;
  explanation: string;
  scoreBefore: number;
  scoreAfter: number;
}

// ---------------------------------------------------------------------------
// Coaching
// ---------------------------------------------------------------------------

/** Request body for POST /api/ai/coaching-tip. */
export interface CoachingTipRequest {
  prompt: string;
  dimension?: DimensionKey;
}

/** Response from POST /api/ai/coaching-tip. */
export interface CoachingTipResponse {
  tip: string;
  dimension: DimensionKey;
  estimatedImpact: number;
}

/** Request body for POST /api/ai/coaching-feedback. */
export interface CoachingFeedbackRequest {
  tip_id: string;
  helpful: boolean;
  comment?: string;
}

/** Response from POST /api/ai/coaching-feedback. */
export interface CoachingFeedbackResponse {
  success: boolean;
}

// ---------------------------------------------------------------------------
// Forecast dimension
// ---------------------------------------------------------------------------

/** Request body for POST /api/ai/forecast-dimension. */
export interface ForecastDimensionRequest {
  token: string;
  dimension: DimensionKey;
  horizon?: number;
}

/** Response from POST /api/ai/forecast-dimension. */
export interface ForecastDimensionResponse {
  dimension: DimensionKey;
  forecast: { date: string; predicted: number; confidence: number }[];
  trend: "improving" | "declining" | "stable";
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

/** Query parameters for GET /api/export. */
export interface ExportQuery {
  format?: "json" | "csv";
  startDate?: string;
  endDate?: string;
}

// ---------------------------------------------------------------------------
// Duels
// ---------------------------------------------------------------------------

/** A prompt duel record. */
export interface Duel {
  id: string;
  challenger_handle: string;
  opponent_handle: string;
  prompt_a: string;
  prompt_b: string;
  score_a?: number;
  score_b?: number;
  status: "pending" | "active" | "completed";
  winner?: "a" | "b" | null;
  created_at: string;
}

/** Request body for POST /api/duels. */
export interface CreateDuelRequest {
  prompt: string;
  opponent_handle?: string;
}

/** Response from POST /api/duels. */
export interface CreateDuelResponse {
  duel: Duel;
}

// ---------------------------------------------------------------------------
// Collaborative scoring
// ---------------------------------------------------------------------------

/** A single vote cast by one user on a dimension score. */
export interface CollaborativeDimensionVote {
  /** The voter's user ID. */
  voter_id: string;
  /** Suggested score for this dimension (0–100). */
  score: number;
  /** Optional comment explaining the vote. */
  comment?: string;
  /** Tier-based weight multiplier (1.0 free, 1.5 pro, 2.0 team/enterprise). */
  weight: number;
  /** ISO timestamp of when the vote was cast. */
  voted_at: string;
}

/** Aggregated vote statistics for a single dimension. */
export interface CollaborativeDimensionAggregate {
  /** Tier-weighted average of all votes (0–100). */
  weightedAvg: number;
  /** Simple average of all votes (0–100). */
  rawAvg: number;
  /** Number of votes cast. */
  voteCount: number;
  /** Lower bound of 95% confidence interval (0–1). */
  confidenceLow: number;
  /** Upper bound of 95% confidence interval (0–1). */
  confidenceHigh: number;
  /** Overall confidence score (0–1). */
  confidence: number;
  /** Base score used if no votes are present. */
  base_score: number;
}

/** A resolved score adjustment that was applied. */
export interface CollaborativeAdjustmentApplied {
  id: string;
  dimension: string;
  old_score: number;
  new_score: number;
  reasoning: string;
  validation_count: number;
}

/** A vote to submit for one dimension. */
export interface CollaborativeVoteInput {
  dimension: DimensionKey;
  score: number;
  comment?: string;
}

/** An adjustment proposal for another user's dimension score. */
export interface CollaborativeAdjustmentInput {
  to_user: string;
  dimension: string;
  old_score: number;
  new_score: number;
  reasoning: string;
}

/** Request body for POST /api/analytics/collaborative-score. */
export interface CollaborativeScoreRequest {
  /** The prompt text to score collaboratively. */
  prompt: string;
  /**
   * Optional pre-computed dimension scores. Missing dimensions will be
   * computed by the scoring engine.
   */
  base_score?: Partial<Record<DimensionKey, number>>;
  /** Dimension votes to submit (pro/team/enterprise only). */
  votes?: CollaborativeVoteInput[];
  /** Free-text calibration suggestions (pro/team/enterprise only). */
  suggestions?: string[];
  /** Score adjustments to propose for another user (pro/team/enterprise only). */
  adjustments?: CollaborativeAdjustmentInput[];
  /**
   * When true, the endpoint returns an SSE stream that polls for live vote
   * updates for 30 seconds, then closes.
   * @default false
   */
  stream?: boolean;
}

/** Response from POST /api/analytics/collaborative-score. */
export interface CollaborativeScoreResponse {
  /** Stable prompt identifier derived from the prompt text. */
  prompt_id: string;
  /** Per-dimension aggregated vote statistics. */
  dimension_votes: Record<DimensionKey, CollaborativeDimensionAggregate>;
  /** Per-dimension confidence score (0–1). */
  confidence_by_dimension: Record<DimensionKey, number>;
  /** Score adjustments that were auto-applied during this request. */
  adjustments_applied: CollaborativeAdjustmentApplied[];
  /** Weighted average base score across all dimensions. */
  aggregate_base_score: number;
  /** Number of distinct contributors to this prompt's collaborative score. */
  contributor_count: number;
  /** True when the caller is on the free tier (read-only mode). */
  read_only?: boolean;
}

// ---------------------------------------------------------------------------
// SDK configuration
// ---------------------------------------------------------------------------

/** Configuration options for the MeasurablyClient. */
export interface MeasurablyClientConfig {
  /**
   * Bearer token for authenticating requests.
   * Can be a static string or a function returning a string or Promise<string>.
   */
  token: string | (() => string | Promise<string>);
  /**
   * Base URL of the Measurably API.
   * @default "https://app.measurably.dev"
   */
  baseUrl?: string;
  /**
   * Maximum number of retry attempts for 429/5xx errors.
   * @default 3
   */
  maxRetries?: number;
  /**
   * Base delay in milliseconds for exponential backoff.
   * @default 500
   */
  retryBaseDelayMs?: number;
  /**
   * Request timeout in milliseconds (0 = no timeout).
   * @default 30000
   */
  timeoutMs?: number;
  /**
   * When true, the client returns mock responses instead of making HTTP calls.
   * Useful for testing consumers without a live API.
   * @default false
   */
  mock?: boolean;
}

/** A structured API error returned by the client. */
export class MeasurablyApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly retryable: boolean = false
  ) {
    super(message);
    this.name = "MeasurablyApiError";
  }
}
