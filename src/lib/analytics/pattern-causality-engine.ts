/**
 * Pattern Causality Engine
 *
 * Analyses SETS of prompts (high-scoring vs low-scoring) to surface:
 *   1. Dimension interaction matrix — Pearson correlation heatmap over the merged set
 *   2. Causality rules — contingency-table analysis identifying which dimension
 *      *combinations* reliably predict high overall scores
 *   3. Keyword / N-gram diff — tokens unique to high-scoring vs low-scoring set,
 *      ranked by signal strength (lift over baseline)
 *   4. Improvement pathway — which 2-dimension combination gives the fastest
 *      expected AES gain given the user's current percentile positions
 *   5. Skill roadmap — ordered micro-targets to follow
 *
 * Design: Pure functions only — no I/O, no side-effects, fully unit-testable.
 */

import {
  DIMENSION_KEYS,
  DIMENSION_LABELS,
  pearson,
  pearsonPValue,
  roundN,
  mean,
  stddev,
  type DimensionKey,
} from "./correlation-engine";

// ---------------------------------------------------------------------------
// Input / Output types
// ---------------------------------------------------------------------------

/** One prompt with its dimension scores (and optional text for keyword diff). */
export interface ScoredPrompt {
  /** Raw prompt text — used for N-gram keyword diff; may be omitted. */
  text?: string;
  /** Per-dimension scores 0–100 */
  scores: Record<DimensionKey, number>;
  /** Pre-computed overall AES score 0–100 */
  overallScore: number;
}

// ---------------------------------------------------------------------------
// 1. Correlation matrix
// ---------------------------------------------------------------------------

/** One cell in the cross-set correlation matrix. */
export interface CorrelationCell {
  dimA: DimensionKey;
  dimB: DimensionKey;
  labelA: string;
  labelB: string;
  /** Pearson r over the merged high+low set. null when variance is zero. */
  r: number | null;
  pValue: number | null;
  isSignificant: boolean;
  n: number;
  direction: "positive" | "negative" | "none";
}

/** Full correlation matrix for the merged set. */
export interface DimensionInteractionMatrix {
  cells: CorrelationCell[];
  /** 6×6 symmetric matrix (diagonal = 1). */
  matrix: (number | null)[][];
  dimensions: DimensionKey[];
  dimensionLabels: string[];
  promptsAnalyzed: number;
}

/**
 * Build the 6×6 dimension interaction (Pearson correlation) matrix from a
 * merged set of scored prompts.
 */
export function buildInteractionMatrix(
  prompts: ScoredPrompt[]
): DimensionInteractionMatrix {
  const dims = [...DIMENSION_KEYS] as DimensionKey[];
  const n = dims.length;

  // Extract score vectors per dimension
  const vectors: Record<DimensionKey, number[]> = {} as Record<DimensionKey, number[]>;
  for (const dim of dims) {
    vectors[dim] = prompts.map((p) => p.scores[dim] ?? 0);
  }

  const matrixData: (number | null)[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => (i === j ? 1 : null))
  );

  const cells: CorrelationCell[] = [];

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dimA = dims[i];
      const dimB = dims[j];
      const r = pearson(vectors[dimA], vectors[dimB]);
      const pValue = r !== null ? pearsonPValue(r, prompts.length) : null;
      const isSignificant =
        r !== null && pValue !== null && Math.abs(r) >= 0.3 && pValue < 0.05;

      const cell: CorrelationCell = {
        dimA,
        dimB,
        labelA: DIMENSION_LABELS[dimA],
        labelB: DIMENSION_LABELS[dimB],
        r,
        pValue,
        isSignificant,
        n: prompts.length,
        direction:
          r === null ? "none" : r > 0 ? "positive" : "negative",
      };

      cells.push(cell);
      matrixData[i][j] = r;
      matrixData[j][i] = r;
    }
  }

  return {
    cells,
    matrix: matrixData,
    dimensions: dims,
    dimensionLabels: dims.map((d) => DIMENSION_LABELS[d]),
    promptsAnalyzed: prompts.length,
  };
}

// ---------------------------------------------------------------------------
// 2. Causality rules via contingency-table analysis
// ---------------------------------------------------------------------------

