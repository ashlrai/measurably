/**
 * src/lib/alerts/rule-engine.ts
 *
 * Rule parser and evaluator for the Advanced Alert Rule Builder.
 *
 * Design principles:
 *   - All functions are pure (no I/O) to keep them easily unit-testable.
 *   - Rules use flat boolean logic only (AND / OR at the top level).
 *     Individual conditions may carry an optional NOT modifier (`negate`).
 *   - Metrics map directly to the existing DimensionScores shape plus
 *     `overall` (overall prompt score) and `tokenCount`.
 *   - The `drop_gt` operator compares the latest score against a lookback
 *     window average; callers must supply `historicalAvg` for that window.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type RuleMetric =
  | "specificity"
  | "contextEngineering"
  | "taskDecomposition"
  | "iterationQuality"
  | "tokenEfficiency"
  | "outputSpecification"
  | "overall"
  | "tokenCount";

export type ConditionOperator = "<" | "<=" | ">" | ">=" | "drop_gt";

export type LookbackWindow = "1d" | "7d" | "30d";

export type RuleLogic = "AND" | "OR";

export type NotificationChannel = "email" | "in-app" | "both";

/** A single condition inside a rule */
export interface RuleCondition {
  metric: RuleMetric;
  operator: ConditionOperator;
  value: number;
  /** Only required for `drop_gt` operator — specifies the comparison window */
  lookback?: LookbackWindow;
  /** When true the condition result is inverted (logical NOT) */
  negate?: boolean;
}

/** The persisted rule shape (mirrors the DB row) */
export interface CustomAlertRule {
  rule_id: string;
  user_id: string;
  name: string;
  rule_logic: RuleLogic;
  conditions: RuleCondition[];
  notification_channel: NotificationChannel;
  enabled: boolean;
  template_id?: string | null;
  created_at?: string;
  updated_at?: string;
}

/** Input shape for creating a rule (no rule_id / timestamps) */
export interface CreateRuleInput {
  name?: string;
  rule_logic?: RuleLogic;
  conditions: RuleCondition[];
  notification_channel?: NotificationChannel;
  enabled?: boolean;
  template_id?: string | null;
}

/** Scores available at evaluation time */
export interface EvalScores {
  overall: number;
  tokenCount: number;
  specificity: number;
  contextEngineering: number;
  taskDecomposition: number;
  iterationQuality: number;
  tokenEfficiency: number;
  outputSpecification: number;
}

/** Historical averages keyed by lookback window (used by drop_gt) */
export type HistoricalAverages = Partial<Record<LookbackWindow, EvalScores>>;

export interface RuleTrigger {
  rule_id: string;
  rule_name: string;
  matched_conditions: RuleCondition[];
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const VALID_METRICS: RuleMetric[] = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
  "overall",
  "tokenCount",
];

export const VALID_OPERATORS: ConditionOperator[] = ["<", "<=", ">", ">=", "drop_gt"];

export const VALID_LOOKBACKS: LookbackWindow[] = ["1d", "7d", "30d"];

export const VALID_LOGICS: RuleLogic[] = ["AND", "OR"];

export const VALID_CHANNELS: NotificationChannel[] = ["email", "in-app", "both"];

/** Maximum number of conditions allowed per rule */
export const MAX_CONDITIONS_PER_RULE = 10;

// ---------------------------------------------------------------------------
// dimension_regression rule type
// ---------------------------------------------------------------------------

export type DimensionRegressionSeverity = "critical" | "severe" | "moderate";

/**
 * A single dimension_regression rule — defines per-dimension regression
 * alerting thresholds used by the DimensionRegressionDetector.
 */
export interface DimensionRegressionRule {
  rule_id: string;
  user_id: string;
  dimension: RuleMetric;
  /** Rolling window in days. */
  window_days: 7 | 30;
  /** Alert fires when today's score drops > this % below rolling average. */
  percent_drop_threshold: number;
  /** Alert fires when today's score falls below this absolute value (optional). */
  absolute_threshold?: number | null;
  severity: DimensionRegressionSeverity;
  enabled: boolean;
  created_at?: string;
  updated_at?: string;
}

