/**
 * Explainability Engine
 *
 * Consumes RuleResult[] emitted by each dimension analyzer and formats a rich
 * JSON explanation for the score-explanation API endpoint.
 */

import { DimensionKey, DimensionScore, PromptScore } from './types';

// ---------------------------------------------------------------------------
// RuleResult — emitted by each dimension analyzer
// ---------------------------------------------------------------------------

export interface RuleResult {
  /** Machine-readable rule identifier, e.g. "vague_word_ratio" */
  ruleId: string;
  /** Human-readable rule name, e.g. "Vague Word Ratio" */
  name: string;
  /**
   * Whether the rule fired (true) or did not fire (false).
   * A "fired" rule may contribute positively OR negatively depending on delta.
   */
  fired: boolean;
  /**
   * Contribution to the dimension score (can be negative).
   * e.g. -12 means "this rule cost 12 points".
   */
  delta: number;
  /** Confidence in this rule result (0-1) */
  confidence: number;
  /**
   * Text snippets from the prompt that triggered this rule (up to 3).
   * Empty when the rule fired based on absence of a signal.
   */
  evidence: string[];
  /**
   * Optional diagnostic value surfaced to the caller
   * (e.g. "vagueRatio=0.15", "found 8 named entities").
   */
  diagnostic?: string;
}

// ---------------------------------------------------------------------------
// Per-dimension explainability output
// ---------------------------------------------------------------------------

export interface DimensionExplanation {
  dimension: DimensionKey;
  score: number;
  /** The human-readable name of the dimension */
  name: string;
  /** All rule results that contributed to this dimension score */
  rules: RuleResult[];
  /** Anti-patterns detected for this dimension */
  antiPatterns: DimensionAntiPattern[];
}

export interface DimensionAntiPattern {
  /** Machine-readable id, e.g. "vague_language" */
  patternId: string;
  /** Human-readable label */
  label: string;
  /** Severity level */
  severity: 'critical' | 'warn' | 'info';
  /** Excerpt or description of the detected anti-pattern */
  detail: string;
}

// ---------------------------------------------------------------------------
// Improvement suggestion
// ---------------------------------------------------------------------------

export interface ImprovementSuggestion {
  /** Dimension this suggestion targets */
  dimension: DimensionKey;
  /** Human-readable title */
  title: string;
  /** One-sentence explanation */
  description: string;
  /**
   * Estimated score-point gain in the target dimension if the suggestion is
   * applied. Capped at 40.
   */
  estimatedGain: number;
  /** Priority rank (1 = highest impact) */
  rank: number;
}

// ---------------------------------------------------------------------------
// Historical comparison
// ---------------------------------------------------------------------------

export interface HistoricalComparison {
  dimension: DimensionKey;
  /** User's current score for this dimension */
  currentScore: number;
  /** User's historical average for this dimension (null when unavailable) */
  historicalAvg: number | null;
  /** Delta vs historical average (null when unavailable) */
  delta: number | null;
  /**
   * Cohort percentile (0-100). null when cohort data is unavailable.
   * A value of 72 means "better than 72% of users in this dimension".
   */
  cohortPercentile: number | null;
}

// ---------------------------------------------------------------------------
// Full explanation response
// ---------------------------------------------------------------------------

export interface ScoreExplanation {
  /** Overall AES score (0-100) */
  overall: number;
  /** Per-dimension scores (same shape as PromptScore.dimensions) */
  dimensionScores: Record<DimensionKey, number>;
  /** Full per-dimension explainability breakdown */
  dimensionExplanations: DimensionExplanation[];
  /** Top 3 actionable improvements ranked by estimated gain */
  topImprovements: ImprovementSuggestion[];
  /** Historical comparison per dimension (populated when history provided) */
  historicalComparison: HistoricalComparison[];
  /** ISO timestamp of the explanation */
  generatedAt: string;
}

// ---------------------------------------------------------------------------
// ExplainabilityEngine
// ---------------------------------------------------------------------------

/**
 * Optional historical context passed in from the caller.
 * Keys are DimensionKey; values are the user's historical average (0-100).
 */
export type HistoricalAverages = Partial<Record<DimensionKey, number>>;

/**
 * Optional cohort percentile data.
 * Keys are DimensionKey; values are 0-100 percentile rank.
 */
export type CohortPercentiles = Partial<Record<DimensionKey, number>>;

export interface ExplainabilityEngineInput {
  promptScore: PromptScore;
  /** Per-dimension rule results produced by the enhanced analyzers */
  ruleResults: Record<DimensionKey, RuleResult[]>;
  /** Optional historical averages for delta comparison */
  historicalAverages?: HistoricalAverages;
  /** Optional cohort percentile data */
  cohortPercentiles?: CohortPercentiles;
}

