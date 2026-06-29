/**
 * @measurably/sdk — Analytics endpoints.
 *
 * Covers:
 *   POST /api/analytics/compare-dimensions
 *   POST /api/analytics/dimension-trends
 *   POST /api/analytics/peer-percentiles
 *   GET  /api/analytics/patterns
 *   POST /api/analytics/regression-detect
 *   POST /api/analytics/calibrate-dimensions
 *   POST /api/analytics/prompt-similarity
 *   POST /api/analytics/template-benchmarks
 *   POST /api/ai/dimension-insights-stream  (SSE)
 */

import { MeasurablyHttpClient } from "../client.js";
import {
  CompareDimensionsRequest,
  DimensionComparison,
  DimensionTrendsRequest,
  DimensionTrendsResponse,
  PeerPercentilesRequest,
  PeerPercentilesResponse,
  AnalyticsPatternsResponse,
  RegressionDetectRequest,
  RegressionDetectResponse,
  CalibrateDimensionsRequest,
  CalibrateDimensionsResponse,
  PromptSimilarityRequest,
  PromptSimilarityResponse,
  TemplateBenchmarksRequest,
  TemplateBenchmarksResponse,
  DimensionInsightsStreamRequest,
  SSEEvent,
  MeasurablyApiError,
  CollaborativeScoreRequest,
  CollaborativeScoreResponse,
} from "../types.js";

/**
 * Analytics endpoints.
 */
export class AnalyticsEndpoints {
  constructor(private readonly http: MeasurablyHttpClient) {}

  /**
   * Compare up to 50 prompts across all six quality dimensions.
   *
   * Returns dimension-by-dimension deltas relative to the first prompt
   * (baseline), percentile ranks within the submitted set, keyword diffs,
   * pattern heuristics, similarity clusters, and anti-pattern flags.
   *
   * Requires at least 2 distinct prompts.
   *
   * @param req - Array of 2–50 prompt strings
   * @returns Full DimensionComparison result
   *
   * @example
   * ```ts
   * const cmp = await client.analytics.compareDimensions({ prompts: [p1, p2, p3] });
   * console.log(cmp.dimensionMatrix[0].spread); // specificity spread
   * ```
   */
  async compareDimensions(
    req: CompareDimensionsRequest
  ): Promise<DimensionComparison> {
    if (!Array.isArray(req.prompts) || req.prompts.length < 2) {
      throw new MeasurablyApiError(
        400,
        "validation_error",
        "At least 2 prompts are required for comparison"
      );
    }
    if (req.prompts.length > 50) {
      throw new MeasurablyApiError(
        400,
        "validation_error",
        "Maximum 50 prompts allowed for comparison"
      );
    }
    return this.http.post<DimensionComparison>(
      "/api/analytics/compare-dimensions",
      req
    );
  }

  /**
   * Fetch per-dimension historical trends for the authenticated user.
   *
   * Returns rolling averages, trend lines (OLS), volatility, and best/worst
   * week for each of the six dimensions. Requires a Pro subscription.
   *
   * @param req - Token, optional startDate/endDate (YYYY-MM-DD, max 90-day range)
   * @returns Trends array plus metadata (date range, interaction count)
   *
   * @example
   * ```ts
   * const { trends } = await client.analytics.getDimensionTrends({
   *   token: myToken,
   *   startDate: "2026-04-01",
   * });
   * ```
   */
  async getDimensionTrends(
    req: DimensionTrendsRequest
  ): Promise<DimensionTrendsResponse> {
    return this.http.post<DimensionTrendsResponse>(
      "/api/analytics/dimension-trends",
      req
    );
  }

  /**
   * Fetch the authenticated user's percentile rank for each dimension
   * relative to all other users for a given period.
   *
   * Requires a Pro subscription.
   *
   * @param req - Token and optional period ("7d" | "30d" | "90d" | "alltime")
   * @returns Percentile scores per dimension
   *
   * @example
   * ```ts
   * const pcts = await client.analytics.getPeerPercentiles({ token: myToken, period: "30d" });
   * console.log(pcts.dimensions.specificity); // e.g. 78 (top 22%)
   * ```
   */
  async getPeerPercentiles(
    req: PeerPercentilesRequest
  ): Promise<PeerPercentilesResponse> {
    return this.http.post<PeerPercentilesResponse>(
      "/api/analytics/peer-percentiles",
      req
    );
  }

  /**
   * Fetch aggregate pattern analytics for the authenticated user.
   *
   * Shows which structural patterns (numbered steps, role assignment, etc.)
   * appear most frequently and their average score contribution.
   *
   * @returns Pattern list with counts, average scores, and date range
   *
   * @example
   * ```ts
   * const { patterns } = await client.analytics.getPatterns();
   * patterns.forEach(p => console.log(p.pattern, p.avgScore));
   * ```
   */
  async getPatterns(): Promise<AnalyticsPatternsResponse> {
    return this.http.get<AnalyticsPatternsResponse>("/api/analytics/patterns");
  }

  /**
   * Detect score regressions in recent prompts relative to a baseline window.
   *
   * Requires a Pro subscription.
   *
   * @param req - Token, optional window size and regression threshold
   * @returns Whether a regression was detected and which dimensions are affected
   *
   * @example
   * ```ts
   * const r = await client.analytics.detectRegression({ token: myToken });
   * if (r.hasRegression) console.warn("Score regression detected!", r.affectedDimensions);
   * ```
   */
  async detectRegression(
    req: RegressionDetectRequest
  ): Promise<RegressionDetectResponse> {
    return this.http.post<RegressionDetectResponse>(
      "/api/analytics/regression-detect",
      req
    );
  }