/** Input shape for creating/updating a dimension_regression rule. */
export interface DimensionRegressionRuleInput {
  dimension: RuleMetric;
  window_days?: 7 | 30;
  percent_drop_threshold?: number;
  absolute_threshold?: number | null;
  severity?: DimensionRegressionSeverity;
  enabled?: boolean;
}

/** Global config toggle for dimension regression alerts. */
export interface DimensionRegressionGlobalConfig {
  user_id: string;
  global_enabled: boolean;
  default_percent_drop: number;
  updated_at?: string;
}

export const VALID_DIMENSION_REGRESSION_SEVERITIES: DimensionRegressionSeverity[] =
  ["critical", "severe", "moderate"];

export const VALID_WINDOW_DAYS: Array<7 | 30> = [7, 30];

/** Dimension metrics (subset of RuleMetric — excludes overall and tokenCount). */
export const DIMENSION_METRICS: RuleMetric[] = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
];

/**
 * Validate a DimensionRegressionRuleInput object.
 */
export function validateDimensionRegressionRuleInput(
  input: unknown
): ValidationResult {
  const errors: string[] = [];

  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { valid: false, errors: ["Request body must be a JSON object"] };
  }

  const body = input as Record<string, unknown>;

  // dimension (required)
  if (!body.dimension) {
    errors.push("dimension is required");
  } else if (!DIMENSION_METRICS.includes(body.dimension as RuleMetric)) {
    errors.push(
      `dimension must be one of: ${DIMENSION_METRICS.join(", ")}`
    );
  }

  // window_days (optional, default 7)
  if (body.window_days !== undefined) {
    if (!VALID_WINDOW_DAYS.includes(body.window_days as 7 | 30)) {
      errors.push(`window_days must be one of: ${VALID_WINDOW_DAYS.join(", ")}`);
    }
  }

  // percent_drop_threshold (optional, 1-100)
  if (body.percent_drop_threshold !== undefined) {
    const pdt = Number(body.percent_drop_threshold);
    if (isNaN(pdt) || pdt < 1 || pdt > 100) {
      errors.push("percent_drop_threshold must be a number between 1 and 100");
    }
  }

  // absolute_threshold (optional number or null)
  if (
    body.absolute_threshold !== undefined &&
    body.absolute_threshold !== null
  ) {
    const at = Number(body.absolute_threshold);
    if (isNaN(at) || at < 0 || at > 100) {
      errors.push("absolute_threshold must be a number between 0 and 100 or null");
    }
  }

  // severity (optional)
  if (
    body.severity !== undefined &&
    !VALID_DIMENSION_REGRESSION_SEVERITIES.includes(
      body.severity as DimensionRegressionSeverity
    )
  ) {
    errors.push(
      `severity must be one of: ${VALID_DIMENSION_REGRESSION_SEVERITIES.join(", ")}`
    );
  }

  // enabled (optional boolean)
  if (body.enabled !== undefined && typeof body.enabled !== "boolean") {
    errors.push("enabled must be a boolean");
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Validate the POST /api/alerts/dimension-regression/config body.
 * Body may contain:
 *   - global_enabled: boolean (global toggle)
 *   - default_percent_drop: number (1-100)
 *   - rules: DimensionRegressionRuleInput[]  (per-dimension overrides)
 */
export function validateDimensionRegressionConfigInput(
  input: unknown
): ValidationResult {
  const errors: string[] = [];

  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { valid: false, errors: ["Request body must be a JSON object"] };
  }

  const body = input as Record<string, unknown>;

  // At least one field must be present
  if (
    body.global_enabled === undefined &&
    body.default_percent_drop === undefined &&
    body.rules === undefined
  ) {
    errors.push(
      "At least one of global_enabled, default_percent_drop, or rules is required"
    );
  }

  // global_enabled (optional boolean)
  if (
    body.global_enabled !== undefined &&
    typeof body.global_enabled !== "boolean"
  ) {
    errors.push("global_enabled must be a boolean");
  }

  // default_percent_drop (optional, 1-100)
  if (body.default_percent_drop !== undefined) {
    const dpd = Number(body.default_percent_drop);
    if (isNaN(dpd) || dpd < 1 || dpd > 100) {
      errors.push("default_percent_drop must be a number between 1 and 100");
    }
  }

  // rules (optional array of DimensionRegressionRuleInput)
  if (body.rules !== undefined) {
    if (!Array.isArray(body.rules)) {
      errors.push("rules must be an array");
    } else {
      const rules = body.rules as unknown[];
      if (rules.length > DIMENSION_METRICS.length) {
        errors.push(
          `rules may contain at most ${DIMENSION_METRICS.length} entries (one per dimension)`
        );
      }
      rules.forEach((rule, idx) => {
        const r = validateDimensionRegressionRuleInput(rule);
        r.errors.forEach((e) => errors.push(`rules[${idx}]: ${e}`));
      });
    }
  }

  return { valid: errors.length === 0, errors };
}

