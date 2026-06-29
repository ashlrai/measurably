/**
 * analyzers-with-rules.ts
 *
 * Enhanced dimension analyzers that emit both a DimensionScore (identical to
 * the existing analyzers.ts output) AND a structured RuleResult[] array for
 * use by the ExplainabilityEngine.
 *
 * These functions are pure — they do NOT replace the existing analyzer exports
 * (which remain unchanged for backward compatibility). The explainability API
 * route imports from here; all other callers continue to use analyzers.ts.
 */

import type { DimensionScore } from './types';
import type { RuleResult } from './explainability-engine';

// ---------------------------------------------------------------------------
// Re-export the public helpers used by both files
// ---------------------------------------------------------------------------

function countMatches(text: string, pattern: RegExp): number {
  // Reset lastIndex for global patterns to avoid stateful surprises
  if (pattern.global) pattern.lastIndex = 0;
  return (text.match(pattern) || []).length;
}

function clamp(value: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

// ---------------------------------------------------------------------------
// Regex constants (mirrors analyzers.ts exactly)
// ---------------------------------------------------------------------------

const VAGUE_WORDS = /\b(good|nice|thing|things|stuff|something|somehow|maybe|probably|kind\s+of|sort\s+of|etc|a\s+bit|pretty\s+much|more\s+or\s+less|whatever|some|certain|various|appropriate|suitable|relevant|proper|right|correct|interesting|great|awesome|cool|fine|okay|ok)\b/gi;
const QUANTIFIERS = /\b(\d+[\d,.]*%?|\d+(?:st|nd|rd|th)?|zero|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million)\b/gi;
const TECHNICAL_TERMS = /\b(api|sdk|css|html|json|xml|yaml|sql|http|https|rest|graphql|oauth|jwt|uuid|regex|async|await|promise|callback|middleware|endpoint|schema|migration|docker|kubernetes|webpack|vite|typescript|javascript|python|rust|golang|react|vue|angular|svelte|nextjs|express|django|flask|postgres|mysql|redis|mongodb|elasticsearch|aws|gcp|azure|ci\/cd|git|npm|yarn|pnpm)\b/gi;
const NAMED_ENTITIES = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\b/g;
const CONCRETE_VERBS = /\b(create|build|implement|generate|parse|validate|transform|convert|fetch|render|serialize|deserialize|authenticate|authorize|encrypt|decrypt|compress|decompress|deploy|migrate|refactor|optimize|cache|index|sort|filter|map|reduce|merge|split|format|sanitize|normalize|extract|inject|emit|subscribe|publish|route|redirect|proxy|stream|batch|queue|poll|retry|throttle|debounce)\b/gi;
const FILE_REFERENCES = /\b[\w-]+\.(ts|tsx|js|jsx|py|rs|go|java|rb|css|scss|html|json|yaml|yml|toml|sql|md|txt|csv|env|config|lock)\b/gi;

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

const ROLE_ASSIGNMENT = /\b(you\s+are\s+a|act\s+as\s+a|as\s+a\s+senior|as\s+an?\s+expert|your\s+role\s+is|imagine\s+you'?re)\b/i;

const CONSTRAINT_PATTERNS = [
  /\b(must\s+not|do\s+not|don'?t|never|avoid|constraint|requirement|limitation|restriction)\b/i,
  /\b(only\s+use|prefer|prioritize|ensure\s+that|make\s+sure)\b/i,
  /\b(compatible\s+with|support(?:s|ing)?|backward|forward)\b/i,
  /\b(limit(?:s|ed)?\s+to|per\s+(user|ip|request|minute|second|hour|day))\b/i,
  /\b(use\s+a?\s*[\w\s]{1,30}(algorithm|pattern|approach|strategy|method|technique))\b/i,
  /\b(include\s+(error\s+handling|tests?|validation|logging|comments))\b/i,
  /\b(keep\s+it\s+(simple|clean|production|minimal|readable|accessible))\b/i,
];

const CODE_BLOCK = /```[\s\S]*?```/g;
const INLINE_CODE = /`[^`]+`/g;

const EXAMPLE_PATTERNS = [
  /\b(for\s+example|e\.g\.|such\s+as|like\s+this|here'?s?\s+an?\s+example)/i,
  /\b(sample|example)\s*(input|output|response|data)/i,
];

const NUMBERED_LIST = /^\s*\d+[.)]\s+/gm;
const BULLET_LIST = /^\s*[-*]\s+/gm;
const STEP_PATTERN = /\b(step\s+\d|first[,:]|second[,:]|third[,:]|then[,:]|next[,:]|finally[,:]|after\s+that|lastly)\b/gi;
const SECTION_HEADERS = /^#{1,4}\s+.+/gm;
const MULTI_SENTENCE = /[.!?]\s+[A-Z]/g;
const CONJUNCTION_CHAIN = /\b(and\s+then|and\s+also|and\s+make\s+sure|also\s+need|additionally|furthermore|moreover)\b/gi;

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
const SPECIFIC_LINE_REF = /\b(line\s+\d+|on\s+line\s+\d+|at\s+line\s+\d+)\b/i;

const FILLER_WORDS = /\b(just|really|very|quite|rather|basically|actually|literally|honestly|frankly|simply|merely|utterly|totally|absolutely|definitely|certainly|obviously|clearly|naturally|of\s+course)\b/gi;
const EXCESSIVE_POLITENESS = /\b(please|thank\s+you|thanks|would\s+you\s+kindly|could\s+you\s+please|if\s+you\s+don'?t\s+mind|i'?d?\s+appreciate\s+it\s+if|would\s+you\s+be\s+so\s+kind|i\s+was\s+wondering\s+if\s+you\s+could)\b/gi;
const REDUNDANT_PHRASES = /\b(in\s+order\s+to|at\s+this\s+point\s+in\s+time|due\s+to\s+the\s+fact\s+that|for\s+the\s+purpose\s+of|in\s+the\s+event\s+that|it\s+is\s+important\s+to\s+note\s+that|as\s+a\s+matter\s+of\s+fact|the\s+thing\s+is|what\s+i\s+mean\s+is|what\s+i'?m\s+trying\s+to\s+say\s+is|i\s+want\s+you\s+to|i\s+need\s+you\s+to|can\s+you|could\s+you)\b/gi;
const PREAMBLE_PATTERNS = /^(hi|hello|hey|greetings|dear\s+ai|dear\s+assistant|i\s+have\s+a\s+question|i\s+was\s+wondering|i'?d?\s+like\s+to\s+ask)[,.:!]?\s*/i;
const REPETITIVE_PHRASES = /(.{10,}?)\1+/g;

const FORMAT_PATTERNS = [
  /\b(in\s+json|as\s+json|json\s+format|json\s+object|json\s+array|json\s+schema)\b/i,
  /\b(as\s+a\s+table|in\s+tabular|markdown\s+table|csv\s+format)\b/i,
  /\b(in\s+markdown|as\s+markdown|markdown\s+format)\b/i,
  /\b(as\s+a\s+list|bulleted\s+list|numbered\s+list)\b/i,
  /\b(as\s+(a\s+)?yaml|in\s+yaml)\b/i,
  /\b(as\s+(a\s+)?typescript|as\s+(a\s+)?python|as\s+(a\s+)?code)\b/i,
  /\b(xml\s+format|as\s+xml)\b/i,
  /\b(output\s+as\s+a?\s*(single\s+)?\.\w+\s+file)\b/i,
  /\b(return\s+as|respond\s+with|give\s+me\s+a|generate\s+a|produce\s+a)\b/i,
  /\b(\.tsx|\.ts|\.py|\.js|\.sql|\.json|\.yaml|\.csv)\s+file\b/i,
];
const LENGTH_CONSTRAINTS = [
  /\b(in\s+\d+\s+(sentences?|words?|lines?|paragraphs?|bullet\s+points?))\b/i,
  /\b(under\s+\d+\s+(words?|characters?|tokens?|lines?))\b/i,
  /\b(at\s+most\s+\d+|no\s+more\s+than\s+\d+|maximum\s+\d+|max\s+\d+)\b/i,
  /\b(keep\s+it\s+(short|brief|concise|under))\b/i,
  /\b(one[\s-]liner|single\s+sentence|tl;?dr)\b/i,
];
const STRUCTURE_DEFINITIONS = [
  /\b(with\s+(the\s+)?fields?|with\s+properties|with\s+columns?)\b/i,
  /\b(schema|interface|type\s+definition|data\s+model)\b/i,
  /\b(sections?:\s|include\s+(a\s+)?section|organized\s+(into|by))\b/i,
  /\b(header|footer|title|subtitle|heading)\b/i,
];
const EXAMPLE_OUTPUT = [
  /\b(example\s+output|expected\s+output|should\s+look\s+like|output\s+example|sample\s+output)\b/i,
  /\b(here'?s?\s+what\s+i\s+(want|expect|need))/i,
  /\b(the\s+result\s+should\s+(be|look))/i,
  /\b(include\s+(a\s+)?(brief\s+)?(usage\s+)?example)/i,
  /\b(usage\s+example|example\s+usage|code\s+example)/i,
];
const QUALITY_CRITERIA = [
  /\b(production[\s-]ready|type[\s-]safe|well[\s-]tested|well[\s-]documented|with\s+error\s+handling|with\s+tests?|with\s+comments?|with\s+docs?|with\s+documentation)\b/i,
  /\b(idiomatic|best\s+practices?|clean\s+code|maintainable|readable|performant|optimized|efficient|secure|accessible)\b/i,
  /\b(no\s+(bugs?|errors?|warnings?)|handle\s+(edge\s+cases?|errors?))\b/i,
  /\b(proper\s+(types?|typing|typescript)|with\s+proper|correctly?\s+typed)\b/i,
  /\b(valid\s+\w+|compliant|compatible|backward[\s-]compatible)\b/i,
];
const TONE_STYLE = [
  /\b(formal|informal|casual|professional|technical|beginner[\s-]friendly|eli5|explain\s+like)\b/i,
  /\b(tone|voice|style|audience|written\s+for)\b/i,
];

// ---------------------------------------------------------------------------
// Return type: both the DimensionScore and the rule results
// ---------------------------------------------------------------------------

export interface DimensionAnalysisWithRules {
  score: DimensionScore;
  rules: RuleResult[];
}

// ---------------------------------------------------------------------------
// Helper to extract evidence snippets
// ---------------------------------------------------------------------------

function extractEvidence(text: string, pattern: RegExp, maxCount = 3): string[] {
  const matches = text.match(pattern) || [];
  return [...new Set(matches.map(m => m.trim()))].slice(0, maxCount);
}

// ---------------------------------------------------------------------------
// 1. Specificity with rules
// ---------------------------------------------------------------------------

export function analyzeSpecificityWithRules(prompt: string): DimensionAnalysisWithRules {
  const words = wordCount(prompt);
  if (words === 0) {
    return {
      score: { name: 'Specificity', score: 0, feedback: 'Empty prompt.', tips: ['Write a prompt to get started.'] },
      rules: [],
    };
  }

  const vagueCount = countMatches(prompt, VAGUE_WORDS);
  const quantifierCount = countMatches(prompt, QUANTIFIERS);
  const technicalCount = countMatches(prompt, TECHNICAL_TERMS);
  const namedEntityCount = countMatches(prompt, NAMED_ENTITIES);
  const concreteVerbCount = countMatches(prompt, CONCRETE_VERBS);
  const fileRefCount = countMatches(prompt, FILE_REFERENCES);

  let baseScore: number;
  if (words <= 3) baseScore = 10;
  else if (words <= 6) baseScore = 18;
  else if (words <= 10) baseScore = 25;
  else baseScore = 35;

  const vagueRatio = vagueCount / words;
  const vaguePenalty = Math.min(30, vagueRatio * 200);
  const cappedQuantifiers = Math.min(5, quantifierCount);
  const cappedTechnical = Math.min(5, technicalCount);
  const cappedVerbs = Math.min(5, concreteVerbCount);
  const technicalRatio = technicalCount / words;
  const stuffingPenalty = (technicalRatio > 0.3) ? 20 : 0;
  const hasImperative = (prompt.match(CONCRETE_VERBS) || []).length > 0;
  const hasQuestion = /\?/.test(prompt);
  const hasActionVerb = /\b(explain|describe|write|list|tell|show|find|help|make|give|compare|summarize|analyze|design|plan|review|suggest|recommend|define|outline|clarify)\b/i.test(prompt);
  const hasAnyAction = hasImperative || hasQuestion || hasActionVerb;
  const coherencePenalty = (!hasAnyAction && words > 3) ? 20 : 0;
  const quantifierBonus = Math.min(15, cappedQuantifiers * 5);
  const technicalBonus = Math.min(15, cappedTechnical * 4);
  const entityBonus = Math.min(10, namedEntityCount * 3);
  const verbBonus = Math.min(15, cappedVerbs * 3);
  const fileBonus = Math.min(10, fileRefCount * 5);

  let raw = baseScore + quantifierBonus + technicalBonus + entityBonus + verbBonus + fileBonus - vaguePenalty - stuffingPenalty - coherencePenalty;
  if (words < 10) raw = Math.min(50, raw);
  const score = clamp(raw);

  // Build rule results
  const rules: RuleResult[] = [
    {
      ruleId: 'vague_word_penalty',
      name: 'Vague Word Penalty',
      fired: vagueCount > 0,
      delta: -Math.round(vaguePenalty),
      confidence: Math.min(1, vagueRatio * 4),
      evidence: extractEvidence(prompt, VAGUE_WORDS),
      diagnostic: `vagueRatio=${vagueRatio.toFixed(2)}, found ${vagueCount} vague word(s)`,
    },
    {
      ruleId: 'quantifier_bonus',
      name: 'Quantifier Bonus',
      fired: quantifierCount > 0,
      delta: quantifierBonus,
      confidence: quantifierCount > 0 ? Math.min(1, quantifierCount / 3) : 0,
      evidence: extractEvidence(prompt, QUANTIFIERS),
      diagnostic: `found ${quantifierCount} quantifier(s)`,
    },
    {
      ruleId: 'technical_term_bonus',
      name: 'Technical Term Bonus',
      fired: technicalCount > 0,
      delta: technicalBonus,
      confidence: technicalCount > 0 ? Math.min(1, technicalCount / 5) : 0,
      evidence: extractEvidence(prompt, TECHNICAL_TERMS),
      diagnostic: `found ${technicalCount} technical term(s)`,
    },
    {
      ruleId: 'named_entity_bonus',
      name: 'Named Entity Bonus',
      fired: namedEntityCount > 0,
      delta: entityBonus,
      confidence: namedEntityCount > 0 ? Math.min(1, namedEntityCount / 4) : 0,
      evidence: extractEvidence(prompt, NAMED_ENTITIES),
      diagnostic: `found ${namedEntityCount} named entity/entities`,
    },
    {
      ruleId: 'concrete_verb_bonus',
      name: 'Concrete Verb Bonus',
      fired: concreteVerbCount > 0,
      delta: verbBonus,
      confidence: concreteVerbCount > 0 ? Math.min(1, concreteVerbCount / 3) : 0,
      evidence: extractEvidence(prompt, CONCRETE_VERBS),
      diagnostic: `found ${concreteVerbCount} concrete verb(s)`,
    },
    {
      ruleId: 'file_reference_bonus',
      name: 'File Reference Bonus',
      fired: fileRefCount > 0,
      delta: fileBonus,
      confidence: fileRefCount > 0 ? Math.min(1, fileRefCount / 2) : 0,
      evidence: extractEvidence(prompt, FILE_REFERENCES),
      diagnostic: `found ${fileRefCount} file reference(s)`,
    },
    {
      ruleId: 'stuffing_penalty',
      name: 'Keyword Stuffing Penalty',
      fired: stuffingPenalty > 0,
      delta: -stuffingPenalty,
      confidence: stuffingPenalty > 0 ? Math.min(1, technicalRatio * 2) : 0,
      evidence: [],
      diagnostic: `technicalRatio=${technicalRatio.toFixed(2)}`,
    },
    {
      ruleId: 'coherence_penalty',
      name: 'Coherence Penalty (no action verb)',
      fired: coherencePenalty > 0,
      delta: -coherencePenalty,
      confidence: coherencePenalty > 0 ? 0.9 : 0,
      evidence: [],
      diagnostic: 'No imperative verb, question, or action phrase detected',
    },
  ];

  const tips: string[] = [];
  if (vagueCount > 2) tips.push(`Replace vague words like "${(prompt.match(VAGUE_WORDS) || [])[0]}" with precise terms.`);
  if (quantifierCount === 0) tips.push('Add specific numbers or quantities (e.g., "3 endpoints", "under 200ms").');
  if (technicalCount === 0 && words > 10) tips.push('Include relevant technical terms to narrow the scope.');
  if (fileRefCount === 0 && words > 15) tips.push('Reference specific files or paths when applicable.');
  if (concreteVerbCount === 0) tips.push('Use precise action verbs like "implement", "parse", "validate" instead of generic ones.');

  const feedbackParts: string[] = [];
  if (vagueCount > 2) feedbackParts.push('Contains several vague terms.');
  if (score >= 70) feedbackParts.push('Prompt is specific and well-defined.');
  else if (score >= 45) feedbackParts.push('Moderately specific — could use more concrete details.');
  else feedbackParts.push('Prompt is vague and lacks concrete details.');

  return {
    score: { name: 'Specificity', score, feedback: feedbackParts.join(' '), tips },
    rules,
  };
}

// ---------------------------------------------------------------------------
// 2. Context Engineering with rules
// ---------------------------------------------------------------------------

export function analyzeContextEngineeringWithRules(prompt: string): DimensionAnalysisWithRules {
  const words = wordCount(prompt);
  if (words === 0) {
    return {
      score: { name: 'Context Engineering', score: 0, feedback: 'Empty prompt.', tips: ['Provide context about your project and goals.'] },
      rules: [],
    };
  }

  let signals = 0;
  const maxSignals = 8;

  const bgMatches = BACKGROUND_PATTERNS.filter(p => p.test(prompt)).length;
  signals += Math.min(2, bgMatches);
  const hasRole = ROLE_ASSIGNMENT.test(prompt);
  if (hasRole) signals += 1;
  const constraintMatches = CONSTRAINT_PATTERNS.filter(p => p.test(prompt)).length;
  signals += Math.min(2, constraintMatches);
  const codeBlockCount = countMatches(prompt, CODE_BLOCK);
  const inlineCodeCount = countMatches(prompt, INLINE_CODE);
  if (codeBlockCount > 0) signals += 1;
  if (inlineCodeCount > 0) signals += 0.5;
  const exampleMatches = EXAMPLE_PATTERNS.filter(p => p.test(prompt)).length;
  if (exampleMatches > 0) signals += 1;
  const contextHeaders = countMatches(prompt, /^#{1,4}\s+.+/gm);
  if (contextHeaders >= 2) signals += 1;
  if (words > 50 && signals >= 2) signals += 0.5;
  if (words > 100 && signals >= 3) signals += 0.5;

  const ratio = Math.min(1, signals / maxSignals);

  let scoreVal: number;
  if (words < 5 && signals === 0) scoreVal = 20;
  else if (words < 15 && signals === 0) scoreVal = 35;
  else if (words > 30 && signals === 0) scoreVal = 15;
  else scoreVal = clamp(ratio * 90 + (words > 20 ? 10 : 0));

  const backgroundDelta = Math.round(Math.min(2, bgMatches) * (90 / maxSignals));
  const roleDelta = Math.round(1 * (90 / maxSignals));
  const constraintDelta = Math.round(Math.min(2, constraintMatches) * (90 / maxSignals));
  const codeDelta = Math.round((codeBlockCount > 0 ? 1 : 0.5) * (90 / maxSignals));
  const exampleDelta = Math.round(1 * (90 / maxSignals));

  const rules: RuleResult[] = [
    {
      ruleId: 'background_signal',
      name: 'Background Context',
      fired: bgMatches > 0,
      delta: backgroundDelta,
      confidence: bgMatches > 0 ? Math.min(1, bgMatches / 3) : 0,
      evidence: [],
      diagnostic: `${bgMatches} background pattern(s) matched`,
    },
    {
      ruleId: 'role_assignment',
      name: 'Role Assignment',
      fired: hasRole,
      delta: roleDelta,
      confidence: hasRole ? 1.0 : 0,
      evidence: hasRole ? (prompt.match(ROLE_ASSIGNMENT) || []).slice(0, 1) : [],
      diagnostic: hasRole ? 'Role assignment pattern found' : 'No role assignment detected',
    },
    {
      ruleId: 'constraint_signal',
      name: 'Constraints',
      fired: constraintMatches > 0,
      delta: constraintDelta,
      confidence: constraintMatches > 0 ? Math.min(1, constraintMatches / 3) : 0,
      evidence: [],
      diagnostic: `${constraintMatches} constraint pattern(s) matched`,
    },
    {
      ruleId: 'code_context_signal',
      name: 'Code Context (blocks/inline)',
      fired: codeBlockCount > 0 || inlineCodeCount > 0,
      delta: codeDelta,
      confidence: (codeBlockCount > 0 || inlineCodeCount > 0) ? 1.0 : 0,
      evidence: [],
      diagnostic: `${codeBlockCount} code block(s), ${inlineCodeCount} inline code span(s)`,
    },
    {
      ruleId: 'example_signal',
      name: 'Examples Provided',
      fired: exampleMatches > 0,
      delta: exampleDelta,
      confidence: exampleMatches > 0 ? 1.0 : 0,
      evidence: [],
      diagnostic: `${exampleMatches} example pattern(s) matched`,
    },
    {
      ruleId: 'structured_headers',
      name: 'Structured Headers',
      fired: contextHeaders >= 2,
      delta: Math.round(90 / maxSignals),
      confidence: contextHeaders >= 2 ? 1.0 : 0,
      evidence: [],
      diagnostic: `${contextHeaders} markdown header(s) found`,
    },
  ];

  const tips: string[] = [];
  if (bgMatches === 0 && words > 15) tips.push("Add background context: \"I'm working on a Next.js app that...\"");
  if (!hasRole && words > 10) tips.push('Assign a role: "You are a senior backend engineer".');
  if (constraintMatches === 0 && words > 15) tips.push('State constraints explicitly.');
  if (codeBlockCount === 0 && inlineCodeCount === 0 && words > 20) tips.push('Include relevant code snippets.');
  if (exampleMatches === 0 && words > 20) tips.push('Provide an example of expected input/output.');

  const feedbackParts: string[] = [];
  if (scoreVal >= 70) feedbackParts.push('Rich context provided.');
  else if (scoreVal >= 40) feedbackParts.push('Some context present but could be more thorough.');
  else feedbackParts.push('Lacks meaningful context — the model has to guess too much.');

  return {
    score: { name: 'Context Engineering', score: scoreVal, feedback: feedbackParts.join(' '), tips },
    rules,
  };
}

// ---------------------------------------------------------------------------
// 3. Task Decomposition with rules
// ---------------------------------------------------------------------------

export function analyzeTaskDecompositionWithRules(prompt: string): DimensionAnalysisWithRules {
  const words = wordCount(prompt);
  if (words === 0) {
    return {
      score: { name: 'Task Decomposition', score: 0, feedback: 'Empty prompt.', tips: ['Break your request into clear steps.'] },
      rules: [],
    };
  }

  if (words < 15) {
    const hasImperativeOrQ = /\b(create|build|implement|write|explain|describe|list|show|find|make|compare|analyze|design|generate|parse|validate|fix|refactor|optimize|deploy)\b/i.test(prompt) || /\?/.test(prompt);
    const shortScore = hasImperativeOrQ ? 50 : 30;
    return {
      score: {
        name: 'Task Decomposition',
        score: shortScore,
        feedback: hasImperativeOrQ
          ? 'Short prompt with a clear task — decomposition is less critical.'
          : 'Short prompt without a clear directive.',
        tips: ['For more complex tasks, break the request into numbered steps.'],
      },
      rules: [
        {
          ruleId: 'short_prompt_base',
          name: 'Short Prompt Base Score',
          fired: true,
          delta: shortScore,
          confidence: 1.0,
          evidence: [],
          diagnostic: `words=${words} (< 15 threshold)`,
        },
      ],
    };
  }

  const numberedItems = countMatches(prompt, NUMBERED_LIST);
  const bulletItems = countMatches(prompt, BULLET_LIST);
  const stepPhrases = countMatches(prompt, STEP_PATTERN);
  const headers = countMatches(prompt, SECTION_HEADERS);
  const sentences = countMatches(prompt, MULTI_SENTENCE) + 1;
  const conjunctionChains = countMatches(prompt, CONJUNCTION_CHAIN);

  const numberedBonus = Math.min(30, numberedItems * 8);
  const bulletBonus = Math.min(20, bulletItems * 5);
  const stepBonus = Math.min(20, stepPhrases * 6);
  const headerBonus = Math.min(15, headers * 8);
  const sentenceBonus = Math.min(15, Math.max(0, (sentences - 1) * 5));
  const structureScore = numberedBonus + bulletBonus + stepBonus + headerBonus;

  const isLongUnstructured = words > 60 && numberedItems === 0 && bulletItems === 0 && stepPhrases === 0 && headers === 0;
  const ramblingPenalty = isLongUnstructured ? Math.min(30, (words - 60) * 0.3) : 0;
  const chainPenalty = Math.min(15, conjunctionChains * 5);
  const multiTaskPenalty = (sentences > 4 && structureScore < 10) ? 10 : 0;

  const raw = 30 + structureScore + sentenceBonus - ramblingPenalty - chainPenalty - multiTaskPenalty;
  const score = clamp(raw);

  const rules: RuleResult[] = [
    {
      ruleId: 'numbered_list_bonus',
      name: 'Numbered List',
      fired: numberedItems > 0,
      delta: numberedBonus,
      confidence: numberedItems > 0 ? Math.min(1, numberedItems / 3) : 0,
      evidence: [],
      diagnostic: `found ${numberedItems} numbered item(s)`,
    },
    {
      ruleId: 'bullet_list_bonus',
      name: 'Bullet List',
      fired: bulletItems > 0,
      delta: bulletBonus,
      confidence: bulletItems > 0 ? Math.min(1, bulletItems / 3) : 0,
      evidence: [],
      diagnostic: `found ${bulletItems} bullet item(s)`,
    },
    {
      ruleId: 'step_phrase_bonus',
      name: 'Step Sequencing Phrases',
      fired: stepPhrases > 0,
      delta: stepBonus,
      confidence: stepPhrases > 0 ? Math.min(1, stepPhrases / 2) : 0,
      evidence: extractEvidence(prompt, STEP_PATTERN),
      diagnostic: `found ${stepPhrases} step phrase(s)`,
    },
    {
      ruleId: 'section_header_bonus',
      name: 'Section Headers',
      fired: headers > 0,
      delta: headerBonus,
      confidence: headers > 0 ? Math.min(1, headers / 3) : 0,
      evidence: [],
      diagnostic: `found ${headers} header(s)`,
    },
    {
      ruleId: 'rambling_penalty',
      name: 'Rambling Long Prompt Penalty',
      fired: isLongUnstructured,
      delta: -Math.round(ramblingPenalty),
      confidence: isLongUnstructured ? Math.min(1, (words - 60) / 100) : 0,
      evidence: [],
      diagnostic: isLongUnstructured ? `words=${words}, no structure detected` : undefined,
    },
    {
      ruleId: 'conjunction_chain_penalty',
      name: 'Conjunction Chain Penalty',
      fired: conjunctionChains > 0,
      delta: -chainPenalty,
      confidence: conjunctionChains > 0 ? Math.min(1, conjunctionChains / 3) : 0,
      evidence: extractEvidence(prompt, CONJUNCTION_CHAIN),
      diagnostic: `found ${conjunctionChains} conjunction chain(s)`,
    },
    {
      ruleId: 'sentence_bonus',
      name: 'Multiple Sentences Bonus',
      fired: sentences > 1,
      delta: sentenceBonus,
      confidence: sentences > 1 ? Math.min(1, (sentences - 1) / 4) : 0,
      evidence: [],
      diagnostic: `${sentences} sentence(s) detected`,
    },
  ];

  const tips: string[] = [];
  if (numberedItems === 0 && words > 30) tips.push('Use a numbered list to break your request into sequential steps.');
  if (bulletItems === 0 && numberedItems === 0 && words > 30) tips.push('Add bullet points to separate distinct requirements.');
  if (conjunctionChains > 2) tips.push('Replace "and also..." chains with separate bullet points.');
  if (isLongUnstructured) tips.push('This is a long prompt with no visible structure — add headings or numbered steps.');

  const feedbackParts: string[] = [];
  if (score >= 70) feedbackParts.push('Well-structured with clear task breakdown.');
  else if (score >= 40) feedbackParts.push('Some structure present but could be more organized.');
  else feedbackParts.push('Request is unstructured — multiple tasks may be tangled together.');

  return {
    score: { name: 'Task Decomposition', score, feedback: feedbackParts.join(' '), tips },
    rules,
  };
}

// ---------------------------------------------------------------------------
// 4. Iteration Quality with rules
// ---------------------------------------------------------------------------

export function analyzeIterationQualityWithRules(prompt: string): DimensionAnalysisWithRules {
  const words = wordCount(prompt);
  if (words === 0) {
    return {
      score: { name: 'Iteration Quality', score: 0, feedback: 'Empty prompt.', tips: ['Write a prompt to get started.'] },
      rules: [],
    };
  }

  const hasRefinement = REFINEMENT_PATTERNS.some(p => p.test(prompt));
  const hasPriorRef = PRIOR_OUTPUT_REFS.some(p => p.test(prompt));
  const hasTargetedEdit = TARGETED_EDIT.some(p => p.test(prompt));
  const hasWholesaleRewrite = WHOLESALE_REWRITE.some(p => p.test(prompt));
  const hasLineRef = SPECIFIC_LINE_REF.test(prompt);

  const isRefinementPrompt = hasRefinement || hasPriorRef || hasTargetedEdit || hasWholesaleRewrite;

  if (!isRefinementPrompt) {
    let readinessScore = 35;
    const hasModularStructure = /\b(first\s*[,:].*then|phase\s+\d|step\s+\d|\d+[.)]\s+)/im.test(prompt) ||
      countMatches(prompt, /^\s*\d+[.)]\s+/gm) >= 2;
    if (hasModularStructure) readinessScore += 10;
    const hasIterationHooks = /\b(i'?ll\s+iterate|start\s+with|initial\s+version|draft|v1|first\s+pass|let\s+me\s+know\s+what\s+to\s+improve|we\s+can\s+refine|we'?ll\s+adjust)\b/i.test(prompt);
    if (hasIterationHooks) readinessScore += 10;
    const hasTestableCriteria = /\b(it\s+should\s+(pass|return|produce|output|handle)|verify\s+that|check\s+(if|that|whether)|assert\s+that|expect\s+it\s+to|must\s+(pass|return|produce|satisfy)|should\s+(fail|succeed|throw|log))\b/i.test(prompt);
    if (hasTestableCriteria) readinessScore += 10;
    const subTaskCount = countMatches(prompt, /^\s*[-*]\s+/gm) + countMatches(prompt, /^\s*\d+[.)]\s+/gm);
    if (subTaskCount >= 3) readinessScore += 8;
    const hasChangeFriendly = /\b(easy\s+to\s+modify|keep\s+it\s+modular|structure\s+for\s+updates|extensible|pluggable|configurable|swappable|loosely\s+coupled|easy\s+to\s+change|easy\s+to\s+extend)\b/i.test(prompt);
    if (hasChangeFriendly) readinessScore += 7;
    const score = clamp(readinessScore, 0, 70);

    const rules: RuleResult[] = [
      {
        ruleId: 'initial_base',
        name: 'Initial Prompt Base',
        fired: true,
        delta: 35,
        confidence: 1.0,
        evidence: [],
        diagnostic: 'Non-refinement prompt — scored for iteration-readiness',
      },
      {
        ruleId: 'modular_structure',
        name: 'Modular Structure',
        fired: hasModularStructure,
        delta: hasModularStructure ? 10 : 0,
        confidence: hasModularStructure ? 0.9 : 0,
        evidence: [],
        diagnostic: hasModularStructure ? 'Modular/phased structure detected' : undefined,
      },
      {
        ruleId: 'iteration_hooks',
        name: 'Iteration Hooks',
        fired: hasIterationHooks,
        delta: hasIterationHooks ? 10 : 0,
        confidence: hasIterationHooks ? 0.8 : 0,
        evidence: [],
        diagnostic: hasIterationHooks ? 'Iteration-signalling language found' : undefined,
      },
      {
        ruleId: 'testable_criteria',
        name: 'Testable Criteria',
        fired: hasTestableCriteria,
        delta: hasTestableCriteria ? 10 : 0,
        confidence: hasTestableCriteria ? 0.9 : 0,
        evidence: [],
        diagnostic: hasTestableCriteria ? 'Testable outcome criteria detected' : undefined,
      },
      {
        ruleId: 'change_friendly',
        name: 'Change-Friendly Language',
        fired: hasChangeFriendly,
        delta: hasChangeFriendly ? 7 : 0,
        confidence: hasChangeFriendly ? 0.8 : 0,
        evidence: [],
        diagnostic: hasChangeFriendly ? 'Extensibility/modularity language found' : undefined,
      },
    ];

    const tips: string[] = [];
    if (!hasModularStructure) tips.push('Use numbered steps or phases so you can iterate on individual parts.');
    if (!hasIterationHooks) tips.push('Add language like "start with a draft" or "v1" to signal iteration intent.');
    if (!hasTestableCriteria) tips.push('Include testable criteria ("it should pass X") to make refinement easier.');
    if (!hasChangeFriendly) tips.push('Ask for modular output so future changes are easier.');

    let feedback: string;
    if (score >= 55) feedback = 'Well-structured for productive iteration.';
    else if (score >= 42) feedback = 'Good foundation — adding testable criteria would improve this.';
    else feedback = 'Consider structuring your prompt for easy follow-up iteration.';

    return { score: { name: 'Iteration Quality', score, feedback, tips }, rules };
  }

  // Refinement prompt path
  const refinementDelta = hasRefinement ? 20 : 0;
  const priorRefDelta = hasPriorRef ? 15 : 0;
  const targetedEditDelta = hasTargetedEdit ? 25 : 0;
  const lineRefDelta = hasLineRef ? 15 : 0;
  const wholesaleRewritePenalty = (hasWholesaleRewrite && !hasTargetedEdit) ? 10 : 0;

  const raw = 35 + refinementDelta + priorRefDelta + targetedEditDelta + lineRefDelta - wholesaleRewritePenalty;
  const score = clamp(raw);

  const rules: RuleResult[] = [
    {
      ruleId: 'refinement_pattern',
      name: 'Refinement Pattern ("instead of X, do Y")',
      fired: hasRefinement,
      delta: refinementDelta,
      confidence: hasRefinement ? 0.9 : 0,
      evidence: [],
      diagnostic: hasRefinement ? 'Refinement pattern detected' : undefined,
    },
    {
      ruleId: 'prior_output_ref',
      name: 'Prior Output Reference',
      fired: hasPriorRef,
      delta: priorRefDelta,
      confidence: hasPriorRef ? 0.95 : 0,
      evidence: [],
      diagnostic: hasPriorRef ? 'Reference to prior output detected' : undefined,
    },
    {
      ruleId: 'targeted_edit_bonus',
      name: 'Targeted Edit Specification',
      fired: hasTargetedEdit,
      delta: targetedEditDelta,
      confidence: hasTargetedEdit ? 0.95 : 0,
      evidence: [],
      diagnostic: hasTargetedEdit ? 'Surgical edit specification detected' : undefined,
    },
    {
      ruleId: 'line_reference_bonus',
      name: 'Specific Line Reference',
      fired: hasLineRef,
      delta: lineRefDelta,
      confidence: hasLineRef ? 1.0 : 0,
      evidence: hasLineRef ? (prompt.match(SPECIFIC_LINE_REF) || []).slice(0, 2) : [],
      diagnostic: hasLineRef ? 'Line number reference found' : undefined,
    },
    {
      ruleId: 'wholesale_rewrite_penalty',
      name: 'Wholesale Rewrite Penalty',
      fired: hasWholesaleRewrite && !hasTargetedEdit,
      delta: -(wholesaleRewritePenalty),
      confidence: hasWholesaleRewrite && !hasTargetedEdit ? 0.9 : 0,
      evidence: extractEvidence(prompt, WHOLESALE_REWRITE[0]),
      diagnostic: hasWholesaleRewrite ? 'Full-rewrite language detected without targeted edit' : undefined,
    },
  ];

  const tips: string[] = [];
  if (!hasTargetedEdit) tips.push('Be surgical: specify exactly which part to change.');
  if (!hasPriorRef) tips.push("Reference the specific output you're refining.");
  if (hasWholesaleRewrite) tips.push("Instead of a full rewrite, pinpoint what's wrong.");
  if (!hasLineRef && hasPriorRef) tips.push('Reference specific line numbers for precision.');

  const feedbackParts: string[] = [];
  if (score >= 70) feedbackParts.push('Targeted, surgical refinement.');
  else if (score >= 45) feedbackParts.push('Decent iteration but could be more specific.');
  else feedbackParts.push('Refinement is too broad — try pinpointing exactly what needs to change.');

  return { score: { name: 'Iteration Quality', score, feedback: feedbackParts.join(' '), tips }, rules };
}

// ---------------------------------------------------------------------------
// 5. Token Efficiency with rules
// ---------------------------------------------------------------------------

export function analyzeTokenEfficiencyWithRules(prompt: string): DimensionAnalysisWithRules {
  const words = wordCount(prompt);
  if (words === 0) {
    return {
      score: { name: 'Token Efficiency', score: 0, feedback: 'Empty prompt.', tips: ['Write a prompt to get started.'] },
      rules: [],
    };
  }

  if (words < 5) {
    const hasActionContent = /\b(create|build|implement|write|explain|describe|list|show|find|make|compare|analyze|design|generate|parse|validate|fix|refactor|optimize|deploy)\b/i.test(prompt) || /\?/.test(prompt);
    const shortEffScore = hasActionContent ? 75 : 20;
    return {
      score: {
        name: 'Token Efficiency',
        score: shortEffScore,
        feedback: hasActionContent ? 'Concise and purposeful.' : "Very short but lacks actionable content.",
        tips: hasActionContent
          ? ['Good brevity. Consider if more detail would improve response quality.']
          : ['Add a clear directive or question.'],
      },
      rules: [
        {
          ruleId: 'very_short_prompt',
          name: 'Very Short Prompt',
          fired: true,
          delta: shortEffScore,
          confidence: 1.0,
          evidence: [],
          diagnostic: `words=${words} (< 5 threshold)`,
        },
      ],
    };
  }

  const fillerCount = countMatches(prompt, FILLER_WORDS);
  const politenessCount = countMatches(prompt, EXCESSIVE_POLITENESS);
  const redundantCount = countMatches(prompt, REDUNDANT_PHRASES);
  const hasPreamble = PREAMBLE_PATTERNS.test(prompt);
  const repetitions = countMatches(prompt, REPETITIVE_PHRASES);
  const codeBlocks = countMatches(prompt, /```[\s\S]*?```/g);

  const fillerRatio = fillerCount / words;
  const fillerPenalty = Math.min(25, fillerRatio * 250);
  const politenessPenalty = Math.min(15, politenessCount * 5);
  const redundantPenalty = Math.min(20, redundantCount * 7);
  const preamblePenalty = hasPreamble ? 5 : 0;
  const repetitionPenalty = Math.min(10, repetitions * 5);
  const codeBonus = Math.min(10, codeBlocks * 5);

  const totalPenalty = fillerPenalty + politenessPenalty + redundantPenalty + preamblePenalty + repetitionPenalty;
  const raw = 75 + codeBonus - totalPenalty;
  const score = clamp(raw);

  const rules: RuleResult[] = [
    {
      ruleId: 'filler_penalty',
      name: 'Filler Word Penalty',
      fired: fillerCount > 0,
      delta: -Math.round(fillerPenalty),
      confidence: fillerCount > 0 ? Math.min(1, fillerRatio * 5) : 0,
      evidence: extractEvidence(prompt, FILLER_WORDS),
      diagnostic: `fillerRatio=${fillerRatio.toFixed(2)}, found ${fillerCount} filler word(s)`,
    },
    {
      ruleId: 'politeness_penalty',
      name: 'Excessive Politeness Penalty',
      fired: politenessCount > 0,
      delta: -Math.round(politenessPenalty),
      confidence: politenessCount > 0 ? Math.min(1, politenessCount / 3) : 0,
      evidence: extractEvidence(prompt, EXCESSIVE_POLITENESS),
      diagnostic: `found ${politenessCount} politeness phrase(s)`,
    },
    {
      ruleId: 'redundant_phrase_penalty',
      name: 'Redundant Phrase Penalty',
      fired: redundantCount > 0,
      delta: -Math.round(redundantPenalty),
      confidence: redundantCount > 0 ? Math.min(1, redundantCount / 3) : 0,
      evidence: extractEvidence(prompt, REDUNDANT_PHRASES),
      diagnostic: `found ${redundantCount} redundant phrase(s)`,
    },
    {
      ruleId: 'preamble_penalty',
      name: 'Greeting/Preamble Penalty',
      fired: hasPreamble,
      delta: -preamblePenalty,
      confidence: hasPreamble ? 1.0 : 0,
      evidence: hasPreamble ? [prompt.slice(0, 40)] : [],
      diagnostic: hasPreamble ? 'Opening greeting detected' : undefined,
    },
    {
      ruleId: 'repetition_penalty',
      name: 'Repetition Penalty',
      fired: repetitions > 0,
      delta: -Math.round(repetitionPenalty),
      confidence: repetitions > 0 ? Math.min(1, repetitions / 2) : 0,
      evidence: [],
      diagnostic: `found ${repetitions} repetitive phrase(s)`,
    },
    {
      ruleId: 'code_block_bonus',
      name: 'Code Block Bonus',
      fired: codeBlocks > 0,
      delta: codeBonus,
      confidence: codeBlocks > 0 ? 1.0 : 0,
      evidence: [],
      diagnostic: `${codeBlocks} code block(s) found — high information density`,
    },
  ];

  const tips: string[] = [];
  if (fillerCount > 2) tips.push(`Remove filler words like "${(prompt.match(FILLER_WORDS) || [])[0]}" — they add tokens without meaning.`);
  if (politenessCount > 1) tips.push("Reduce pleasantries — the model doesn't need them.");
  if (redundantCount > 0) tips.push('Simplify wordy phrases: "in order to" → "to".');
  if (hasPreamble) tips.push('Skip the greeting and jump straight to the request.');
  if (repetitions > 0) tips.push('Remove repeated phrases — state each requirement once.');

  const feedbackParts: string[] = [];
  if (score >= 70) feedbackParts.push('Prompt is concise and information-dense.');
  else if (score >= 45) feedbackParts.push('Some wasted tokens on filler and fluff.');
  else feedbackParts.push('Prompt is bloated with filler words and unnecessary phrases.');

  return { score: { name: 'Token Efficiency', score, feedback: feedbackParts.join(' '), tips }, rules };
}

// ---------------------------------------------------------------------------
// 6. Output Specification with rules
// ---------------------------------------------------------------------------

export function analyzeOutputSpecificationWithRules(prompt: string): DimensionAnalysisWithRules {
  const words = wordCount(prompt);
  if (words === 0) {
    return {
      score: { name: 'Output Specification', score: 0, feedback: 'Empty prompt.', tips: ['Specify the desired output format.'] },
      rules: [],
    };
  }

  let signals = 0;
  const maxSignals = 7;

  const hasFormat = FORMAT_PATTERNS.some(p => p.test(prompt));
  const hasLength = LENGTH_CONSTRAINTS.some(p => p.test(prompt));
  const hasStructure = STRUCTURE_DEFINITIONS.some(p => p.test(prompt));
  const hasExample = EXAMPLE_OUTPUT.some(p => p.test(prompt));
  const hasQuality = QUALITY_CRITERIA.some(p => p.test(prompt));
  const hasTone = TONE_STYLE.some(p => p.test(prompt));
  const hasCodeFence = /```[\s\S]*?```/.test(prompt);

  if (hasFormat) signals += 1.5;
  if (hasLength) signals += 1;
  if (hasStructure) signals += 1;
  if (hasExample) signals += 1.5;
  if (hasQuality) signals += 1;
  if (hasTone) signals += 0.5;
  if (hasCodeFence && hasExample) signals += 0.5;

  const ratio = Math.min(1, signals / maxSignals);

  let raw: number;
  if (words < 5 && signals === 0) raw = 20;
  else if (words < 10 && signals === 0) raw = 30;
  else if (words > 30 && signals === 0) raw = 10;
  else raw = 15 + ratio * 80;
  const score = clamp(raw);

  const rules: RuleResult[] = [
    {
      ruleId: 'format_signal',
      name: 'Output Format Specified',
      fired: hasFormat,
      delta: Math.round(1.5 * (80 / maxSignals)),
      confidence: hasFormat ? 1.0 : 0,
      evidence: [],
      diagnostic: hasFormat ? 'Output format pattern matched (JSON/markdown/table/etc.)' : 'No output format specification found',
    },
    {
      ruleId: 'length_signal',
      name: 'Length Constraint',
      fired: hasLength,
      delta: Math.round(1.0 * (80 / maxSignals)),
      confidence: hasLength ? 1.0 : 0,
      evidence: [],
      diagnostic: hasLength ? 'Length constraint found' : 'No length constraint specified',
    },
    {
      ruleId: 'structure_signal',
      name: 'Output Structure Defined',
      fired: hasStructure,
      delta: Math.round(1.0 * (80 / maxSignals)),
      confidence: hasStructure ? 1.0 : 0,
      evidence: [],
      diagnostic: hasStructure ? 'Output structure definition found' : 'No output structure specified',
    },
    {
      ruleId: 'example_output_signal',
      name: 'Example Output Provided',
      fired: hasExample,
      delta: Math.round(1.5 * (80 / maxSignals)),
      confidence: hasExample ? 1.0 : 0,
      evidence: [],
      diagnostic: hasExample ? 'Example output pattern found' : 'No example output specified',
    },
    {
      ruleId: 'quality_signal',
      name: 'Quality Criteria Specified',
      fired: hasQuality,
      delta: Math.round(1.0 * (80 / maxSignals)),
      confidence: hasQuality ? 1.0 : 0,
      evidence: [],
      diagnostic: hasQuality ? 'Quality criteria found (production-ready, error handling, etc.)' : 'No quality criteria specified',
    },
    {
      ruleId: 'tone_signal',
      name: 'Tone/Audience Specified',
      fired: hasTone,
      delta: Math.round(0.5 * (80 / maxSignals)),
      confidence: hasTone ? 1.0 : 0,
      evidence: [],
      diagnostic: hasTone ? 'Tone/audience specification found' : 'No tone/audience specified',
    },
  ];

  const tips: string[] = [];
  if (!hasFormat && words > 10) tips.push('Specify the output format: "Return as JSON", "Format as a markdown table", etc.');
  if (!hasLength && words > 15) tips.push('Add length constraints: "in 3 bullet points", "under 200 words".');
  if (!hasStructure && words > 15) tips.push('Define the output structure: expected fields, sections, or organization.');
  if (!hasExample && words > 15) tips.push('Include an example of the desired output to remove ambiguity.');
  if (!hasQuality && words > 20) tips.push('State quality criteria: "production-ready", "with error handling".');
  if (!hasTone && words > 20) tips.push('Specify tone/audience if relevant: "beginner-friendly", "formal".');

  const feedbackParts: string[] = [];
  if (score >= 70) feedbackParts.push('Output is well-specified with clear format and quality expectations.');
  else if (score >= 40) feedbackParts.push('Some output specs present but the model may still guess.');
  else feedbackParts.push('No output specification — the model will choose its own format and length.');

  return { score: { name: 'Output Specification', score, feedback: feedbackParts.join(' '), tips }, rules };
}
