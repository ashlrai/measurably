/**
 * POST /api/ai/explain-dimension
 *
 * Single-dimension deep-dive: explains exactly why a prompt received its score
 * on one specific dimension and prescribes a concrete improvement path.
 *
 * Body:
 *   {
 *     prompt:         string       // Required — the prompt to analyze
 *     dimension_name: string       // Required — one of the 6 DimensionKey values
 *   }
 *
 * Response (200):
 *   {
 *     dimension:       DimensionKey
 *     score:           number               // 0-100 (weighted / calibrated)
 *     rawScore:        number               // 0-100 (pre-weight heuristic score)
 *     signals:         SignalEntry[]        // raw signals that drove the score
 *     explanation:     string               // LLM-generated, signal-grounded explanation
 *     improvementPath: ImprovementAction[]  // ordered by descending estimatedImpact
 *   }
 *
 * Auth:   Pro tier required (authenticateProUser).
 * Rate limit: 15 req / 60 s per IP.
 * Fallback: if LLM call fails, explanation is built heuristically from signal data.
 */

import { NextRequest, NextResponse } from 'next/server';
import { rateLimitDb } from '@/lib/rate-limit-db';
import { authenticateProUser } from '@/lib/ai/auth';
import { chatCompletion, extractContent } from '@/lib/ai/client';
import { MODEL, DIMENSION_EXPLAINER_SYSTEM_PROMPT } from '@/lib/ai/prompts';
import { scorePrompt } from '@/lib/scoring/engine';
import {
  analyzeSpecificity,
  analyzeContextEngineering,
  analyzeTaskDecomposition,
  analyzeIterationQuality,
  analyzeTokenEfficiency,
  analyzeOutputSpecification,
  generateDimensionCoaching,
  COACHING_DEFS,
} from '@/lib/scoring/analyzers';
import type { DimensionKey, DimensionScore } from '@/lib/scoring/types';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const maxDuration = 30;

const MAX_PROMPT_LENGTH = 10_000;
const RATE_LIMIT = { window: 60, max: 15 };

const VALID_DIMENSIONS: DimensionKey[] = [
  'specificity',
  'contextEngineering',
  'taskDecomposition',
  'iterationQuality',
  'tokenEfficiency',
  'outputSpecification',
];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SignalEntry {
  signal: string;
  value: number | string;
  contribution: number; // score points contributed (negative = penalty)
}

export interface ImprovementAction {
  action: string;
  estimatedImpact: number; // 1-30 points on this dimension's score
}

export interface ExplainDimensionResponse {
  dimension: DimensionKey;
  score: number;
  rawScore: number;
  signals: SignalEntry[];
  explanation: string;
  improvementPath: ImprovementAction[];
}

// ---------------------------------------------------------------------------
// Per-dimension raw signal extractor
// ---------------------------------------------------------------------------

// Shared regex helpers (mirrors analyzers.ts exactly — kept local to avoid import
// coupling and to ensure the signal extraction always matches the scorer logic)
const VAGUE_WORDS_RE = /\b(good|nice|thing|things|stuff|something|somehow|maybe|probably|kind\s+of|sort\s+of|etc|a\s+bit|pretty\s+much|more\s+or\s+less|whatever|some|certain|various|appropriate|suitable|relevant|proper|right|correct|interesting|great|awesome|cool|fine|okay|ok)\b/gi;
const QUANTIFIERS_RE = /\b(\d+[\d,.]*%?|\d+(?:st|nd|rd|th)?|zero|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million)\b/gi;
const TECHNICAL_TERMS_RE = /\b(api|sdk|css|html|json|xml|yaml|sql|http|https|rest|graphql|oauth|jwt|uuid|regex|async|await|promise|callback|middleware|endpoint|schema|migration|docker|kubernetes|webpack|vite|typescript|javascript|python|rust|golang|react|vue|angular|svelte|nextjs|express|django|flask|postgres|mysql|redis|mongodb|elasticsearch|aws|gcp|azure|ci\/cd|git|npm|yarn|pnpm)\b/gi;
const CONCRETE_VERBS_RE = /\b(create|build|implement|generate|parse|validate|transform|convert|fetch|render|serialize|deserialize|authenticate|authorize|encrypt|decrypt|compress|decompress|deploy|migrate|refactor|optimize|cache|index|sort|filter|map|reduce|merge|split|format|sanitize|normalize|extract|inject|emit|subscribe|publish|route|redirect|proxy|stream|batch|queue|poll|retry|throttle|debounce)\b/gi;
const FILE_REFS_RE = /\b[\w-]+\.(ts|tsx|js|jsx|py|rs|go|java|rb|css|scss|html|json|yaml|yml|toml|sql|md|txt|csv|env|config|lock)\b/gi;
const NAMED_ENTITIES_RE = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\b/g;

