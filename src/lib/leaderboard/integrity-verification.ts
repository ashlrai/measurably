/**
 * Leaderboard Integrity Verification
 *
 * Implements anomaly detection to identify suspicious scoring patterns.
 * Uses statistical methods analogous to Isolation Forest / One-Class SVM
 * without external ML dependencies (pure TypeScript).
 *
 * integrity_score: 0–100
 *   ≥ 85 → certified (earns badge)
 *   50–84 → flagged for review
 *   < 50 → suspicious / likely bad actor
 *
 * Score components:
 *   1. distributionShape   — are scores normally distributed or suspiciously clustered?
 *   2. velocity            — are per-day prompt rates physically plausible?
 *   3. patternConsistency  — do scores vary naturally or show impossible uniformity?
 *   4. tokenEfficiency     — are token/score ratios within realistic bounds?
 */

export interface PromptRecord {
  scored_at: string;          // ISO timestamp
  aes_score: number;          // 0–100
  token_count?: number | null;
  tool?: string | null;
}

export interface IntegrityComponents {
  distributionShape: number;   // 0–100
  velocity: number;            // 0–100
  patternConsistency: number;  // 0–100
  tokenEfficiency: number;     // 0–100
}

export interface IntegrityResult {
  integrity_score: number;           // 0–100 overall
  components: IntegrityComponents;
  certified: boolean;                // score >= 85
  flags: string[];                   // human-readable anomaly descriptions
  prompt_count: number;
  analysed_at: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Minimum prompts required to assess integrity meaningfully. */
const MIN_PROMPTS_FOR_FULL_ASSESSMENT = 10;

/** Maximum plausible prompts per day (generous ceiling). */
const MAX_PLAUSIBLE_PROMPTS_PER_DAY = 200;

/** Score ceiling for certification. */
const CERTIFICATION_THRESHOLD = 85;

/** Variance below which scores look artificially uniform (suspicious). */
const SUSPICIOUS_VARIANCE_THRESHOLD = 4;

/** Coefficient of variation above which scores look randomly inflated. */
const HIGH_CV_THRESHOLD = 0.6;

/** Token/prompt ratio bounds — outside these is suspicious. */
const MIN_TOKENS_PER_PROMPT = 5;
const MAX_TOKENS_PER_PROMPT = 50_000;

// ---------------------------------------------------------------------------
// Statistical helpers
// ---------------------------------------------------------------------------

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function variance(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  return values.reduce((acc, v) => acc + (v - m) ** 2, 0) / (values.length - 1);
}

function stdDev(values: number[]): number {
  return Math.sqrt(variance(values));
}

/**
 * Compute skewness using the third standardised moment.
 * Returns 0 for < 3 values.
 */
function skewness(values: number[]): number {
  if (values.length < 3) return 0;
  const m = mean(values);
  const s = stdDev(values);
  if (s === 0) return 0;
  const n = values.length;
  const sum3 = values.reduce((acc, v) => acc + ((v - m) / s) ** 3, 0);
  return (n / ((n - 1) * (n - 2))) * sum3;
}

/**
 * Compute excess kurtosis (normal distribution = 0).
 */
function excessKurtosis(values: number[]): number {
  if (values.length < 4) return 0;
  const m = mean(values);
  const s = stdDev(values);
  if (s === 0) return 0;
  const n = values.length;
  const sum4 = values.reduce((acc, v) => acc + ((v - m) / s) ** 4, 0);
  const k =
    ((n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3))) * sum4 -
    (3 * (n - 1) ** 2) / ((n - 2) * (n - 3));
  return k;
}

/**
 * Compute the fraction of values that fall within [mean ± k*stdDev].
 * For a normal distribution ~68% within 1σ, ~95% within 2σ.
 */
function fractionWithinSigma(values: number[], k: number): number {
  if (values.length === 0) return 0;
  const m = mean(values);
  const s = stdDev(values);
  if (s === 0) return 1;
  const within = values.filter((v) => Math.abs(v - m) <= k * s).length;
  return within / values.length;
}

// ---------------------------------------------------------------------------
// Component scorers
// ---------------------------------------------------------------------------

/**
 * 1. Distribution Shape
 *
 * Checks whether the score distribution looks natural.
 * Deductions for:
 *  - Near-zero variance (all scores suspiciously similar)
 *  - Extreme positive skew (all high scores, none in mid-range)
 *  - Extreme negative skew
 *  - Leptokurtic distribution (scores clustered with heavy tails)
 *  - 99%+ of scores above 90 (impossible without cheating)
 */
