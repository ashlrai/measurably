/**
 * @measurably/sdk — Score endpoints.
 * Covers POST /api/ai/score and POST /api/ai/batch-score.
 */

import { MeasurablyHttpClient } from "../client.js";
import {
  ScoreRequest,
  ScoreResponse,
  BatchScoreRequest,
  BatchScoreResponse,
  MeasurablyApiError,
} from "../types.js";

// Validation constants (mirror server-side limits)
const MIN_PROMPT_LEN = 5;
const MAX_PROMPT_LEN = 10_000;
const MAX_BATCH_SIZE = 50;

/**
 * Validates a single prompt string against server-side constraints.
 * Throws `MeasurablyApiError` with status 400 if invalid.
 *
 * @internal
 */
function validatePrompt(prompt: string, label = "prompt"): void {
  if (typeof prompt !== "string") {
    throw new MeasurablyApiError(
      400,
      "validation_error",
      `${label} must be a string`
    );
  }
  if (prompt.length < MIN_PROMPT_LEN || prompt.length > MAX_PROMPT_LEN) {
    throw new MeasurablyApiError(
      400,
      "validation_error",
      `${label} must be between ${MIN_PROMPT_LEN} and ${MAX_PROMPT_LEN} characters`
    );
  }
}

/**
 * Validates a batch score request body before sending.
 * Throws `MeasurablyApiError` with status 400 if invalid.
 *
 * @internal
 */
function validateBatchRequest(req: BatchScoreRequest): void {
  if (!Array.isArray(req.prompts)) {
    throw new MeasurablyApiError(
      400,
      "validation_error",
      "prompts must be an array"
    );
  }
  if (req.prompts.length === 0) {
    throw new MeasurablyApiError(
      400,
      "validation_error",
      "prompts array must not be empty"
    );
  }
  if (req.prompts.length > MAX_BATCH_SIZE) {
    throw new MeasurablyApiError(
      400,
      "validation_error",
      `Maximum ${MAX_BATCH_SIZE} prompts per batch request`
    );
  }
  req.prompts.forEach((p, i) => validatePrompt(p, `prompts[${i}]`));
}

/**
 * Score endpoints — wraps POST /api/ai/score and POST /api/ai/batch-score.
 */
export class ScoreEndpoints {
  constructor(private readonly http: MeasurablyHttpClient) {}

  /**
   * Score a single prompt using the Measurably AI scorer.
   *
   * Validates request client-side before sending to avoid unnecessary
   * round-trips for obviously invalid inputs.
   *
   * @param req - Score request body
   * @returns Full dimension scores plus feedback
   *
   * @example
   * ```ts
   * const result = await client.score.scorePrompt({
   *   prompt: "You are a TypeScript expert. Write a function that parses ISO dates...",
   * });
   * console.log(result.overall); // 72
   * ```
   */
  async scorePrompt(req: ScoreRequest): Promise<ScoreResponse> {
    validatePrompt(req.prompt);
    return this.http.post<ScoreResponse>("/api/ai/score", req);
  }

  /**
   * Score up to 50 prompts in a single batch request.
   *
   * Returns individual scores plus aggregate analytics, anti-pattern detection,
   * and a cohort percentile showing how this batch compares to the user's history.
   *
   * @param req - Batch score request with array of prompts
   * @returns BatchScoreResponse with per-prompt results and aggregates
   *
   * @example
   * ```ts
   * const batch = await client.score.batchScore({ prompts: ["...", "..."] });
   * console.log(batch.aggregates.overall.avg);
   * ```
   */
  async batchScore(req: BatchScoreRequest): Promise<BatchScoreResponse> {
    validateBatchRequest(req);
    return this.http.post<BatchScoreResponse>("/api/ai/batch-score", req);
  }

  /**
   * Retrieve the authenticated user's batch score history.
   *
   * @returns List of past batch metadata records with average scores
   */
  async getBatchHistory(): Promise<import("../types.js").BatchScoreHistoryResponse> {
    return this.http.get("/api/batch-score-history");
  }

  /**
   * Get the current AI scoring usage for the authenticated user.
   *
   * @returns Used/limit counts, tier, and reset timestamp
   */
  async getAiUsage(): Promise<import("../types.js").AiUsageResponse> {
    return this.http.get("/api/ai/usage");
  }
}
