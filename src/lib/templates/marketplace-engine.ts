/**
 * Marketplace Engine
 *
 * Pure business-logic functions for the Prompt Template Marketplace:
 *   - Input sanitisation (XSS / injection prevention)
 *   - Community rating aggregation
 *   - Dimension-insight computation
 *   - Pearson-correlation efficacy analysis
 *   - Leaderboard momentum multiplier for curated-template usage
 *   - Search ranking (relevance × rating)
 *
 * Design: pure functions, no I/O, fully unit-testable.
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const MARKETPLACE_DIMENSIONS = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
] as const;

export type MarketplaceDimension = (typeof MARKETPLACE_DIMENSIONS)[number];

/** Minimum sample count before correlation / delta values are considered reliable */
export const MIN_EFFICACY_SAMPLE = 10;

/** Gold-rated threshold (community_rating >= 4.5 AND rating_count >= 5) */
export const GOLD_RATING_THRESHOLD = 4.5;
export const GOLD_RATING_MIN_COUNT = 5;

/** Momentum multiplier bonus for using a gold-rated template (1.02 = +2%) */
export const GOLD_TEMPLATE_MOMENTUM_MULTIPLIER = 1.02;

// ---------------------------------------------------------------------------
// Security: text sanitisation
// ---------------------------------------------------------------------------

const DANGEROUS_PATTERNS = [
  /<script[\s\S]*?>[\s\S]*?<\/script>/gi,
  /<iframe[\s\S]*?>[\s\S]*?<\/iframe>/gi,
  /javascript:/gi,
  /on\w+\s*=/gi,          // onerror=, onclick=, etc.
  /data:text\/html/gi,
  /vbscript:/gi,
  /expression\s*\(/gi,    // CSS expression()
];

/**
 * Sanitise free-text fields to remove potential XSS / injection vectors.
 * Returns the cleaned string, or throws a RangeError if the input still
 * contains dangerous content after stripping (belt-and-suspenders guard).
 */
export function sanitiseText(raw: string, maxLength: number): string {
  let s = raw.trim();

  // Strip dangerous patterns
  for (const pat of DANGEROUS_PATTERNS) {
    s = s.replace(pat, "");
  }

  // Truncate
  if (s.length > maxLength) {
    s = s.slice(0, maxLength);
  }

  // Final guard: after stripping, if any dangerous pattern re-matches → reject
  for (const pat of DANGEROUS_PATTERNS) {
    pat.lastIndex = 0; // reset global regex state
    if (pat.test(s)) {
      throw new RangeError("Template text contains disallowed content.");
    }
  }

  return s;
}

/**
 * Validate a template_text / description string.
 * Returns { ok: true, value } or { ok: false, error }.
 */
export function validateTemplateText(
  raw: unknown,
  fieldName: string,
  maxLength: number,
  required = true
): { ok: true; value: string } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === "") {
    if (required) return { ok: false, error: `${fieldName} is required` };
    return { ok: true, value: "" };
  }
  if (typeof raw !== "string") {
    return { ok: false, error: `${fieldName} must be a string` };
  }
  try {
    const clean = sanitiseText(raw, maxLength);
    if (required && clean.length === 0) {
      return { ok: false, error: `${fieldName} must not be blank` };
    }
    return { ok: true, value: clean };
  } catch {
    return { ok: false, error: `${fieldName} contains disallowed content` };
  }
}

// ---------------------------------------------------------------------------
// Rating aggregation
// ---------------------------------------------------------------------------

export interface RatingAggregateInput {
  existing_sum: number;
  existing_count: number;
}

/**
 * Given an existing rating aggregate and a new rating value (1-5),
 * return the updated community_rating (0-5, 2 d.p.) and rating_count.
 */
