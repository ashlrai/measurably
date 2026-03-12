import { DimensionScore } from './types';

// ---------------------------------------------------------------------------
// Utility helpers
// ---------------------------------------------------------------------------

function countMatches(text: string, pattern: RegExp): number {
  return (text.match(pattern) || []).length;
}

function clamp(value: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

// ---------------------------------------------------------------------------
// 1. Specificity Analyzer
// ---------------------------------------------------------------------------

const VAGUE_WORDS = /\b(good|nice|thing|things|stuff|something|somehow|maybe|probably|kind\s+of|sort\s+of|etc|a\s+bit|pretty\s+much|more\s+or\s+less|whatever|some|certain|various|appropriate|suitable|relevant|proper|right|correct|interesting|great|awesome|cool|fine|okay|ok)\b/gi;

const QUANTIFIERS = /\b(\d+[\d,.]*%?|\d+(?:st|nd|rd|th)?|zero|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million)\b/gi;

const TECHNICAL_TERMS = /\b(api|sdk|css|html|json|xml|yaml|sql|http|https|rest|graphql|oauth|jwt|uuid|regex|async|await|promise|callback|middleware|endpoint|schema|migration|docker|kubernetes|webpack|vite|typescript|javascript|python|rust|golang|react|vue|angular|svelte|nextjs|express|django|flask|postgres|mysql|redis|mongodb|elasticsearch|aws|gcp|azure|ci\/cd|git|npm|yarn|pnpm)\b/gi;

const NAMED_ENTITIES = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\b/g;

const CONCRETE_VERBS = /\b(create|build|implement|generate|parse|validate|transform|convert|fetch|render|serialize|deserialize|authenticate|authorize|encrypt|decrypt|compress|decompress|deploy|migrate|refactor|optimize|cache|index|sort|filter|map|reduce|merge|split|format|sanitize|normalize|extract|inject|emit|subscribe|publish|route|redirect|proxy|stream|batch|queue|poll|retry|throttle|debounce)\b/gi;

const FILE_REFERENCES = /\b[\w-]+\.(ts|tsx|js|jsx|py|rs|go|java|rb|css|scss|html|json|yaml|yml|toml|sql|md|txt|csv|env|config|lock)\b/gi;

export function analyzeSpecificity(prompt: string): DimensionScore {
  const words = wordCount(prompt);
  if (words === 0) {
    return { name: 'Specificity', score: 0, feedback: 'Empty prompt.', tips: ['Write a prompt to get started.'] };
  }

  const vagueCount = countMatches(prompt, VAGUE_WORDS);
  const quantifierCount = countMatches(prompt, QUANTIFIERS);
  const technicalCount = countMatches(prompt, TECHNICAL_TERMS);
  const namedEntityCount = countMatches(prompt, NAMED_ENTITIES);
  const concreteVerbCount = countMatches(prompt, CONCRETE_VERBS);
  const fileRefCount = countMatches(prompt, FILE_REFERENCES);

  // Scale base score by prompt length (very short = very low base)
  let baseScore: number;
  if (words <= 3) baseScore = 10;
  else if (words <= 6) baseScore = 18;
  else if (words <= 10) baseScore = 25;
  else baseScore = 35;

  // Vague word ratio penalty (0-30 points lost)
  const vagueRatio = vagueCount / words;
  const vaguePenalty = Math.min(30, vagueRatio * 200);

  // Anti-gaming: diminishing returns — cap at 5 matches per signal type
  const cappedQuantifiers = Math.min(5, quantifierCount);
  const cappedTechnical = Math.min(5, technicalCount);
  const cappedVerbs = Math.min(5, concreteVerbCount);

  // Anti-gaming: keyword stuffing detection
  const technicalRatio = technicalCount / words;
  const stuffingPenalty = (technicalRatio > 0.3) ? 20 : 0;

  // Coherence check — require at least one actionable verb OR question mark
  const hasImperative = (prompt.match(CONCRETE_VERBS) || []).length > 0;
  const hasQuestion = /\?/.test(prompt);
  const hasActionVerb = /\b(explain|describe|write|list|tell|show|find|help|make|give|compare|summarize|analyze|design|plan|review|suggest|recommend|define|outline|clarify)\b/i.test(prompt);
  const hasAnyAction = hasImperative || hasQuestion || hasActionVerb;
  const coherencePenalty = (!hasAnyAction && words > 3) ? 20 : 0;

  // Positive signals (with diminishing returns)
  const quantifierBonus = Math.min(15, cappedQuantifiers * 5);
  const technicalBonus = Math.min(15, cappedTechnical * 4);
  const entityBonus = Math.min(10, namedEntityCount * 3);
  const verbBonus = Math.min(15, cappedVerbs * 3);
  const fileBonus = Math.min(10, fileRefCount * 5);

  let raw = baseScore + quantifierBonus + technicalBonus + entityBonus + verbBonus + fileBonus - vaguePenalty - stuffingPenalty - coherencePenalty;

  // Cap at 50 for prompts under 10 words regardless of keyword density
  if (words < 10) raw = Math.min(50, raw);

  const score = clamp(raw);

  const tips: string[] = [];
  const feedbackParts: string[] = [];

  if (vagueCount > 2) {
    tips.push(`Replace vague words like "${(prompt.match(VAGUE_WORDS) || [])[0]}" with precise terms.`);
    feedbackParts.push('Contains several vague terms.');
  }
  if (quantifierCount === 0) {
    tips.push('Add specific numbers or quantities (e.g., "3 endpoints", "under 200ms").');
  }
  if (technicalCount === 0 && words > 10) {
    tips.push('Include relevant technical terms to narrow the scope.');
  }
  if (fileRefCount === 0 && words > 15) {
    tips.push('Reference specific files or paths when applicable.');
  }
  if (concreteVerbCount === 0) {
    tips.push('Use precise action verbs like "implement", "parse", "validate" instead of generic ones.');
  }

  if (score >= 70) feedbackParts.push('Prompt is specific and well-defined.');
  else if (score >= 45) feedbackParts.push('Moderately specific — could use more concrete details.');
  else feedbackParts.push('Prompt is vague and lacks concrete details.');

  return { name: 'Specificity', score, feedback: feedbackParts.join(' '), tips };
}

// ---------------------------------------------------------------------------
// 2. Context Engineering Analyzer
// ---------------------------------------------------------------------------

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

export function analyzeContextEngineering(prompt: string): DimensionScore {
  const words = wordCount(prompt);
  if (words === 0) {
    return { name: 'Context Engineering', score: 0, feedback: 'Empty prompt.', tips: ['Provide context about your project and goals.'] };
  }

  let signals = 0;
  const maxSignals = 8;

  // Background info (up to 2 signals)
  const bgMatches = BACKGROUND_PATTERNS.filter(p => p.test(prompt)).length;
  signals += Math.min(2, bgMatches);

  // Role assignment
  if (ROLE_ASSIGNMENT.test(prompt)) signals += 1;

  // Constraints
  const constraintMatches = CONSTRAINT_PATTERNS.filter(p => p.test(prompt)).length;
  signals += Math.min(2, constraintMatches);

  // Code blocks / inline code
  const codeBlockCount = countMatches(prompt, CODE_BLOCK);
  const inlineCodeCount = countMatches(prompt, INLINE_CODE);
  if (codeBlockCount > 0) signals += 1;
  if (inlineCodeCount > 0) signals += 0.5;

  // Examples
  const exampleMatches = EXAMPLE_PATTERNS.filter(p => p.test(prompt)).length;
  if (exampleMatches > 0) signals += 1;

  // Markdown section headers show structured context
  const contextHeaders = countMatches(prompt, /^#{1,4}\s+.+/gm);
  if (contextHeaders >= 2) signals += 1;

  // Length bonus — longer prompts (with signals) tend to have more context
  if (words > 50 && signals >= 2) signals += 0.5;
  if (words > 100 && signals >= 3) signals += 0.5;

  const ratio = Math.min(1, signals / maxSignals);

  // Length-proportional expectation curve
  let score: number;
  if (words < 5 && signals === 0) {
    score = 20; // Very short — no context expected but not neutral either
  } else if (words < 15 && signals === 0) {
    score = 35; // Short — context not critical but slightly below neutral
  } else if (words > 30 && signals === 0) {
    score = 15; // Long prompts should have context
  } else {
    score = clamp(ratio * 90 + (words > 20 ? 10 : 0));
  }

  const tips: string[] = [];
  const feedbackParts: string[] = [];

  if (bgMatches === 0 && words > 15) {
    tips.push('Add background context: "I\'m working on a Next.js app that..." or "The codebase uses...".');
  }
  if (!ROLE_ASSIGNMENT.test(prompt) && words > 10) {
    tips.push('Assign a role: "You are a senior backend engineer" to frame the response perspective.');
  }
  if (constraintMatches === 0 && words > 15) {
    tips.push('State constraints explicitly: "Must be backward-compatible" or "Do not use any external dependencies".');
  }
  if (codeBlockCount === 0 && inlineCodeCount === 0 && words > 20) {
    tips.push('Include relevant code snippets or file contents for grounding.');
  }
  if (exampleMatches === 0 && words > 20) {
    tips.push('Provide an example of expected input/output to anchor the response.');
  }

  if (score >= 70) feedbackParts.push('Rich context provided.');
  else if (score >= 40) feedbackParts.push('Some context present but could be more thorough.');
  else feedbackParts.push('Lacks meaningful context — the model has to guess too much.');

  return { name: 'Context Engineering', score, feedback: feedbackParts.join(' '), tips };
}

// ---------------------------------------------------------------------------
// 3. Task Decomposition Analyzer
// ---------------------------------------------------------------------------

const NUMBERED_LIST = /^\s*\d+[.)]\s+/gm;
const BULLET_LIST = /^\s*[-*]\s+/gm;
const STEP_PATTERN = /\b(step\s+\d|first[,:]|second[,:]|third[,:]|then[,:]|next[,:]|finally[,:]|after\s+that|lastly)\b/gi;
const SECTION_HEADERS = /^#{1,4}\s+.+/gm;
const MULTI_SENTENCE = /[.!?]\s+[A-Z]/g;
const CONJUNCTION_CHAIN = /\b(and\s+then|and\s+also|and\s+make\s+sure|also\s+need|additionally|furthermore|moreover)\b/gi;

export function analyzeTaskDecomposition(prompt: string): DimensionScore {
  const words = wordCount(prompt);
  if (words === 0) {
    return { name: 'Task Decomposition', score: 0, feedback: 'Empty prompt.', tips: ['Break your request into clear steps.'] };
  }

  // Short prompts — score based on clarity of the single task
  if (words < 15) {
    const hasImperativeOrQ = /\b(create|build|implement|write|explain|describe|list|show|find|make|compare|analyze|design|generate|parse|validate|fix|refactor|optimize|deploy)\b/i.test(prompt) || /\?/.test(prompt);
    const shortScore = hasImperativeOrQ ? 50 : 30;
    return {
      name: 'Task Decomposition',
      score: shortScore,
      feedback: hasImperativeOrQ
        ? 'Short prompt with a clear task — decomposition is less critical.'
        : 'Short prompt without a clear directive — consider being more specific.',
      tips: ['For more complex tasks, break the request into numbered steps.'],
    };
  }

  const numberedItems = countMatches(prompt, NUMBERED_LIST);
  const bulletItems = countMatches(prompt, BULLET_LIST);
  const stepPhrases = countMatches(prompt, STEP_PATTERN);
  const headers = countMatches(prompt, SECTION_HEADERS);
  const sentences = countMatches(prompt, MULTI_SENTENCE) + 1;
  const conjunctionChains = countMatches(prompt, CONJUNCTION_CHAIN);

  // Structure signals
  const structureScore =
    Math.min(30, numberedItems * 8) +
    Math.min(20, bulletItems * 5) +
    Math.min(20, stepPhrases * 6) +
    Math.min(15, headers * 8);

  // Penalty for long unstructured prompts — a rambling paragraph is a red flag
  const isLongUnstructured = words > 60 && numberedItems === 0 && bulletItems === 0 && stepPhrases === 0 && headers === 0;
  const ramblingPenalty = isLongUnstructured ? Math.min(30, (words - 60) * 0.3) : 0;

  // Penalty for conjunction chains (indicates tasks jammed together)
  const chainPenalty = Math.min(15, conjunctionChains * 5);

  // Multi-task detection: many sentences without structure
  const multiTaskPenalty = (sentences > 4 && structureScore < 10) ? 10 : 0;

  // Sentence bonus: multiple clear sentences show some decomposition
  const sentenceBonus = Math.min(15, Math.max(0, (sentences - 1) * 5));

  const raw = 30 + structureScore + sentenceBonus - ramblingPenalty - chainPenalty - multiTaskPenalty;
  const score = clamp(raw);

  const tips: string[] = [];
  const feedbackParts: string[] = [];

  if (numberedItems === 0 && words > 30) {
    tips.push('Use a numbered list to break your request into sequential steps.');
  }
  if (bulletItems === 0 && numberedItems === 0 && words > 30) {
    tips.push('Add bullet points to separate distinct requirements.');
  }
  if (conjunctionChains > 2) {
    tips.push('Replace "and also..." chains with separate bullet points for each requirement.');
  }
  if (isLongUnstructured) {
    tips.push('This is a long prompt with no visible structure — add headings or numbered steps.');
  }
  if (headers === 0 && words > 100) {
    tips.push('Use markdown headers (## Context, ## Requirements, ## Output) to organize long prompts.');
  }
  if (stepPhrases === 0 && numberedItems === 0 && words > 40) {
    tips.push('Use sequencing words like "First... Then... Finally..." to clarify order of operations.');
  }

  if (score >= 70) feedbackParts.push('Well-structured with clear task breakdown.');
  else if (score >= 40) feedbackParts.push('Some structure present but could be more organized.');
  else feedbackParts.push('Request is unstructured — multiple tasks may be tangled together.');

  return { name: 'Task Decomposition', score, feedback: feedbackParts.join(' '), tips };
}

// ---------------------------------------------------------------------------
// 4. Iteration Quality Analyzer
// ---------------------------------------------------------------------------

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

export function analyzeIterationQuality(prompt: string): DimensionScore {
  const words = wordCount(prompt);
  if (words === 0) {
    return { name: 'Iteration Quality', score: 0, feedback: 'Empty prompt.', tips: ['Write a prompt to get started.'] };
  }

  // Detect if this looks like a refinement prompt
  const hasRefinement = REFINEMENT_PATTERNS.some(p => p.test(prompt));
  const hasPriorRef = PRIOR_OUTPUT_REFS.some(p => p.test(prompt));
  const hasTargetedEdit = TARGETED_EDIT.some(p => p.test(prompt));
  const hasWholesaleRewrite = WHOLESALE_REWRITE.some(p => p.test(prompt));
  const hasLineRef = SPECIFIC_LINE_REF.test(prompt);

  const isRefinementPrompt = hasRefinement || hasPriorRef || hasTargetedEdit || hasWholesaleRewrite;

  // For initial (non-refinement) prompts, score based on "iteration-readiness" signals
  if (!isRefinementPrompt) {
    let readinessScore = 35; // base score for initial prompts

    // Modular structure: numbered sections, clear phases, "first...then..." language
    const hasModularStructure = /\b(first\s*[,:].*then|phase\s+\d|step\s+\d|\d+[.)]\s+)/im.test(prompt) ||
      countMatches(prompt, /^\s*\d+[.)]\s+/gm) >= 2;
    if (hasModularStructure) readinessScore += 10;

    // Explicit iteration hooks: language that invites follow-up iteration
    const hasIterationHooks = /\b(i'?ll\s+iterate|start\s+with|initial\s+version|draft|v1|first\s+pass|let\s+me\s+know\s+what\s+to\s+improve|we\s+can\s+refine|we'?ll\s+adjust)\b/i.test(prompt);
    if (hasIterationHooks) readinessScore += 10;

    // Testable criteria: output specs that make evaluation and refinement easy
    const hasTestableCriteria = /\b(it\s+should\s+(pass|return|produce|output|handle)|verify\s+that|check\s+(if|that|whether)|assert\s+that|expect\s+it\s+to|must\s+(pass|return|produce|satisfy)|should\s+(fail|succeed|throw|log))\b/i.test(prompt);
    if (hasTestableCriteria) readinessScore += 10;

    // Decomposed requests: multiple distinct sub-tasks that can be individually refined
    const subTaskCount = countMatches(prompt, /^\s*[-*]\s+/gm) + countMatches(prompt, /^\s*\d+[.)]\s+/gm);
    if (subTaskCount >= 3) readinessScore += 8;

    // Change-friendly language: explicit modularity/update-friendliness
    const hasChangeFriendly = /\b(easy\s+to\s+modify|keep\s+it\s+modular|structure\s+for\s+updates|extensible|pluggable|configurable|swappable|loosely\s+coupled|easy\s+to\s+change|easy\s+to\s+extend)\b/i.test(prompt);
    if (hasChangeFriendly) readinessScore += 7;

    // Cap initial prompts at 70 — refinement prompts can score higher
    const score = clamp(readinessScore, 0, 70);

    const tips: string[] = [];
    if (!hasModularStructure) tips.push('Use numbered steps or phases so you can iterate on individual parts.');
    if (!hasIterationHooks) tips.push('Add language like "start with a draft" or "v1" to signal you plan to iterate.');
    if (!hasTestableCriteria) tips.push('Include testable criteria ("it should pass X", "verify that Y") to make refinement easier.');
    if (!hasChangeFriendly) tips.push('Ask for modular or extensible output so future changes are easier.');

    let feedback: string;
    if (score >= 55) feedback = 'Well-structured for productive iteration.';
    else if (score >= 42) feedback = 'Good foundation — adding testable criteria would make refinement easier.';
    else feedback = 'Consider structuring your prompt for easy follow-up iteration.';

    return { name: 'Iteration Quality', score, feedback, tips };
  }

  let signalScore = 0;

  if (hasRefinement) signalScore += 20;
  if (hasPriorRef) signalScore += 15;
  if (hasTargetedEdit) signalScore += 25;
  if (hasLineRef) signalScore += 15;

  // Wholesale rewrite is a weaker signal — less surgical
  if (hasWholesaleRewrite && !hasTargetedEdit) signalScore -= 10;

  const raw = 35 + signalScore;
  const score = clamp(raw);

  const tips: string[] = [];
  const feedbackParts: string[] = [];

  if (!hasTargetedEdit) {
    tips.push('Be surgical: specify exactly which part to change and leave the rest unchanged.');
  }
  if (!hasPriorRef) {
    tips.push('Reference the specific output you\'re refining ("In the function you wrote above...").');
  }
  if (hasWholesaleRewrite) {
    tips.push('Instead of a full rewrite, pinpoint what\'s wrong and request targeted fixes.');
  }
  if (!hasLineRef && hasPriorRef) {
    tips.push('Reference specific line numbers or code blocks for precision.');
  }
  if (!hasRefinement) {
    tips.push('Use "instead of X, do Y" patterns to clearly communicate the change.');
  }

  if (score >= 70) feedbackParts.push('Targeted, surgical refinement.');
  else if (score >= 45) feedbackParts.push('Decent iteration but could be more specific about what to change.');
  else feedbackParts.push('Refinement is too broad — try pinpointing exactly what needs to change.');

  return { name: 'Iteration Quality', score, feedback: feedbackParts.join(' '), tips };
}