// ---------------------------------------------------------------------------
// Built-in rule templates
// ---------------------------------------------------------------------------

export interface RuleTemplate {
  template_id: string;
  label: string;
  description: string;
  rule: Omit<CreateRuleInput, "template_id">;
}

export const RULE_TEMPLATES: RuleTemplate[] = [
  {
    template_id: "quality_guardian",
    label: "Quality Guardian",
    description:
      "Fires when specificity or overall score drop below acceptable minimums — great for maintaining consistent prompt quality.",
    rule: {
      name: "Quality Guardian",
      rule_logic: "OR",
      conditions: [
        { metric: "specificity", operator: "<", value: 60 },
        { metric: "overall", operator: "<", value: 55 },
      ],
      notification_channel: "in-app",
      enabled: true,
    },
  },
  {
    template_id: "momentum_tracker",
    label: "Momentum Tracker",
    description:
      "Detects when your overall score drops more than 10 points in a day AND token efficiency regresses — signals you're losing ground.",
    rule: {
      name: "Momentum Tracker",
      rule_logic: "AND",
      conditions: [
        { metric: "overall", operator: "drop_gt", value: 10, lookback: "1d" },
        { metric: "tokenEfficiency", operator: "<", value: 50 },
      ],
      notification_channel: "in-app",
      enabled: true,
    },
  },
  {
    template_id: "tool_consistency",
    label: "Tool Consistency",
    description:
      "Alerts when specificity AND context engineering are both below threshold — indicating prompts aren't being tailored to the AI tool.",
    rule: {
      name: "Tool Consistency",
      rule_logic: "AND",
      conditions: [
        { metric: "specificity", operator: "<", value: 60 },
        { metric: "contextEngineering", operator: "<", value: 55 },
      ],
      notification_channel: "in-app",
      enabled: true,
    },
  },
];

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateCondition(
  cond: unknown,
  index: number
): ValidationResult {
  const errors: string[] = [];
  const prefix = `conditions[${index}]`;

  if (typeof cond !== "object" || cond === null || Array.isArray(cond)) {
    return { valid: false, errors: [`${prefix} must be an object`] };
  }

  const c = cond as Record<string, unknown>;

  // metric
  if (!c.metric) {
    errors.push(`${prefix}.metric is required`);
  } else if (!VALID_METRICS.includes(c.metric as RuleMetric)) {
    errors.push(`${prefix}.metric must be one of: ${VALID_METRICS.join(", ")}`);
  }

  // operator
  if (!c.operator) {
    errors.push(`${prefix}.operator is required`);
  } else if (!VALID_OPERATORS.includes(c.operator as ConditionOperator)) {
    errors.push(
      `${prefix}.operator must be one of: ${VALID_OPERATORS.join(", ")}`
    );
  }

  // value
  if (c.value === undefined || c.value === null) {
    errors.push(`${prefix}.value is required`);
  } else if (typeof c.value !== "number" || isNaN(c.value as number)) {
    errors.push(`${prefix}.value must be a number`);
  } else if ((c.value as number) < 0 || (c.value as number) > 10000) {
    errors.push(`${prefix}.value must be between 0 and 10000`);
  }

  // lookback — required when operator is drop_gt
  if (c.operator === "drop_gt") {
    if (!c.lookback) {
      errors.push(
        `${prefix}.lookback is required when operator is "drop_gt"`
      );
    } else if (!VALID_LOOKBACKS.includes(c.lookback as LookbackWindow)) {
      errors.push(
        `${prefix}.lookback must be one of: ${VALID_LOOKBACKS.join(", ")}`
      );
    }
  }

  // negate — optional boolean
  if (c.negate !== undefined && typeof c.negate !== "boolean") {
    errors.push(`${prefix}.negate must be a boolean`);
  }

  return { valid: errors.length === 0, errors };
}