function scoreDistributionShape(scores: number[]): { score: number; flags: string[] } {
  const flags: string[] = [];

  if (scores.length < MIN_PROMPTS_FOR_FULL_ASSESSMENT) {
    // Too few to assess shape — neutral score
    return { score: 75, flags: [] };
  }

  let penalty = 0;

  const v = variance(scores);
  const sk = skewness(scores);
  const kurt = excessKurtosis(scores);
  const above90 = scores.filter((s) => s >= 90).length / scores.length;
  const above95 = scores.filter((s) => s >= 95).length / scores.length;

  // Near-zero variance: scores are suspiciously identical
  if (v < SUSPICIOUS_VARIANCE_THRESHOLD && scores.length >= 20) {
    penalty += 35;
    flags.push(`Score variance extremely low (${v.toFixed(2)}) — scores appear artificially uniform`);
  } else if (v < SUSPICIOUS_VARIANCE_THRESHOLD * 2 && scores.length >= 30) {
    penalty += 15;
    flags.push(`Score variance unusually low (${v.toFixed(2)})`);
  }

  // Extreme positive skew: nearly all high scores
  if (sk > 3) {
    penalty += 20;
    flags.push(`Score distribution heavily right-skewed (skewness=${sk.toFixed(2)}) — impossible clustering at top`);
  } else if (sk < -3) {
    penalty += 10;
    flags.push(`Score distribution heavily left-skewed (skewness=${sk.toFixed(2)})`);
  }

  // 95%+ of scores at 90+
  if (above95 > 0.95) {
    penalty += 30;
    flags.push(`${Math.round(above95 * 100)}% of scores ≥ 95 — statistically implausible`);
  } else if (above90 > 0.90) {
    penalty += 20;
    flags.push(`${Math.round(above90 * 100)}% of scores ≥ 90 — highly suspicious`);
  }

  // Leptokurtic: scores cluster with heavy tails (manufactured distribution)
  if (kurt > 5) {
    penalty += 10;
    flags.push(`Leptokurtic distribution (excess kurtosis=${kurt.toFixed(2)}) — unnaturally peaked`);
  }

  return { score: Math.max(0, 100 - penalty), flags };
}

/**
 * 2. Velocity
 *
 * Checks whether the rate of prompts is physically plausible.
 * Deductions for:
 *  - Days with impossibly many prompts
 *  - Sudden large spikes (>5× average daily rate)
 */
function scoreVelocity(prompts: PromptRecord[]): { score: number; flags: string[] } {
  const flags: string[] = [];

  if (prompts.length < 3) {
    return { score: 80, flags: [] };
  }

  // Group by date
  const byDate = new Map<string, number>();
  for (const p of prompts) {
    const day = p.scored_at.slice(0, 10);
    byDate.set(day, (byDate.get(day) ?? 0) + 1);
  }

  const dailyCounts = Array.from(byDate.values());
  const avgDaily = mean(dailyCounts);
  const maxDaily = Math.max(...dailyCounts);

  let penalty = 0;

  // Days over physical ceiling
  const impossibleDays = dailyCounts.filter((c) => c > MAX_PLAUSIBLE_PROMPTS_PER_DAY);
  if (impossibleDays.length > 0) {
    penalty += 40;
    flags.push(
      `${impossibleDays.length} day(s) with >${MAX_PLAUSIBLE_PROMPTS_PER_DAY} prompts — physically impossible`
    );
  }

  // Large single-day spikes vs baseline
  if (avgDaily > 0 && maxDaily > avgDaily * 5 && maxDaily > 50) {
    penalty += 20;
    flags.push(
      `Daily prompt spike: max=${maxDaily} vs avg=${avgDaily.toFixed(1)} (${(maxDaily / avgDaily).toFixed(1)}× normal)`
    );
  }

  return { score: Math.max(0, 100 - penalty), flags };
}

/**
 * 3. Pattern Consistency
 *
 * Checks for unnatural patterns:
 *  - All prompts scored within identical minutes (bot-like regularity)
 *  - Coefficient of variation outside normal human bounds
 *  - Tool-switching patterns consistent with score gaming
 */