const ROLE_ASSIGNMENT_RE = /\b(you\s+are\s+a|act\s+as\s+a|as\s+a\s+senior|as\s+an?\s+expert|your\s+role\s+is|imagine\s+you'?re)\b/i;
const CODE_BLOCK_RE = /```[\s\S]*?```/g;
const INLINE_CODE_RE = /`[^`]+`/g;

const FILLER_WORDS_RE = /\b(just|really|very|quite|rather|basically|actually|literally|honestly|frankly|simply|merely|utterly|totally|absolutely|definitely|certainly|obviously|clearly|naturally|of\s+course)\b/gi;
const POLITENESS_RE = /\b(please|thank\s+you|thanks|would\s+you\s+kindly|could\s+you\s+please|if\s+you\s+don'?t\s+mind|i'?d?\s+appreciate\s+it\s+if|would\s+you\s+be\s+so\s+kind|i\s+was\s+wondering\s+if\s+you\s+could)\b/gi;
const REDUNDANT_RE = /\b(in\s+order\s+to|at\s+this\s+point\s+in\s+time|due\s+to\s+the\s+fact\s+that|for\s+the\s+purpose\s+of|in\s+the\s+event\s+that|it\s+is\s+important\s+to\s+note\s+that|as\s+a\s+matter\s+of\s+fact|the\s+thing\s+is|what\s+i\s+mean\s+is|what\s+i'?m\s+trying\s+to\s+say\s+is|i\s+want\s+you\s+to|i\s+need\s+you\s+to|can\s+you|could\s+you)\b/gi;
const PREAMBLE_RE = /^(hi|hello|hey|greetings|dear\s+ai|dear\s+assistant|i\s+have\s+a\s+question|i\s+was\s+wondering|i'?d?\s+like\s+to\s+ask)[,.:!]?\s*/i;

const NUMBERED_LIST_RE = /^\s*\d+[.)]\s+/gm;
const BULLET_LIST_RE = /^\s*[-*]\s+/gm;
const STEP_PATTERN_RE = /\b(step\s+\d|first[,:]|second[,:]|third[,:]|then[,:]|next[,:]|finally[,:]|after\s+that|lastly)\b/gi;
const SECTION_HEADERS_RE = /^#{1,4}\s+.+/gm;
const CONJUNCTION_CHAIN_RE = /\b(and\s+then|and\s+also|and\s+make\s+sure|also\s+need|additionally|furthermore|moreover)\b/gi;

const FORMAT_PATTERNS_RE = [
  /\b(in\s+json|as\s+json|json\s+format|json\s+object|json\s+array|json\s+schema)\b/i,
  /\b(as\s+a\s+table|in\s+tabular|markdown\s+table|csv\s+format)\b/i,
  /\b(in\s+markdown|as\s+markdown|markdown\s+format)\b/i,
  /\b(as\s+a\s+list|bulleted\s+list|numbered\s+list)\b/i,
  /\b(as\s+(a\s+)?yaml|in\s+yaml)\b/i,
  /\b(as\s+(a\s+)?typescript|as\s+(a\s+)?python|as\s+(a\s+)?code)\b/i,
  /\b(return\s+as|respond\s+with|give\s+me\s+a|generate\s+a|produce\s+a)\b/i,
];
const LENGTH_CONSTRAINTS_RE = [
  /\b(in\s+\d+\s+(sentences?|words?|lines?|paragraphs?|bullet\s+points?))\b/i,
  /\b(under\s+\d+\s+(words?|characters?|tokens?|lines?))\b/i,
  /\b(at\s+most\s+\d+|no\s+more\s+than\s+\d+|maximum\s+\d+|max\s+\d+)\b/i,
  /\b(keep\s+it\s+(short|brief|concise|under))\b/i,
];
const QUALITY_CRITERIA_RE = [
  /\b(production[\s-]ready|type[\s-]safe|well[\s-]tested|well[\s-]documented|with\s+error\s+handling|with\s+tests?|with\s+comments?)\b/i,
  /\b(idiomatic|best\s+practices?|clean\s+code|maintainable|readable|performant|optimized|efficient|secure)\b/i,
  /\b(no\s+(bugs?|errors?|warnings?)|handle\s+(edge\s+cases?|errors?))\b/i,
];

function countMatches(text: string, re: RegExp): number {
  if (re.global) re.lastIndex = 0;
  return (text.match(re) || []).length;
}

function wc(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/**
 * Extract raw signals for each dimension, returning an array of SignalEntry.
 * Each entry reflects exactly what the heuristic analyzer considers.
 */
function extractSignals(dimension: DimensionKey, prompt: string): SignalEntry[] {
  const words = wc(prompt);
  const signals: SignalEntry[] = [];

  switch (dimension) {
    case 'specificity': {
      const vagueCount = countMatches(prompt, VAGUE_WORDS_RE);
      const quantifierCount = countMatches(prompt, QUANTIFIERS_RE);
      const technicalCount = countMatches(prompt, TECHNICAL_TERMS_RE);
      const namedEntityCount = countMatches(prompt, NAMED_ENTITIES_RE);
      const concreteVerbCount = countMatches(prompt, CONCRETE_VERBS_RE);
      const fileRefCount = countMatches(prompt, FILE_REFS_RE);

      const vagueRatio = words > 0 ? vagueCount / words : 0;
      const vaguePenalty = -Math.min(30, vagueRatio * 200);
      const technicalRatio = words > 0 ? technicalCount / words : 0;
      const stuffingPenalty = technicalRatio > 0.3 ? -20 : 0;
      const hasActionVerb = concreteVerbCount > 0 ||
        /\b(explain|describe|write|list|tell|show|find|help|make|give|compare|summarize|analyze|design|plan|review|suggest|recommend|define|outline|clarify)\b/i.test(prompt);
      const coherencePenalty = (!hasActionVerb && words > 3) ? -20 : 0;

      signals.push({ signal: 'wordCount', value: words, contribution: 0 });
      signals.push({ signal: 'vagueWordCount', value: vagueCount, contribution: Math.round(vaguePenalty) });
      signals.push({ signal: 'vagueRatio', value: parseFloat(vagueRatio.toFixed(3)), contribution: 0 });
      signals.push({ signal: 'quantifierCount', value: quantifierCount, contribution: Math.min(15, Math.min(5, quantifierCount) * 5) });
      signals.push({ signal: 'technicalTermCount', value: technicalCount, contribution: Math.min(15, Math.min(5, technicalCount) * 4) });
      signals.push({ signal: 'namedEntityCount', value: namedEntityCount, contribution: Math.min(10, namedEntityCount * 3) });
      signals.push({ signal: 'concreteVerbCount', value: concreteVerbCount, contribution: Math.min(15, Math.min(5, concreteVerbCount) * 3) });
      signals.push({ signal: 'fileReferenceCount', value: fileRefCount, contribution: Math.min(10, fileRefCount * 5) });
      if (stuffingPenalty < 0) signals.push({ signal: 'keywordStuffingPenalty', value: technicalRatio.toFixed(3), contribution: stuffingPenalty });
      if (coherencePenalty < 0) signals.push({ signal: 'coherencePenalty', value: 'no actionable verb or question', contribution: coherencePenalty });
      break;
    }

    case 'contextEngineering': {
      const BACKGROUND_PATTERNS = [
        /\b(i'?m\s+(working\s+on|building|developing|creating)|we'?re\s+(building|working\s+on|developing)|the\s+project\s+(is|uses)|the\s+codebase\s+(is|uses)|our\s+(app|application|system|service|platform)\s+(is|uses))/i,
        /\b(given\s+that|assuming|the\s+current\s+(state|situation|setup))/i,
        /\b(background|context)\s*:/i,
        /^#{1,4}\s+(context|background|requirements?|task|goal|constraints?|setup)/im,
        /\b(tech\s+stack|stack\s+is|using\s+(react|vue|angular|next|express|django|flask|rails|typescript|python|rust|go|java|postgres|mysql|redis|supabase|prisma|drizzle))/i,
        /\b(i\s+need|we\s+need|the\s+goal\s+is|the\s+problem\s+is)/i,
        /\b(for\s+a\s+\w+\s+(app|application|website|project|system|service|api|tool))/i,
        /\b(that\s+(uses|handles|processes|manages|connects|integrates))\b/i,
      ];
      const CONSTRAINT_PATTERNS = [
        /\b(must\s+not|do\s+not|don'?t|never|avoid|constraint|requirement|limitation|restriction)\b/i,
        /\b(only\s+use|prefer|prioritize|ensure\s+that|make\s+sure)\b/i,
        /\b(compatible\s+with|support(?:s|ing)?|backward|forward)\b/i,
        /\b(limit(?:s|ed)?\s+to|per\s+(user|ip|request|minute|second|hour|day))\b/i,
        /\b(use\s+a?\s*[\w\s]{1,30}(algorithm|pattern|approach|strategy|method|technique))\b/i,
        /\b(include\s+(error\s+handling|tests?|validation|logging|comments))\b/i,
        /\b(keep\s+it\s+(simple|clean|production|minimal|readable|accessible))\b/i,
      ];
      const bgMatches = BACKGROUND_PATTERNS.filter(p => p.test(prompt)).length;
      const hasRole = ROLE_ASSIGNMENT_RE.test(prompt);
      const constraintMatches = CONSTRAINT_PATTERNS.filter(p => p.test(prompt)).length;
      const codeBlockCount = countMatches(prompt, CODE_BLOCK_RE);
      const inlineCodeCount = countMatches(prompt, INLINE_CODE_RE);
      const hasExamples = /\b(for\s+example|e\.g\.|such\s+as|sample|example)\s*(input|output|response|data)?/i.test(prompt);
      const headers = countMatches(prompt, SECTION_HEADERS_RE);

      signals.push({ signal: 'backgroundPatternMatches', value: bgMatches, contribution: Math.min(2, bgMatches) * 10 });
      signals.push({ signal: 'hasRoleAssignment', value: hasRole ? 1 : 0, contribution: hasRole ? 10 : 0 });
      signals.push({ signal: 'constraintPatternMatches', value: constraintMatches, contribution: Math.min(2, constraintMatches) * 8 });
      signals.push({ signal: 'codeBlockCount', value: codeBlockCount, contribution: codeBlockCount > 0 ? 10 : 0 });
      signals.push({ signal: 'inlineCodeCount', value: inlineCodeCount, contribution: inlineCodeCount > 0 ? 5 : 0 });
      signals.push({ signal: 'hasExamples', value: hasExamples ? 1 : 0, contribution: hasExamples ? 10 : 0 });
      signals.push({ signal: 'markdownHeaders', value: headers, contribution: headers >= 2 ? 10 : 0 });
      break;
    }

    case 'taskDecomposition': {
      const numberedItems = countMatches(prompt, NUMBERED_LIST_RE);
      const bulletItems = countMatches(prompt, BULLET_LIST_RE);
      const stepPhrases = countMatches(prompt, STEP_PATTERN_RE);
      const headers = countMatches(prompt, SECTION_HEADERS_RE);
      const conjunctionChains = countMatches(prompt, CONJUNCTION_CHAIN_RE);
      const isLongUnstructured = words > 60 && numberedItems === 0 && bulletItems === 0 && stepPhrases === 0 && headers === 0;
      const ramblingPenalty = isLongUnstructured ? -Math.min(30, (words - 60) * 0.3) : 0;
      const chainPenalty = -Math.min(15, conjunctionChains * 5);

      signals.push({ signal: 'numberedListItems', value: numberedItems, contribution: Math.min(30, numberedItems * 8) });
      signals.push({ signal: 'bulletListItems', value: bulletItems, contribution: Math.min(20, bulletItems * 5) });
      signals.push({ signal: 'stepPhrases', value: stepPhrases, contribution: Math.min(20, stepPhrases * 6) });
      signals.push({ signal: 'sectionHeaders', value: headers, contribution: Math.min(15, headers * 8) });
      signals.push({ signal: 'conjunctionChains', value: conjunctionChains, contribution: Math.round(chainPenalty) });
      if (isLongUnstructured) signals.push({ signal: 'longUnstructuredPenalty', value: words, contribution: Math.round(ramblingPenalty) });
      break;
    }

    case 'iterationQuality': {
      const REFINEMENT_PATTERNS = [
        /\b(instead\s+of\s+.{3,}?,\s*(do|use|try|make))/i,
        /\b(keep\s+.{3,}?\s+but\s+(change|modify|update|replace|remove))/i,
        /\b(change\s+.{3,}?\s+to\b)/i,
        /\b(replace\s+.{3,}?\s+with\b)/i,
      ];
      const PRIOR_OUTPUT_REFS = [
        /\b(in\s+your\s+(previous|last|earlier)\s+(response|answer|output|code|version))/i,
        /\b(the\s+(code|output|result|response)\s+(you|above|earlier))/i,
        /\b(that\s+(function|component|class|method|variable)\s+you\s+(wrote|created|generated))/i,
        /\b(from\s+(before|earlier|the\s+last\s+turn))/i,
      ];
      const TARGETED_EDIT = [
        /\b(only\s+(change|modify|update|fix)\s+the)/i,
        /\b(just\s+(the|that)\s+(part|section|line|function|block))/i,
        /\b(leave\s+(everything|the\s+rest)\s+(else\s+)?(unchanged|as\s+is|alone))/i,
        /\b(don'?t\s+(touch|change|modify)\s+(the\s+rest|anything\s+else))/i,
      ];
      const WHOLESALE_REWRITE = [
        /\b(completely\s+redo|start\s+over|rewrite\s+(everything|the\s+whole|all\s+of\s+it))/i,
        /\b(scrap\s+(that|this|it)\s+and)/i,
        /\b(from\s+scratch)/i,
      ];
      const hasRefinement = REFINEMENT_PATTERNS.some(p => p.test(prompt));
      const hasPriorRef = PRIOR_OUTPUT_REFS.some(p => p.test(prompt));
      const hasTargetedEdit = TARGETED_EDIT.some(p => p.test(prompt));
      const hasWholesaleRewrite = WHOLESALE_REWRITE.some(p => p.test(prompt));
      const hasLineRef = /\b(line\s+\d+|on\s+line\s+\d+|at\s+line\s+\d+)\b/i.test(prompt);
      const hasModularStructure = countMatches(prompt, NUMBERED_LIST_RE) >= 2 ||
        /\b(first\s*[,:].*then|phase\s+\d|step\s+\d)\b/im.test(prompt);
      const hasTestableCriteria = /\b(it\s+should\s+(pass|return|produce|output|handle)|verify\s+that|assert\s+that|must\s+(pass|return|produce|satisfy))\b/i.test(prompt);

      signals.push({ signal: 'hasRefinementPattern', value: hasRefinement ? 1 : 0, contribution: hasRefinement ? 20 : 0 });
      signals.push({ signal: 'hasPriorOutputRef', value: hasPriorRef ? 1 : 0, contribution: hasPriorRef ? 15 : 0 });
      signals.push({ signal: 'hasTargetedEdit', value: hasTargetedEdit ? 1 : 0, contribution: hasTargetedEdit ? 25 : 0 });
      signals.push({ signal: 'hasLineReference', value: hasLineRef ? 1 : 0, contribution: hasLineRef ? 15 : 0 });
      signals.push({ signal: 'hasWholesaleRewrite', value: hasWholesaleRewrite ? 1 : 0, contribution: hasWholesaleRewrite && !hasTargetedEdit ? -10 : 0 });
      signals.push({ signal: 'hasModularStructure', value: hasModularStructure ? 1 : 0, contribution: hasModularStructure ? 10 : 0 });
      signals.push({ signal: 'hasTestableCriteria', value: hasTestableCriteria ? 1 : 0, contribution: hasTestableCriteria ? 10 : 0 });
      break;
    }

    case 'tokenEfficiency': {
      const fillerCount = countMatches(prompt, FILLER_WORDS_RE);
      const politenessCount = countMatches(prompt, POLITENESS_RE);
      const redundantCount = countMatches(prompt, REDUNDANT_RE);
      const hasPreamble = PREAMBLE_RE.test(prompt);
      const codeBlocks = countMatches(prompt, CODE_BLOCK_RE);

      const fillerRatio = words > 0 ? fillerCount / words : 0;
      const fillerPenalty = -Math.min(25, fillerRatio * 250);
      const politenessPenalty = -Math.min(15, politenessCount * 5);
      const redundantPenalty = -Math.min(20, redundantCount * 7);

      signals.push({ signal: 'fillerWordCount', value: fillerCount, contribution: Math.round(fillerPenalty) });
      signals.push({ signal: 'fillerRatio', value: parseFloat(fillerRatio.toFixed(3)), contribution: 0 });
      signals.push({ signal: 'politenessCount', value: politenessCount, contribution: Math.round(politenessPenalty) });
      signals.push({ signal: 'redundantPhraseCount', value: redundantCount, contribution: Math.round(redundantPenalty) });
      signals.push({ signal: 'hasPreamble', value: hasPreamble ? 1 : 0, contribution: hasPreamble ? -5 : 0 });
      signals.push({ signal: 'codeBlockCount', value: codeBlocks, contribution: Math.min(10, codeBlocks * 5) });
      break;
    }

    case 'outputSpecification': {
      const hasFormat = FORMAT_PATTERNS_RE.some(p => p.test(prompt));
      const hasLength = LENGTH_CONSTRAINTS_RE.some(p => p.test(prompt));
      const hasStructure = /\b(with\s+(the\s+)?fields?|with\s+properties|schema|interface|type\s+definition|sections?:\s|organized\s+(into|by))\b/i.test(prompt);
      const hasExample = /\b(example\s+output|expected\s+output|should\s+look\s+like|include\s+(a\s+)?(brief\s+)?(usage\s+)?example|usage\s+example)\b/i.test(prompt);
      const hasQuality = QUALITY_CRITERIA_RE.some(p => p.test(prompt));
      const hasTone = /\b(formal|informal|casual|professional|technical|beginner[\s-]friendly|eli5|explain\s+like)\b/i.test(prompt);
      const hasCodeFence = CODE_BLOCK_RE.test(prompt);

      signals.push({ signal: 'hasFormatSpec', value: hasFormat ? 1 : 0, contribution: hasFormat ? 15 : 0 });
      signals.push({ signal: 'hasLengthConstraint', value: hasLength ? 1 : 0, contribution: hasLength ? 10 : 0 });
      signals.push({ signal: 'hasStructureDefinition', value: hasStructure ? 1 : 0, contribution: hasStructure ? 10 : 0 });
      signals.push({ signal: 'hasOutputExample', value: hasExample ? 1 : 0, contribution: hasExample ? 15 : 0 });
      signals.push({ signal: 'hasQualityCriteria', value: hasQuality ? 1 : 0, contribution: hasQuality ? 10 : 0 });
      signals.push({ signal: 'hasToneSpec', value: hasTone ? 1 : 0, contribution: hasTone ? 5 : 0 });
      signals.push({ signal: 'hasCodeFenceExample', value: hasCodeFence && hasExample ? 1 : 0, contribution: hasCodeFence && hasExample ? 5 : 0 });
      break;
    }
  }

  return signals;
}

// ---------------------------------------------------------------------------
// Heuristic fallback explanation builder
// ---------------------------------------------------------------------------

function buildHeuristicExplanation(
  dimension: DimensionKey,
  dimScore: DimensionScore,
  signals: SignalEntry[],
): { explanation: string; improvementPath: ImprovementAction[] } {
  const def = COACHING_DEFS[dimension];
  const isLow = dimScore.score < 60;
  const lesson = isLow ? def.lowLesson : def.highLesson;
  const actionItems = (isLow ? def.lowActionItems : def.highActionItems).slice(0, 3);

  // Surface top negative signals for the explanation
  const negatives = signals.filter(s => s.contribution < 0).sort((a, b) => a.contribution - b.contribution);
  const topNegative = negatives[0];
  const suffix = topNegative
    ? ` Key drag: ${topNegative.signal} = ${topNegative.value} (${topNegative.contribution > 0 ? '+' : ''}${topNegative.contribution} pts).`
    : '';

  const explanation = lesson + suffix;

  const improvementPath: ImprovementAction[] = actionItems.map((action, i) => ({
    action,
    estimatedImpact: Math.max(1, 15 - i * 4),
  }));

  return { explanation, improvementPath };
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest): Promise<NextResponse> {
  // --- Rate limit ---
  const { success: rateLimitOk } = await rateLimitDb(request, RATE_LIMIT);
  if (!rateLimitOk) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }

  // --- Auth gate (Pro) ---
  const auth = await authenticateProUser(request.headers.get('authorization'));
  if (!auth.ok) return auth.response;

  // --- Parse body ---
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }

  // --- Validate prompt ---
  const { prompt, dimension_name } = body;

  if (typeof prompt !== 'string') {
    return NextResponse.json({ error: 'prompt must be a string' }, { status: 400 });
  }
  if (prompt.trim().length === 0) {
    return NextResponse.json({ error: 'prompt must not be empty' }, { status: 400 });
  }
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return NextResponse.json(
      { error: `prompt exceeds maximum length of ${MAX_PROMPT_LENGTH} characters` },
      { status: 400 },
    );
  }

  // --- Validate dimension_name ---
  if (typeof dimension_name !== 'string') {
    return NextResponse.json({ error: 'dimension_name must be a string' }, { status: 400 });
  }
  if (!VALID_DIMENSIONS.includes(dimension_name as DimensionKey)) {
    return NextResponse.json(
      { error: `dimension_name must be one of: ${VALID_DIMENSIONS.join(', ')}` },
      { status: 400 },
    );
  }

  const dimension = dimension_name as DimensionKey;

  // --- Score the full prompt (gives us the calibrated/weighted score) ---
  const promptScore = scorePrompt(prompt);
  const dimScore = promptScore.dimensions[dimension];
  const score = dimScore.score; // weighted/calibrated

  // --- Run the specific dimension analyzer in isolation for rawScore ---
  const ANALYZERS: Record<DimensionKey, (p: string) => DimensionScore> = {
    specificity: analyzeSpecificity,
    contextEngineering: analyzeContextEngineering,
    taskDecomposition: analyzeTaskDecomposition,
    iterationQuality: analyzeIterationQuality,
    tokenEfficiency: analyzeTokenEfficiency,
    outputSpecification: analyzeOutputSpecification,
  };
  const rawDimScore = ANALYZERS[dimension](prompt);
  const rawScore = rawDimScore.score;

  // --- Collect raw signals ---
  const signals = extractSignals(dimension, prompt);

  // --- Attempt LLM-powered explanation ---
  const def = COACHING_DEFS[dimension];

  // Build a compact signal summary for the LLM
  const signalSummary = signals
    .filter(s => s.value !== 0 || s.contribution !== 0)
    .map(s => `  ${s.signal}: ${s.value} (${s.contribution >= 0 ? '+' : ''}${s.contribution} pts)`)
    .join('\n');

  const userMessage =
    `Dimension: ${dimension}\n` +
    `Score: ${score}/100 (raw heuristic: ${rawScore}/100)\n` +
    `Heuristic feedback: ${dimScore.feedback}\n\n` +
    `Signals that drove the score:\n${signalSummary}\n\n` +
    `Dimension background:\n${def.lowLesson}\n\n` +
    `Prompt to explain (first 2000 chars):\n"""\n${prompt.slice(0, 2000)}\n"""`;

  let explanation: string;
  let improvementPath: ImprovementAction[];

  try {
    const response = await chatCompletion({
      model: MODEL,
      messages: [
        { role: 'system', content: DIMENSION_EXPLAINER_SYSTEM_PROMPT },
        { role: 'user', content: userMessage },
      ],
      temperature: 0.35,
      max_tokens: 400,
    });

    const rawText = extractContent(response);
    let parsed: { explanation?: string; improvementPath?: { action: string; estimatedImpact: number }[] };

    try {
      parsed = JSON.parse(rawText);
    } catch {
      console.warn('[explain-dimension] LLM returned non-JSON, falling back to heuristic');
      const fallback = buildHeuristicExplanation(dimension, dimScore, signals);
      explanation = fallback.explanation;
      improvementPath = fallback.improvementPath;
      parsed = {}; // skip the validation below
    }

    if (
      typeof parsed.explanation === 'string' &&
      parsed.explanation.length > 0 &&
      Array.isArray(parsed.improvementPath) &&
      parsed.improvementPath.length > 0
    ) {
      explanation = parsed.explanation;
      improvementPath = parsed.improvementPath
        .filter(
          (a): a is { action: string; estimatedImpact: number } =>
            typeof a.action === 'string' && typeof a.estimatedImpact === 'number',
        )
        .slice(0, 3)
        .map(a => ({
          action: a.action,
          estimatedImpact: Math.max(1, Math.min(30, Math.round(a.estimatedImpact))),
        }));

      // Ensure sorted descending by impact
      improvementPath.sort((a, b) => b.estimatedImpact - a.estimatedImpact);

      console.log('[explain-dimension]', {
        userId: auth.userId,
        dimension,
        score,
        tokens: response?.usage,
      });
    } else if (!explanation!) {
      // LLM returned valid JSON but wrong shape — fall back
      console.warn('[explain-dimension] LLM response missing required fields, using heuristic');
      const fallback = buildHeuristicExplanation(dimension, dimScore, signals);
      explanation = fallback.explanation;
      improvementPath = fallback.improvementPath;
    }
  } catch (err: unknown) {
    console.error('[explain-dimension] LLM error, falling back to heuristic:', err);
    const fallback = buildHeuristicExplanation(dimension, dimScore, signals);
    explanation = fallback.explanation;
    improvementPath = fallback.improvementPath;
  }

  const result: ExplainDimensionResponse = {
    dimension,
    score,
    rawScore,
    signals,
    explanation: explanation!,
    improvementPath: improvementPath!,
  };

  return NextResponse.json(result, { status: 200 });
}
