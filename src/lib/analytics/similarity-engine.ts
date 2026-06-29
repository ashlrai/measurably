/**
 * Similarity Engine
 *
 * Computes pairwise cosine similarity between prompts using TF-IDF-style
 * token-frequency vectors. Flags pairs above a configurable threshold as
 * duplicates/plagiarised entries and returns an overall integrity score.
 *
 * Design: Pure functions only — no I/O, no side-effects, fully unit-testable.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface DuplicatePair {
  /** Indices into the original prompts array (sorted ascending) */
  indices: [number, number];
  /** Cosine similarity in [0, 1] */
  similarity: number;
  /** Human-readable remediation suggestion */
  suggestion: string;
}

export interface SimilarityResult {
  /** n×n matrix where cell [i][j] is cosine similarity between prompt i and j */
  similarity_matrix: number[][];
  /** Pairs whose similarity exceeds the duplicate threshold */
  duplicates: DuplicatePair[];
  /**
   * Aggregate integrity score in [0, 1].
   * 1.0 = all prompts are unique; 0.0 = all prompts are identical copies.
   */
  integrity_score: number;
}

// ---------------------------------------------------------------------------
// Tokenisation helpers
// ---------------------------------------------------------------------------

const STOP_WORDS = new Set([
  "a","an","the","and","or","but","in","on","at","to","for","of","with",
  "is","are","was","were","be","been","being","have","has","had","do","does",
  "did","will","would","could","should","may","might","shall","can","need",
  "i","you","he","she","it","we","they","this","that","these","those",
  "my","your","his","her","its","our","their","me","him","us","them",
]);

/** Lowercase, strip punctuation, split on whitespace, remove stop words. */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t));
}

/** Build a term-frequency map for a token list. */
export function buildTF(tokens: string[]): Map<string, number> {
  const tf = new Map<string, number>();
  for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
  return tf;
}

/** Collect the union vocabulary across all TF maps. */
function buildVocabulary(tfs: Map<string, number>[]): string[] {
  const vocab = new Set<string>();
  for (const tf of tfs) for (const term of tf.keys()) vocab.add(term);
  return Array.from(vocab);
}

/**
 * Convert a TF map to a dense vector aligned to the given vocabulary.
 * We use raw TF (not TF-IDF) because the corpus is tiny (≤50 prompts) and
 * IDF would down-weight terms that appear in every entry — which is exactly
 * the signal we want to catch for copy-paste detection.
 */
function toVector(tf: Map<string, number>, vocab: string[]): number[] {
  return vocab.map((term) => tf.get(term) ?? 0);
}

// ---------------------------------------------------------------------------
// Cosine similarity
// ---------------------------------------------------------------------------

/** Cosine similarity between two equal-length numeric vectors. */
export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  if (magA === 0 || magB === 0) return magA === 0 && magB === 0 ? 1 : 0;
  return Math.min(1, dot / (Math.sqrt(magA) * Math.sqrt(magB)));
}

// ---------------------------------------------------------------------------
// Suggestion generator
// ---------------------------------------------------------------------------

function buildSuggestion(similarity: number): string {
  if (similarity >= 0.99) {
    return "These prompts appear to be identical copies. Remove the duplicate before submitting.";
  }
  if (similarity >= 0.95) {
    return "These prompts are nearly identical. Add distinct context, constraints, or output requirements to differentiate them.";
  }
  return "These prompts share significant overlap. Rephrase one with different framing, examples, or scope to ensure originality.";
}

// ---------------------------------------------------------------------------
// Core engine
// ---------------------------------------------------------------------------

/**
 * Compute pairwise similarities and flag duplicates.
 *
 * @param prompts  Array of prompt strings (1–50 items).
 * @param threshold Similarity threshold above which a pair is a duplicate (default 0.85).
 */
export function computeSimilarity(
  prompts: string[],
  threshold = 0.85
): SimilarityResult {
  const n = prompts.length;

  if (n === 0) {
    return { similarity_matrix: [], duplicates: [], integrity_score: 1 };
  }

  if (n === 1) {
    return { similarity_matrix: [[1]], duplicates: [], integrity_score: 1 };
  }

  // Build TF vectors
  const tfs = prompts.map((p) => buildTF(tokenize(p)));
  const vocab = buildVocabulary(tfs);
  const vectors = tfs.map((tf) => toVector(tf, vocab));

  // Build n×n similarity matrix
  const matrix: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  const duplicates: DuplicatePair[] = [];

  for (let i = 0; i < n; i++) {
    matrix[i][i] = 1;
    for (let j = i + 1; j < n; j++) {
      const sim = cosineSimilarity(vectors[i], vectors[j]);
      // Round to 4 decimal places to avoid floating-point noise in assertions
      const rounded = Math.round(sim * 10000) / 10000;
      matrix[i][j] = rounded;
      matrix[j][i] = rounded;

      if (rounded >= threshold) {
        duplicates.push({
          indices: [i, j],
          similarity: rounded,
          suggestion: buildSuggestion(rounded),
        });
      }
    }
  }

  // Integrity score: 1 minus the average excess similarity for duplicate pairs
  // If no duplicates → 1.0; if every pair is a duplicate at 1.0 → 0.0
  const totalPairs = (n * (n - 1)) / 2;
  const duplicateWeight = duplicates.reduce((sum, d) => sum + d.similarity, 0);
  const integrity_score =
    totalPairs === 0
      ? 1
      : Math.max(0, Math.round((1 - duplicateWeight / totalPairs) * 10000) / 10000);

  return { similarity_matrix: matrix, duplicates, integrity_score };
}
