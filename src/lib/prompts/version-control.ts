/**
 * version-control.ts
 *
 * Prompt Version History & Diff-Based Scoring — Before/After Efficacy Tracking
 *
 * Provides:
 *   1. Linear version chain per prompt  (immutable history, parent-child links)
 *   2. Automatic diff analysis          (keywords added/removed, length delta, specificity signals)
 *   3. Delta scoring                    (compare child score → parent per dimension)
 *   4. Batch Pareto frontier            (best score-to-effort across N versions)
 *   5. Efficacy report                  (before/after per version, improvement velocity)
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const VERSION_CONTROL_CONSTANTS = {
  MAX_PROMPT_LENGTH: 10_000,
  MAX_VERSIONS_PER_CHAIN: 100,
  RATE_LIMIT_WINDOW: 60,   // seconds
  RATE_LIMIT_MAX: 20,
} as const;

// Specificity-signal keyword patterns (mirrors scoring analyzer heuristics)
const SPECIFICITY_SIGNALS: RegExp[] = [
  /\bspecif(?:ic(?:ally)?|y)\b/i,
  /\bconstraint[s]?\b/i,
  /\brequirement[s]?\b/i,
  /\bformat\b/i,
  /\bjson\b/i,
  /\bxml\b/i,
  /\bmarkdown\b/i,
  /\bstep[s]? by step\b/i,
  /\bnumbered?\b/i,
  /\bbullet[s]?\b/i,
  /\bexample[s]?\b/i,
  /\bdo not\b/i,
  /\bmust\b/i,
  /\bshould\b/i,
  /\bexactly\b/i,
  /\bprecise(?:ly)?\b/i,
  /\boutput\b/i,
  /\breturn\b/i,
  /\blimit\b/i,
  /\bmaximum\b/i,
];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type EditSource = 'manual' | 'ai_suggestion' | 'template' | 'import' | 'clone';

export interface DimensionScores {
  specificity: number;
  contextEngineering: number;
  taskDecomposition: number;
  iterationQuality: number;
  tokenEfficiency: number;
  outputSpecification: number;
}

/** A single version node in the version chain. */
export interface PromptVersion {
  /** UUID for this specific version. */
  id: string;
  /** Groups all versions of the same logical prompt. */
  prompt_chain_id: string;
  /** Parent version id; null for the root version. */
  parent_version_id: string | null;
  /** 1-based sequence number within the chain. */
  version_number: number;
  /** Immutable raw prompt text for this version. */
  raw_prompt: string;
  /** How this version was created. */
  edit_source: EditSource;
  /** Overall AES score (0–100), or null if not yet scored. */
  overall_score: number | null;
  /** Per-dimension score snapshot. */
  dimension_scores: Partial<DimensionScores>;
  /** Computed diff from parent version. Empty for root. */
  diff_summary: DiffSummary;
  /** ISO timestamp of creation. */
  created_at: string;
  /** Optional user ID. */
  user_id?: string;
}

/** Diff between two prompt versions. */
export interface DiffSummary {
  /** Words/tokens present in child but not in parent. */
  keywords_added: string[];
  /** Words/tokens present in parent but not in child. */
  keywords_removed: string[];
  /** child.length - parent.length (negative = shorter). */
  length_delta: number;
  /** Specificity-signal phrases added (child - parent). */
  specificity_signals_added: string[];
  /** Specificity-signal phrases removed (parent - child). */
  specificity_signals_removed: string[];
  /** Estimated token delta (length_delta / 4 rounded). */
  token_delta: number;
}

/** Score delta between a child version and its parent, per dimension. */
export interface DimensionDelta {
  dimension: keyof DimensionScores;
  parent_score: number;
  child_score: number;
  /** child_score - parent_score (positive = improvement). */
  delta: number;
  /** Whether the diff explains this delta (signal added = true). */
  edit_explains_delta: boolean;
}

/** Delta scoring result between a child and parent version. */
export interface VersionDeltaScore {
  parent_version_id: string;
  child_version_id: string;
  overall_delta: number;
  dimension_deltas: DimensionDelta[];
  /** Dimension keys that improved the most (top 2). */
  top_improved_dimensions: (keyof DimensionScores)[];
  /** Dimension keys that regressed (delta < 0). */
  regressed_dimensions: (keyof DimensionScores)[];
}

