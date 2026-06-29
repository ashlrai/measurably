import { NextRequest, NextResponse } from "next/server";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { scorePrompt } from "@/lib/scoring/engine";
import { createServerClient } from "@/lib/supabase/server";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MIN_PROMPTS = 1;
const MAX_PROMPTS = 20;
const MAX_PROMPT_LENGTH = 10_000;
const RATE_LIMIT_WINDOW = 60; // seconds
const RATE_LIMIT_MAX = 5;     // requests per window per user/IP

// ---------------------------------------------------------------------------
// Pattern type definitions
// ---------------------------------------------------------------------------

export type PromptPatternType =
  | "role-assignment"
  | "iterative-refinement"
  | "code-generation"
  | "creative-writing"
  | "analysis"
  | "debugging";

export interface PatternMatch {
  promptIndex: number;
  patternType: PromptPatternType;
  confidence: number; // 0-1
  matchedSignals: string[];
}

export interface AntiPatternResult {
  promptIndex: number;
  pattern: string;
  description: string;
  suggestion: string;
  severity: "low" | "medium" | "high";
}

export interface ClusterResult {
  clusterLabel: string;
  prompts: number[];
  avgScore: number;
  variance: number;
  representativePrompt: number;
  sharedPatternTypes: PromptPatternType[];
}

export interface Recommendation {
  promptIndex: number;
  message: string;
  priority: "high" | "medium" | "low";
}

export interface PatternAnalysisResult {
  prompts: string[];
  patterns: PatternMatch[];
  antiPatterns: AntiPatternResult[];
  clusters: ClusterResult[];
  recommendations: Recommendation[];
  overallScores: number[];
  duplicatesRemoved: number;
}

// ---------------------------------------------------------------------------
// Pattern classifiers
// ---------------------------------------------------------------------------

/**
 * Each classifier defines:
 *   - patternType: the label to apply
 *   - signals: array of regexes that each contribute +1 to the confidence score
 *   - threshold: minimum fraction of signals that must fire to count as a match
 */
