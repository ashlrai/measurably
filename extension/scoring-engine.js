/**
 * Measurably Scoring Engine (Vanilla JS)
 *
 * Runs entirely on-device inside the extension context.
 * Scores prompts across 6 dimensions and returns an AES (AI Effectiveness Score).
 *
 * Dimensions:
 *   1. Specificity          – How precise and unambiguous is the prompt?
 *   2. Context Engineering   – Does the prompt supply relevant background/constraints?
 *   3. Task Decomposition    – Does the prompt break work into clear sub-tasks?
 *   4. Iteration Quality     – Does the prompt reference/refine prior output?
 *   5. Token Efficiency      – Is the prompt concise without losing meaning?
 *   6. Output Specification  – Does the prompt describe the desired output format/shape?
 */

(function () {
  "use strict";

  // ---------------------------------------------------------------------------
  // Non-Prompt Detection
  // ---------------------------------------------------------------------------

  const GREETING_RE = /^(hi|hello|hey|sup|yo|howdy|hola|morning|afternoon|evening)\b/i;
  const ACK_RE = /^(thanks|thank\s+you|thx|ty|ok|okay|sure|yes|no|yeah|yep|nope|got\s+it|cool|nice|great|awesome|perfect|lol|lmao|haha|hmm|ah|oh|wow)\b/i;
  const EMOJI_ONLY_RE = /^[\p{Emoji_Presentation}\p{Extended_Pictographic}\s]+$/u;
  const PURE_PUNCTUATION_RE = /^[^a-zA-Z0-9]+$/;

  /**
   * Determines whether text is an actual prompt worth scoring.
   * Returns false for greetings, acknowledgments, fragments, emoji-only, etc.
   */
  function isPrompt(text) {
    if (!text || typeof text !== "string") return false;
    var trimmed = text.trim();

    // Rule 1: Too short
    if (trimmed.length < 3) return false;

    // Rule 2: Single word with no question mark
    var words = trimmed.split(/\s+/).filter(function (w) { return w.length > 0; });
    if (words.length < 2 && !/\?/.test(trimmed)) return false;

    // Rule 3: Non-prompt patterns (only reject short standalone phrases)
    if (words.length <= 3 && GREETING_RE.test(trimmed)) return false;
    if (words.length <= 3 && ACK_RE.test(trimmed)) return false;

    // Rule 4: Emoji-only or pure punctuation
    try {
      if (EMOJI_ONLY_RE.test(trimmed)) return false;
    } catch (e) {
      // Unicode regex not supported in older engines — skip
    }
    if (PURE_PUNCTUATION_RE.test(trimmed)) return false;

    return true;
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  const WORD_RE = /\S+/g;

  function wordCount(text) {
    const m = text.match(WORD_RE);
    return m ? m.length : 0;
  }

  function sentenceCount(text) {
    const sentences = text.split(/[.!?]+/).filter((s) => s.trim().length > 0);
    return sentences.length;
  }

  function estimateTokens(text) {
    // Standard estimate: ~4 chars per token
    return Math.ceil(text.length / 4);
  }

  function containsAny(text, keywords) {
    const lower = text.toLowerCase();
    return keywords.some((kw) => lower.includes(kw.toLowerCase()));
  }

  function countMatches(text, keywords) {
    const lower = text.toLowerCase();
    return keywords.reduce(
      (n, kw) => n + (lower.includes(kw.toLowerCase()) ? 1 : 0),
      0
    );
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  // ---------------------------------------------------------------------------
  // Dimension Weights (must sum to 1)
  // ---------------------------------------------------------------------------

  const WEIGHTS = {
    specificity: 0.25,
    contextEngineering: 0.2,
    taskDecomposition: 0.15,
    iterationQuality: 0.05,
    tokenEfficiency: 0.15,
    outputSpecification: 0.2,
  };

  // ---------------------------------------------------------------------------
  // Regex patterns (ported from TypeScript analyzers.ts)
  // ---------------------------------------------------------------------------

  // Specificity
  var VAGUE_WORDS = /\b(good|nice|thing|things|stuff|something|somehow|maybe|probably|kind\s+of|sort\s+of|etc|a\s+bit|pretty\s+much|more\s+or\s+less|whatever|some|certain|various|appropriate|suitable|relevant|proper|right|correct|interesting|great|awesome|cool|fine|okay|ok)\b/gi;
  var QUANTIFIERS = /\b(\d+[\d,.]*%?|\d+(?:st|nd|rd|th)?|zero|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million)\b/gi;
  var TECHNICAL_TERMS = /\b(api|sdk|css|html|json|xml|yaml|sql|http|https|rest|graphql|oauth|jwt|uuid|regex|async|await|promise|callback|middleware|endpoint|schema|migration|docker|kubernetes|webpack|vite|typescript|javascript|python|rust|golang|react|vue|angular|svelte|nextjs|express|django|flask|postgres|mysql|redis|mongodb|elasticsearch|aws|gcp|azure|ci\/cd|git|npm|yarn|pnpm)\b/gi;
  var NAMED_ENTITIES = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\b/g;
  var CONCRETE_VERBS = /\b(create|build|implement|generate|parse|validate|transform|convert|fetch|render|serialize|deserialize|authenticate|authorize|encrypt|decrypt|compress|decompress|deploy|migrate|refactor|optimize|cache|index|sort|filter|map|reduce|merge|split|format|sanitize|normalize|extract|inject|emit|subscribe|publish|route|redirect|proxy|stream|batch|queue|poll|retry|throttle|debounce|provide|explain|describe|analyze|assess|evaluate|outline|discuss|examine|compare|summarize|identify|clarify|demonstrate|illustrate|investigate|explore)\b/gi;
  var FILE_REFERENCES = /\b[\w-]+\.(ts|tsx|js|jsx|py|rs|go|java|rb|css|scss|html|json|yaml|yml|toml|sql|md|txt|csv|env|config|lock)\b/gi;

  // Coherent Intent Floor (used in scorePrompt to lift overall for valid prompts)
  var INTENT_VERBS = /\b(help|explain|describe|write|list|tell|show|find|make|give|compare|summarize|analyze|design|plan|review|suggest|recommend|define|outline|clarify|learn|teach|create|build|explore|understand|discuss|investigate|examine|evaluate|assess|demonstrate|illustrate)\b/i;
  var DOMAIN_KEYWORDS = /\b(physics|chemistry|biology|history|math|science|business|marketing|finance|legal|medical|music|art|cooking|gaming|sports|education|technology|programming|engineering|economics|philosophy|psychology|literature|architecture|politics|geography|astronomy|environment|climate|energy|health|nutrition|fitness|travel|culture|language|religion|sociology|anthropology)\b/i;

  // Context Engineering
  var BACKGROUND_PATTERNS = [
    /\b(i'?m\s+(working\s+on|building|developing|creating)|we'?re\s+(building|working\s+on|developing)|the\s+project\s+(is|uses)|the\s+codebase\s+(is|uses)|our\s+(app|application|system|service|platform)\s+(is|uses))/i,
    /\b(given\s+that|assuming|the\s+current\s+(state|situation|setup))/i,
    /\b(background|context)\s*:/i,
    /^#{1,4}\s+(context|background|requirements?|task|goal|constraints?|setup)/im,
    /\b(tech\s+stack|stack\s+is|using\s+(react|vue|angular|next|express|django|flask|rails|typescript|python|rust|go|java|postgres|mysql|redis|supabase|prisma|drizzle))/i,
    /\b(i\s+need|we\s+need|the\s+goal\s+is|the\s+problem\s+is)/i,
    /\b(for\s+a\s+\w+\s+(app|application|website|project|system|service|api|tool))/i,
    /\b(that\s+(uses|handles|processes|manages|connects|integrates))\b/i,
    /\b(specializing\s+in|expert\s+in|with\s+expertise\s+in|specialist\s+in)\b/i,
  ];
  var ROLE_ASSIGNMENT = /\b(you\s+are\s+a|act\s+as\s+a|as\s+a\s+senior|as\s+an?\s+expert|your\s+role\s+is|imagine\s+you'?re)\b/i;
  var CONSTRAINT_PATTERNS = [
    /\b(must\s+not|do\s+not|don'?t|never|avoid|constraint|requirement|limitation|restriction)\b/i,
    /\b(only\s+use|prefer|prioritize|ensure\s+that|make\s+sure)\b/i,
    /\b(compatible\s+with|support(?:s|ing)?|backward|forward)\b/i,
    /\b(limit(?:s|ed)?\s+to|per\s+(user|ip|request|minute|second|hour|day))\b/i,
    /\b(use\s+a?\s*[\w\s]{1,30}(algorithm|pattern|approach|strategy|method|technique))\b/i,
    /\b(include\s+(error\s+handling|tests?|validation|logging|comments))\b/i,
    /\b(keep\s+it\s+(simple|clean|production|minimal|readable|accessible))\b/i,
  ];
  var CODE_BLOCK_RE = /```[\s\S]*?```/g;
  var INLINE_CODE_RE = /`[^`]+`/g;
  var EXAMPLE_PATTERNS = [
    /\b(for\s+example|e\.g\.|such\s+as|like\s+this|here'?s?\s+an?\s+example)/i,
    /\b(sample|example)\s*(input|output|response|data)/i,
  ];

  // Task Decomposition
  var NUMBERED_LIST = /^\s*\d+[.)]\s+/gm;
  var BULLET_LIST = /^\s*[-*]\s+/gm;
  var STEP_PATTERN = /\b(step\s+\d|first[,:]|second[,:]|third[,:]|then[,:]|next[,:]|finally[,:]|after\s+that|lastly)\b/gi;
  var SECTION_HEADERS = /^#{1,4}\s+.+/gm;
  var MULTI_SENTENCE = /[.!?]\s+[A-Z]/g;
  var CONJUNCTION_CHAIN = /\b(and\s+then|and\s+also|and\s+make\s+sure|also\s+need|additionally|furthermore|moreover)\b/gi;

  // Iteration Quality
  var REFINEMENT_PATTERNS = [
    /\b(instead\s+of\s+.{3,}?,\s*(do|use|try|make))/i,
    /\b(keep\s+.{3,}?\s+but\s+(change|modify|update|replace|remove))/i,
    /\b(change\s+.{3,}?\s+to\b)/i,
    /\b(replace\s+.{3,}?\s+with\b)/i,
  ];
  var PRIOR_OUTPUT_REFS = [
    /\b(in\s+your\s+(previous|last|earlier)\s+(response|answer|output|code|version))/i,
    /\b(the\s+(code|output|result|response)\s+(you|above|earlier))/i,
    /\b(that\s+(function|component|class|method|variable)\s+you\s+(wrote|created|generated))/i,
    /\b(from\s+(before|earlier|the\s+last\s+turn))/i,
  ];
  var TARGETED_EDIT = [
    /\b(only\s+(change|modify|update|fix)\s+the)/i,
    /\b(just\s+(the|that)\s+(part|section|line|function|block))/i,
    /\b(leave\s+(everything|the\s+rest)\s+(else\s+)?(unchanged|as\s+is|alone))/i,
    /\b(don'?t\s+(touch|change|modify)\s+(the\s+rest|anything\s+else))/i,
  ];
  var WHOLESALE_REWRITE = [
    /\b(completely\s+redo|start\s+over|rewrite\s+(everything|the\s+whole|all\s+of\s+it))/i,
    /\b(scrap\s+(that|this|it)\s+and)/i,
    /\b(from\s+scratch)/i,
  ];
  var SPECIFIC_LINE_REF = /\b(line\s+\d+|on\s+line\s+\d+|at\s+line\s+\d+)\b/i;

  // Token Efficiency
  var FILLER_WORDS = /\b(just|really|very|quite|rather|basically|actually|literally|honestly|frankly|simply|merely|utterly|totally|absolutely|definitely|certainly|obviously|clearly|naturally|of\s+course)\b/gi;
  var EXCESSIVE_POLITENESS = /\b(please|thank\s+you|thanks|would\s+you\s+kindly|could\s+you\s+please|if\s+you\s+don'?t\s+mind|i'?d?\s+appreciate\s+it\s+if|would\s+you\s+be\s+so\s+kind|i\s+was\s+wondering\s+if\s+you\s+could)\b/gi;
  var REDUNDANT_PHRASES = /\b(in\s+order\s+to|at\s+this\s+point\s+in\s+time|due\s+to\s+the\s+fact\s+that|for\s+the\s+purpose\s+of|in\s+the\s+event\s+that|it\s+is\s+important\s+to\s+note\s+that|as\s+a\s+matter\s+of\s+fact|the\s+thing\s+is|what\s+i\s+mean\s+is|what\s+i'?m\s+trying\s+to\s+say\s+is|i\s+want\s+you\s+to|i\s+need\s+you\s+to|can\s+you|could\s+you)\b/gi;
  var PREAMBLE_PATTERNS = /^(hi|hello|hey|greetings|dear\s+ai|dear\s+assistant|i\s+have\s+a\s+question|i\s+was\s+wondering|i'?d?\s+like\s+to\s+ask)[,.:!]?\s*/i;
  var REPETITIVE_PHRASES = /(.{10,}?)\1+/g;

  // Output Specification
  var FORMAT_PATTERNS = [
    /\b(in\s+json|as\s+json|json\s+format|json\s+object|json\s+array|json\s+schema)\b/i,
    /\b(as\s+a\s+table|in\s+tabular|markdown\s+table|csv\s+format)\b/i,
    /\b(in\s+markdown|as\s+markdown|markdown\s+format)\b/i,
    /\b(as\s+a\s+list|bulleted\s+list|numbered\s+list)\b/i,
    /\b(as\s+(a\s+)?yaml|in\s+yaml)\b/i,
    /\b(as\s+(a\s+)?typescript|as\s+(a\s+)?python|as\s+(a\s+)?code)\b/i,
    /\b(xml\s+format|as\s+xml)\b/i,
    /\b(return\s+as|respond\s+with|give\s+me\s+a|generate\s+a|produce\s+a)\b/i,
    /\b(\.tsx|\.ts|\.py|\.js|\.sql|\.json|\.yaml|\.csv)\s+file\b/i,
    /\b(with\s+bullet\s+points|in\s+bullet\s+points|as\s+bullet\s+points|using\s+bullet\s+points)\b/i,
    /\b(with\s+a\s+brief\s+|brief\s+overview\s+of\s+each)\b/i,
  ];
  var LENGTH_CONSTRAINTS = [
    /\b(in\s+\d+\s+(sentences?|words?|lines?|paragraphs?|bullet\s+points?))\b/i,
    /\b(under\s+\d+\s+(words?|characters?|tokens?|lines?))\b/i,
    /\b(at\s+most\s+\d+|no\s+more\s+than\s+\d+|maximum\s+\d+|max\s+\d+)\b/i,
    /\b(keep\s+it\s+(short|brief|concise|under))\b/i,
    /\b(one[\s-]liner|single\s+sentence|tl;?dr)\b/i,
  ];
  var STRUCTURE_DEFINITIONS = [
    /\b(with\s+(the\s+)?fields?|with\s+properties|with\s+columns?)\b/i,
    /\b(schema|interface|type\s+definition|data\s+model)\b/i,
    /\b(sections?:\s|include\s+(a\s+)?section|organized\s+(into|by))\b/i,
    /\b(header|footer|title|subtitle|heading)\b/i,
    /\b(covering:|including:)\s*[\n\r]/i,
    /\b(key\s+facts|key\s+features|key\s+aspects|key\s+points)\b/i,
  ];
  var EXAMPLE_OUTPUT = [
    /\b(example\s+output|expected\s+output|should\s+look\s+like|output\s+example|sample\s+output)\b/i,
    /\b(here'?s?\s+what\s+i\s+(want|expect|need))/i,
    /\b(the\s+result\s+should\s+(be|look))/i,
    /\b(include\s+(a\s+)?(brief\s+)?(usage\s+)?example)/i,
    /\b(usage\s+example|example\s+usage|code\s+example)/i,
  ];
  var QUALITY_CRITERIA = [
    /\b(production[\s-]ready|type[\s-]safe|well[\s-]tested|well[\s-]documented|with\s+error\s+handling|with\s+tests?|with\s+comments?|with\s+docs?|with\s+documentation)\b/i,
    /\b(idiomatic|best\s+practices?|clean\s+code|maintainable|readable|performant|optimized|efficient|secure|accessible)\b/i,
    /\b(no\s+(bugs?|errors?|warnings?)|handle\s+(edge\s+cases?|errors?))\b/i,
    /\b(proper\s+(types?|typing|typescript)|with\s+proper|correctly?\s+typed)\b/i,
    /\b(valid\s+\w+|compliant|compatible|backward[\s-]compatible)\b/i,
  ];
  var TONE_STYLE = [
    /\b(formal|informal|casual|professional|technical|beginner[\s-]friendly|eli5|explain\s+like)\b/i,
    /\b(tone|voice|style|audience|written\s+for)\b/i,
    /\b(comprehensive\s+(overview|guide|summary|analysis)|in[\s-]depth\s+(analysis|overview|guide)|detailed\s+(breakdown|overview|analysis))\b/i,
  ];

  // ---------------------------------------------------------------------------
  // Regex count helper
  // ---------------------------------------------------------------------------

  function countRegex(text, regex) {
    var m = text.match(regex);
    return m ? m.length : 0;
  }

  function testAny(text, patterns) {
    for (var i = 0; i < patterns.length; i++) {
      if (patterns[i].test(text)) return true;
    }
    return false;
  }

  function countPatterns(text, patterns) {
    var n = 0;
    for (var i = 0; i < patterns.length; i++) {
      if (patterns[i].test(text)) n++;
    }
    return n;
  }

  // ---------------------------------------------------------------------------
  // 1. Specificity Analyzer
  // ---------------------------------------------------------------------------

  function analyzeSpecificity(text) {
    var words = wordCount(text);
    if (words === 0) {
      return { name: "Specificity", score: 0, feedback: "Empty prompt.", tips: ["Write a prompt to get started."] };
    }

    var vagueCount = countRegex(text, VAGUE_WORDS);
    var quantifierCount = countRegex(text, QUANTIFIERS);
    var technicalCount = countRegex(text, TECHNICAL_TERMS);
    var namedEntityCount = countRegex(text, NAMED_ENTITIES);
    var concreteVerbCount = countRegex(text, CONCRETE_VERBS);
    var fileRefCount = countRegex(text, FILE_REFERENCES);

    // Scale base score by prompt length (very short = very low base)
    var baseScore;
    if (words <= 3) baseScore = 10;
    else if (words <= 6) baseScore = 18;
    else if (words <= 10) baseScore = 25;
    else baseScore = 35;

    // Vague word ratio penalty (0-30 points lost)
    var vagueRatio = vagueCount / words;
    var vaguePenalty = Math.min(30, vagueRatio * 200);

    // Anti-gaming: diminishing returns — cap at 5 matches per signal type
    var cappedQuantifiers = Math.min(5, quantifierCount);
    var cappedTechnical = Math.min(5, technicalCount);
    var cappedVerbs = Math.min(5, concreteVerbCount);

    // Anti-gaming: keyword stuffing detection
    var technicalRatio = technicalCount / words;
    var stuffingPenalty = (technicalRatio > 0.3) ? 20 : 0;

    // Coherence check — require at least one actionable verb OR question mark to score above 20
    var hasImperative = text.match(CONCRETE_VERBS) !== null;
    var hasQuestion = /\?/.test(text);
    // Also check for common non-concrete but still actionable verbs
    var hasActionVerb = /\b(explain|describe|write|list|tell|show|find|help|make|give|compare|summarize|analyze|design|plan|review|suggest|recommend|define|outline|clarify)\b/i.test(text);
    var hasAnyAction = hasImperative || hasQuestion || hasActionVerb;
    var coherencePenalty = (!hasAnyAction && words > 3) ? 20 : 0;

    // Positive signals (with diminishing returns)
    var quantifierBonus = Math.min(15, cappedQuantifiers * 5);
    var technicalBonus = Math.min(15, cappedTechnical * 4);
    var entityBonus = Math.min(10, namedEntityCount * 3);
    var verbBonus = Math.min(15, cappedVerbs * 3);
    var fileBonus = Math.min(10, fileRefCount * 5);

    // Role assignment implies a specific domain scope — treat as a specificity signal
    var roleSpecificityBonus = ROLE_ASSIGNMENT.test(text) ? 10 : 0;

    var raw = baseScore + quantifierBonus + technicalBonus + entityBonus + verbBonus + fileBonus + roleSpecificityBonus - vaguePenalty - stuffingPenalty - coherencePenalty;

    // Cap at 50 for prompts under 10 words regardless of keyword density
    if (words < 10) raw = Math.min(50, raw);

    var score = clamp(raw, 0, 100);

    var tips = [];
    var feedbackParts = [];

    if (vagueCount > 2) {
      var firstVague = (text.match(VAGUE_WORDS) || [])[0];
      tips.push("Replace vague words like \"" + (firstVague || "something") + "\" with precise terms.");
      feedbackParts.push("Contains several vague terms.");
    }
    if (quantifierCount === 0) {
      tips.push("Add specific numbers or quantities (e.g., \"3 endpoints\", \"under 200ms\").");
    }
    if (technicalCount === 0 && words > 10) {
      tips.push("Mention the specific domain, subject area, or technology relevant to your request.");
    }
    if (fileRefCount === 0 && words > 15) {
      tips.push("Reference specific files or paths when applicable.");
    }
    if (concreteVerbCount === 0) {
      tips.push("Use precise action verbs (\"analyze\", \"implement\", \"compare\", \"validate\") to direct the model.");
    }

    if (score >= 70) feedbackParts.push("Prompt is specific and well-defined.");
    else if (score >= 45) feedbackParts.push("Moderately specific — could use more concrete details.");
    else feedbackParts.push("Your prompt could use more concrete details to guide the AI.");

    return { name: "Specificity", score: score, feedback: feedbackParts.join(" "), tips: tips };
  }

  // ---------------------------------------------------------------------------
  // 2. Context Engineering Analyzer
  // ---------------------------------------------------------------------------

  function analyzeContextEngineering(text) {
    var words = wordCount(text);
    if (words === 0) {
      return { name: "Context Engineering", score: 0, feedback: "Empty prompt.", tips: ["Provide context about your project and goals."] };
    }

    var signals = 0;
    var maxSignals = 6;

    // Background info (up to 2 signals)
    var bgMatches = countPatterns(text, BACKGROUND_PATTERNS);
    signals += Math.min(2, bgMatches);

    // Role assignment
    if (ROLE_ASSIGNMENT.test(text)) signals += 2; // role+domain is strong context

    // Constraints
    var constraintMatches = countPatterns(text, CONSTRAINT_PATTERNS);
    signals += Math.min(2, constraintMatches);

    // Code blocks / inline code
    var codeBlockCount = countRegex(text, CODE_BLOCK_RE);
    var inlineCodeCount = countRegex(text, INLINE_CODE_RE);
    if (codeBlockCount > 0) signals += 1;
    if (inlineCodeCount > 0) signals += 0.5;

    // Examples
    var exampleMatches = countPatterns(text, EXAMPLE_PATTERNS);
    if (exampleMatches > 0) signals += 1;

    // Markdown section headers show structured context
    var contextHeaders = countRegex(text, /^#{1,4}\s+.+/gm);
    if (contextHeaders >= 2) signals += 1;

    // Length bonus
    if (words > 50 && signals >= 2) signals += 0.5;
    if (words > 100 && signals >= 3) signals += 0.5;

    var ratio = Math.min(1, signals / maxSignals);

    // Length-proportional expectation curve
    var score;
    if (words < 5 && signals === 0) {
      score = 20; // Very short — no context expected but not neutral either
    } else if (words < 15 && signals === 0) {
      score = 35; // Short — context not critical but slightly below neutral
    } else if (words > 30 && signals === 0) {
      score = 15; // Long prompts should have context
    } else {
      score = clamp(ratio * 90 + (words > 20 ? 10 : 0), 0, 100);
    }

    var tips = [];
    var feedbackParts = [];

    if (bgMatches === 0 && words > 15) {
      tips.push("Add relevant background: what domain or subject this is for, the purpose, or key constraints.");
    }
    if (!ROLE_ASSIGNMENT.test(text) && words > 10) {
      tips.push("Assign a role: \"You are a senior backend engineer\" to frame the response perspective.");
    }
    if (constraintMatches === 0 && words > 15) {
      tips.push("State constraints explicitly: \"Must be backward-compatible\" or \"Do not use any external dependencies\".");
    }
    TECHNICAL_TERMS.lastIndex = 0;
    if (codeBlockCount === 0 && inlineCodeCount === 0 && words > 20 && TECHNICAL_TERMS.test(text)) {
      tips.push("Include relevant code snippets or file contents for grounding.");
    }
    if (exampleMatches === 0 && words > 20) {
      tips.push("Provide an example of expected input/output to anchor the response.");
    }

    if (score >= 70) feedbackParts.push("Rich context provided.");
    else if (score >= 40) feedbackParts.push("Some context present but could be more thorough.");
    else feedbackParts.push("Adding context about your goal would help the AI give a better response.");

    return { name: "Context Engineering", score: score, feedback: feedbackParts.join(" "), tips: tips };
  }

  // ---------------------------------------------------------------------------
  // 3. Task Decomposition Analyzer
  // ---------------------------------------------------------------------------

  function analyzeTaskDecomposition(text) {
    var words = wordCount(text);
    if (words === 0) {
      return { name: "Task Decomposition", score: 0, feedback: "Empty prompt.", tips: ["Break your request into clear steps."] };
    }

    // Short prompts — score based on clarity of the single task, not auto-55
    if (words < 15) {
      var hasImperativeOrQ = /\b(create|build|implement|write|explain|describe|list|show|find|make|compare|analyze|design|generate|parse|validate|fix|refactor|optimize|deploy)\b/i.test(text) || /\?/.test(text);
      var shortScore = hasImperativeOrQ ? 50 : 30;
      return {
        name: "Task Decomposition",
        score: shortScore,
        feedback: hasImperativeOrQ
          ? "Short prompt with a clear task — decomposition is less critical."
          : "Short prompt without a clear directive — consider being more specific.",
        tips: ["For more complex tasks, break the request into numbered steps."],
      };
    }

    var numberedItems = countRegex(text, NUMBERED_LIST);
    var bulletItems = countRegex(text, BULLET_LIST);
    var stepPhrases = countRegex(text, STEP_PATTERN);
    var headers = countRegex(text, SECTION_HEADERS);
    var sentences = countRegex(text, MULTI_SENTENCE) + 1;
    var conjunctionChains = countRegex(text, CONJUNCTION_CHAIN);

    // Structure signals (with diminishing returns — cap at 5 per type)
    var cappedNumbered = Math.min(5, numberedItems);
    var cappedBullets = Math.min(5, bulletItems);
    var cappedSteps = Math.min(5, stepPhrases);

    var structureScore =
      Math.min(30, cappedNumbered * 8) +
      Math.min(20, cappedBullets * 5) +
      Math.min(20, cappedSteps * 6) +
      Math.min(15, headers * 8);

    // Anti-gaming: length normalization — structure bonus scales relative to content length
    // Short prompts with lots of structure items get less credit
    if (words < 30 && structureScore > 30) {
      structureScore = Math.round(structureScore * (words / 30));
    }

    // Anti-gaming: empty structure penalty — numbered/bullet items averaging < 3 words each
    if (numberedItems > 0 || bulletItems > 0) {
      var listItems = numberedItems + bulletItems;
      var avgWordsPerItem = words / Math.max(1, listItems);
      if (avgWordsPerItem < 3 && listItems > 2) {
        structureScore = Math.max(0, structureScore - 15);
      }
    }

    // Penalty for long unstructured prompts
    var isLongUnstructured = words > 60 && numberedItems === 0 && bulletItems === 0 && stepPhrases === 0 && headers === 0;
    var ramblingPenalty = isLongUnstructured ? Math.min(30, (words - 60) * 0.3) : 0;

    // Penalty for conjunction chains (tasks jammed together)
    var chainPenalty = Math.min(15, conjunctionChains * 5);

    // Multi-task detection: many sentences without structure
    var multiTaskPenalty = (sentences > 4 && structureScore < 10) ? 10 : 0;

    // Sentence bonus: multiple clear sentences show some decomposition
    var sentenceBonus = Math.min(15, Math.max(0, (sentences - 1) * 5));

    var raw = 30 + structureScore + sentenceBonus - ramblingPenalty - chainPenalty - multiTaskPenalty;
    var score = clamp(raw, 0, 100);

    var tips = [];
    var feedbackParts = [];

    if (numberedItems === 0 && words > 30) {
      tips.push("Use a numbered list to break your request into sequential steps.");
    }
    if (bulletItems === 0 && numberedItems === 0 && words > 30) {
      tips.push("Add bullet points to separate distinct requirements.");
    }
    if (conjunctionChains > 2) {
      tips.push("Replace \"and also...\" chains with separate bullet points for each requirement.");
    }
    if (isLongUnstructured) {
      tips.push("This is a long prompt with no visible structure — add headings or numbered steps.");
    }
    if (headers === 0 && words > 100) {
      tips.push("Use markdown headers (## Context, ## Requirements, ## Output) to organize long prompts.");
    }
    if (stepPhrases === 0 && numberedItems === 0 && words > 40) {
      tips.push("Use sequencing words like \"First... Then... Finally...\" to clarify order of operations.");
    }

    if (score >= 70) feedbackParts.push("Well-structured with clear task breakdown.");
    else if (score >= 40) feedbackParts.push("Some structure present but could be more organized.");
    else feedbackParts.push("Request is unstructured — multiple tasks may be tangled together.");

    return { name: "Task Decomposition", score: score, feedback: feedbackParts.join(" "), tips: tips };
  }

  // ---------------------------------------------------------------------------
  // 4. Iteration Quality Analyzer
  // ---------------------------------------------------------------------------

  function analyzeIterationQuality(text) {
    var words = wordCount(text);
    if (words === 0) {
      return { name: "Iteration Quality", score: 0, feedback: "Empty prompt.", tips: ["Write a prompt to get started."] };
    }

    // Detect if this looks like a refinement prompt
    var hasRefinement = testAny(text, REFINEMENT_PATTERNS);
    var hasPriorRef = testAny(text, PRIOR_OUTPUT_REFS);
    var hasTargetedEdit = testAny(text, TARGETED_EDIT);
    var hasWholesaleRewrite = testAny(text, WHOLESALE_REWRITE);
    var hasLineRef = SPECIFIC_LINE_REF.test(text);

    var isRefinementPrompt = hasRefinement || hasPriorRef || hasTargetedEdit || hasWholesaleRewrite;

    // For initial (non-refinement) prompts, score "iteration-readiness" signals
    // rather than hardcoding 50 — structured prompts score higher because they're
    // easier to iterate on after the first response.
    if (!isRefinementPrompt) {
      var readinessScore = 35; // base for initial prompts

      // Modular structure: numbered steps or phases that can be refined individually
      var hasModularStructure = /\b(first\s*[,:].*then|phase\s+\d|step\s+\d|\d+[.)]\s+)/im.test(text) ||
        countRegex(text, /^\s*\d+[.)]\s+/gm) >= 2;
      if (hasModularStructure) readinessScore += 10;

      // Explicit iteration hooks: language signalling intent to iterate
      var hasIterationHooks = /\b(i'?ll\s+iterate|start\s+with|initial\s+version|draft|v1|first\s+pass|let\s+me\s+know\s+what\s+to\s+improve|we\s+can\s+refine|we'?ll\s+adjust)\b/i.test(text);
      if (hasIterationHooks) readinessScore += 10;

      // Testable criteria: makes output easy to evaluate and refine
      var hasTestableCriteria = /\b(it\s+should\s+(pass|return|produce|output|handle)|verify\s+that|check\s+(if|that|whether)|assert\s+that|expect\s+it\s+to|must\s+(pass|return|produce|satisfy)|should\s+(fail|succeed|throw|log))\b/i.test(text);
      if (hasTestableCriteria) readinessScore += 10;

      // Decomposed sub-tasks: multiple distinct items that can be individually refined
      var subTaskCount = countRegex(text, /^\s*[-*]\s+/gm) + countRegex(text, /^\s*\d+[.)]\s+/gm);
      if (subTaskCount >= 3) readinessScore += 8;

      // Change-friendly language: explicit modularity/extensibility requests
      var hasChangeFriendly = /\b(easy\s+to\s+modify|keep\s+it\s+modular|structure\s+for\s+updates|extensible|pluggable|configurable|swappable|loosely\s+coupled|easy\s+to\s+change|easy\s+to\s+extend)\b/i.test(text);
      if (hasChangeFriendly) readinessScore += 7;

      // Cap initial prompts at 70 — refinement prompts can score higher
      var readScore = clamp(readinessScore, 0, 70);

      var readTips = [];
      if (!hasModularStructure) readTips.push("Use numbered steps or phases so you can iterate on individual parts.");
      if (!hasIterationHooks) readTips.push("Add language like \"start with a draft\" or \"v1\" to signal you plan to iterate.");
      if (!hasTestableCriteria) readTips.push("Include testable criteria (\"it should pass X\", \"verify that Y\") to make refinement easier.");
      if (!hasChangeFriendly) readTips.push("Ask for modular or extensible output so future changes are easier.");

      var readFeedback;
      if (readScore >= 55) readFeedback = "Well-structured for productive iteration.";
      else if (readScore >= 42) readFeedback = "Good foundation — adding testable criteria would make refinement easier.";
      else readFeedback = "Consider structuring your prompt for easy follow-up iteration.";

      return { name: "Iteration Quality", score: readScore, feedback: readFeedback, tips: readTips };
    }

    var signalScore = 0;

    if (hasRefinement) signalScore += 20;
    if (hasPriorRef) signalScore += 15;
    if (hasTargetedEdit) signalScore += 25;
    if (hasLineRef) signalScore += 15;

    // Wholesale rewrite is a weaker signal — less surgical
    if (hasWholesaleRewrite && !hasTargetedEdit) signalScore -= 10;

    var raw = 35 + signalScore;
    var score = clamp(raw, 0, 100);

    var tips = [];
    var feedbackParts = [];

    if (!hasTargetedEdit) {
      tips.push("Be surgical: specify exactly which part to change and leave the rest unchanged.");
    }
    if (!hasPriorRef) {
      tips.push("Reference the specific output you're refining (\"In the function you wrote above...\").");
    }
    if (hasWholesaleRewrite) {
      tips.push("Instead of a full rewrite, pinpoint what's wrong and request targeted fixes.");
    }
    if (!hasLineRef && hasPriorRef) {
      tips.push("Reference specific line numbers or code blocks for precision.");
    }
    if (!hasRefinement) {
      tips.push("Use \"instead of X, do Y\" patterns to clearly communicate the change.");
    }

    if (score >= 70) feedbackParts.push("Targeted, surgical refinement.");
    else if (score >= 45) feedbackParts.push("Decent iteration but could be more specific about what to change.");
    else feedbackParts.push("Refinement is too broad — try pinpointing exactly what needs to change.");

    return { name: "Iteration Quality", score: score, feedback: feedbackParts.join(" "), tips: tips };
  }

  // ---------------------------------------------------------------------------
  // 5. Token Efficiency Analyzer
  // ---------------------------------------------------------------------------

  function analyzeTokenEfficiency(text) {
    var words = wordCount(text);
    if (words === 0) {
      return { name: "Token Efficiency", score: 0, feedback: "Empty prompt.", tips: ["Write a prompt to get started."] };
    }

    // Very short prompts — score based on whether they contain actionable content
    if (words < 5) {
      var hasActionContent = /\b(create|build|implement|write|explain|describe|list|show|find|make|compare|analyze|design|generate|parse|validate|fix|refactor|optimize|deploy)\b/i.test(text) || /\?/.test(text);
      var shortEffScore = hasActionContent ? 75 : 20;
      return {
        name: "Token Efficiency",
        score: shortEffScore,
        feedback: hasActionContent
          ? "Concise and purposeful — every token counts."
          : "Very short but lacks actionable content — concise doesn't mean empty.",
        tips: hasActionContent
          ? ["Good brevity. Consider if more detail would improve the response quality."]
          : ["Add a clear directive or question to make your prompt useful."],
      };
    }

    var fillerCount = countRegex(text, FILLER_WORDS);
    var politenessCount = countRegex(text, EXCESSIVE_POLITENESS);
    var redundantCount = countRegex(text, REDUNDANT_PHRASES);
    var hasPreamble = PREAMBLE_PATTERNS.test(text);
    var repetitions = countRegex(text, REPETITIVE_PHRASES);

    // Anti-gaming: diminishing returns on penalty — cap each signal type
    var cappedPoliteness = Math.min(5, politenessCount);
    var cappedRedundant = Math.min(5, redundantCount);

    var fillerRatio = fillerCount / words;
    var fillerPenalty = Math.min(25, fillerRatio * 250);
    var politenessPenalty = Math.min(15, cappedPoliteness * 5);
    var redundantPenalty = Math.min(20, cappedRedundant * 7);
    var preamblePenalty = hasPreamble ? 5 : 0;
    var repetitionPenalty = Math.min(10, repetitions * 5);

    // Code blocks are high-density content — bonus
    var codeBlocks = countRegex(text, /```[\s\S]*?```/g);
    var codeBonus = Math.min(10, codeBlocks * 5);

    var totalPenalty = fillerPenalty + politenessPenalty + redundantPenalty + preamblePenalty + repetitionPenalty;
    var raw = 75 + codeBonus - totalPenalty;
    var score = clamp(raw, 0, 100);

    var tips = [];
    var feedbackParts = [];

    if (fillerCount > 2) {
      var firstFiller = (text.match(FILLER_WORDS) || [])[0];
      tips.push("Remove filler words like \"" + (firstFiller || "just") + "\" — they add tokens without adding meaning.");
    }
    if (politenessCount > 1) {
      tips.push("Reduce pleasantries — the model doesn't need \"please\" or \"thank you\" to produce better output.");
    }
    if (redundantCount > 0) {
      tips.push("Simplify wordy phrases: \"in order to\" -> \"to\", \"due to the fact that\" -> \"because\".");
    }
    if (hasPreamble) {
      tips.push("Skip the greeting/preamble and jump straight to the request.");
    }
    if (repetitions > 0) {
      tips.push("Remove repeated phrases — state each requirement once clearly.");
    }

    if (score >= 70) feedbackParts.push("Prompt is concise and information-dense.");
    else if (score >= 45) feedbackParts.push("Some wasted tokens on filler and fluff.");
    else feedbackParts.push("Prompt is bloated with filler words and unnecessary phrases.");

    return { name: "Token Efficiency", score: score, feedback: feedbackParts.join(" "), tips: tips };
  }

  // ---------------------------------------------------------------------------
  // 6. Output Specification Analyzer
  // ---------------------------------------------------------------------------

  function analyzeOutputSpecification(text) {
    var words = wordCount(text);
    if (words === 0) {
      return { name: "Output Specification", score: 0, feedback: "Empty prompt.", tips: ["Specify the desired output format."] };
    }

    var signals = 0;
    var maxSignals = 7;

    var hasFormat = testAny(text, FORMAT_PATTERNS);
    var hasLength = testAny(text, LENGTH_CONSTRAINTS);
    var hasStructure = testAny(text, STRUCTURE_DEFINITIONS);
    var hasExample = testAny(text, EXAMPLE_OUTPUT);
    var hasQuality = testAny(text, QUALITY_CRITERIA);
    var hasTone = testAny(text, TONE_STYLE);
    var hasCodeFence = /```[\s\S]*?```/.test(text);

    if (hasFormat) signals += 1.5;
    if (hasLength) signals += 1;
    if (hasStructure) signals += 1;
    if (hasExample) signals += 1.5;
    if (hasQuality) signals += 1;
    if (hasTone) signals += 0.5;
    if (hasCodeFence && hasExample) signals += 0.5;

    var ratio = Math.min(1, signals / maxSignals);

    // Length-proportional expectations
    var raw;
    if (words < 5 && signals === 0) {
      raw = 20; // Very short — output spec is irrelevant
    } else if (words < 10 && signals === 0) {
      raw = 30; // Short — simple questions don't always need output specs
    } else if (words > 30 && signals === 0) {
      raw = 10; // Longer prompts should specify output
    } else {
      raw = 15 + ratio * 80;
    }
    var score = clamp(raw, 0, 100);

    var tips = [];
    var feedbackParts = [];

    if (!hasFormat && words > 10) {
      tips.push("Specify the output format: \"Return as JSON\", \"Format as a markdown table\", etc.");
    }
    if (!hasLength && words > 15) {
      tips.push("Add length constraints: \"in 3 bullet points\", \"under 200 words\".");
    }
    if (!hasStructure && words > 15) {
      tips.push("Define the output structure: expected fields, sections, or organization.");
    }
    if (!hasExample && words > 15) {
      tips.push("Include an example of the desired output to remove ambiguity.");
    }
    if (!hasQuality && words > 20) {
      tips.push("State quality criteria: \"production-ready\", \"with error handling\", \"well-documented\".");
    }
    if (!hasTone && words > 20) {
      tips.push("Specify tone/audience if relevant: \"beginner-friendly\", \"formal\", \"technical\".");
    }

    if (score >= 70) feedbackParts.push("Output is well-specified with clear format and quality expectations.");
    else if (score >= 40) feedbackParts.push("Some output specs present but the model may still guess at format/structure.");
    else feedbackParts.push("Consider specifying the format you'd prefer \u2014 list, summary, detailed explanation, etc.");

    return { name: "Output Specification", score: score, feedback: feedbackParts.join(" "), tips: tips };
  }

  // ---------------------------------------------------------------------------
  // Main Scoring Function
  // ---------------------------------------------------------------------------

  function scorePrompt(text, context) {
    if (!text || typeof text !== "string") {
      text = "";
    }
    text = text.trim();

    // Return a meaningful baseline for empty or very short prompts
    if (text.length < 2) {
      return {
        overall: 0,
        dimensions: {
          specificity: { name: "Specificity", score: 0, feedback: "No prompt provided.", tips: [] },
          contextEngineering: { name: "Context Engineering", score: 0, feedback: "No prompt provided.", tips: [] },
          taskDecomposition: { name: "Task Decomposition", score: 0, feedback: "No prompt provided.", tips: [] },
          iterationQuality: { name: "Iteration Quality", score: 0, feedback: "No prompt provided.", tips: [] },
          tokenEfficiency: { name: "Token Efficiency", score: 0, feedback: "No prompt provided.", tips: [] },
          outputSpecification: { name: "Output Specification", score: 0, feedback: "No prompt provided.", tips: [] },
        },
        promptLength: text.length,
        estimatedTokens: 0,
        timestamp: Date.now(),
      };
    }

    var dimensions = {
      specificity: analyzeSpecificity(text),
      contextEngineering: analyzeContextEngineering(text),
      taskDecomposition: analyzeTaskDecomposition(text),
      iterationQuality: analyzeIterationQuality(text),
      tokenEfficiency: analyzeTokenEfficiency(text),
      outputSpecification: analyzeOutputSpecification(text),
    };

    // Multi-turn context boost: if we're in a conversation (turnNumber > 1)
    // and iteration quality returned neutral 50 (not a detected refinement),
    // give a small boost since the user IS iterating even if text doesn't show it
    if (context && context.turnNumber > 1 && dimensions.iterationQuality.score === 50) {
      dimensions.iterationQuality.score = 55;
      dimensions.iterationQuality.feedback = "Multi-turn conversation detected. Slight boost applied.";
    }

    // Weighted overall score
    var overall = 0;
    var dimKeys = Object.keys(dimensions);
    for (var i = 0; i < dimKeys.length; i++) {
      var key = dimKeys[i];
      overall += dimensions[key].score * (WEIGHTS[key] || 0);
    }
    overall = Math.round(clamp(overall, 0, 100));

    // Coherent Intent Floor: prevents discouraging scores for valid prompts
    // with clear intent. Individual dimension scores remain unchanged for
    // educational value — only the overall score gets lifted.
    var wc = wordCount(text);
    var hasIntentVerb = INTENT_VERBS.test(text);
    var hasTopic = wc >= 4;

    if (hasIntentVerb && hasTopic) {
      var floor = 0;
      if (wc >= 15) floor = 38;
      else if (wc >= 8) floor = 35;
      else floor = 32;

      // Bonus for identifiable subject (named entity or domain keyword).
      // Note: NAMED_ENTITIES has the g flag, so use countRegex (match-based)
      // instead of .test() to avoid lastIndex statefulness.
      if (countRegex(text, NAMED_ENTITIES) > 0 || DOMAIN_KEYWORDS.test(text)) {
        floor += 4;
      }

      if (overall < floor) {
        overall = floor;
      }
    }

    return {
      overall: overall,
      dimensions: dimensions,
      promptLength: text.length,
      estimatedTokens: estimateTokens(text),
      timestamp: Date.now(),
    };
  }

  // ---------------------------------------------------------------------------
  // Quick Tip Generator (rotates tips across calls)
  // ---------------------------------------------------------------------------

  var _tipIndex = 0;

  function getQuickTip(scoreResult) {
    if (!scoreResult || !scoreResult.dimensions) {
      return "Start by writing a clear, specific prompt.";
    }

    // Collect all tips from dimensions scoring below 70, sorted weakest first
    var allTips = [];
    var dimKeys = Object.keys(scoreResult.dimensions);
    var dimEntries = [];
    for (var i = 0; i < dimKeys.length; i++) {
      dimEntries.push({ key: dimKeys[i], dim: scoreResult.dimensions[dimKeys[i]] });
    }
    dimEntries.sort(function (a, b) { return a.dim.score - b.dim.score; });

    for (var j = 0; j < dimEntries.length; j++) {
      var dim = dimEntries[j].dim;
      if (dim.score < 70 && dim.tips && dim.tips.length > 0) {
        for (var k = 0; k < dim.tips.length; k++) {
          allTips.push(dim.tips[k]);
        }
      }
    }

    if (allTips.length > 0) {
      var tip = allTips[_tipIndex % allTips.length];
      _tipIndex++;
      return tip;
    }

    // Fallback tips by score range
    if (scoreResult.overall >= 80) {
      return "Great prompt! Consider adding examples for even better results.";
    } else if (scoreResult.overall >= 60) {
      return "Solid prompt. Try specifying the exact output format you want.";
    } else if (scoreResult.overall >= 40) {
      return "Add more context, constraints, and specify the output format.";
    } else {
      return "Be more specific: state what you want, the format, and any constraints.";
    }
  }

  // ---------------------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------------------

  var PromptScorer = { scorePrompt: scorePrompt, getQuickTip: getQuickTip, isPrompt: isPrompt };

  if (typeof globalThis !== "undefined") {
    globalThis.PromptScorer = PromptScorer;
  }
  if (typeof self !== "undefined") {
    self.PromptScorer = PromptScorer;
  }
})();