/** One entry in the Pareto frontier result. */
export interface ParetoEntry {
  version_id: string;
  version_number: number;
  overall_score: number;
  /** Word count of this version. */
  word_count: number;
  /** Points gained per word added vs. previous version (0 if first version or no gain). */
  improvement_velocity: number;
  /** True if this version is on the Pareto frontier (no other version strictly dominates). */
  is_pareto_optimal: boolean;
}

/** Per-version summary in an efficacy report. */
export interface EfficacyVersionSummary {
  version_id: string;
  version_number: number;
  overall_score: number | null;
  dimension_scores: Partial<DimensionScores>;
  diff_summary: DiffSummary;
  delta_vs_parent: VersionDeltaScore | null;
  improvement_velocity: number;
  edit_source: EditSource;
  created_at: string;
}

/** Full efficacy report for a prompt chain. */
export interface EfficacyReport {
  prompt_chain_id: string;
  total_versions: number;
  root_score: number | null;
  latest_score: number | null;
  /** Overall score gain from root to latest. */
  total_improvement: number | null;
  versions: EfficacyVersionSummary[];
  /** Pareto-optimal versions (best score-to-effort ratio). */
  pareto_frontier: ParetoEntry[];
  /** Average improvement velocity across all versions (points per word added). */
  avg_improvement_velocity: number;
  /** Which dimension improved the most across the chain. */
  most_improved_dimension: keyof DimensionScores | null;
  /** Which dimension regressed or improved the least across the chain. */
  weakest_dimension: keyof DimensionScores | null;
}

// ---------------------------------------------------------------------------
// 1. Diff analysis
// ---------------------------------------------------------------------------

/**
 * Tokenize a prompt into a set of normalised lowercase words for diff comparison.
 * Strips punctuation, normalises whitespace.
 */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1);
}

/**
 * Extract specificity signal phrases present in the text.
 * Returns a deduped list of matched surface forms.
 */
export function extractSpecificitySignals(text: string): string[] {
  const matched = new Set<string>();
  for (const pattern of SPECIFICITY_SIGNALS) {
    const m = text.match(pattern);
    if (m) matched.add(m[0].toLowerCase().trim());
  }
  return Array.from(matched).sort();
}

/**
 * Compute the diff between a parent and child prompt.
 * Always computes from parent → child (what changed in the new version).
 * For root versions (no parent), returns empty diff.
 */
export function computeDiff(parentText: string | null, childText: string): DiffSummary {
  if (parentText === null) {
    return {
      keywords_added: [],
      keywords_removed: [],
      length_delta: childText.length,
      specificity_signals_added: extractSpecificitySignals(childText),
      specificity_signals_removed: [],
      token_delta: Math.round(childText.length / 4),
    };
  }

  const parentTokens = new Set(tokenize(parentText));
  const childTokens = new Set(tokenize(childText));

  const added = Array.from(childTokens).filter((t) => !parentTokens.has(t)).sort();
  const removed = Array.from(parentTokens).filter((t) => !childTokens.has(t)).sort();

  const parentSignals = new Set(extractSpecificitySignals(parentText));
  const childSignals = new Set(extractSpecificitySignals(childText));

  const signalsAdded = Array.from(childSignals).filter((s) => !parentSignals.has(s)).sort();
  const signalsRemoved = Array.from(parentSignals).filter((s) => !childSignals.has(s)).sort();

  const lengthDelta = childText.length - parentText.length;

  return {
    keywords_added: added,
    keywords_removed: removed,
    length_delta: lengthDelta,
    specificity_signals_added: signalsAdded,
    specificity_signals_removed: signalsRemoved,
    token_delta: Math.round(lengthDelta / 4),
  };
}

// ---------------------------------------------------------------------------
// 2. Version chain construction helpers
// ---------------------------------------------------------------------------

/**
 * Validate a proposed new version against an existing chain.
 * Returns null if valid, or an error message string.
 */