const PATTERN_CLASSIFIERS: Array<{
  patternType: PromptPatternType;
  signals: Array<{ regex: RegExp; label: string }>;
  threshold: number; // min fraction of signals that must fire (0-1)
}> = [
  {
    patternType: "role-assignment",
    signals: [
      { regex: /\b(you\s+are\s+a|act\s+as\s+a|act\s+as\s+an)\b/i, label: "explicit_role" },
      { regex: /\b(as\s+a\s+senior|as\s+an?\s+expert|as\s+a\s+professional)\b/i, label: "seniority_role" },
      { regex: /\b(your\s+role\s+is|imagine\s+you'?re|pretend\s+you\s+are)\b/i, label: "role_framing" },
      { regex: /\b(expert|specialist|professional|senior|lead|principal)\b/i, label: "role_qualifier" },
    ],
    threshold: 0.25, // at least 1 of 4 signals
  },
  {
    patternType: "iterative-refinement",
    signals: [
      { regex: /\b(in\s+your\s+(previous|last|earlier)\s+(response|answer|output|code))\b/i, label: "prior_output_ref" },
      { regex: /\b(the\s+(code|output|result)\s+(you|above|earlier))\b/i, label: "anaphoric_ref" },
      { regex: /\b(instead\s+of\s+.{3,}?,\s*(do|use|try|make))\b/i, label: "replace_pattern" },
      { regex: /\b(keep\s+.{3,}?\s+but\s+(change|modify|update|replace|remove))\b/i, label: "keep_change" },
      { regex: /\b(change\s+.{3,}?\s+to\b)/i, label: "change_to" },
      { regex: /\b(only\s+(change|modify|update|fix)\s+the)\b/i, label: "targeted_edit" },
      { regex: /\b(leave\s+(everything|the\s+rest)\s+(else\s+)?(unchanged|as\s+is|alone))\b/i, label: "preserve_rest" },
      { regex: /\b(v\d+|version\s+\d+|draft|revision|iteration)\b/i, label: "versioning" },
      { regex: /\b(refine|revise|improve|update|tweak|adjust|polish)\b/i, label: "refinement_verb" },
    ],
    threshold: 0.22, // at least 2 of 9 signals
  },
  {
    patternType: "code-generation",
    signals: [
      { regex: /\b(write|implement|create|build|generate)\b/i, label: "generation_verb" },
      { regex: /\b(function|class|method|component|module|service|api|endpoint|route|handler|hook|middleware)\b/i, label: "code_artifact" },
      { regex: /\b(typescript|javascript|python|golang|rust|java|ruby|php|swift|kotlin|c\+\+|c#)\b/i, label: "language_name" },
      { regex: /\b(return\s+(type|value|json|true|false|string|number|array|object|null|undefined)|returns?\s+a\b)/i, label: "return_spec" },
      { regex: /```[\s\S]*?```/, label: "code_fence" },
      { regex: /\b(test|spec|unit\s+test|integration\s+test)\b/i, label: "testing" },
      { regex: /\b(async|await|promise|callback|error\s+handling|try\/catch|throw)\b/i, label: "async_error" },
      { regex: /\b(interface|type\s+definition|generic|enum|struct|schema)\b/i, label: "type_system" },
      { regex: /\b(npm|yarn|pnpm|pip|cargo|gradle|maven)\b/i, label: "package_manager" },
      { regex: /\b[\w-]+\.(ts|tsx|js|jsx|py|rs|go|java|rb|css|sql)\b/i, label: "file_reference" },
    ],
    threshold: 0.2, // at least 2 of 10 signals
  },
  {
    patternType: "creative-writing",
    signals: [
      { regex: /\b(write\s+a\s+(story|poem|essay|article|blog|narrative|script|dialogue|novel|chapter|scene))\b/i, label: "creative_artifact" },
      { regex: /\b(creative|imaginative|fictional|fantasy|sci-?fi|romance|thriller|mystery|horror)\b/i, label: "genre_marker" },
      { regex: /\b(character|protagonist|antagonist|plot|setting|theme|tone|voice|style|narrative)\b/i, label: "story_element" },
      { regex: /\b(metaphor|simile|imagery|symbolism|allegory|irony|foreshadowing)\b/i, label: "literary_device" },
      { regex: /\b(in\s+the\s+style\s+of|inspired\s+by|like\s+.{3,}?\s+wrote)\b/i, label: "style_reference" },
      { regex: /\b(vivid|evocative|lyrical|poetic|atmospheric|immersive)\b/i, label: "creative_adjective" },
      { regex: /\b(stanza|verse|rhyme|meter|prose|haiku|sonnet)\b/i, label: "form_type" },
    ],
    threshold: 0.29, // at least 2 of 7 signals
  },
  {
    patternType: "analysis",
    signals: [
      { regex: /\b(analyze|analyse|examine|evaluate|assess|review|compare|contrast|investigate)\b/i, label: "analysis_verb" },
      { regex: /\b(pros\s+and\s+cons|strengths\s+and\s+weaknesses|trade-?offs?|advantages|disadvantages)\b/i, label: "comparison_frame" },
      { regex: /\b(why|how\s+does|what\s+(are|is)\s+the\s+(reason|cause|impact|effect|implication))\b/i, label: "causal_question" },
      { regex: /\b(summarize|summarise|overview|breakdown|explain\s+how|explain\s+why)\b/i, label: "summary_request" },
      { regex: /\b(trends?|patterns?|insights?|findings?|conclusions?|recommendations?)\b/i, label: "analytical_output" },
      { regex: /\b(data|dataset|metrics?|statistics?|numbers?|figures?|percentages?|rates?)\b/i, label: "data_reference" },
      { regex: /\b(research|study|report|analysis|literature|sources?|evidence|findings?)\b/i, label: "research_context" },
    ],
    threshold: 0.29, // at least 2 of 7 signals
  },
  {
    patternType: "debugging",
    signals: [
      { regex: /\b(bug|error|issue|problem|crash|exception|failure|broken|not\s+working)\b/i, label: "problem_indicator" },
      { regex: /\b(debug|fix|troubleshoot|diagnose|resolve|investigate\s+(the\s+)?(issue|error|bug|problem))\b/i, label: "debug_verb" },
      { regex: /\b(stack\s+trace|error\s+message|log|console\.error|console\.log|throw|caught)\b/i, label: "error_artifact" },
      { regex: /\b(expected|actual|should\s+return|returns\s+instead|but\s+instead|but\s+it)\b/i, label: "expectation_mismatch" },
      { regex: /\b(why\s+(is|does|isn'?t|doesn'?t|can'?t|won'?t))\b/i, label: "why_question" },
      { regex: /```[\s\S]*?```/, label: "code_fence_with_bug" },
      { regex: /\b(line\s+\d+|at\s+line\s+\d+|on\s+line\s+\d+)\b/i, label: "line_reference" },
    ],
    threshold: 0.29, // at least 2 of 7 signals
  },
];

/**
 * Classify a single prompt into matching pattern types.
 * Returns all patterns that meet the confidence threshold.
 */
function classifyPrompt(
  prompt: string,
  promptIndex: number
): PatternMatch[] {
  const results: PatternMatch[] = [];

  for (const classifier of PATTERN_CLASSIFIERS) {
    const firedSignals: string[] = [];

    for (const signal of classifier.signals) {
      // Reset lastIndex for global regexes
      signal.regex.lastIndex = 0;
      if (signal.regex.test(prompt)) {
        firedSignals.push(signal.label);
      }
    }

    const confidence = firedSignals.length / classifier.signals.length;

    if (confidence >= classifier.threshold) {
      results.push({
        promptIndex,
        patternType: classifier.patternType,
        confidence: Math.round(confidence * 100) / 100,
        matchedSignals: firedSignals,
      });
    }
  }

  return results;
}

// ---------------------------------------------------------------------------
// Anti-pattern detection (reused + extended from compare-dimensions)
// ---------------------------------------------------------------------------

const ANTI_PATTERN_CHECKS: Array<{
  pattern: string;
  description: string;
  suggestion: string;
  severity: "low" | "medium" | "high";
  test: (prompt: string, score: number) => boolean;
}> = [
  {
    pattern: "keyword_stuffing",
    description: "Prompt is densely packed with technical keywords relative to its length (keyword stuffing)",
    suggestion: "Use natural sentences. Technical terms should appear where meaningful, not crammed in for density.",
    severity: "medium",
    test: (p) => {
      const words = p.split(/\s+/).filter(Boolean).length;
      if (words < 10) return false;
      const techMatches = (p.match(
        /\b(api|sdk|json|yaml|sql|typescript|javascript|python|react|next\.?js|postgres|redis|docker|kubernetes|graphql|oauth|jwt|rest|http|aws|gcp|azure|mongodb|elasticsearch|webpack|vite|prisma|drizzle|supabase|vercel|stripe|twilio|sendgrid|openai|anthropic|langchain|pinecone|weaviate|qdrant)\b/gi
      ) ?? []).length;
      return techMatches / words > 0.3;
    },
  },
  {
    pattern: "filler_overload",
    description: "Prompt contains excessive filler words that dilute instruction density",
    suggestion: "Remove filler phrases: 'I was wondering if', 'could you please', 'it would be great if'. Be direct.",
    severity: "medium",
    test: (p) => {
      const words = p.split(/\s+/).length;
      if (words < 10) return false;
      const fillerMatches = (p.match(
        /\b(i\s+(was\s+)?wonder(ing)?|could\s+you\s+(please|kindly)|it\s+would\s+be\s+(great|awesome|nice|helpful|wonderful)|if\s+you\s+(could|would|might)|i\s+basically|kind\s+of|sort\s+of|maybe|perhaps|possibly|just\s+want(ed)?|would\s+love\s+to|really\s+appreciate|i\s+guess|i\s+think\s+maybe|not\s+sure\s+if|hope\s+you\s+can)\b/gi
      ) ?? []).length;
      return fillerMatches > 2;
    },
  },
  {
    pattern: "over_specification",
    description: "Prompt may be over-specified with contradictory or excessive constraints that limit solution quality",
    suggestion: "Focus on the essential requirements. Too many micro-constraints can prevent optimal solutions.",
    severity: "low",
    test: (p) => {
      const words = p.split(/\s+/).filter(Boolean).length;
      if (words < 50) return false;
      // Score via scoring engine — low token efficiency + high constraint density = over-specification
      const constraintMatches = (p.match(
        /\b(must\s+not|do\s+not|don'?t|never|avoid|constraint|requirement|limitation|restriction|only\s+use|ensure\s+that|make\s+sure|must\s+be|should\s+be|must\s+use|must\s+include|must\s+have|must\s+return|must\s+support|must\s+handle|must\s+follow|must\s+conform)\b/gi
      ) ?? []).length;
      return constraintMatches > 8;
    },
  },
  {
    pattern: "vague_action_verb",
    description: "Uses vague action verbs (help, do, make, fix, handle) without specifying what exactly",
    suggestion: "Replace vague verbs with specific ones: 'implement', 'generate', 'validate', 'refactor', 'migrate'.",
    severity: "high",
    test: (p) => {
      const hasVague = /\b(help|do|make|fix|handle|deal\s+with|work\s+on|sort\s+out|look\s+at|check|try|attempt)\b/i.test(p);
      const hasConcrete = /\b(implement|generate|parse|validate|transform|fetch|render|serialize|authenticate|encrypt|deploy|migrate|refactor|optimize|filter|extract|create|build)\b/i.test(p);
      return hasVague && !hasConcrete;
    },
  },
  {
    pattern: "missing_constraints",
    description: "No constraints specified — the model has unconstrained solution space",
    suggestion: "Add constraints: performance requirements, library versions, what to avoid, language/framework specifics.",
    severity: "medium",
    test: (p) =>
      !/\b(must\s+not|do\s+not|don'?t|avoid|only\s+use|ensure\s+that|make\s+sure|constraint|limit|restrict|no\s+external|without\s+using|must\s+be|should\s+be\s+under)\b/i.test(p),
  },
  {
    pattern: "no_success_criteria",
    description: "No success criteria or expected output defined",
    suggestion: "Define what 'done' looks like: expected output format, test conditions, acceptance criteria, or an example.",
    severity: "medium",
    test: (p) =>
      !/\b(should\s+(return|output|produce|result|look\s+like|work\s+as)|must\s+(return|output|produce)|expected\s+(output|result|behavior|behaviour)|return\s+type|returns?\s+(a|the|\d+|json|true|false|bool|string|number|object|array|list)|returns?\s+\d+|test(s)?\s+(must|should)|passes?\s+all|success\s+(when|if|criteria)|done\s+when|acceptance\s+criteria|example\s+output|output\s+example|attach(es)?\s+the|attach\s+(decoded|payload|user)|on\s+(failure|success)|status\s+(code|\d+))\b/i.test(p),
  },
  {
    pattern: "no_output_format",
    description: "No output format specified — response structure is entirely up to the model",
    suggestion: "Specify output format: 'Return JSON with fields {id, name}', 'Respond in markdown', 'Format as a numbered list'.",
    severity: "low",
    test: (p) =>
      !/\b(in\s+json|as\s+json|json\s+format|in\s+markdown|as\s+a\s+(list|table|bullet|numbered)|return\s+as|respond\s+with|output\s+(as|in|format)|format\s*(:|=|as|in)|plain\s+text|structured\s+as|return\s+(production[\w-]*\s+)?(typescript|javascript|python|code|a\s+function|the\s+function|an?\s+(interface|class|type|enum)|sql|html|css)|write\s+(the\s+)?(typescript|javascript|python|code)|in\s+(typescript|javascript|python|go|rust)|as\s+(typescript|javascript|python|a\s+class|an?\s+interface))\b/i.test(p) &&
      !/```/.test(p),
  },
  {
    pattern: "ambiguous_subject",
    description: "Uses ambiguous pronouns ('it', 'this', 'that', 'thing') as the main subject without clear referent",
    suggestion: "Replace ambiguous references with the specific subject: instead of 'make it work', write 'make the authentication middleware return 401 on invalid tokens'.",
    severity: "high",
    test: (p) => {
      const words = p.split(/\s+/).length;
      if (words < 5) return false;
      const ambiguousMatches = (p.match(
        /\b(make\s+it|fix\s+it|do\s+it|do\s+this|do\s+that|make\s+this|make\s+that|make\s+the\s+thing|handle\s+it|handle\s+this)\b/gi
      ) ?? []).length;
      return ambiguousMatches > 0;
    },
  },
];

function detectAntiPatterns(prompts: string[], scores: number[]): AntiPatternResult[] {
  const result: AntiPatternResult[] = [];
  for (let i = 0; i < prompts.length; i++) {
    for (const check of ANTI_PATTERN_CHECKS) {
      if (check.test(prompts[i], scores[i])) {
        result.push({
          promptIndex: i,
          pattern: check.pattern,
          description: check.description,
          suggestion: check.suggestion,
          severity: check.severity,
        });
      }
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Jaccard-based semantic clustering (reused from compare-dimensions)
// ---------------------------------------------------------------------------

const STOP_WORDS = new Set([
  "a","an","the","and","or","but","in","on","at","to","for","of","with",
  "by","from","is","it","its","be","as","this","that","are","was","were",
  "do","does","did","will","would","could","should","may","might","have",
  "has","had","not","no","so","if","then","than","when","which","what",
  "how","your","you","my","we","our","they","their","them","me","us","he",
  "she","him","her","i","up","out","get","make","use","using","used",
  "just","please","help","want","need","can","also","very","more","some",
  "any","all","one","two","each","per","via","new","into","about","like",
]);

function tokenBigrams(prompt: string): Set<string> {
  const normalised = prompt
    .toLowerCase()
    .replace(/[^\w\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const tokens = normalised.split(" ").filter((t) => t.length > 1);
  const bigrams = new Set<string>();

  for (const t of tokens) bigrams.add(t);
  for (let i = 0; i < tokens.length - 1; i++) {
    bigrams.add(`${tokens[i]}_${tokens[i + 1]}`);
  }
  for (let i = 0; i < tokens.length - 2; i++) {
    bigrams.add(`${tokens[i]}_${tokens[i + 1]}_${tokens[i + 2]}`);
  }
  return bigrams;
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

const CLUSTER_THRESHOLD = 0.20;

function deriveClusterLabel(indices: number[], ngramSets: Set<string>[]): string {
  if (indices.length === 1) {
    const unigrams = [...ngramSets[indices[0]]].filter(
      (t) => !t.includes("_") && !STOP_WORDS.has(t) && t.length > 2
    );
    return unigrams.slice(0, 3).join(" ") || "prompt";
  }

  const freq = new Map<string, number>();
  for (const idx of indices) {
    for (const token of ngramSets[idx]) {
      if (!token.includes("_") && !STOP_WORDS.has(token) && token.length > 2) {
        freq.set(token, (freq.get(token) ?? 0) + 1);
      }
    }
  }

  const threshold = Math.max(1, Math.floor(indices.length / 2));
  const shared = [...freq.entries()]
    .filter(([, count]) => count >= threshold)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([token]) => token);

  return shared.length > 0 ? shared.join(" ") : "mixed";
}

/**
 * Determine which pattern types are shared by all prompts within a cluster.
 */
function getSharedPatternTypes(
  indices: number[],
  allPatterns: PatternMatch[]
): PromptPatternType[] {
  if (indices.length < 2) return [];

  const patternsByIndex = new Map<number, Set<PromptPatternType>>();
  for (const idx of indices) {
    patternsByIndex.set(idx, new Set());
  }

  for (const match of allPatterns) {
    if (indices.includes(match.promptIndex)) {
      patternsByIndex.get(match.promptIndex)?.add(match.patternType);
    }
  }

  const sets = indices.map((idx) => patternsByIndex.get(idx)!);
  const allTypes = new Set<PromptPatternType>();
  for (const s of sets) {
    for (const t of s) allTypes.add(t);
  }

  return [...allTypes].filter((type) => sets.every((s) => s.has(type)));
}

function clusterPrompts(
  prompts: string[],
  overallScores: number[],
  allPatterns: PatternMatch[]
): ClusterResult[] {
  const n = prompts.length;
  const ngramSets = prompts.map(tokenBigrams);

  const clusterOf: number[] = Array.from({ length: n }, (_, i) => i);
  const members: Map<number, Set<number>> = new Map(
    Array.from({ length: n }, (_, i) => [i, new Set([i])])
  );

  const pairs: Array<{ i: number; j: number; sim: number }> = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const sim = jaccardSimilarity(ngramSets[i], ngramSets[j]);
      if (sim >= CLUSTER_THRESHOLD) {
        pairs.push({ i, j, sim });
      }
    }
  }
  pairs.sort((a, b) => b.sim - a.sim);

  for (const { i, j } of pairs) {
    const ci = clusterOf[i];
    const cj = clusterOf[j];
    if (ci === cj) continue;

    const membersI = members.get(ci)!;
    const membersJ = members.get(cj)!;
    const [keep, dissolve] =
      membersI.size >= membersJ.size ? [ci, cj] : [cj, ci];
    const keepSet = members.get(keep)!;
    const dissolveSet = members.get(dissolve)!;

    for (const m of dissolveSet) {
      keepSet.add(m);
      clusterOf[m] = keep;
    }
    members.delete(dissolve);
  }

  const results: ClusterResult[] = [];

  for (const [, memberSet] of members) {
    const indices = Array.from(memberSet).sort((a, b) => a - b);
    const scores = indices.map((idx) => overallScores[idx]);

    const avgScore = scores.reduce((s, v) => s + v, 0) / scores.length;
    const variance =
      scores.length < 2
        ? 0
        : scores.reduce((s, v) => s + (v - avgScore) ** 2, 0) / scores.length;

    let repLocal = 0;
    let minDist = Math.abs(scores[0] - avgScore);
    for (let k = 1; k < scores.length; k++) {
      const d = Math.abs(scores[k] - avgScore);
      if (d < minDist) {
        minDist = d;
        repLocal = k;
      }
    }
    const representativePrompt = indices[repLocal];

    const clusterLabel = deriveClusterLabel(indices, ngramSets);
    const sharedPatternTypes = getSharedPatternTypes(indices, allPatterns);

    results.push({
      clusterLabel,
      prompts: indices,
      avgScore: Math.round(avgScore * 100) / 100,
      variance: Math.round(variance * 100) / 100,
      representativePrompt,
      sharedPatternTypes,
    });
  }

  results.sort((a, b) => b.prompts.length - a.prompts.length || b.avgScore - a.avgScore);
  return results;
}

// ---------------------------------------------------------------------------
// Recommendation engine
// ---------------------------------------------------------------------------

function buildRecommendations(
  prompts: string[],
  patterns: PatternMatch[],
  antiPatterns: AntiPatternResult[],
  overallScores: number[]
): Recommendation[] {
  const recommendations: Recommendation[] = [];

  // Group patterns and anti-patterns by prompt index
  const patternsByIdx = new Map<number, PatternMatch[]>();
  const antiPatternsByIdx = new Map<number, AntiPatternResult[]>();

  for (const p of patterns) {
    if (!patternsByIdx.has(p.promptIndex)) patternsByIdx.set(p.promptIndex, []);
    patternsByIdx.get(p.promptIndex)!.push(p);
  }
  for (const ap of antiPatterns) {
    if (!antiPatternsByIdx.has(ap.promptIndex)) antiPatternsByIdx.set(ap.promptIndex, []);
    antiPatternsByIdx.get(ap.promptIndex)!.push(ap);
  }

  for (let i = 0; i < prompts.length; i++) {
    const promptPatterns = patternsByIdx.get(i) ?? [];
    const promptAntiPatterns = antiPatternsByIdx.get(i) ?? [];
    const score = overallScores[i];

    // High-severity anti-pattern → high priority recommendation
    const highSeverity = promptAntiPatterns.filter((ap) => ap.severity === "high");
    if (highSeverity.length > 0) {
      recommendations.push({
        promptIndex: i,
        message: `Prompt ${i + 1} has critical quality issues: ${highSeverity.map((ap) => ap.pattern).join(", ")}. ${highSeverity[0].suggestion}`,
        priority: "high",
      });
    }

    // Low score without patterns → prompt needs structural work
    if (score < 40 && promptPatterns.length === 0) {
      recommendations.push({
        promptIndex: i,
        message: `Prompt ${i + 1} scores ${score}/100 and matches no recognized pattern type. Consider restructuring it as a role-assignment, code-generation, or analysis prompt.`,
        priority: "high",
      });
    }

    // Missing role-assignment on code/debugging prompts
    const hasCodeOrDebug = promptPatterns.some((p) =>
      p.patternType === "code-generation" || p.patternType === "debugging"
    );
    const hasRoleAssignment = promptPatterns.some((p) => p.patternType === "role-assignment");
    if (hasCodeOrDebug && !hasRoleAssignment && score < 70) {
      recommendations.push({
        promptIndex: i,
        message: `Prompt ${i + 1} is a ${promptPatterns.find((p) => p.patternType === "code-generation" || p.patternType === "debugging")?.patternType} prompt. Adding a role assignment (e.g. "You are a senior engineer") typically improves response quality.`,
        priority: "medium",
      });
    }

    // Medium-severity anti-patterns → medium priority
    const mediumSeverity = promptAntiPatterns.filter(
      (ap) => ap.severity === "medium" && !highSeverity.includes(ap)
    );
    if (mediumSeverity.length > 0 && highSeverity.length === 0) {
      recommendations.push({
        promptIndex: i,
        message: `Prompt ${i + 1} has quality warnings: ${mediumSeverity.map((ap) => ap.pattern).join(", ")}. ${mediumSeverity[0].suggestion}`,
        priority: "medium",
      });
    }

    // Good prompt — positive reinforcement
    if (score >= 70 && promptPatterns.length >= 2 && promptAntiPatterns.length === 0) {
      recommendations.push({
        promptIndex: i,
        message: `Prompt ${i + 1} is well-structured (score: ${score}/100) and uses ${promptPatterns.map((p) => p.patternType).join(", ")} patterns. Use it as a template for similar tasks.`,
        priority: "low",
      });
    }
  }

  // Sort: high → medium → low
  const priorityOrder = { high: 0, medium: 1, low: 2 };
  recommendations.sort(
    (a, b) => priorityOrder[a.priority] - priorityOrder[b.priority]
  );

  return recommendations;
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

/**
 * POST /api/analytics/patterns
 *
 * Body: { prompts: string[], user_id?: string }  — 1–20 prompts
 *
 * Returns:
 *   - patterns: pattern type classifications per prompt
 *   - antiPatterns: quality issues detected (keyword stuffing, filler, over-specification, etc.)
 *   - clusters: Jaccard n-gram semantic groupings
 *   - recommendations: prioritized improvement suggestions
 *   - overallScores: AES scores for each prompt
 *
 * Rate limited to 5 requests per minute per IP/user.
 * Pattern matches are logged to analytics_logs for trending.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  // --- Rate limit: 5 pattern analyses per minute per IP ---
  const { success: rateLimitOk } = await rateLimitDb(request, {
    window: RATE_LIMIT_WINDOW,
    max: RATE_LIMIT_MAX,
  });
  if (!rateLimitOk) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  // --- Parse body ---
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  // --- Validate prompts field ---
  const raw = body.prompts;
  if (!Array.isArray(raw)) {
    return NextResponse.json(
      { error: "prompts must be an array of strings" },
      { status: 400 }
    );
  }

  if (raw.length === 0) {
    return NextResponse.json(
      { error: "prompts array must not be empty" },
      { status: 400 }
    );
  }

  if (raw.length > MAX_PROMPTS) {
    return NextResponse.json(
      { error: `Maximum ${MAX_PROMPTS} prompts allowed` },
      { status: 400 }
    );
  }

  // Validate each element
  for (let i = 0; i < raw.length; i++) {
    if (typeof raw[i] !== "string") {
      return NextResponse.json(
        { error: `prompts[${i}] must be a string` },
        { status: 400 }
      );
    }
    const p = raw[i] as string;
    if (p.trim().length === 0) {
      return NextResponse.json(
        { error: `prompts[${i}] must not be empty` },
        { status: 400 }
      );
    }
    if (p.length > MAX_PROMPT_LENGTH) {
      return NextResponse.json(
        { error: `prompts[${i}] exceeds maximum length of ${MAX_PROMPT_LENGTH} characters` },
        { status: 400 }
      );
    }
  }

  // Validate optional user_id
  const userId = body.user_id;
  if (userId !== undefined && typeof userId !== "string") {
    return NextResponse.json(
      { error: "user_id must be a string if provided" },
      { status: 400 }
    );
  }

  // --- De-duplicate (exact match after trimming) ---
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const p of raw as string[]) {
    const key = p.trim();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(p);
    }
  }
  const duplicatesRemoved = (raw as string[]).length - deduped.length;

  // Check minimum after de-dup
  if (deduped.length < MIN_PROMPTS) {
    return NextResponse.json(
      { error: `At least ${MIN_PROMPTS} distinct prompt is required` },
      { status: 400 }
    );
  }

  // --- Score all prompts ---
  const scores = deduped.map((p) => scorePrompt(p));
  const overallScores = scores.map((s) => s.overall);

  // --- Pattern classification ---
  const allPatterns: PatternMatch[] = [];
  for (let i = 0; i < deduped.length; i++) {
    const matches = classifyPrompt(deduped[i], i);
    allPatterns.push(...matches);
  }

  // --- Anti-pattern detection ---
  const antiPatterns = detectAntiPatterns(deduped, overallScores);

  // --- Semantic clustering ---
  const clusters = clusterPrompts(deduped, overallScores, allPatterns);

  // --- Recommendations ---
  const recommendations = buildRecommendations(
    deduped,
    allPatterns,
    antiPatterns,
    overallScores
  );

  const result: PatternAnalysisResult = {
    prompts: deduped,
    patterns: allPatterns,
    antiPatterns,
    clusters,
    recommendations,
    overallScores,
    duplicatesRemoved,
  };

  // --- Log pattern matches to analytics_logs (best-effort, non-blocking) ---
  try {
    const supabase = createServerClient();
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      request.headers.get("x-real-ip") ??
      null;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;

    // Insert one row per pattern match for trending queries
    if (allPatterns.length > 0) {
      const logRows = allPatterns.map((pm) => ({
        event_type: "pattern_match",
        pattern_type: pm.patternType,
        confidence: pm.confidence,
        prompt_index: pm.promptIndex,
        user_id: userId ?? null,
        request_ip: ip,
        batch_size: deduped.length,
      }));
      await db.from("analytics_logs").insert(logRows);
    }

    // Also log a summary row for the overall batch
    await db.from("analytics_logs").insert({
      event_type: "pattern_analysis",
      prompt_count: deduped.length,
      pattern_count: allPatterns.length,
      anti_pattern_count: antiPatterns.length,
      cluster_count: clusters.length,
      user_id: userId ?? null,
      request_ip: ip,
      duplicates_removed: duplicatesRemoved,
    });
  } catch {
    // Non-critical — don't fail the request if DB write fails
  }

  return NextResponse.json(result, { status: 200 });
}
