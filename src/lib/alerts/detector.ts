/**
 * src/lib/alerts/detector.ts
 *
 * Core alert detection logic for the Prompt Quality Alerts system.
 * All functions are pure (no I/O) to make them easily unit-testable.
 *
 * Alert types (all Pro+):
 *   - score_drop:           current score falls >threshold below user's 30-day avg
 *   - dimension_regression: any single dimension drops >threshold from baseline
 *   - tool_mismatch:        same prompt submitted to different tools with divergent scores
 *   - token_efficiency:     token count exceeds threshold without matching score improvement
 */

// ---------------------------------------------------------------------------
// Shared types
// ---------------------------------------------------------------------------

export type AlertType =
  | "score_drop"
  | "dimension_regression"
  | "tool_mismatch"
  | "token_efficiency";

export type NotificationChannel = "email" | "in-app" | "both";

export interface AlertConfig {
  alert_type: AlertType;
  enabled: boolean;
  /** Meaning varies per alert type — see each detector's JSDoc */
  threshold: number;
  channel: NotificationChannel;
}

/** Default thresholds when no user config row exists */
export const DEFAULT_THRESHOLDS: Record<AlertType, number> = {
  score_drop: 15,           // points below 30-day avg
  dimension_regression: 20, // points below dimension baseline
  tool_mismatch: 0,         // any score difference triggers (config threshold unused)
  token_efficiency: 2000,   // token count ceiling
};

/** Default channels */
export const DEFAULT_CHANNELS: Record<AlertType, NotificationChannel> = {
  score_drop: "in-app",
  dimension_regression: "in-app",
  tool_mismatch: "in-app",
  token_efficiency: "in-app",
};

export interface DimensionScores {
  specificity: number;
  contextEngineering: number;
  taskDecomposition: number;
  iterationQuality: number;
  tokenEfficiency: number;
  outputSpecification: number;
}