export function aggregateRating(
  existing: RatingAggregateInput,
  newRating: number
): { community_rating: number; rating_count: number } {
  if (newRating < 1 || newRating > 5 || !Number.isFinite(newRating)) {
    throw new RangeError("rating must be between 1 and 5");
  }
  const count = existing.existing_count + 1;
  const sum = existing.existing_sum + newRating;
  const avg = Math.round((sum / count) * 100) / 100;
  return { community_rating: avg, rating_count: count };
}

/**
 * Given an existing rating aggregate and the old rating being replaced,
 * return the updated aggregate after the user updates their star rating.
 */
export function updateRating(
  existing: RatingAggregateInput,
  oldRating: number,
  newRating: number
): { community_rating: number; rating_count: number } {
  if (newRating < 1 || newRating > 5 || !Number.isFinite(newRating)) {
    throw new RangeError("newRating must be between 1 and 5");
  }
  if (existing.existing_count <= 0) {
    throw new RangeError("Cannot update rating when count is 0");
  }
  const newSum = existing.existing_sum - oldRating + newRating;
  const avg = Math.round((newSum / existing.existing_count) * 100) / 100;
  return { community_rating: avg, rating_count: existing.existing_count };
}

// ---------------------------------------------------------------------------
// Gold-rating check
// ---------------------------------------------------------------------------

export function isGoldRated(communityRating: number, ratingCount: number): boolean {
  return communityRating >= GOLD_RATING_THRESHOLD && ratingCount >= GOLD_RATING_MIN_COUNT;
}

// ---------------------------------------------------------------------------
// Leaderboard momentum multiplier
// ---------------------------------------------------------------------------

/**
 * Return the momentum multiplier for a user's activity, factoring in
 * whether they used any gold-rated community templates in the current window.
 *
 * @param baseMultiplier   The multiplier from existing rules (e.g. 1.0)
 * @param usedGoldTemplate Whether the user applied a gold-rated template
 */
export function applyTemplateMultiplier(
  baseMultiplier: number,
  usedGoldTemplate: boolean
): number {
  if (!usedGoldTemplate) return baseMultiplier;
  return Math.round(baseMultiplier * GOLD_TEMPLATE_MOMENTUM_MULTIPLIER * 10000) / 10000;
}

// ---------------------------------------------------------------------------
// Dimension insight computation
// ---------------------------------------------------------------------------

export interface DimensionScoreRow {
  specificity: number;
  contextEngineering: number;
  taskDecomposition: number;
  iterationQuality: number;
  tokenEfficiency: number;
  outputSpecification: number;
  overall: number;
}

export interface DimensionInsight {
  avg_specificity: number;
  avg_context_engineering: number;
  avg_task_decomposition: number;
  avg_iteration_quality: number;
  avg_token_efficiency: number;
  avg_output_specification: number;
  avg_overall: number;
  sample_size: number;
}

/**
 * Compute per-dimension averages from a set of score rows.
 * Returns zeros when the array is empty.
 */
export function computeDimensionInsight(rows: DimensionScoreRow[]): DimensionInsight {
  if (rows.length === 0) {
    return {
      avg_specificity: 0,
      avg_context_engineering: 0,
      avg_task_decomposition: 0,
      avg_iteration_quality: 0,
      avg_token_efficiency: 0,
      avg_output_specification: 0,
      avg_overall: 0,
      sample_size: 0,
    };
  }

  const n = rows.length;
  const sum = rows.reduce(
    (acc, r) => ({
      specificity: acc.specificity + (r.specificity ?? 0),
      contextEngineering: acc.contextEngineering + (r.contextEngineering ?? 0),
      taskDecomposition: acc.taskDecomposition + (r.taskDecomposition ?? 0),
      iterationQuality: acc.iterationQuality + (r.iterationQuality ?? 0),
      tokenEfficiency: acc.tokenEfficiency + (r.tokenEfficiency ?? 0),
      outputSpecification: acc.outputSpecification + (r.outputSpecification ?? 0),
      overall: acc.overall + (r.overall ?? 0),
    }),
    {
      specificity: 0,
      contextEngineering: 0,
      taskDecomposition: 0,
      iterationQuality: 0,
      tokenEfficiency: 0,
      outputSpecification: 0,
      overall: 0,
    }
  );

  const round2 = (v: number) => Math.round((v / n) * 100) / 100;

  return {
    avg_specificity: round2(sum.specificity),
    avg_context_engineering: round2(sum.contextEngineering),
    avg_task_decomposition: round2(sum.taskDecomposition),
    avg_iteration_quality: round2(sum.iterationQuality),
    avg_token_efficiency: round2(sum.tokenEfficiency),
    avg_output_specification: round2(sum.outputSpecification),
    avg_overall: round2(sum.overall),
    sample_size: n,
  };
}