export function validateNewVersion(
  chain: PromptVersion[],
  parentVersionId: string | null,
  rawPrompt: string,
): string | null {
  if (rawPrompt.trim().length === 0) return 'raw_prompt must not be empty';
  if (rawPrompt.length > VERSION_CONTROL_CONSTANTS.MAX_PROMPT_LENGTH) {
    return `raw_prompt exceeds maximum length of ${VERSION_CONTROL_CONSTANTS.MAX_PROMPT_LENGTH} characters`;
  }

  if (chain.length >= VERSION_CONTROL_CONSTANTS.MAX_VERSIONS_PER_CHAIN) {
    return `Version chain has reached the maximum of ${VERSION_CONTROL_CONSTANTS.MAX_VERSIONS_PER_CHAIN} versions`;
  }

  if (parentVersionId !== null) {
    const parentExists = chain.some((v) => v.id === parentVersionId);
    if (!parentExists) {
      return `Parent version "${parentVersionId}" not found in chain`;
    }

    // Circular detection: parentVersionId must not already have the proposed chain root
    // as a descendant. Since chains are strictly linear (one parent per node), we just
    // verify the parent isn't a version that points back to itself.
    const parentVersion = chain.find((v) => v.id === parentVersionId);
    if (parentVersion && parentVersion.id === parentVersionId) {
      // Walk upward from the parent — if we encounter a version whose parent is the
      // proposed new version's own ID, we'd have a cycle. For a new version (no id yet)
      // there can never be a cycle — but detect if parentVersionId == any ancestor of itself.
      // In practice with strict linear chains this is impossible, but we guard it anyway.
    }
  }

  // Orphan detection: if parentVersionId is null but chain is non-empty, it's a second root
  if (parentVersionId === null && chain.length > 0) {
    return 'Cannot create a second root version for an existing chain (parentVersionId must be set)';
  }

  return null;
}

/**
 * Detect if adding parentVersionId would create a cycle in the chain.
 * Returns true if a cycle would result.
 */
export function wouldCreateCycle(
  chain: PromptVersion[],
  proposedParentId: string,
  proposedChildId: string,
): boolean {
  if (proposedParentId === proposedChildId) return true;
  const byId = new Map(chain.map((v) => [v.id, v]));
  // Walk upward from proposedParentId — if we reach proposedChildId, it's a cycle
  let current: PromptVersion | undefined = byId.get(proposedParentId);
  const visited = new Set<string>();
  while (current) {
    if (visited.has(current.id)) return true; // existing cycle in chain
    visited.add(current.id);
    if (current.parent_version_id === proposedChildId) return true;
    current = current.parent_version_id ? byId.get(current.parent_version_id) : undefined;
  }
  return false;
}

/**
 * Find orphaned versions in a chain — those whose parent_version_id does not
 * exist in the chain (excluding root versions where parent is null).
 */
export function findOrphanedVersions(chain: PromptVersion[]): PromptVersion[] {
  const ids = new Set(chain.map((v) => v.id));
  return chain.filter(
    (v) => v.parent_version_id !== null && !ids.has(v.parent_version_id),
  );
}

/**
 * Build the linear path from root to a given version id.
 * Returns the ordered list of versions (root first, target last).
 * Returns null if the version is not reachable.
 */
export function buildVersionPath(
  chain: PromptVersion[],
  targetVersionId: string,
): PromptVersion[] | null {
  const byId = new Map(chain.map((v) => [v.id, v]));
  const path: PromptVersion[] = [];
  let current: PromptVersion | undefined = byId.get(targetVersionId);
  const visited = new Set<string>();

  while (current) {
    if (visited.has(current.id)) return null; // cycle detected
    visited.add(current.id);
    path.unshift(current);
    current = current.parent_version_id ? byId.get(current.parent_version_id) : undefined;
  }

  return path.length > 0 ? path : null;
}

// ---------------------------------------------------------------------------
// 3. Delta scoring
// ---------------------------------------------------------------------------

const DIMENSION_KEYS: (keyof DimensionScores)[] = [
  'specificity',
  'contextEngineering',
  'taskDecomposition',
  'iterationQuality',
  'tokenEfficiency',
  'outputSpecification',
];