// ---------------------------------------------------------------------------
// 5. Token Efficiency Analyzer
// ---------------------------------------------------------------------------

const FILLER_WORDS = /\b(just|really|very|quite|rather|basically|actually|literally|honestly|frankly|simply|merely|utterly|totally|absolutely|definitely|certainly|obviously|clearly|naturally|of\s+course)\b/gi;

const EXCESSIVE_POLITENESS = /\b(please|thank\s+you|thanks|would\s+you\s+kindly|could\s+you\s+please|if\s+you\s+don'?t\s+mind|i'?d?\s+appreciate\s+it\s+if|would\s+you\s+be\s+so\s+kind|i\s+was\s+wondering\s+if\s+you\s+could)\b/gi;

const REDUNDANT_PHRASES = /\b(in\s+order\s+to|at\s+this\s+point\s+in\s+time|due\s+to\s+the\s+fact\s+that|for\s+the\s+purpose\s+of|in\s+the\s+event\s+that|it\s+is\s+important\s+to\s+note\s+that|as\s+a\s+matter\s+of\s+fact|the\s+thing\s+is|what\s+i\s+mean\s+is|what\s+i'?m\s+trying\s+to\s+say\s+is|i\s+want\s+you\s+to|i\s+need\s+you\s+to|can\s+you|could\s+you)\b/gi;

const PREAMBLE_PATTERNS = /^(hi|hello|hey|greetings|dear\s+ai|dear\s+assistant|i\s+have\s+a\s+question|i\s+was\s+wondering|i'?d?\s+like\s+to\s+ask)[,.:!]?\s*/i;

const REPETITIVE_PHRASES = /(.{10,}?)\1+/g;

export function analyzeTokenEfficiency(prompt: string): DimensionScore {
  const words = wordCount(prompt);
  if (words === 0) {
    return { name: 'Token Efficiency', score: 0, feedback: 'Empty prompt.', tips: ['Write a prompt to get started.'] };
  }

  // Very short prompts — score based on whether they contain actionable content
  if (words < 5) {
    const hasActionContent = /\b(create|build|implement|write|explain|describe|list|show|find|make|compare|analyze|design|generate|parse|validate|fix|refactor|optimize|deploy)\b/i.test(prompt) || /\?/.test(prompt);
    const shortEffScore = hasActionContent ? 75 : 20;
    return {
      name: 'Token Efficiency',
      score: shortEffScore,
      feedback: hasActionContent
        ? 'Concise and purposeful — every token counts.'
        : 'Very short but lacks actionable content — concise doesn\'t mean empty.',
      tips: hasActionContent
        ? ['Good brevity. Consider if more detail would improve the response quality.']
        : ['Add a clear directive or question to make your prompt useful.'],
    };
  }

  const fillerCount = countMatches(prompt, FILLER_WORDS);
  const politenessCount = countMatches(prompt, EXCESSIVE_POLITENESS);
  const redundantCount = countMatches(prompt, REDUNDANT_PHRASES);
  const hasPreamble = PREAMBLE_PATTERNS.test(prompt);
  const repetitions = countMatches(prompt, REPETITIVE_PHRASES);

  const fillerRatio = fillerCount / words;
  const fillerPenalty = Math.min(25, fillerRatio * 250);
  const politenessPenalty = Math.min(15, politenessCount * 5);
  const redundantPenalty = Math.min(20, redundantCount * 7);
  const preamblePenalty = hasPreamble ? 5 : 0;
  const repetitionPenalty = Math.min(10, repetitions * 5);

  // Code blocks are high-density content — bonus
  const codeBlocks = countMatches(prompt, /```[\s\S]*?```/g);
  const codeBonus = Math.min(10, codeBlocks * 5);

  const totalPenalty = fillerPenalty + politenessPenalty + redundantPenalty + preamblePenalty + repetitionPenalty;
  const raw = 75 + codeBonus - totalPenalty;
  const score = clamp(raw);

  const tips: string[] = [];
  const feedbackParts: string[] = [];

  if (fillerCount > 2) {
    tips.push(`Remove filler words like "${(prompt.match(FILLER_WORDS) || [])[0]}" — they add tokens without adding meaning.`);
  }
  if (politenessCount > 1) {
    tips.push('Reduce pleasantries — the model doesn\'t need "please" or "thank you" to produce better output.');
  }
  if (redundantCount > 0) {
    tips.push('Simplify wordy phrases: "in order to" -> "to", "due to the fact that" -> "because".');
  }
  if (hasPreamble) {
    tips.push('Skip the greeting/preamble and jump straight to the request.');
  }
  if (repetitions > 0) {
    tips.push('Remove repeated phrases — state each requirement once clearly.');
  }

  if (score >= 70) feedbackParts.push('Prompt is concise and information-dense.');
  else if (score >= 45) feedbackParts.push('Some wasted tokens on filler and fluff.');
  else feedbackParts.push('Prompt is bloated with filler words and unnecessary phrases.');

  return { name: 'Token Efficiency', score, feedback: feedbackParts.join(' '), tips };
}

// ---------------------------------------------------------------------------
// 6. Output Specification Analyzer
// ---------------------------------------------------------------------------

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

export function analyzeOutputSpecification(prompt: string): DimensionScore {
  const words = wordCount(prompt);
  if (words === 0) {
    return { name: 'Output Specification', score: 0, feedback: 'Empty prompt.', tips: ['Specify the desired output format.'] };
  }

  let signals = 0;
  const maxSignals = 7;

  const hasFormat = FORMAT_PATTERNS.some(p => p.test(prompt));
  const hasLength = LENGTH_CONSTRAINTS.some(p => p.test(prompt));
  const hasStructure = STRUCTURE_DEFINITIONS.some(p => p.test(prompt));
  const hasExample = EXAMPLE_OUTPUT.some(p => p.test(prompt));
  const hasQuality = QUALITY_CRITERIA.some(p => p.test(prompt));
  const hasTone = TONE_STYLE.some(p => p.test(prompt));

  // Code fence in prompt as output example
  const hasCodeFence = /```[\s\S]*?```/.test(prompt);

  if (hasFormat) signals += 1.5;
  if (hasLength) signals += 1;
  if (hasStructure) signals += 1;
  if (hasExample) signals += 1.5;
  if (hasQuality) signals += 1;
  if (hasTone) signals += 0.5;
  if (hasCodeFence && hasExample) signals += 0.5;

  const ratio = Math.min(1, signals / maxSignals);

  // Length-proportional expectations
  let raw: number;
  if (words < 5 && signals === 0) {
    raw = 20; // Very short — output spec is irrelevant
  } else if (words < 10 && signals === 0) {
    raw = 30; // Short — simple questions don't always need output specs
  } else if (words > 30 && signals === 0) {
    raw = 10; // Longer prompts should specify output
  } else {
    raw = 15 + ratio * 80;
  }
  const score = clamp(raw);

  const tips: string[] = [];
  const feedbackParts: string[] = [];

  if (!hasFormat && words > 10) {
    tips.push('Specify the output format: "Return as JSON", "Format as a markdown table", etc.');
  }
  if (!hasLength && words > 15) {
    tips.push('Add length constraints: "in 3 bullet points", "under 200 words".');
  }
  if (!hasStructure && words > 15) {
    tips.push('Define the output structure: expected fields, sections, or organization.');
  }
  if (!hasExample && words > 15) {
    tips.push('Include an example of the desired output to remove ambiguity.');
  }
  if (!hasQuality && words > 20) {
    tips.push('State quality criteria: "production-ready", "with error handling", "well-documented".');
  }
  if (!hasTone && words > 20) {
    tips.push('Specify tone/audience if relevant: "beginner-friendly", "formal", "technical".');
  }

  if (score >= 70) feedbackParts.push('Output is well-specified with clear format and quality expectations.');
  else if (score >= 40) feedbackParts.push('Some output specs present but the model may still guess at format/structure.');
  else feedbackParts.push('No output specification — the model will choose its own format and length.');

  return { name: 'Output Specification', score, feedback: feedbackParts.join(' '), tips };
}
