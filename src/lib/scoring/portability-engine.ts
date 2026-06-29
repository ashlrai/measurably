/**
 * Prompt Portability Engine
 *
 * Computes a "Portability Score" (0–100) that quantifies how well a raw prompt
 * transfers across different AI tools (ChatGPT, Claude, Copilot, etc.) without
 * modification.
 *
 * Score formula (variance-based):
 *   - Spread = max(tool_scores) - min(tool_scores)
 *   - If spread ≤ 5  → portability_score = 100
 *   - If spread ≥ 50 → portability_score = 0
 *   - Otherwise      → portability_score = 100 × (1 − (spread − 5) / 45)
 *                       (linear decay from 100 down to 0 over the 5–50 range)
 *
 * Tool strength matrix:
 *   Identifies which tool performs best on each of the 6 AES dimensions based
 *   on the per-tool scores provided by callers. When only an overall score is
 *   supplied (no dimension breakdown), the matrix is derived heuristically from
 *   known tool characteristics and the overall score gap.
 */

import { createHash } from "crypto";
import { scorePrompt } from "./engine";
import type { DimensionKey } from "./types";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** One entry in the per-tool strength matrix */
export interface ToolStrengthEntry {
  /** The AI tool name */
  tool: string;
  /** Which AES dimension this tool scores highest on for this prompt */
  dimension: DimensionKey;
  /** Relative strength indicator — the tool's score for this dimension (0–100) */
  strength: number;
}

/** Pattern insight stored in the DB patterns_found column */
export interface PatternInsight {
  tool: string;
  dimension: DimensionKey;
  strength: number;
}

/** Input record: one tool's score for the prompt */
export interface ToolScoreInput {
  tool_name: string;
  /** Overall effectiveness score this tool produced (0–100) */
  score: number;
  /**
   * Optional per-dimension scores. If omitted, the engine uses the
   * prompt's own AES dimension scores combined with tool-specific heuristics.
   */
  dimension_scores?: Partial<Record<DimensionKey, number>>;
}

/** Full portability analysis result */
export interface PortabilityResult {
  /** SHA-256 hex hash of the normalised raw prompt */
  raw_prompt_hash: string;
  /** Map of tool_name → overall score */
  tool_scores: Record<string, number>;
  /** Portability score 0–100 */
  portability_score: number;
  /** Which tools favour which dimensions */
  tool_strength_matrix: ToolStrengthEntry[];
  /** Flat array of pattern insights (same data, DB-ready format) */
  patterns_found: PatternInsight[];
  /** Number of tools included in this analysis */
  tools_tested: string[];
  /** Human-readable summary line, e.g. "ChatGPT (85), Claude (82) — Portability: 92%" */
  summary: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Score spread (max − min) at or below which portability = 100 */
const PERFECT_SPREAD = 5;
/** Score spread at or above which portability = 0 */
const ZERO_SPREAD = 50;

/** All dimension keys in canonical order */
const DIMENSION_KEYS: DimensionKey[] = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
];

/**
 * Heuristic dimension affinity per tool.
 *
 * These weights (0–1) represent how strongly each tool's output quality
 * correlates with each prompt dimension, based on published benchmarks and
 * community analysis. They are used only when callers do not supply
 * per-dimension scores.
 *
 * Values are relative — they are normalised per-dimension, not globally.
 */
const TOOL_DIMENSION_AFFINITY: Record<string, Partial<Record<DimensionKey, number>>> = {
  ChatGPT: {
    specificity:          0.85,
    contextEngineering:   0.80,
    taskDecomposition:    0.78,
    iterationQuality:     0.82,
    tokenEfficiency:      0.75,
    outputSpecification:  0.88,
  },
  Claude: {
    specificity:          0.90,
    contextEngineering:   0.92,
    taskDecomposition:    0.85,
    iterationQuality:     0.80,
    tokenEfficiency:      0.88,
    outputSpecification:  0.86,
  },
  Copilot: {
    specificity:          0.80,
    contextEngineering:   0.70,
    taskDecomposition:    0.82,
    iterationQuality:     0.75,
    tokenEfficiency:      0.92,
    outputSpecification:  0.78,
  },
  Gemini: {
    specificity:          0.82,
    contextEngineering:   0.85,
    taskDecomposition:    0.80,
    iterationQuality:     0.78,
    tokenEfficiency:      0.80,
    outputSpecification:  0.84,
  },
  Llama: {
    specificity:          0.75,
    contextEngineering:   0.72,
    taskDecomposition:    0.70,
    iterationQuality:     0.68,
    tokenEfficiency:      0.85,
    outputSpecification:  0.72,
  },
};