  /**
   * Calibrate dimension baselines against global averages.
   *
   * Returns per-dimension delta between the user's average and the global
   * average, with improvement recommendations.
   *
   * Requires a Pro subscription.
   *
   * @param req - Token and optional array of dimensions to calibrate
   * @returns Calibration map with user avg, global avg, delta, and recommendation
   *
   * @example
   * ```ts
   * const cal = await client.analytics.calibrateDimensions({ token: myToken });
   * console.log(cal.calibrations.specificity.recommendation);
   * ```
   */
  async calibrateDimensions(
    req: CalibrateDimensionsRequest
  ): Promise<CalibrateDimensionsResponse> {
    return this.http.post<CalibrateDimensionsResponse>(
      "/api/analytics/calibrate-dimensions",
      req
    );
  }

  /**
   * Find semantically similar prompts to a given query prompt.
   *
   * @param req - Prompt string and optional topK (default 5)
   * @returns Array of similar prompts with similarity scores
   *
   * @example
   * ```ts
   * const { similar } = await client.analytics.findSimilarPrompts({ prompt: "...", topK: 10 });
   * ```
   */
  async findSimilarPrompts(
    req: PromptSimilarityRequest
  ): Promise<PromptSimilarityResponse> {
    return this.http.post<PromptSimilarityResponse>(
      "/api/analytics/prompt-similarity",
      req
    );
  }

  /**
   * Fetch benchmark statistics for a published template.
   *
   * Returns p50/p90, sample count, and per-dimension breakdown for all
   * prompts derived from the given template.
   *
   * @param req - Template ID to benchmark
   * @returns Benchmark stats for the template
   *
   * @example
   * ```ts
   * const bench = await client.analytics.getTemplateBenchmarks({ template_id: "abc123" });
   * console.log(`p90 score: ${bench.p90}`);
   * ```
   */
  async getTemplateBenchmarks(
    req: TemplateBenchmarksRequest
  ): Promise<TemplateBenchmarksResponse> {
    return this.http.post<TemplateBenchmarksResponse>(
      "/api/analytics/template-benchmarks",
      req
    );
  }

  /**
   * Stream real-time dimension coaching insights via SSE.
   *
   * Opens a POST /api/ai/dimension-insights-stream connection and yields
   * typed SSE events as they arrive. Requires a Pro subscription.
   *
   * Event types:
   * - `scores` — current dimension score snapshot
   * - `delta` — a streaming token chunk from the LLM
   * - `tips`  — actionable coaching tips
   * - `done`  — stream completed
   * - `error` — stream error
   *
   * @param req - Prompt and dimension to analyse
   * @returns Async generator of typed SSEEvent objects
   *
   * @example
   * ```ts
   * let coaching = "";
   * for await (const event of client.analytics.streamDimensionInsights({ prompt, dimension: "specificity" })) {
   *   if (event.type === "delta") coaching += event.data.token;
   *   if (event.type === "done") break;
   * }
   * ```
   */
  streamDimensionInsights(
    req: DimensionInsightsStreamRequest
  ): AsyncGenerator<SSEEvent, void, unknown> {
    return this.http.stream<SSEEvent>(
      "/api/ai/dimension-insights-stream",
      req
    );
  }

  /**
   * Submit and retrieve collaborative dimension scores for a prompt.
   *
   * Enables team-based ground truth building by aggregating multiple users'
   * votes on each dimension score. Votes are weighted by the voter's
   * subscription tier (free=1.0×, pro=1.5×, team/enterprise=2.0×).
   *
   * Access levels:
   * - **free tier**: read-only — returns existing aggregated votes, no writes.
   * - **pro/team/enterprise**: full read + write — submit votes, suggestions,
   *   and adjustment proposals.
   *
   * @param prompt     - The prompt text to score collaboratively.
   * @param baseScore  - Optional pre-computed per-dimension scores. Missing
   *                     dimensions are filled by the scoring engine.
   * @returns Aggregated votes per dimension, per-dimension confidence (0–1),
   *          any auto-applied adjustments, and contributor count.
   *
   * @example
   * ```ts
   * const result = await client.analytics.collaborativeScore(
   *   "You are a TypeScript expert. Implement a JWT middleware...",
   *   { specificity: 72, contextEngineering: 68 }
   * );
   * console.log(result.dimension_votes.specificity.weightedAvg); // e.g. 74.5
   * console.log(result.confidence_by_dimension.specificity);     // e.g. 0.82
   * console.log(result.contributor_count);                       // e.g. 3
   * ```
   */
  async collaborativeScore(
    prompt: string,
    baseScore?: Partial<Record<string, number>>
  ): Promise<CollaborativeScoreResponse> {
    if (typeof prompt !== "string" || prompt.trim().length === 0) {
      throw new MeasurablyApiError(
        400,
        "validation_error",
        "prompt must be a non-empty string"
      );
    }
    if (prompt.length > 10_000) {
      throw new MeasurablyApiError(
        400,
        "validation_error",
        "prompt must be 10000 characters or fewer"
      );
    }

    const req: CollaborativeScoreRequest = { prompt };
    if (baseScore && typeof baseScore === "object") {
      req.base_score = baseScore as CollaborativeScoreRequest["base_score"];
    }

    return this.http.post<CollaborativeScoreResponse>(
      "/api/analytics/collaborative-score",
      req
    );
  }
}