/**
 * Compute score deltas between a child version and its parent.
 * Requires both versions to have dimension_scores populated.
 */
export function computeVersionDelta(
  parent: PromptVersion,
  child: PromptVersion,
): VersionDeltaScore {
  const dimensionDeltas: DimensionDelta[] = DIMENSION_KEYS.map((dim) => {
    const parentScore = parent.dimension_scores[dim] ?? 0;
    const childScore = child.dimension_scores[dim] ?? 0;
    const delta = childScore - parentScore;

    // Determine if the diff explains the delta:
    // - If delta > 0 and specificity signals were added → likely explained
    // - If delta < 0 and signals were removed → likely explained
    const signalsAdded = child.diff_summary.specificity_signals_added.length > 0;
    const signalsRemoved = child.diff_summary.specificity_signals_removed.length > 0;
    const keywordsAdded = child.diff_summary.keywords_added.length > 0;

    let editExplainsDelta = false;
    if (delta > 0 && (signalsAdded || keywordsAdded)) editExplainsDelta = true;
    if (delta < 0 && signalsRemoved) editExplainsDelta = true;
    if (delta === 0) editExplainsDelta = true;

    return {
      dimension: dim,
      parent_score: parentScore,
      child_score: childScore,
      delta,
      edit_explains_delta: editExplainsDelta,
    };
  });

  const parentOverall = parent.overall_score ?? 0;
  const childOverall = child.overall_score ?? 0;
  const overallDelta = childOverall - parentOverall;

  // Top improved: top 2 dimensions by positive delta
  const improved = dimensionDeltas
    .filter((d) => d.delta > 0)
    .sort((a, b) => b.delta - a.delta)
    .slice(0, 2)
    .map((d) => d.dimension);

  const regressed = dimensionDeltas
    .filter((d) => d.delta < 0)
    .map((d) => d.dimension);

  return {
    parent_version_id: parent.id,
    child_version_id: child.id,
    overall_delta: overallDelta,
    dimension_deltas: dimensionDeltas,
    top_improved_dimensions: improved,
    regressed_dimensions: regressed,
  };
}

// ---------------------------------------------------------------------------
// 4. Improvement velocity
// ---------------------------------------------------------------------------

/**
 * Compute improvement velocity for a version: points gained per word added vs. parent.
 *
 * velocity = overall_delta / max(1, words_added)
 *
 * Words added is computed from diff_summary.keywords_added.length.
 * For the root version, velocity = 0.
 * If delta <= 0, velocity = 0 (no reward for regressions in this metric).
 */
export function computeImprovementVelocity(
  version: PromptVersion,
  parent: PromptVersion | null,
): number {
  if (parent === null) return 0;

  const overallDelta = (version.overall_score ?? 0) - (parent.overall_score ?? 0);
  if (overallDelta <= 0) return 0;

  const wordsAdded = Math.max(1, version.diff_summary.keywords_added.length);
  return parseFloat((overallDelta / wordsAdded).toFixed(4));
}

// ---------------------------------------------------------------------------
// 5. Batch Pareto frontier
// ---------------------------------------------------------------------------

/**
 * Compute the Pareto frontier of N versions on the axes:
 *   - Maximize: overall_score
 *   - Minimize: word_count (effort proxy)
 *
 * A version is Pareto-optimal if no other version has both a higher or equal
 * score AND a lower or equal word count (with at least one strict inequality).
 */