const DIMENSION_NAMES: Record<DimensionKey, string> = {
  specificity: 'Specificity',
  contextEngineering: 'Context Engineering',
  taskDecomposition: 'Task Decomposition',
  iterationQuality: 'Iteration Quality',
  tokenEfficiency: 'Token Efficiency',
  outputSpecification: 'Output Specification',
};

const DIMENSION_KEYS: DimensionKey[] = [
  'specificity',
  'contextEngineering',
  'taskDecomposition',
  'iterationQuality',
  'tokenEfficiency',
  'outputSpecification',
];

// ---------------------------------------------------------------------------
// Anti-pattern definitions per dimension
// ---------------------------------------------------------------------------

interface AntiPatternDef {
  patternId: string;
  label: string;
  severity: 'critical' | 'warn' | 'info';
  test: (rules: RuleResult[], score: number, prompt: string) => string | null;
}

const ANTI_PATTERN_DEFS: Record<DimensionKey, AntiPatternDef[]> = {
  specificity: [
    {
      patternId: 'high_vague_ratio',
      label: 'High Vague Word Ratio',
      severity: 'critical',
      test: (rules) => {
        const r = rules.find(r => r.ruleId === 'vague_word_penalty');
        if (r && r.fired && r.delta <= -15) {
          return r.diagnostic ?? 'Vague word ratio is too high — score penalised heavily.';
        }
        return null;
      },
    },
    {
      patternId: 'keyword_stuffing',
      label: 'Technical Keyword Stuffing',
      severity: 'warn',
      test: (rules) => {
        const r = rules.find(r => r.ruleId === 'stuffing_penalty');
        if (r && r.fired) {
          return r.diagnostic ?? 'Technical term ratio > 30% suggests keyword stuffing.';
        }
        return null;
      },
    },
    {
      patternId: 'no_concrete_verbs',
      label: 'Missing Concrete Action Verbs',
      severity: 'warn',
      test: (rules) => {
        const r = rules.find(r => r.ruleId === 'concrete_verb_bonus');
        if (r && !r.fired) return 'No concrete action verbs found (implement, parse, validate, etc.).';
        return null;
      },
    },
    {
      patternId: 'no_quantifiers',
      label: 'No Quantifiers or Numbers',
      severity: 'info',
      test: (rules) => {
        const r = rules.find(r => r.ruleId === 'quantifier_bonus');
        if (r && !r.fired) return 'Adding numbers or quantities can significantly sharpen the prompt.';
        return null;
      },
    },
  ],
  contextEngineering: [
    {
      patternId: 'no_background_context',
      label: 'No Background Context',
      severity: 'critical',
      test: (rules, score) => {
        const r = rules.find(r => r.ruleId === 'background_signal');
        if (r && !r.fired && score < 40) return 'No project/background context detected for a non-trivial prompt.';
        return null;
      },
    },
    {
      patternId: 'no_role_assignment',
      label: 'No Role Assignment',
      severity: 'warn',
      test: (rules) => {
        const r = rules.find(r => r.ruleId === 'role_assignment');
        if (r && !r.fired) return 'Assigning a role (e.g., "You are a senior engineer") frames the response perspective.';
        return null;
      },
    },
    {
      patternId: 'no_constraints',
      label: 'No Explicit Constraints',
      severity: 'info',
      test: (rules) => {
        const r = rules.find(r => r.ruleId === 'constraint_signal');
        if (r && !r.fired) return 'No constraints detected — the model has unconstrained solution space.';
        return null;
      },
    },
  ],
  taskDecomposition: [
    {
      patternId: 'long_unstructured',
      label: 'Long Unstructured Prompt',
      severity: 'critical',
      test: (rules) => {
        const r = rules.find(r => r.ruleId === 'rambling_penalty');
        if (r && r.fired) return r.diagnostic ?? 'Long prompt without numbered steps, bullets, or headers.';
        return null;
      },
    },
    {
      patternId: 'conjunction_chains',
      label: 'Conjunction Chain ("and also...")',
      severity: 'warn',
      test: (rules) => {
        const r = rules.find(r => r.ruleId === 'conjunction_chain_penalty');
        if (r && r.fired) {
          return r.diagnostic ?? 'Multiple tasks joined with "and also/furthermore/moreover" — use bullet points instead.';
        }
        return null;
      },
    },
    {
      patternId: 'no_numbered_steps',
      label: 'No Numbered Steps',
      severity: 'info',
      test: (rules) => {
        const r = rules.find(r => r.ruleId === 'numbered_list_bonus');
        if (r && !r.fired) return 'Breaking requirements into numbered steps improves model compliance.';
        return null;
      },
    },
  ],
  iterationQuality: [
    {
      patternId: 'wholesale_rewrite',
      label: 'Wholesale Rewrite Request',
      severity: 'warn',
      test: (rules) => {
        const r = rules.find(r => r.ruleId === 'wholesale_rewrite_penalty');
        if (r && r.fired) return 'Asking for a full rewrite discards working parts unnecessarily.';
        return null;
      },
    },
    {
      patternId: 'no_targeted_edit',
      label: 'No Targeted Edit Specification',
      severity: 'info',
      test: (rules) => {
        const r = rules.find(r => r.ruleId === 'targeted_edit_bonus');
        if (r && !r.fired) return 'Specify exactly which part to change for more surgical iterations.';
        return null;
      },
    },
  ],
  tokenEfficiency: [
    {
      patternId: 'filler_overload',
      label: 'Excessive Filler Words',
      severity: 'warn',
      test: (rules) => {
        const r = rules.find(r => r.ruleId === 'filler_penalty');
        if (r && r.fired && r.delta <= -15) {
          return r.diagnostic ?? 'High density of filler words (just, really, basically, etc.).';
        }
        return null;
      },
    },
    {
      patternId: 'excessive_politeness',
      label: 'Excessive Politeness Tokens',
      severity: 'info',
      test: (rules) => {
        const r = rules.find(r => r.ruleId === 'politeness_penalty');
        if (r && r.fired) return 'Pleasantries ("please", "thank you") add tokens without improving output quality.';
        return null;
      },
    },
    {
      patternId: 'redundant_phrases',
      label: 'Redundant Phrases',
      severity: 'info',
      test: (rules) => {
        const r = rules.find(r => r.ruleId === 'redundant_phrase_penalty');
        if (r && r.fired) {
          return r.diagnostic ?? 'Wordy phrases detected ("in order to", "due to the fact that").';
        }
        return null;
      },
    },
    {
      patternId: 'preamble',
      label: 'Unnecessary Greeting/Preamble',
      severity: 'info',
      test: (rules) => {
        const r = rules.find(r => r.ruleId === 'preamble_penalty');
        if (r && r.fired) return 'Opening greeting detected — jump straight to the request.';
        return null;
      },
    },
  ],
  outputSpecification: [
    {
      patternId: 'no_format_spec',
      label: 'No Output Format Specified',
      severity: 'critical',
      test: (rules, score) => {
        const r = rules.find(r => r.ruleId === 'format_signal');
        if (r && !r.fired && score < 30) return 'No output format specified — the model will choose its own structure.';
        return null;
      },
    },
    {
      patternId: 'no_length_constraint',
      label: 'No Length Constraint',
      severity: 'info',
      test: (rules) => {
        const r = rules.find(r => r.ruleId === 'length_signal');
        if (r && !r.fired) return 'Adding a length constraint prevents overly verbose responses.';
        return null;
      },
    },
    {
      patternId: 'no_quality_criteria',
      label: 'No Quality Criteria',
      severity: 'info',
      test: (rules) => {
        const r = rules.find(r => r.ruleId === 'quality_signal');
        if (r && !r.fired) return 'Specifying quality criteria ("production-ready", "with error handling") sets clear expectations.';
        return null;
      },
    },
  ],
};