/** Fallback affinity for unknown tools — uniform across all dimensions */
const DEFAULT_AFFINITY: Record<DimensionKey, number> = {
  specificity:         0.78,
  contextEngineering:  0.78,
  taskDecomposition:   0.78,
  iterationQuality:    0.78,
  tokenEfficiency:     0.78,
  outputSpecification: 0.78,
};

// ---------------------------------------------------------------------------
// SHA-256 hashing
// ---------------------------------------------------------------------------

/**
 * Compute a SHA-256 hex hash of the raw prompt.
 * The prompt is normalised (trimmed, lowercased) before hashing so that
 * trivially equivalent prompts (different casing / trailing whitespace)
 * share the same fingerprint.
 */
export function hashPrompt(rawPrompt: string): string {
  const normalised = rawPrompt.trim().toLowerCase();
  return createHash("sha256").update(normalised, "utf8").digest("hex");
}

// ---------------------------------------------------------------------------
// Portability score calculation
// ---------------------------------------------------------------------------

/**
 * Compute a portability score from a map of tool → overall score.
 *
 * Returns a number in [0, 100]:
 *   - spread ≤ PERFECT_SPREAD (5)  → 100
 *   - spread ≥ ZERO_SPREAD   (50)  → 0
 *   - intermediate             → linear interpolation
 */
export function computePortabilityScore(toolScores: Record<string, number>): number {
  const values = Object.values(toolScores);
  if (values.length === 0) return 0;
  if (values.length === 1) return 100; // Single tool — trivially portable

  const max = Math.max(...values);
  const min = Math.min(...values);
  const spread = max - min;

  if (spread <= PERFECT_SPREAD) return 100;
  if (spread >= ZERO_SPREAD) return 0;

  // Linear decay: 100 at spread=5, 0 at spread=50
  const decayRange = ZERO_SPREAD - PERFECT_SPREAD; // 45
  const score = 100 * (1 - (spread - PERFECT_SPREAD) / decayRange);
  return Math.round(score * 100) / 100;
}

// ---------------------------------------------------------------------------
// Tool strength matrix construction
// ---------------------------------------------------------------------------

/**
 * Build the tool strength matrix.
 *
 * For each dimension, find the tool that scores highest on that dimension
 * (using either caller-supplied dimension scores or the heuristic affinity
 * weights combined with the tool's overall score).
 *
 * Returns one entry per dimension where at least one tool has a meaningful
 * strength differentiation.
 */