function scorePatternConsistency(prompts: PromptRecord[]): { score: number; flags: string[] } {
  const flags: string[] = [];

  if (prompts.length < 5) {
    return { score: 80, flags: [] };
  }

  const scores = prompts.map((p) => p.aes_score);
  const m = mean(scores);
  const s = stdDev(scores);
  const cv = m > 0 ? s / m : 0;

  let penalty = 0;

  // Coefficient of variation — humans vary ~10-40%; outliers suggest manipulation
  if (cv > HIGH_CV_THRESHOLD && m > 70) {
    penalty += 25;
    flags.push(
      `High score volatility (CV=${cv.toFixed(2)}) combined with high mean=${m.toFixed(1)} — suggests score inflation`
    );
  }

  // Check for repeated identical scores (e.g., 100 submitted repeatedly)
  const scoreFreq = new Map<number, number>();
  for (const sc of scores) {
    scoreFreq.set(sc, (scoreFreq.get(sc) ?? 0) + 1);
  }
  const maxFreq = Math.max(...scoreFreq.values());
  const dominantFraction = maxFreq / scores.length;

  if (dominantFraction > 0.5 && scores.length >= 10) {
    const dominantScore = [...scoreFreq.entries()].find(([, cnt]) => cnt === maxFreq)?.[0];
    penalty += 30;
    flags.push(
      `${Math.round(dominantFraction * 100)}% of scores are exactly ${dominantScore} — automated submission suspected`
    );
  }

  // Tool-switching: if >80% prompts use same tool but scores are all high, suspicious
  if (prompts.length >= 15) {
    const toolCounts = new Map<string, number>();
    for (const p of prompts) {
      const t = p.tool ?? "unknown";
      toolCounts.set(t, (toolCounts.get(t) ?? 0) + 1);
    }
    const maxToolFraction = Math.max(...toolCounts.values()) / prompts.length;
    const highScoreFraction = scores.filter((s) => s >= 90).length / scores.length;

    if (maxToolFraction > 0.95 && highScoreFraction > 0.8 && scores.length >= 20) {
      penalty += 15;
      flags.push(
        `Single-tool usage (${Math.round(maxToolFraction * 100)}%) with ${Math.round(highScoreFraction * 100)}% high scores — potential template exploit`
      );
    }
  }

  // Check timestamp bunching: many prompts submitted in < 10 s
  if (prompts.length >= 10) {
    const timestamps = prompts
      .map((p) => new Date(p.scored_at).getTime())
      .filter((t) => !isNaN(t))
      .sort((a, b) => a - b);

    let rapidPairs = 0;
    for (let i = 1; i < timestamps.length; i++) {
      if (timestamps[i] - timestamps[i - 1] < 10_000) rapidPairs++;
    }
    const rapidFraction = rapidPairs / (timestamps.length - 1);

    if (rapidFraction > 0.4) {
      penalty += 20;
      flags.push(
        `${Math.round(rapidFraction * 100)}% of prompts submitted within 10 s of each other — bot-like cadence`
      );
    }
  }

  return { score: Math.max(0, 100 - penalty), flags };
}

/**
 * 4. Token Efficiency
 *
 * Checks whether token counts are within physically plausible ranges.
 * Zero-token or impossibly large token counts suggest fabricated submissions.
 */
