/**
 * @measurably/sdk — AI utility endpoints.
 *
 * Covers:
 *   POST /api/ai/rewrite
 *   POST /api/ai/coaching-tip
 *   POST /api/ai/coaching-feedback
 *   POST /api/ai/forecast-dimension
 *   POST /api/ai/coaching-cascade
 */

import { MeasurablyHttpClient } from "../client.js";
import {
  RewriteRequest,
  RewriteResponse,
  CoachingTipRequest,
  CoachingTipResponse,
  CoachingFeedbackRequest,
  CoachingFeedbackResponse,
  ForecastDimensionRequest,
  ForecastDimensionResponse,
  MeasurablyApiError,
} from "../types.js";

/**
 * AI utility endpoints (rewrite, coaching, forecast).
 */
export class AiEndpoints {
  constructor(private readonly http: MeasurablyHttpClient) {}

  /**
   * Rewrite a prompt to improve its quality scores.
   *
   * Optionally focus improvements on a specific dimension or provide
   * custom rewrite instructions.
   *
   * @param req - Prompt to rewrite, optional focus dimension and instructions
   * @returns Rewritten prompt, explanation, and before/after scores
   *
   * @example
   * ```ts
   * const result = await client.ai.rewrite({
   *   prompt: "explain typescript generics",
   *   focus: "specificity",
   * });
   * console.log(result.rewritten);
   * ```
   */
  async rewrite(req: RewriteRequest): Promise<RewriteResponse> {
    if (!req.prompt?.trim()) {
      throw new MeasurablyApiError(400, "validation_error", "prompt is required");
    }
    return this.http.post<RewriteResponse>("/api/ai/rewrite", req);
  }

  /**
   * Get a single actionable coaching tip for improving a prompt.
   *
   * If `dimension` is not specified, the server selects the weakest dimension.
   *
   * @param req - Prompt and optional dimension to focus on
   * @returns A coaching tip with estimated impact score
   *
   * @example
   * ```ts
   * const tip = await client.ai.getCoachingTip({ prompt: "Write me some code" });
   * console.log(tip.tip);
   * ```
   */
  async getCoachingTip(req: CoachingTipRequest): Promise<CoachingTipResponse> {
    if (!req.prompt?.trim()) {
      throw new MeasurablyApiError(400, "validation_error", "prompt is required");
    }
    return this.http.post<CoachingTipResponse>("/api/ai/coaching-tip", req);
  }

  /**
   * Submit feedback on a coaching tip (helpful / not helpful).
   *
   * This feedback improves the quality of future coaching suggestions.
   *
   * @param req - Tip ID, helpfulness flag, and optional comment
   * @returns Success confirmation
   *
   * @example
   * ```ts
   * await client.ai.submitCoachingFeedback({ tip_id: "tip_abc", helpful: true });
   * ```
   */
  async submitCoachingFeedback(
    req: CoachingFeedbackRequest
  ): Promise<CoachingFeedbackResponse> {
    if (!req.tip_id?.trim()) {
      throw new MeasurablyApiError(400, "validation_error", "tip_id is required");
    }
    return this.http.post<CoachingFeedbackResponse>(
      "/api/ai/coaching-feedback",
      req
    );
  }

  /**
   * Forecast how a specific dimension score will trend over future prompts.
   *
   * Uses the user's scoring history to extrapolate a trend.
   * Requires a Pro subscription.
   *
   * @param req - Token, dimension, and optional forecast horizon (default 7 prompts)
   * @returns Predicted scores with confidence intervals and trend direction
   *
   * @example
   * ```ts
   * const forecast = await client.ai.forecastDimension({
   *   token: myToken,
   *   dimension: "specificity",
   *   horizon: 14,
   * });
   * console.log(forecast.trend); // "improving"
   * ```
   */
  async forecastDimension(
    req: ForecastDimensionRequest
  ): Promise<ForecastDimensionResponse> {
    if (!req.token?.trim()) {
      throw new MeasurablyApiError(400, "validation_error", "token is required");
    }
    if (!req.dimension) {
      throw new MeasurablyApiError(400, "validation_error", "dimension is required");
    }
    return this.http.post<ForecastDimensionResponse>(
      "/api/ai/forecast-dimension",
      req
    );
  }

  /**
   * Trigger a coaching cascade — generates a full multi-step coaching plan
   * for improving a prompt across all six dimensions.
   *
   * @param prompt - Prompt to coach
   * @returns Coaching cascade steps ordered by estimated impact
   *
   * @example
   * ```ts
   * const cascade = await client.ai.coachingCascade("Show me how to build a todo app");
   * cascade.steps.forEach(s => console.log(s.dimension, s.suggestion));
   * ```
   */
  async coachingCascade(
    prompt: string
  ): Promise<{ steps: Array<{ dimension: string; suggestion: string; estimatedImpact: number }> }> {
    if (!prompt?.trim()) {
      throw new MeasurablyApiError(400, "validation_error", "prompt is required");
    }
    return this.http.post("/api/ai/coaching-cascade", { prompt });
  }
}