export function validateCreateRuleInput(input: unknown): ValidationResult {
  const errors: string[] = [];

  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { valid: false, errors: ["Request body must be a JSON object"] };
  }

  const body = input as Record<string, unknown>;

  // name (optional string, max 200 chars)
  if (body.name !== undefined) {
    if (typeof body.name !== "string") {
      errors.push("name must be a string");
    } else if ((body.name as string).length > 200) {
      errors.push("name must be 200 characters or fewer");
    }
  }

  // rule_logic (optional)
  if (body.rule_logic !== undefined) {
    if (!VALID_LOGICS.includes(body.rule_logic as RuleLogic)) {
      errors.push(`rule_logic must be one of: ${VALID_LOGICS.join(", ")}`);
    }
  }

  // conditions (required array)
  if (!body.conditions) {
    errors.push("conditions is required");
  } else if (!Array.isArray(body.conditions)) {
    errors.push("conditions must be an array");
  } else {
    const conds = body.conditions as unknown[];
    if (conds.length === 0) {
      errors.push("conditions must contain at least one condition");
    } else if (conds.length > MAX_CONDITIONS_PER_RULE) {
      errors.push(
        `conditions must contain at most ${MAX_CONDITIONS_PER_RULE} conditions`
      );
    } else {
      conds.forEach((c, i) => {
        const r = validateCondition(c, i);
        errors.push(...r.errors);
      });
    }
  }

  // notification_channel (optional)
  if (
    body.notification_channel !== undefined &&
    !VALID_CHANNELS.includes(body.notification_channel as NotificationChannel)
  ) {
    errors.push(
      `notification_channel must be one of: ${VALID_CHANNELS.join(", ")}`
    );
  }

  // enabled (optional boolean)
  if (body.enabled !== undefined && typeof body.enabled !== "boolean") {
    errors.push("enabled must be a boolean");
  }

  // template_id (optional string or null)
  if (
    body.template_id !== undefined &&
    body.template_id !== null &&
    typeof body.template_id !== "string"
  ) {
    errors.push("template_id must be a string or null");
  }

  return { valid: errors.length === 0, errors };
}

// ---------------------------------------------------------------------------
// Impossibility / circular-logic detection
// ---------------------------------------------------------------------------

export interface ImpossibilityResult {
  impossible: boolean;
  reason?: string;
}

/**
 * Detect obviously impossible rules — e.g. a condition that requires a
 * metric to be both < X and > Y where X <= Y simultaneously (AND logic).
 * Limited to same-metric, same-lookback pairs to avoid false positives.
 */