/** A dimension combination causality rule. */
export interface CausalityRule {
  /** The 1–3 dimensions that together predict high scores. */
  dimensions: DimensionKey[];
  dimensionLabels: string[];
  /**
   * Fraction of prompts that satisfy "all dimensions HIGH" and also score
   * overall HIGH — ranges 0–1.
   */
  confidence: number;
  /**
   * Fraction of all prompts (high+low) that satisfy "all dimensions HIGH".
   * Higher coverage = more broadly applicable rule.
   */
  coverage: number;
  /**
   * Lift = P(high | dims high) / P(high overall).
   * > 1 means the combination is predictive above the base rate.
   */
  lift: number;
  /**
   * Human-readable summary, e.g.:
   * "high specificity + high contextEngineering → 90+ AES in 95% of cases"
   */
  summary: string;
}

/** Threshold: a dimension score >= this is considered "HIGH". */
const DIM_HIGH_THRESHOLD = 60;
/** Threshold: overall score >= this is considered "HIGH overall". */
const OVERALL_HIGH_THRESHOLD = 70;

/**
 * For the top `maxPrompts` by overall score (from highSet), compute which
 * dimension combinations co-occur with high overall scores.
 *
 * Uses contingency-table analysis (support + confidence + lift) on all
 * 1-dim, 2-dim, and 3-dim combinations.
 *
 * Returns rules sorted by lift * confidence descending, capped at `maxRules`.
 */
export function inferCausalityRules(
  allPrompts: ScoredPrompt[],
  topHighCount: number = 3,
  maxRules: number = 5
): CausalityRule[] {
  if (allPrompts.length < 3) return [];

  const dims = [...DIMENSION_KEYS] as DimensionKey[];
  const n = allPrompts.length;

  // Base rate of "high overall" across the full merged set
  const highOverallCount = allPrompts.filter(
    (p) => p.overallScore >= OVERALL_HIGH_THRESHOLD
  ).length;
  const baseRate = highOverallCount / n;

  // Sort by overall descending, take top N for which we want to explain
  const sortedByScore = [...allPrompts].sort(
    (a, b) => b.overallScore - a.overallScore
  );
  const focusSet = sortedByScore.slice(0, Math.min(topHighCount, sortedByScore.length));

  if (focusSet.length === 0) return [];

  // Generate all combinations of 1, 2, and 3 dimensions
  const combos: DimensionKey[][] = [];
  for (const d of dims) combos.push([d]);
  for (let i = 0; i < dims.length; i++) {
    for (let j = i + 1; j < dims.length; j++) {
      combos.push([dims[i], dims[j]]);
    }
  }
  for (let i = 0; i < dims.length; i++) {
    for (let j = i + 1; j < dims.length; j++) {
      for (let k = j + 1; k < dims.length; k++) {
        combos.push([dims[i], dims[j], dims[k]]);
      }
    }
  }

  const rules: CausalityRule[] = [];

  for (const combo of combos) {
    // "support" = how many prompts in the full set have ALL combo dims HIGH
    const supportPrompts = allPrompts.filter((p) =>
      combo.every((d) => (p.scores[d] ?? 0) >= DIM_HIGH_THRESHOLD)
    );
    const coverage = supportPrompts.length / n;
    if (coverage < 0.1) continue; // too sparse — skip

    // "confidence" = among support prompts, how many are ALSO high overall
    const truePositives = supportPrompts.filter(
      (p) => p.overallScore >= OVERALL_HIGH_THRESHOLD
    ).length;
    const confidence = supportPrompts.length > 0
      ? truePositives / supportPrompts.length
      : 0;

    if (confidence < 0.5) continue; // weak rule — skip

    // "lift" = confidence / base rate
    const lift = baseRate > 0 ? roundN(confidence / baseRate, 3) : 1;

    // Check that the focus (top) set validates this rule
    const focusHit = focusSet.filter((p) =>
      combo.every((d) => (p.scores[d] ?? 0) >= DIM_HIGH_THRESHOLD)
    ).length;
    // Require at least half the focus set to match
    if (focusHit < Math.ceil(focusSet.length / 2)) continue;

    const pct = Math.round(confidence * 100);
    const dimLabels = combo.map((d) => DIMENSION_LABELS[d]);
    const summary =
      `high ${dimLabels.join(" + ")} → ${OVERALL_HIGH_THRESHOLD}+ AES in ${pct}% of cases`;

    rules.push({
      dimensions: combo,
      dimensionLabels: dimLabels,
      confidence: roundN(confidence, 4),
      coverage: roundN(coverage, 4),
      lift,
      summary,
    });
  }

  // Sort by lift * confidence descending
  rules.sort((a, b) => b.lift * b.confidence - a.lift * a.confidence);

  // Deduplicate: prefer more-specific (larger combo) rules when they dominate
  const kept: CausalityRule[] = [];
  for (const rule of rules) {
    // Skip if a more specific superset rule already covers the same dims
    const dominated = kept.some(
      (k) =>
        k.dimensions.length > rule.dimensions.length &&
        rule.dimensions.every((d) => k.dimensions.includes(d)) &&
        k.confidence >= rule.confidence
    );
    if (!dominated) kept.push(rule);
    if (kept.length >= maxRules) break;
  }

  return kept;
}