function scoreTokenEfficiency(prompts: PromptRecord[]): { score: number; flags: string[] } {
  const flags: string[] = [];

  const withTokens = prompts.filter(
    (p) => p.token_count != null && p.token_count > 0
  );

  if (withTokens.length < 5) {
    // Not enough token data — neutral score
    return { score: 85, flags: [] };
  }

  let penalty = 0;

  const tokenCounts = withTokens.map((p) => p.token_count as number);
  const scores = withTokens.map((p) => p.aes_score);

  // Out-of-range tokens
  const tooSmall = tokenCounts.filter((t) => t < MIN_TOKENS_PER_PROMPT).length;
  const tooLarge = tokenCounts.filter((t) => t > MAX_TOKENS_PER_PROMPT).length;

  if (tooSmall / withTokens.length > 0.3) {
    penalty += 30;
    flags.push(
      `${tooSmall} prompts with < ${MIN_TOKENS_PER_PROMPT} tokens — likely fabricated submissions`
    );
  }
  if (tooLarge / withTokens.length > 0.1) {
    penalty += 15;
    flags.push(`${tooLarge} prompts with unrealistically high token counts`);
  }

  // Impossible efficiency: high AES score with near-zero token count
  const impossiblyEfficient = withTokens.filter(
    (p) => p.aes_score >= 90 && (p.token_count as number) < 20
  ).length;
  if (impossiblyEfficient / withTokens.length > 0.2) {
    penalty += 25;
    flags.push(
      `${impossiblyEfficient} prompts with score ≥ 90 but < 20 tokens — impossible efficiency`
    );
  }

  // Correlation sanity: token count should have some natural variation
  const tokenVariance = variance(tokenCounts);
  if (tokenVariance < 10 && tokenCounts.length >= 20) {
    penalty += 20;
    flags.push(`Token counts are suspiciously uniform (variance=${tokenVariance.toFixed(2)})`);
  }

  // Check if high scores correlate with unusually low tokens (score gaming)
  if (withTokens.length >= 10) {
    const highScoreTokens = withTokens
      .filter((p) => p.aes_score >= 85)
      .map((p) => p.token_count as number);
    const lowScoreTokens = withTokens
      .filter((p) => p.aes_score < 85)
      .map((p) => p.token_count as number);

    if (highScoreTokens.length >= 5 && lowScoreTokens.length >= 5) {
      const highMean = mean(highScoreTokens);
      const lowMean = mean(lowScoreTokens);
      // High scores should generally use more tokens, not fewer
      if (highMean < lowMean * 0.3 && highMean < 50) {
        penalty += 15;
        flags.push(
          `High-scoring prompts use far fewer tokens (avg ${highMean.toFixed(0)}) than low-scoring ones (avg ${lowMean.toFixed(0)}) — suspicious`
        );
      }
    }
  }

  void scores; // used implicitly above

  return { score: Math.max(0, 100 - penalty), flags };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Compute integrity score for a user based on their prompt history.
 *
 * @param prompts - Array of prompt records for the user
 * @returns IntegrityResult with overall score (0-100) and component breakdown
 */
export function computeIntegrityScore(prompts: PromptRecord[]): IntegrityResult {
  const analysed_at = new Date().toISOString();

  if (prompts.length === 0) {
    return {
      integrity_score: 100,
      components: {
        distributionShape: 100,
        velocity: 100,
        patternConsistency: 100,
        tokenEfficiency: 100,
      },
      certified: true,
      flags: [],
      prompt_count: 0,
      analysed_at,
    };
  }

  // New users with very few prompts get a provisional high score (benefit of the doubt)
  if (prompts.length < MIN_PROMPTS_FOR_FULL_ASSESSMENT) {
    return {
      integrity_score: 90,
      components: {
        distributionShape: 90,
        velocity: 90,
        patternConsistency: 90,
        tokenEfficiency: 90,
      },
      certified: true,
      flags: [`Provisional score — only ${prompts.length} prompt(s) analysed (minimum ${MIN_PROMPTS_FOR_FULL_ASSESSMENT} for full assessment)`],
      prompt_count: prompts.length,
      analysed_at,
    };
  }

  const scores = prompts.map((p) => p.aes_score);

  const distribution = scoreDistributionShape(scores);
  const velocity = scoreVelocity(prompts);
  const pattern = scorePatternConsistency(prompts);
  const token = scoreTokenEfficiency(prompts);

  const components: IntegrityComponents = {
    distributionShape: distribution.score,
    velocity: velocity.score,
    patternConsistency: pattern.score,
    tokenEfficiency: token.score,
  };

  // Weighted average: distribution and pattern weighted more heavily
  const weights = {
    distributionShape: 0.35,
    velocity: 0.20,
    patternConsistency: 0.30,
    tokenEfficiency: 0.15,
  };

  const overall = Math.round(
    components.distributionShape * weights.distributionShape +
    components.velocity * weights.velocity +
    components.patternConsistency * weights.patternConsistency +
    components.tokenEfficiency * weights.tokenEfficiency
  );

  const allFlags = [
    ...distribution.flags,
    ...velocity.flags,
    ...pattern.flags,
    ...token.flags,
  ];

  return {
    integrity_score: overall,
    components,
    certified: overall >= CERTIFICATION_THRESHOLD,
    flags: allFlags,
    prompt_count: prompts.length,
    analysed_at,
  };
}

export { CERTIFICATION_THRESHOLD };