export function detectImpossibleRule(
  conditions: RuleCondition[],
  logic: RuleLogic
): ImpossibilityResult {
  if (logic !== "AND") {
    // OR rules can't be truly impossible at parse time
    return { impossible: false };
  }

  // Group non-negated conditions by (metric, lookback)
  const groups = new Map<string, RuleCondition[]>();
  for (const c of conditions) {
    if (c.negate) continue; // negated conditions flip the sense; skip for simplicity
    const key = `${c.metric}::${c.lookback ?? "none"}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(c);
  }

  for (const [, group] of groups) {
    const lowers = group
      .filter((c) => c.operator === "<" || c.operator === "<=")
      .map((c) => ({ value: c.value, strict: c.operator === "<" }));
    const uppers = group
      .filter((c) => c.operator === ">" || c.operator === ">=")
      .map((c) => ({ value: c.value, strict: c.operator === ">" }));

    for (const lo of lowers) {
      for (const up of uppers) {
        // metric < lo.value AND metric > up.value — impossible when up.value >= lo.value
        if (up.value >= lo.value) {
          return {
            impossible: true,
            reason: `Condition requires a metric to be both < ${lo.value} and > ${up.value} simultaneously`,
          };
        }
        // metric <= lo.value AND metric >= up.value — impossible when up.value > lo.value
        if (!lo.strict && !up.strict && up.value > lo.value) {
          return {
            impossible: true,
            reason: `Condition requires a metric to be both <= ${lo.value} and >= ${up.value} simultaneously`,
          };
        }
      }
    }
  }

  return { impossible: false };
}

// ---------------------------------------------------------------------------
// Condition evaluator
// ---------------------------------------------------------------------------

/**
 * Evaluate a single condition against current scores and optional history.
 * Returns true when the condition is satisfied (after applying `negate`).
 */
export function evaluateCondition(
  condition: RuleCondition,
  current: EvalScores,
  history: HistoricalAverages = {}
): boolean {
  const { metric, operator, value, lookback, negate } = condition;

  let result: boolean;

  if (operator === "drop_gt") {
    // Compare current metric value against historical average for the window
    const window = lookback ?? "1d";
    const historicalWindow = history[window];
    if (!historicalWindow) {
      // No historical data — cannot evaluate drop; treat as not triggered
      result = false;
    } else {
      const historicalValue = historicalWindow[metric];
      const drop = historicalValue - current[metric];
      result = drop > value;
    }
  } else {
    const currentValue = current[metric];
    switch (operator) {
      case "<":
        result = currentValue < value;
        break;
      case "<=":
        result = currentValue <= value;
        break;
      case ">":
        result = currentValue > value;
        break;
      case ">=":
        result = currentValue >= value;
        break;
      default:
        result = false;
    }
  }

  return negate ? !result : result;
}

// ---------------------------------------------------------------------------
// Rule evaluator
// ---------------------------------------------------------------------------

/**
 * Evaluate a single custom rule against current scores.
 * Returns a RuleTrigger when the rule fires, null otherwise.
 */
export function evaluateRule(
  rule: CustomAlertRule,
  current: EvalScores,
  history: HistoricalAverages = {}
): RuleTrigger | null {
  if (!rule.enabled) return null;
  if (rule.conditions.length === 0) return null;

  const results = rule.conditions.map((c) => ({
    condition: c,
    matched: evaluateCondition(c, current, history),
  }));

  const fires =
    rule.rule_logic === "AND"
      ? results.every((r) => r.matched)
      : results.some((r) => r.matched);

  if (!fires) return null;

  return {
    rule_id: rule.rule_id,
    rule_name: rule.name,
    matched_conditions: results.filter((r) => r.matched).map((r) => r.condition),
  };
}

/**
 * Evaluate all enabled custom rules for a single prompt submission.
 * Returns the list of triggered rules (may be empty).
 */
export function evaluateCustomRules(
  rules: CustomAlertRule[],
  current: EvalScores,
  history: HistoricalAverages = {}
): RuleTrigger[] {
  const triggered: RuleTrigger[] = [];
  for (const rule of rules) {
    const result = evaluateRule(rule, current, history);
    if (result) triggered.push(result);
  }
  return triggered;
}