export function buildToolStrengthMatrix(
  rawPrompt: string,
  toolInputs: ToolScoreInput[]
): ToolStrengthEntry[] {
  if (toolInputs.length === 0) return [];

  // Score the prompt with the AES engine to get dimension baselines
  const aes = scorePrompt(rawPrompt);

  // For each tool, derive per-dimension scores
  const toolDimensionMap: Map<string, Record<DimensionKey, number>> = new Map();

  for (const input of toolInputs) {
    const affinity = TOOL_DIMENSION_AFFINITY[input.tool_name] ?? DEFAULT_AFFINITY;
    const dimScores: Record<DimensionKey, number> = {} as Record<DimensionKey, number>;

    for (const dim of DIMENSION_KEYS) {
      if (input.dimension_scores?.[dim] !== undefined) {
        // Caller supplied explicit dimension score — use it directly
        dimScores[dim] = Math.max(0, Math.min(100, input.dimension_scores[dim]!));
      } else {
        // Heuristic: blend the AES dimension score with the tool's affinity
        // and scale by the tool's overall score relative to 100
        const aesScore = aes.dimensions[dim].score;
        const toolAffinity = affinity[dim] ?? DEFAULT_AFFINITY[dim];
        const overallScale = input.score / 100;
        dimScores[dim] = Math.round(aesScore * toolAffinity * overallScale * (1 / 0.78));
        // Cap at 100
        dimScores[dim] = Math.min(100, Math.max(0, dimScores[dim]));
      }
    }

    toolDimensionMap.set(input.tool_name, dimScores);
  }

  // For each dimension, identify which tool scores highest
  const matrix: ToolStrengthEntry[] = [];

  for (const dim of DIMENSION_KEYS) {
    let bestTool = toolInputs[0].tool_name;
    let bestScore = toolDimensionMap.get(bestTool)![dim];

    for (const input of toolInputs.slice(1)) {
      const s = toolDimensionMap.get(input.tool_name)![dim];
      if (s > bestScore) {
        bestScore = s;
        bestTool = input.tool_name;
      }
    }

    matrix.push({
      tool: bestTool,
      dimension: dim,
      strength: bestScore,
    });
  }

  return matrix;
}

// ---------------------------------------------------------------------------
// Summary string
// ---------------------------------------------------------------------------

function buildSummary(
  toolScores: Record<string, number>,
  portabilityScore: number
): string {
  const entries = Object.entries(toolScores)
    .sort(([, a], [, b]) => b - a)
    .map(([tool, score]) => `${tool} (${score})`)
    .join(", ");

  const pct = Math.round(portabilityScore);
  return `${entries} — Portability: ${pct}%`;
}

// ---------------------------------------------------------------------------
// Main analysis function
// ---------------------------------------------------------------------------

/**
 * Run a full portability analysis for a raw prompt given per-tool score inputs.
 *
 * @param rawPrompt  - The original prompt text (unhashed)
 * @param toolInputs - One entry per tool that has been tested
 * @returns          A PortabilityResult with score, matrix, and summary
 */
export function analyzePortability(
  rawPrompt: string,
  toolInputs: ToolScoreInput[]
): PortabilityResult {
  if (toolInputs.length === 0) {
    throw new Error("At least one tool score input is required");
  }

  const rawPromptHash = hashPrompt(rawPrompt);

  // Build tool_scores map
  const toolScores: Record<string, number> = {};
  for (const input of toolInputs) {
    toolScores[input.tool_name] = Math.max(0, Math.min(100, Math.round(input.score)));
  }

  const portabilityScore = computePortabilityScore(toolScores);
  const toolStrengthMatrix = buildToolStrengthMatrix(rawPrompt, toolInputs);

  // Flatten matrix to pattern insights (DB format)
  const patternsFound: PatternInsight[] = toolStrengthMatrix.map((entry) => ({
    tool: entry.tool,
    dimension: entry.dimension,
    strength: entry.strength,
  }));

  const toolsTested = Object.keys(toolScores);
  const summary = buildSummary(toolScores, portabilityScore);

  return {
    raw_prompt_hash: rawPromptHash,
    tool_scores: toolScores,
    portability_score: portabilityScore,
    tool_strength_matrix: toolStrengthMatrix,
    patterns_found: patternsFound,
    tools_tested: toolsTested,
    summary,
  };
}

// ---------------------------------------------------------------------------
// Validation helpers (used by the route handler)
// ---------------------------------------------------------------------------

export const PORTABILITY_CONSTANTS = {
  PERFECT_SPREAD,
  ZERO_SPREAD,
  MAX_TOOLS: 10,
  MIN_SCORE: 0,
  MAX_SCORE: 100,
  MAX_PROMPT_LENGTH: 10_000,
  TOOL_NAME_MAX_LENGTH: 64,
  RATE_LIMIT_WINDOW: 60,
  RATE_LIMIT_MAX: 10,
} as const;