// ---------------------------------------------------------------------------
// Core engine function
// ---------------------------------------------------------------------------

/**
 * Build a full ScoreExplanation from a PromptScore + per-dimension RuleResults.
 */
export function buildExplanation(input: ExplainabilityEngineInput): ScoreExplanation {
  const { promptScore, ruleResults, historicalAverages, cohortPercentiles } = input;

  // ── Dimension explanations ────────────────────────────────────────────────
  const dimensionExplanations: DimensionExplanation[] = DIMENSION_KEYS.map((key) => {
    const score = promptScore.dimensions[key].score;
    const rules = ruleResults[key] ?? [];
    const antiPatternDefs = ANTI_PATTERN_DEFS[key] ?? [];

    // Detect anti-patterns
    const antiPatterns: DimensionAntiPattern[] = [];
    for (const def of antiPatternDefs) {
      const detail = def.test(rules, score, '');
      if (detail !== null) {
        antiPatterns.push({
          patternId: def.patternId,
          label: def.label,
          severity: def.severity,
          detail,
        });
      }
    }

    return {
      dimension: key,
      score,
      name: DIMENSION_NAMES[key],
      rules,
      antiPatterns,
    };
  });

  // ── Top 3 improvements ────────────────────────────────────────────────────
  const improvements = buildImprovements(promptScore, dimensionExplanations);
  const topImprovements: ImprovementSuggestion[] = improvements.slice(0, 3).map((imp, idx) => ({
    ...imp,
    rank: idx + 1,
  }));

  // ── Historical comparison ─────────────────────────────────────────────────
  const historicalComparison: HistoricalComparison[] = DIMENSION_KEYS.map((key) => {
    const currentScore = promptScore.dimensions[key].score;
    const historicalAvg = historicalAverages?.[key] ?? null;
    const delta = historicalAvg !== null ? currentScore - historicalAvg : null;
    const cohortPercentile = cohortPercentiles?.[key] ?? null;

    return {
      dimension: key,
      currentScore,
      historicalAvg,
      delta,
      cohortPercentile,
    };
  });

  // ── Dimension scores map ──────────────────────────────────────────────────
  const dimensionScores = DIMENSION_KEYS.reduce((acc, key) => {
    acc[key] = promptScore.dimensions[key].score;
    return acc;
  }, {} as Record<DimensionKey, number>);

  return {
    overall: promptScore.overall,
    dimensionScores,
    dimensionExplanations,
    topImprovements,
    historicalComparison,
    generatedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Improvement builder
// ---------------------------------------------------------------------------

/**
 * Generate improvement suggestions sorted by estimated gain (descending).
 * Each suggestion targets the weakest dimensions.
 * rank is assigned by the caller (buildExplanation).
 */
function buildImprovements(
  promptScore: PromptScore,
  dimensionExplanations: DimensionExplanation[],
): Omit<ImprovementSuggestion, 'rank'>[] {
  const suggestions: Omit<ImprovementSuggestion, 'rank'>[] = [];

  for (const exp of dimensionExplanations) {
    const dim = exp.dimension;
    const score = exp.score;

    // Skip dimensions that are already near-perfect
    if (score >= 85) continue;

    // Find the highest-impact negative rule (largest magnitude negative delta)
    const negativeRules = exp.rules
      .filter(r => r.fired && r.delta < 0)
      .sort((a, b) => a.delta - b.delta); // most negative first

    const positiveRulesMissing = exp.rules
      .filter(r => !r.fired && r.delta > 0)
      .sort((a, b) => b.delta - a.delta); // highest potential first

    // Suggestion from highest-cost fired rule
    if (negativeRules.length > 0) {
      const worst = negativeRules[0];
      const estimatedGain = Math.min(40, Math.abs(worst.delta));
      suggestions.push({
        dimension: dim,
        title: `Fix: ${worst.name}`,
        description: buildSuggestionDescription(dim, worst, 'negative'),
        estimatedGain,
      });
    }

    // Suggestion from highest-potential missing rule
    if (positiveRulesMissing.length > 0) {
      const best = positiveRulesMissing[0];
      const estimatedGain = Math.min(40, Math.round(best.delta * 0.8));
      if (estimatedGain > 0) {
        suggestions.push({
          dimension: dim,
          title: `Add: ${best.name}`,
          description: buildSuggestionDescription(dim, best, 'positive'),
          estimatedGain,
        });
      }
    }

    // Anti-pattern driven suggestion (critical only)
    const criticalAntiPatterns = exp.antiPatterns.filter(ap => ap.severity === 'critical');
    if (criticalAntiPatterns.length > 0) {
      const ap = criticalAntiPatterns[0];
      const estimatedGain = Math.min(40, Math.round((100 - score) * 0.25));
      if (estimatedGain > 0) {
        suggestions.push({
          dimension: dim,
          title: `Resolve critical issue: ${ap.label}`,
          description: ap.detail,
          estimatedGain,
        });
      }
    }
  }

  // Deduplicate by dimension (keep highest gain per dimension)
  const byDimension = new Map<DimensionKey, Omit<ImprovementSuggestion, 'rank'>>();
  for (const s of suggestions) {
    const existing = byDimension.get(s.dimension);
    if (!existing || s.estimatedGain > existing.estimatedGain) {
      byDimension.set(s.dimension, s);
    }
  }

  // Sort by estimated gain descending
  return Array.from(byDimension.values()).sort((a, b) => b.estimatedGain - a.estimatedGain);
}

function buildSuggestionDescription(
  dim: DimensionKey,
  rule: RuleResult,
  mode: 'negative' | 'positive',
): string {
  if (mode === 'negative') {
    const evidenceHint = rule.evidence.length > 0
      ? ` (e.g. "${rule.evidence[0]}")`
      : '';
    return `${rule.name}${evidenceHint} penalised this score by ${Math.abs(rule.delta)} points. ${rule.diagnostic ?? ''}`.trim();
  } else {
    return `Adding ${rule.name} can gain up to ${rule.delta} points in ${DIMENSION_NAMES[dim]}. ${rule.diagnostic ?? ''}`.trim();
  }
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export { DIMENSION_KEYS, DIMENSION_NAMES };