// ---------------------------------------------------------------------------
// Pearson correlation (also used by correlation-engine; duplicated here for
// zero-dependency isolation within the marketplace module)
// ---------------------------------------------------------------------------

function mean(xs: number[]): number {
  if (xs.length === 0) return 0;
  return xs.reduce((s, v) => s + v, 0) / xs.length;
}

export function pearson(xs: number[], ys: number[]): number | null {
  const n = xs.length;
  if (n < 2 || xs.length !== ys.length) return null;

  const mx = mean(xs);
  const my = mean(ys);

  let num = 0;
  let sumX2 = 0;
  let sumY2 = 0;

  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    num += dx * dy;
    sumX2 += dx * dx;
    sumY2 += dy * dy;
  }

  const denom = Math.sqrt(sumX2 * sumY2);
  if (denom === 0) return null;

  return Math.round((num / denom) * 10000) / 10000;
}

// ---------------------------------------------------------------------------
// Efficacy analysis
// ---------------------------------------------------------------------------

export interface EfficacyInput {
  /** Boolean flag per prompt: was this template used as prefix just before? */
  used_template: boolean[];
  /** Overall scores for each prompt in the window */
  overall_scores: number[];
  /** Per-dimension scores */
  dimension_scores: {
    specificity: number[];
    contextEngineering: number[];
    taskDecomposition: number[];
    iterationQuality: number[];
    tokenEfficiency: number[];
    outputSpecification: number[];
  };
}

export interface EfficacyResult {
  sample_size: number;
  is_low_sample: boolean;
  correlation_overall: number | null;
  correlation_specificity: number | null;
  correlation_context_engineering: number | null;
  correlation_task_decomposition: number | null;
  correlation_iteration_quality: number | null;
  correlation_token_efficiency: number | null;
  correlation_output_specification: number | null;
  delta_overall: number | null;
  delta_specificity: number | null;
  delta_context_engineering: number | null;
  delta_task_decomposition: number | null;
  delta_iteration_quality: number | null;
  delta_token_efficiency: number | null;
  delta_output_specification: number | null;
}

/**
 * Compute Pearson correlation between the template-usage indicator and each
 * dimension's scores, plus mean delta (score when used minus score when not used).
 *
 * Returns null for all numeric fields when sample_size < MIN_EFFICACY_SAMPLE.
 */