export interface AlertTrigger {
  alert_type: AlertType;
  metadata: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// 1. Score Drop
// Triggered when current overall score < (30-day avg - threshold).
// ---------------------------------------------------------------------------

/**
 * @param currentScore   Latest prompt's overall score (0-100)
 * @param rollingAvg     User's 30-day rolling average overall score (0-100)
 * @param threshold      Points below avg that constitute a drop (default 15)
 * @returns AlertTrigger if the condition is met, null otherwise
 */
export function detectScoreDrop(
  currentScore: number,
  rollingAvg: number,
  threshold: number = DEFAULT_THRESHOLDS.score_drop
): AlertTrigger | null {
  if (rollingAvg <= 0) return null; // insufficient history
  const delta = rollingAvg - currentScore;
  if (delta > threshold) {
    return {
      alert_type: "score_drop",
      metadata: {
        current_score: currentScore,
        rolling_avg: rollingAvg,
        delta: Math.round(delta * 100) / 100,
        threshold,
      },
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// 2. Dimension Regression
// Triggered when any dimension falls >threshold points below its baseline.
// Baseline = that dimension's 30-day average (or the first score seen).
// ---------------------------------------------------------------------------

export interface DimensionDelta {
  dimension: keyof DimensionScores;
  current: number;
  baseline: number;
  delta: number;
}

/**
 * @param current   Current dimension scores
 * @param baseline  Baseline (30-day avg) dimension scores
 * @param threshold Points of regression to trigger (default 20)
 * @returns AlertTrigger listing all regressing dimensions, or null
 */
export function detectDimensionRegression(
  current: DimensionScores,
  baseline: DimensionScores,
  threshold: number = DEFAULT_THRESHOLDS.dimension_regression
): AlertTrigger | null {
  const regressions: DimensionDelta[] = [];
  const keys = Object.keys(current) as Array<keyof DimensionScores>;

  for (const dim of keys) {
    const baselineVal = baseline[dim];
    if (baselineVal <= 0) continue; // no baseline data for this dimension
    const delta = baselineVal - current[dim];
    if (delta > threshold) {
      regressions.push({
        dimension: dim,
        current: current[dim],
        baseline: baselineVal,
        delta: Math.round(delta * 100) / 100,
      });
    }
  }

  if (regressions.length === 0) return null;

  return {
    alert_type: "dimension_regression",
    metadata: {
      regressions,
      worst_dimension: regressions.reduce((a, b) => (b.delta > a.delta ? b : a))
        .dimension,
      threshold,
    },
  };
}

// ---------------------------------------------------------------------------
// 3. Tool Mismatch
// Triggered when the same prompt (hash-matched) is submitted to different AI
// tools and produces significantly different scores — indicating tool-specific
// weakness. The threshold field in config is not used (any mismatch triggers),
// but a hardcoded min-delta of 10 points prevents noise.
// ---------------------------------------------------------------------------

export interface ToolScore {
  tool: string;
  score: number;
  prompt_hash: string;
}

const TOOL_MISMATCH_MIN_DELTA = 10;

/**
 * Compare score for the same prompt (identified by hash) across tools.
 * Returns an alert if the score range across tools exceeds min delta.
 *
 * @param entries  Array of { tool, score, prompt_hash } for the same prompt hash
 */
export function detectToolMismatch(entries: ToolScore[]): AlertTrigger | null {
  if (entries.length < 2) return null;

  const scores = entries.map((e) => e.score);
  const min = Math.min(...scores);
  const max = Math.max(...scores);
  const range = max - min;

  if (range < TOOL_MISMATCH_MIN_DELTA) return null;

  const bestTool = entries.find((e) => e.score === max)!.tool;
  const worstTool = entries.find((e) => e.score === min)!.tool;

  return {
    alert_type: "tool_mismatch",
    metadata: {
      prompt_hash: entries[0].prompt_hash,
      tool_scores: entries.map((e) => ({ tool: e.tool, score: e.score })),
      score_range: Math.round(range * 100) / 100,
      best_tool: bestTool,
      worst_tool: worstTool,
      min_delta_applied: TOOL_MISMATCH_MIN_DELTA,
    },
  };
}

// ---------------------------------------------------------------------------
// 4. Token Efficiency Alarm
// Triggered when estimated token count exceeds threshold AND the overall score
// has not improved meaningfully versus the user's recent average (within ±5 pts).
// The idea: long prompts are only acceptable if they yield better results.
// ---------------------------------------------------------------------------

const TOKEN_EFFICIENCY_SCORE_IMPROVEMENT_MARGIN = 5;

/**
 * @param estimatedTokens   Token count of the submitted prompt
 * @param currentScore      Overall score of the submitted prompt
 * @param rollingAvg        User's 30-day rolling average overall score
 * @param threshold         Token count ceiling before alarm fires (default 2000)
 */
export function detectTokenEfficiencyAlarm(
  estimatedTokens: number,
  currentScore: number,
  rollingAvg: number,
  threshold: number = DEFAULT_THRESHOLDS.token_efficiency
): AlertTrigger | null {
  if (estimatedTokens <= threshold) return null;

  // Only fire if the high token count did NOT bring a meaningful score improvement
  const scoreImprovement = currentScore - rollingAvg;
  if (scoreImprovement >= TOKEN_EFFICIENCY_SCORE_IMPROVEMENT_MARGIN) return null;

  return {
    alert_type: "token_efficiency",
    metadata: {
      estimated_tokens: estimatedTokens,
      threshold,
      current_score: currentScore,
      rolling_avg: rollingAvg,
      score_improvement: Math.round(scoreImprovement * 100) / 100,
      improvement_margin_required: TOKEN_EFFICIENCY_SCORE_IMPROVEMENT_MARGIN,
    },
  };
}

// ---------------------------------------------------------------------------
// Batch runner — evaluate all enabled configs for a single prompt submission
// ---------------------------------------------------------------------------

export interface PromptSubmission {
  overall_score: number;
  dimensions: DimensionScores;
  estimated_tokens: number;
  tool?: string;
  prompt_hash?: string;
}

export interface UserContext {
  rolling_avg_score: number;
  baseline_dimensions: DimensionScores;
  prompt_count_30d: number; // used to guard against triggering on new users
}

export interface PriorToolScore {
  tool: string;
  score: number;
  prompt_hash: string;
}

const MIN_PROMPTS_FOR_ALERTS = 5; // don't fire on brand-new users

/**
 * Evaluate all alert types for a single prompt submission.
 * Returns the list of triggered alerts (may be empty).
 *
 * @param submission   The current prompt's scoring result
 * @param context      User's historical context (rolling avgs, baselines)
 * @param configs      The user's alert config rows (filtered to enabled ones)
 * @param priorToolScores  Previous scores for the same prompt hash on other tools
 */
export function evaluateAlerts(
  submission: PromptSubmission,
  context: UserContext,
  configs: AlertConfig[],
  priorToolScores: PriorToolScore[] = []
): AlertTrigger[] {
  // Guard: don't fire on new users who have very little history
  if (context.prompt_count_30d < MIN_PROMPTS_FOR_ALERTS) return [];

  const triggered: AlertTrigger[] = [];
  const configMap = new Map(configs.map((c) => [c.alert_type, c]));

  // Resolve threshold from config or default
  function threshold(type: AlertType): number {
    return configMap.get(type)?.threshold ?? DEFAULT_THRESHOLDS[type];
  }

  // score_drop
  const scoreDropConfig = configMap.get("score_drop");
  if (!scoreDropConfig || scoreDropConfig.enabled) {
    const result = detectScoreDrop(
      submission.overall_score,
      context.rolling_avg_score,
      threshold("score_drop")
    );
    if (result) triggered.push(result);
  }

  // dimension_regression
  const dimConfig = configMap.get("dimension_regression");
  if (!dimConfig || dimConfig.enabled) {
    const result = detectDimensionRegression(
      submission.dimensions,
      context.baseline_dimensions,
      threshold("dimension_regression")
    );
    if (result) triggered.push(result);
  }

  // tool_mismatch
  const toolConfig = configMap.get("tool_mismatch");
  if ((!toolConfig || toolConfig.enabled) && submission.tool && submission.prompt_hash) {
    const currentEntry: ToolScore = {
      tool: submission.tool,
      score: submission.overall_score,
      prompt_hash: submission.prompt_hash,
    };
    const allEntries: ToolScore[] = [
      ...priorToolScores.map((p) => ({
        tool: p.tool,
        score: p.score,
        prompt_hash: p.prompt_hash,
      })),
      currentEntry,
    ];
    const result = detectToolMismatch(allEntries);
    if (result) triggered.push(result);
  }

  // token_efficiency
  const tokenConfig = configMap.get("token_efficiency");
  if (!tokenConfig || tokenConfig.enabled) {
    const result = detectTokenEfficiencyAlarm(
      submission.estimated_tokens,
      submission.overall_score,
      context.rolling_avg_score,
      threshold("token_efficiency")
    );
    if (result) triggered.push(result);
  }

  return triggered;
}

// ---------------------------------------------------------------------------
// Alert accuracy analytics helper
// ---------------------------------------------------------------------------

export interface AlertAccuracyStats {
  alert_type: AlertType;
  total_triggered: number;
  actioned: number;
  dismissed_without_action: number;
  pending: number;
  accuracy_rate: number; // actioned / (actioned + dismissed_without_action)
}

/**
 * Compute accuracy stats from alert log rows.
 * "Accurate" = alert led to user action (was_actioned = true).
 */
export function computeAlertAccuracy(
  logs: Array<{
    alert_type: AlertType;
    was_actioned: boolean | null;
    dismissed_at: string | null;
  }>
): AlertAccuracyStats[] {
  const byType = new Map<AlertType, { total: number; actioned: number; dismissed: number; pending: number }>();

  for (const log of logs) {
    if (!byType.has(log.alert_type)) {
      byType.set(log.alert_type, { total: 0, actioned: 0, dismissed: 0, pending: 0 });
    }
    const stats = byType.get(log.alert_type)!;
    stats.total++;

    if (log.was_actioned === true) {
      stats.actioned++;
    } else if (log.dismissed_at) {
      stats.dismissed++;
    } else {
      stats.pending++;
    }
  }

  return Array.from(byType.entries()).map(([alert_type, s]) => {
    const denominator = s.actioned + s.dismissed;
    return {
      alert_type,
      total_triggered: s.total,
      actioned: s.actioned,
      dismissed_without_action: s.dismissed,
      pending: s.pending,
      accuracy_rate: denominator > 0 ? Math.round((s.actioned / denominator) * 10000) / 100 : 0,
    };
  });
}

// ---------------------------------------------------------------------------
// Input validation helpers (shared by route handlers)
// ---------------------------------------------------------------------------

export const VALID_ALERT_TYPES: AlertType[] = [
  "score_drop",
  "dimension_regression",
  "tool_mismatch",
  "token_efficiency",
];

export const VALID_CHANNELS: NotificationChannel[] = ["email", "in-app", "both"];

export interface AlertConfigInput {
  alert_type: AlertType;
  enabled?: boolean;
  threshold?: number;
  channel?: NotificationChannel;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateAlertConfigInput(input: unknown): ValidationResult {
  const errors: string[] = [];

  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { valid: false, errors: ["Request body must be a JSON object"] };
  }

  const body = input as Record<string, unknown>;

  // alert_type
  if (!body.alert_type) {
    errors.push("alert_type is required");
  } else if (!VALID_ALERT_TYPES.includes(body.alert_type as AlertType)) {
    errors.push(`alert_type must be one of: ${VALID_ALERT_TYPES.join(", ")}`);
  }

  // enabled (optional boolean)
  if (body.enabled !== undefined && typeof body.enabled !== "boolean") {
    errors.push("enabled must be a boolean");
  }

  // threshold (optional number, 0-10000)
  if (body.threshold !== undefined) {
    if (typeof body.threshold !== "number" || isNaN(body.threshold)) {
      errors.push("threshold must be a number");
    } else if (body.threshold < 0 || body.threshold > 10000) {
      errors.push("threshold must be between 0 and 10000");
    }
  }

  // channel (optional)
  if (body.channel !== undefined && !VALID_CHANNELS.includes(body.channel as NotificationChannel)) {
    errors.push(`channel must be one of: ${VALID_CHANNELS.join(", ")}`);
  }

  return { valid: errors.length === 0, errors };
}

// ---------------------------------------------------------------------------
// Simple prompt hash (SHA-256-like using djb2 for pure-JS portability in tests)
// Production should use Web Crypto API or a proper hash.
// ---------------------------------------------------------------------------

export function hashPrompt(text: string): string {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) {
    hash = ((hash << 5) + hash) ^ text.charCodeAt(i);
    hash = hash >>> 0; // keep unsigned 32-bit
  }
  return hash.toString(16).padStart(8, "0");
}