// ---------------------------------------------------------------------------
// 3. Keyword / N-gram diff
// ---------------------------------------------------------------------------

/** One keyword / N-gram entry in the diff. */
export interface KeywordDiffEntry {
  /** The N-gram (1–3 tokens) */
  ngram: string;
  /** Which set it appears more in */
  set: "high" | "low";
  /**
   * Lift = (freq in target set / total target prompts) /
   *        (freq in other set / total other prompts + ε)
   */
  lift: number;
  /** Frequency (# prompts containing this N-gram) in the target set */
  targetFreq: number;
  /** Frequency in the other set */
  otherFreq: number;
}

const NGRAM_STOP_WORDS = new Set([
  "a","an","the","and","or","but","in","on","at","to","for","of","with",
  "by","from","is","it","its","be","as","this","that","are","was","were",
  "do","does","did","will","would","could","should","may","might","have",
  "has","had","not","no","so","if","then","than","when","which","what",
  "how","your","you","my","we","our","they","their","them","me","us","he",
  "she","him","her","i","up","out","get","make","use","using","used",
  "just","please","help","want","need","can","also","very","more","some",
  "any","all","one","two","each","per","via","new","into","about","like",
]);

function extractNgrams(text: string): Set<string> {
  const normalised = text
    .toLowerCase()
    .replace(/[^\w\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const tokens = normalised
    .split(" ")
    .filter((t) => t.length > 1 && !NGRAM_STOP_WORDS.has(t));

  const ngrams = new Set<string>();
  for (const t of tokens) ngrams.add(t);
  for (let i = 0; i < tokens.length - 1; i++) {
    ngrams.add(`${tokens[i]} ${tokens[i + 1]}`);
  }
  for (let i = 0; i < tokens.length - 2; i++) {
    ngrams.add(`${tokens[i]} ${tokens[i + 1]} ${tokens[i + 2]}`);
  }
  return ngrams;
}

/**
 * Extract N-grams unique (or strongly over-represented) in high vs low sets.
 * Ranked by lift, returned top `topN` from each side.
 */
export function computeKeywordDiff(
  highPrompts: ScoredPrompt[],
  lowPrompts: ScoredPrompt[],
  topN: number = 10
): KeywordDiffEntry[] {
  const highTexts = highPrompts.filter((p) => p.text).map((p) => p.text!);
  const lowTexts = lowPrompts.filter((p) => p.text).map((p) => p.text!);

  if (highTexts.length === 0 || lowTexts.length === 0) return [];

  const highNgramSets = highTexts.map(extractNgrams);
  const lowNgramSets = lowTexts.map(extractNgrams);

  // Build frequency maps: ngram → count of prompts containing it
  const highFreq = new Map<string, number>();
  const lowFreq = new Map<string, number>();

  for (const ngramSet of highNgramSets) {
    for (const ng of ngramSet) {
      highFreq.set(ng, (highFreq.get(ng) ?? 0) + 1);
    }
  }
  for (const ngramSet of lowNgramSets) {
    for (const ng of ngramSet) {
      lowFreq.set(ng, (lowFreq.get(ng) ?? 0) + 1);
    }
  }

  const EPS = 0.5; // Laplace smoothing
  const entries: KeywordDiffEntry[] = [];

  const allNgrams = new Set([...highFreq.keys(), ...lowFreq.keys()]);

  for (const ng of allNgrams) {
    // Filter out pure single-char grams
    if (ng.trim().length < 2) continue;

    const hf = highFreq.get(ng) ?? 0;
    const lf = lowFreq.get(ng) ?? 0;

    const hRate = (hf + EPS) / (highTexts.length + EPS);
    const lRate = (lf + EPS) / (lowTexts.length + EPS);

    if (hRate > lRate) {
      const lift = roundN(hRate / lRate, 3);
      if (lift >= 1.5 && hf >= 1) {
        entries.push({ ngram: ng, set: "high", lift, targetFreq: hf, otherFreq: lf });
      }
    } else if (lRate > hRate) {
      const lift = roundN(lRate / hRate, 3);
      if (lift >= 1.5 && lf >= 1) {
        entries.push({ ngram: ng, set: "low", lift, targetFreq: lf, otherFreq: hf });
      }
    }
  }

  // Separate and take topN from each side
  const highEntries = entries
    .filter((e) => e.set === "high")
    .sort((a, b) => b.lift - a.lift)
    .slice(0, topN);

  const lowEntries = entries
    .filter((e) => e.set === "low")
    .sort((a, b) => b.lift - a.lift)
    .slice(0, topN);

  return [...highEntries, ...lowEntries];
}

// ---------------------------------------------------------------------------
// 4. Improvement pathway
// ---------------------------------------------------------------------------

/** A recommended 2-dimension target combination. */
export interface ImprovementPathway {
  /** The two dimensions to focus on */
  dimensions: [DimensionKey, DimensionKey];
  dimensionLabels: [string, string];
  /** User's current percentile (0–100) on each dimension vs the full merged set */
  currentPercentiles: [number, number];
  /** Estimated AES gain if user moves from current percentile to 70th */
  estimatedAesGain: number;
  /** Human-readable rationale */
  rationale: string;
}

/**
 * Compute the user's current percentile rank for a score within a distribution.
 */
function computePercentile(score: number, distribution: number[]): number {
  if (distribution.length === 0) return 50;
  const below = distribution.filter((v) => v < score).length;
  return roundN((below / distribution.length) * 100, 1);
}

/**
 * Given the user's current average dimension scores and the full merged
 * distribution, recommend the 2-dimension pair that gives the fastest expected
 * AES gain (most room to grow × most AES-weight impact).
 *
 * `userCurrentScores` — the user's current average per-dimension (0–100).
 * `allPrompts` — the full merged set used to build percentile distributions.
 * `dimWeights` — AES weighting per dimension (default uniform if omitted).
 */
export function computeImprovementPathway(
  userCurrentScores: Record<DimensionKey, number>,
  allPrompts: ScoredPrompt[],
  dimWeights?: Partial<Record<DimensionKey, number>>
): ImprovementPathway | null {
  if (allPrompts.length < 3) return null;

  const dims = [...DIMENSION_KEYS] as DimensionKey[];

  // Build per-dimension distribution from all prompts
  const distributions: Record<DimensionKey, number[]> = {} as Record<DimensionKey, number[]>;
  for (const dim of dims) {
    distributions[dim] = allPrompts.map((p) => p.scores[dim] ?? 0);
  }

  // Default weights (from scoring engine defaults)
  const defaultWeights: Record<DimensionKey, number> = {
    specificity: 0.25,
    contextEngineering: 0.20,
    taskDecomposition: 0.15,
    iterationQuality: 0.05,
    tokenEfficiency: 0.15,
    outputSpecification: 0.20,
  };
  const weights = { ...defaultWeights, ...dimWeights };

  // Per-dimension: room = how many points to move user from current percentile → 70th
  type DimData = {
    dim: DimensionKey;
    currentScore: number;
    currentPctile: number;
    score70th: number;
    room: number; // score points to gain
    impact: number; // room * weight
  };

  const dimData: DimData[] = dims.map((dim) => {
    const dist = [...distributions[dim]].sort((a, b) => a - b);
    const currentScore = userCurrentScores[dim] ?? 0;
    const currentPctile = computePercentile(currentScore, dist);

    // 70th percentile score
    const idx70 = Math.min(
      Math.floor(dist.length * 0.7),
      dist.length - 1
    );
    const score70th = dist[idx70] ?? currentScore;

    const room = Math.max(0, score70th - currentScore);
    const impact = room * (weights[dim] ?? 0);

    return { dim, currentScore, currentPctile, score70th, room, impact };
  });

  // Rank dims by impact; only consider dims where user is below 70th percentile
  const improvable = dimData
    .filter((d) => d.currentPctile < 70)
    .sort((a, b) => b.impact - a.impact);

  if (improvable.length < 2) return null;

  const [first, second] = improvable;

  // Estimate AES gain: sum of (room * weight) for both dims
  const estimatedAesGain = roundN(
    (first.room * (weights[first.dim] ?? 0) + second.room * (weights[second.dim] ?? 0)) * 100,
    1
  );

  const rationale =
    `You are at the ${Math.round(first.currentPctile)}th percentile on ${DIMENSION_LABELS[first.dim]} ` +
    `and ${Math.round(second.currentPctile)}th on ${DIMENSION_LABELS[second.dim]}. ` +
    `Boosting both to the 70th percentile is estimated to add +${estimatedAesGain} AES points.`;

  return {
    dimensions: [first.dim, second.dim],
    dimensionLabels: [DIMENSION_LABELS[first.dim], DIMENSION_LABELS[second.dim]],
    currentPercentiles: [
      roundN(first.currentPctile, 1),
      roundN(second.currentPctile, 1),
    ],
    estimatedAesGain,
    rationale,
  };
}

// ---------------------------------------------------------------------------
// 5. Skill roadmap
// ---------------------------------------------------------------------------

/** One step in the ordered skill roadmap. */
export interface SkillRoadmapStep {
  step: number; // 1-indexed
  dimension: DimensionKey;
  dimensionLabel: string;
  /** Micro-target instruction */
  microTarget: string;
  /** User's current score on this dimension (average over their set) */
  currentScore: number;
  /** Target score to aim for at this step */
  targetScore: number;
  priority: "immediate" | "next" | "later";
}

/**
 * Build an ordered skill roadmap.
 *
 * Ordering heuristic:
 *   1. Highest-severity anti-patterns first (vague language, no output spec)
 *   2. Then by AES-weight × room-to-grow (same as improvement pathway but full order)
 */
export function buildSkillRoadmap(
  userAvgScores: Record<DimensionKey, number>,
  allPrompts: ScoredPrompt[]
): SkillRoadmapStep[] {
  if (allPrompts.length === 0) return [];

  const dims = [...DIMENSION_KEYS] as DimensionKey[];

  // Build per-dimension distribution
  const distributions: Record<DimensionKey, number[]> = {} as Record<DimensionKey, number[]>;
  for (const dim of dims) {
    distributions[dim] = allPrompts.map((p) => p.scores[dim] ?? 0);
  }

  const defaultWeights: Record<DimensionKey, number> = {
    specificity: 0.25,
    contextEngineering: 0.20,
    taskDecomposition: 0.15,
    iterationQuality: 0.05,
    tokenEfficiency: 0.15,
    outputSpecification: 0.20,
  };

  // Micro-target copy per dimension
  const microTargets: Record<DimensionKey, string> = {
    specificity:
      "Fix vague language — replace generic verbs (help, do, make) with precise ones (implement, validate, migrate). Name the exact entity, not 'it'.",
    contextEngineering:
      "Add examples — include a concrete before/after example, a role assignment, or background context so the model knows what you already know.",
    taskDecomposition:
      "Break tasks into numbered sub-steps — decompose compound requests into 3–5 sequential instructions with clear dependencies.",
    iterationQuality:
      "Reference prior output explicitly — when refining, name the specific lines/sections to change and state what to preserve.",
    tokenEfficiency:
      "Trim filler — remove hedging phrases ('I was wondering if', 'could you please') and cut word count by 20% while preserving intent.",
    outputSpecification:
      "Specify the output format — define the return type, JSON schema, markdown structure, or example output so the model cannot guess.",
  };

  // Score each dim by priority
  type DimRank = {
    dim: DimensionKey;
    currentScore: number;
    targetScore: number;
    rank: number;
  };

  const ranks: DimRank[] = dims.map((dim) => {
    const dist = [...distributions[dim]].sort((a, b) => a - b);
    const currentScore = userAvgScores[dim] ?? 0;

    const idx70 = Math.min(Math.floor(dist.length * 0.7), dist.length - 1);
    const score70th = dist[idx70] ?? Math.min(currentScore + 15, 100);

    const room = Math.max(0, score70th - currentScore);
    const rank = room * (defaultWeights[dim] ?? 0) * 100;

    return {
      dim,
      currentScore: roundN(currentScore, 1),
      targetScore: roundN(score70th, 1),
      rank,
    };
  });

  // Prioritise: specificity and outputSpecification are typically highest-leverage
  const PRIORITY_BOOST: Partial<Record<DimensionKey, number>> = {
    specificity: 10,
    outputSpecification: 8,
    contextEngineering: 5,
  };
  for (const r of ranks) {
    r.rank += PRIORITY_BOOST[r.dim] ?? 0;
  }

  ranks.sort((a, b) => b.rank - a.rank);

  return ranks.map((r, idx) => ({
    step: idx + 1,
    dimension: r.dim,
    dimensionLabel: DIMENSION_LABELS[r.dim],
    microTarget: microTargets[r.dim],
    currentScore: r.currentScore,
    targetScore: r.targetScore,
    priority: idx === 0 ? "immediate" : idx <= 2 ? "next" : "later",
  }));
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

export interface PatternCausalityResult {
  correlationMatrix: DimensionInteractionMatrix;
  causalityRules: CausalityRule[];
  keywordDiffs: KeywordDiffEntry[];
  improvementPathway: ImprovementPathway | null;
  skillRoadmap: SkillRoadmapStep[];
  meta: {
    highCount: number;
    lowCount: number;
    totalAnalyzed: number;
    hasTextData: boolean;
  };
}

/**
 * Run the full pattern causality analysis pipeline.
 *
 * @param highPrompts — 3–10 high-scoring prompts
 * @param lowPrompts  — 3–10 low-scoring prompts
 */
export function analyzePatternCausality(
  highPrompts: ScoredPrompt[],
  lowPrompts: ScoredPrompt[]
): PatternCausalityResult {
  const allPrompts = [...highPrompts, ...lowPrompts];

  // 1. Correlation matrix over merged set
  const correlationMatrix = buildInteractionMatrix(allPrompts);

  // 2. Causality rules (focus on top 3 high-scoring prompts)
  const causalityRules = inferCausalityRules(allPrompts, Math.min(3, highPrompts.length));

  // 3. Keyword diff (requires text)
  const keywordDiffs = computeKeywordDiff(highPrompts, lowPrompts);

  // 4. Improvement pathway — use average scores from high + low set as "user baseline"
  const dims = [...DIMENSION_KEYS] as DimensionKey[];
  const userAvgScores: Record<DimensionKey, number> = {} as Record<DimensionKey, number>;
  for (const dim of dims) {
    userAvgScores[dim] = roundN(
      mean(allPrompts.map((p) => p.scores[dim] ?? 0)),
      1
    );
  }

  const improvementPathway = computeImprovementPathway(userAvgScores, allPrompts);

  // 5. Skill roadmap
  const skillRoadmap = buildSkillRoadmap(userAvgScores, allPrompts);

  const hasTextData = allPrompts.some((p) => !!p.text);

  return {
    correlationMatrix,
    causalityRules,
    keywordDiffs,
    improvementPathway,
    skillRoadmap,
    meta: {
      highCount: highPrompts.length,
      lowCount: lowPrompts.length,
      totalAnalyzed: allPrompts.length,
      hasTextData,
    },
  };
}

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

export interface CausalityRequestValidation {
  valid: boolean;
  errors: string[];
}

const MIN_SET_SIZE = 3;
const MAX_SET_SIZE = 10;

/**
 * Validate the POST body for /api/analytics/explain-pattern-causality.
 */
export function validateCausalityInput(
  body: unknown
): CausalityRequestValidation {
  const errors: string[] = [];

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, errors: ["Request body must be a JSON object"] };
  }

  const b = body as Record<string, unknown>;

  // prompts array
  if (!Array.isArray(b.prompts)) {
    errors.push("prompts must be an array");
  } else {
    const prompts = b.prompts as unknown[];
    if (prompts.length < MIN_SET_SIZE * 2) {
      errors.push(
        `prompts must contain at least ${MIN_SET_SIZE * 2} entries (${MIN_SET_SIZE} high + ${MIN_SET_SIZE} low)`
      );
    }
    // Validate each prompt shape
    prompts.forEach((p, i) => {
      if (!p || typeof p !== "object" || Array.isArray(p)) {
        errors.push(`prompts[${i}] must be an object`);
        return;
      }
      const pr = p as Record<string, unknown>;
      if (!pr.scores || typeof pr.scores !== "object" || Array.isArray(pr.scores)) {
        errors.push(`prompts[${i}].scores must be an object`);
        return;
      }
      const scores = pr.scores as Record<string, unknown>;
      for (const dim of DIMENSION_KEYS) {
        const v = scores[dim];
        if (v !== undefined && (typeof v !== "number" || v < 0 || v > 100)) {
          errors.push(`prompts[${i}].scores.${dim} must be a number 0–100`);
        }
      }
      if (pr.overallScore !== undefined) {
        const os = pr.overallScore;
        if (typeof os !== "number" || os < 0 || os > 100) {
          errors.push(`prompts[${i}].overallScore must be a number 0–100`);
        }
      }
      if (pr.text !== undefined && typeof pr.text !== "string") {
        errors.push(`prompts[${i}].text must be a string if provided`);
      }
    });
  }

  // highScoringSet
  if (!Array.isArray(b.highScoringSet)) {
    errors.push("highScoringSet must be an array of indices");
  } else {
    const hi = b.highScoringSet as unknown[];
    if (hi.length < MIN_SET_SIZE || hi.length > MAX_SET_SIZE) {
      errors.push(
        `highScoringSet must have ${MIN_SET_SIZE}–${MAX_SET_SIZE} entries`
      );
    } else {
      hi.forEach((v, i) => {
        if (typeof v !== "number" || !Number.isInteger(v) || v < 0) {
          errors.push(`highScoringSet[${i}] must be a non-negative integer`);
        }
      });
    }
  }

  // lowScoringSet
  if (!Array.isArray(b.lowScoringSet)) {
    errors.push("lowScoringSet must be an array of indices");
  } else {
    const lo = b.lowScoringSet as unknown[];
    if (lo.length < MIN_SET_SIZE || lo.length > MAX_SET_SIZE) {
      errors.push(
        `lowScoringSet must have ${MIN_SET_SIZE}–${MAX_SET_SIZE} entries`
      );
    } else {
      lo.forEach((v, i) => {
        if (typeof v !== "number" || !Number.isInteger(v) || v < 0) {
          errors.push(`lowScoringSet[${i}] must be a non-negative integer`);
        }
      });
    }
  }

  // Check overlap between sets (warn only if both arrays are valid)
  if (
    Array.isArray(b.highScoringSet) &&
    Array.isArray(b.lowScoringSet) &&
    errors.length === 0
  ) {
    const hiSet = new Set(b.highScoringSet as number[]);
    const loOverlap = (b.lowScoringSet as number[]).filter((v) => hiSet.has(v));
    if (loOverlap.length > 0) {
      errors.push(
        `highScoringSet and lowScoringSet must not share indices (overlap: ${loOverlap.join(", ")})`
      );
    }
  }

  // Optional userId
  if (b.userId !== undefined && typeof b.userId !== "string") {
    errors.push("userId must be a string if provided");
  }

  return { valid: errors.length === 0, errors };
}