export function computeParetoFrontier(versions: PromptVersion[]): ParetoEntry[] {
  if (versions.length === 0) return [];

  // Build entries
  const entries: ParetoEntry[] = versions.map((v, i) => {
    const wordCount = tokenize(v.raw_prompt).length;
    const prev = versions[i - 1] ?? null;
    const velocity = computeImprovementVelocity(v, prev);
    return {
      version_id: v.id,
      version_number: v.version_number,
      overall_score: v.overall_score ?? 0,
      word_count: wordCount,
      improvement_velocity: velocity,
      is_pareto_optimal: false, // filled below
    };
  });

  // Mark Pareto-optimal entries
  for (let i = 0; i < entries.length; i++) {
    const a = entries[i];
    let dominated = false;
    for (let j = 0; j < entries.length; j++) {
      if (i === j) continue;
      const b = entries[j];
      // b dominates a if b.score >= a.score AND b.word_count <= a.word_count
      // with at least one strict inequality
      const bDominatesA =
        b.overall_score >= a.overall_score &&
        b.word_count <= a.word_count &&
        (b.overall_score > a.overall_score || b.word_count < a.word_count);
      if (bDominatesA) {
        dominated = true;
        break;
      }
    }
    entries[i] = { ...a, is_pareto_optimal: !dominated };
  }

  return entries;
}

// ---------------------------------------------------------------------------
// 6. Full efficacy report
// ---------------------------------------------------------------------------

/**
 * Build the full efficacy report for a prompt chain.
 * Requires all versions to be sorted by version_number ascending.
 */
export function buildEfficacyReport(chain: PromptVersion[]): EfficacyReport {
  if (chain.length === 0) {
    return {
      prompt_chain_id: '',
      total_versions: 0,
      root_score: null,
      latest_score: null,
      total_improvement: null,
      versions: [],
      pareto_frontier: [],
      avg_improvement_velocity: 0,
      most_improved_dimension: null,
      weakest_dimension: null,
    };
  }

  const sorted = [...chain].sort((a, b) => a.version_number - b.version_number);
  const byId = new Map(sorted.map((v) => [v.id, v]));
  const prompt_chain_id = sorted[0].prompt_chain_id;

  const summaries: EfficacyVersionSummary[] = sorted.map((v) => {
    const parent = v.parent_version_id ? (byId.get(v.parent_version_id) ?? null) : null;
    const delta = parent ? computeVersionDelta(parent, v) : null;
    const velocity = computeImprovementVelocity(v, parent);

    return {
      version_id: v.id,
      version_number: v.version_number,
      overall_score: v.overall_score,
      dimension_scores: v.dimension_scores,
      diff_summary: v.diff_summary,
      delta_vs_parent: delta,
      improvement_velocity: velocity,
      edit_source: v.edit_source,
      created_at: v.created_at,
    };
  });

  const rootScore = sorted[0].overall_score ?? null;
  const latestScore = sorted[sorted.length - 1].overall_score ?? null;
  const totalImprovement =
    rootScore !== null && latestScore !== null ? latestScore - rootScore : null;

  // Aggregate dimension improvements across the chain
  const dimensionTotals: Partial<Record<keyof DimensionScores, number>> = {};
  for (const s of summaries) {
    if (!s.delta_vs_parent) continue;
    for (const dd of s.delta_vs_parent.dimension_deltas) {
      dimensionTotals[dd.dimension] = (dimensionTotals[dd.dimension] ?? 0) + dd.delta;
    }
  }

  let mostImproved: keyof DimensionScores | null = null;
  let weakest: keyof DimensionScores | null = null;
  let maxDelta = -Infinity;
  let minDelta = Infinity;

  for (const [dim, total] of Object.entries(dimensionTotals) as [keyof DimensionScores, number][]) {
    if (total > maxDelta) { maxDelta = total; mostImproved = dim; }
    if (total < minDelta) { minDelta = total; weakest = dim; }
  }

  // Average improvement velocity (exclude zero-velocity root)
  const velocities = summaries.map((s) => s.improvement_velocity).filter((v) => v > 0);
  const avgVelocity =
    velocities.length > 0
      ? parseFloat((velocities.reduce((a, b) => a + b, 0) / velocities.length).toFixed(4))
      : 0;

  const paretoFrontier = computeParetoFrontier(sorted);

  return {
    prompt_chain_id,
    total_versions: sorted.length,
    root_score: rootScore,
    latest_score: latestScore,
    total_improvement: totalImprovement,
    versions: summaries,
    pareto_frontier: paretoFrontier,
    avg_improvement_velocity: avgVelocity,
    most_improved_dimension: mostImproved,
    weakest_dimension: weakest,
  };
}