export function computeEfficacy(input: EfficacyInput): EfficacyResult {
  const n = input.used_template.length;

  // Validate lengths
  if (
    input.overall_scores.length !== n ||
    input.dimension_scores.specificity.length !== n
  ) {
    return {
      sample_size: 0,
      is_low_sample: true,
      correlation_overall: null,
      correlation_specificity: null,
      correlation_context_engineering: null,
      correlation_task_decomposition: null,
      correlation_iteration_quality: null,
      correlation_token_efficiency: null,
      correlation_output_specification: null,
      delta_overall: null,
      delta_specificity: null,
      delta_context_engineering: null,
      delta_task_decomposition: null,
      delta_iteration_quality: null,
      delta_token_efficiency: null,
      delta_output_specification: null,
    };
  }

  const usageNumeric = input.used_template.map((v) => (v ? 1 : 0));
  const isLowSample = n < MIN_EFFICACY_SAMPLE;

  if (isLowSample) {
    return {
      sample_size: n,
      is_low_sample: true,
      correlation_overall: null,
      correlation_specificity: null,
      correlation_context_engineering: null,
      correlation_task_decomposition: null,
      correlation_iteration_quality: null,
      correlation_token_efficiency: null,
      correlation_output_specification: null,
      delta_overall: null,
      delta_specificity: null,
      delta_context_engineering: null,
      delta_task_decomposition: null,
      delta_iteration_quality: null,
      delta_token_efficiency: null,
      delta_output_specification: null,
    };
  }

  // Pearson correlations
  const corrOverall = pearson(usageNumeric, input.overall_scores);
  const corrSpec = pearson(usageNumeric, input.dimension_scores.specificity);
  const corrCtx = pearson(usageNumeric, input.dimension_scores.contextEngineering);
  const corrTask = pearson(usageNumeric, input.dimension_scores.taskDecomposition);
  const corrIter = pearson(usageNumeric, input.dimension_scores.iterationQuality);
  const corrToken = pearson(usageNumeric, input.dimension_scores.tokenEfficiency);
  const corrOut = pearson(usageNumeric, input.dimension_scores.outputSpecification);

  // Mean delta: avg when used − avg when not used
  function meanDelta(scores: number[]): number | null {
    const withTemplate = scores.filter((_, i) => input.used_template[i]);
    const withoutTemplate = scores.filter((_, i) => !input.used_template[i]);
    if (withTemplate.length === 0 || withoutTemplate.length === 0) return null;
    const delta = mean(withTemplate) - mean(withoutTemplate);
    return Math.round(delta * 100) / 100;
  }

  return {
    sample_size: n,
    is_low_sample: false,
    correlation_overall: corrOverall,
    correlation_specificity: corrSpec,
    correlation_context_engineering: corrCtx,
    correlation_task_decomposition: corrTask,
    correlation_iteration_quality: corrIter,
    correlation_token_efficiency: corrToken,
    correlation_output_specification: corrOut,
    delta_overall: meanDelta(input.overall_scores),
    delta_specificity: meanDelta(input.dimension_scores.specificity),
    delta_context_engineering: meanDelta(input.dimension_scores.contextEngineering),
    delta_task_decomposition: meanDelta(input.dimension_scores.taskDecomposition),
    delta_iteration_quality: meanDelta(input.dimension_scores.iterationQuality),
    delta_token_efficiency: meanDelta(input.dimension_scores.tokenEfficiency),
    delta_output_specification: meanDelta(input.dimension_scores.outputSpecification),
  };
}

// ---------------------------------------------------------------------------
// Search ranking
// ---------------------------------------------------------------------------

export interface MarketplaceTemplateRow {
  id: string;
  name: string;
  description?: string | null;
  tags: string[];
  community_rating: number;
  rating_count: number;
  use_count: number;
  avg_score_when_used: number;
  avg_specificity: number;
  avg_context_engineering: number;
  avg_task_decomposition: number;
  avg_iteration_quality: number;
  avg_token_efficiency: number;
  avg_output_specification: number;
  published_at: string;
  // Joined from prompt_templates
  template_text: string;
  category: string;
  author_profile_id?: string | null;
}

export interface SearchFilters {
  dimension?: MarketplaceDimension | string;
  minRating?: number;
  tags?: string[];
  query?: string;
}

/**
 * Compute a relevance score for a template against the given search filters.
 * Combines tag overlap, text match, dimension score, and community rating.
 */
export function computeSearchScore(
  template: MarketplaceTemplateRow,
  filters: SearchFilters
): number {
  let score = 0;

  // Community rating contributes up to 50 points (rating/5 × 50)
  score += (template.community_rating / 5) * 50;

  // Use count contributes up to 20 points (log scale, cap at 1000 uses)
  score += Math.min(20, Math.log10(Math.max(1, template.use_count)) * 6.67);

  // Avg score when used contributes up to 20 points
  score += (template.avg_score_when_used / 100) * 20;

  // Tag filter — each matching tag adds 5 points
  if (filters.tags && filters.tags.length > 0) {
    const lowerTags = template.tags.map((t) => t.toLowerCase());
    for (const ft of filters.tags) {
      if (lowerTags.includes(ft.toLowerCase())) score += 5;
    }
  }

  // Text query match — name or description contains query
  if (filters.query) {
    const q = filters.query.toLowerCase();
    if (template.name.toLowerCase().includes(q)) score += 10;
    if (template.description?.toLowerCase().includes(q)) score += 5;
    if (template.template_text.toLowerCase().includes(q)) score += 3;
  }

  // Dimension-specific boost: if filtering by dimension, weight that dimension's avg
  if (filters.dimension && MARKETPLACE_DIMENSIONS.includes(filters.dimension as MarketplaceDimension)) {
    const dimMap: Record<MarketplaceDimension, keyof MarketplaceTemplateRow> = {
      specificity: "avg_specificity",
      contextEngineering: "avg_context_engineering",
      taskDecomposition: "avg_task_decomposition",
      iterationQuality: "avg_iteration_quality",
      tokenEfficiency: "avg_token_efficiency",
      outputSpecification: "avg_output_specification",
    };
    const key = dimMap[filters.dimension as MarketplaceDimension];
    const dimScore = (template[key] as number) ?? 0;
    score += (dimScore / 100) * 15;
  }

  return Math.round(score * 100) / 100;
}

/**
 * Filter and rank a list of templates by the given search filters.
 * Returns templates sorted by relevance score descending.
 */
export function searchAndRankTemplates(
  templates: MarketplaceTemplateRow[],
  filters: SearchFilters
): Array<MarketplaceTemplateRow & { relevance_score: number }> {
  const minRating = filters.minRating ?? 0;

  const filtered = templates.filter((t) => {
    // Rating floor
    if (t.community_rating < minRating) return false;

    // Must match ALL requested tags
    if (filters.tags && filters.tags.length > 0) {
      const lowerTags = t.tags.map((tag) => tag.toLowerCase());
      const allMatch = filters.tags.every((ft) =>
        lowerTags.includes(ft.toLowerCase())
      );
      if (!allMatch) return false;
    }

    return true;
  });

  return filtered
    .map((t) => ({ ...t, relevance_score: computeSearchScore(t, filters) }))
    .sort((a, b) => b.relevance_score - a.relevance_score);
}

// ---------------------------------------------------------------------------
// Dimension insight label helper
// ---------------------------------------------------------------------------

export const DIMENSION_LABELS: Record<MarketplaceDimension, string> = {
  specificity: "Specificity",
  contextEngineering: "Context",
  taskDecomposition: "Task Decomposition",
  iterationQuality: "Iteration Quality",
  tokenEfficiency: "Token Efficiency",
  outputSpecification: "Output Specification",
};

/**
 * Format dimension insight for display on a template card.
 * e.g. "Specificity avg 78, Context avg 85"
 */
export function formatDimensionInsightLabel(insight: DimensionInsight): string {
  const pairs: Array<[string, number]> = [
    [DIMENSION_LABELS.specificity, insight.avg_specificity],
    [DIMENSION_LABELS.contextEngineering, insight.avg_context_engineering],
    [DIMENSION_LABELS.taskDecomposition, insight.avg_task_decomposition],
    [DIMENSION_LABELS.iterationQuality, insight.avg_iteration_quality],
    [DIMENSION_LABELS.tokenEfficiency, insight.avg_token_efficiency],
    [DIMENSION_LABELS.outputSpecification, insight.avg_output_specification],
  ];

  // Show top 3 by average score for brevity
  const top3 = pairs
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);

  return top3.map(([label, val]) => `${label} avg ${Math.round(val)}`).join(", ");
}
