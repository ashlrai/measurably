/**
 * Measurably Prompt Improver (Vanilla JS)
 *
 * Takes a raw prompt and its score result, then produces a genuinely
 * improved version by restructuring the actual prompt text into a clear,
 * specific, natural-language request. Runs entirely locally.
 *
 * The improvement is guided by which scoring dimensions are weakest,
 * and the prompt's detected domain (code, writing, data, general).
 *
 * Key principle: Produce natural prose, never append markdown template
 * sections like "## Constraints" or "## Expected Output".
 *
 * Exported via self.PromptImprover.
 */

(function () {
  "use strict";

  // ---------------------------------------------------------------------------
  // Per-tool input length limits
  // ---------------------------------------------------------------------------

  var TOOL_MAX_LENGTHS = {
    chatgpt: 4000,
    claude: 16000,
    gemini: 8000,
    grok: 4000,
    deepseek: 8000,
    perplexity: 4000,
    "github-copilot": 4000,
    "microsoft-copilot": 4000,
    "openai-codex": 8000,
  };

  // ---------------------------------------------------------------------------
  // Domain detection
  // ---------------------------------------------------------------------------

  var DOMAIN_PATTERNS = {
    code: /\b(function|class|component|implement|build|create|code|script|api|endpoint|debug|refactor|optimize|deploy|migrate|compile|parse|render|authentication|database|server|client|frontend|backend|fullstack|algorithm|data\s+structure|typescript|javascript|python|react|css|html|sql|rust|golang|java|ruby|swift|kotlin|docker|kubernetes|aws|supabase|prisma|nextjs|express|django|flask)\b/i,
    writing: /\b(write|draft|essay|article|blog|email|letter|copy|content|summarize|rewrite|edit|proofread|translate|outline|brief|pitch|proposal|report|documentation|readme|changelog|release\s+notes|user\s+guide|tutorial|blog\s*post|whitepaper|newsletter)\b/i,
    data: /\b(data|analysis|chart|report|metrics|statistics|dashboard|csv|spreadsheet|visualization|graph|trend|forecast|predict|model|regression|classification|clustering|aggregate|pivot|sql\s+query|query|etl|pipeline)\b/i,
    research: /\b(research|compare|evaluate|assess|review|pros\s+and\s+cons|advantages|disadvantages|alternatives|benchmark|trade-?offs?|analysis|investigate|explore|survey|literature|study)\b/i,
    creative: /\b(story|poem|song|joke|creative|fiction|character|dialogue|narrative|script|screenplay|game\s+design|world\s*build|brainstorm|ideate|imagine)\b/i,
  };

  function detectDomain(text) {
    var scores = {};
    for (var key in DOMAIN_PATTERNS) {
      var matches = text.match(DOMAIN_PATTERNS[key]);
      scores[key] = matches ? matches.length : 0;
    }
    var best = "general";
    var bestCount = 0;
    for (var d in scores) {
      if (scores[d] > bestCount) {
        bestCount = scores[d];
        best = d;
      }
    }
    return bestCount > 0 ? best : "general";
  }

  // ---------------------------------------------------------------------------
  // Filler/preamble cleaning
  // ---------------------------------------------------------------------------

  var REPLACEMENTS = [
    { regex: /^(hi|hey|hello|greetings)[,!.\s]*/i, replacement: "" },
    { regex: /^(dear\s+ai|dear\s+assistant)[,!.\s]*/i, replacement: "" },
    { regex: /\bi was wondering if you could\b/gi, replacement: "" },
    { regex: /\bi would like you to\b/gi, replacement: "" },
    { regex: /\bi want you to\b/gi, replacement: "" },
    { regex: /\bi need you to\b/gi, replacement: "" },
    { regex: /\bcan you please\b/gi, replacement: "" },
    { regex: /\bcould you please\b/gi, replacement: "" },
    { regex: /\bplease help me\b/gi, replacement: "" },
    { regex: /\bwould you be so kind as to\b/gi, replacement: "" },
    { regex: /\bif you don't mind\b/gi, replacement: "" },
    { regex: /\bin order to\b/gi, replacement: "to" },
    { regex: /\bdue to the fact that\b/gi, replacement: "because" },
    { regex: /\bat this point in time\b/gi, replacement: "now" },
    { regex: /\bfor the purpose of\b/gi, replacement: "to" },
    { regex: /\bin the event that\b/gi, replacement: "if" },
    { regex: /\bit is important to note that\b/gi, replacement: "" },
    { regex: /\bas a matter of fact\b/gi, replacement: "" },
    { regex: /\bthe thing is\b/gi, replacement: "" },
    { regex: /\bwhat i mean is\b/gi, replacement: "" },
    { regex: /\bwhat i'm trying to say is\b/gi, replacement: "" },
  ];

  function cleanFiller(text) {
    var result = text;
    for (var i = 0; i < REPLACEMENTS.length; i++) {
      result = result.replace(REPLACEMENTS[i].regex, REPLACEMENTS[i].replacement);
    }
    result = result.replace(/\s{2,}/g, " ").trim();
    if (result.length > 0 && result[0] !== result[0].toUpperCase()) {
      result = result.charAt(0).toUpperCase() + result.slice(1);
    }
    return result;
  }

  // ---------------------------------------------------------------------------
  // Vague verb upgrades — replace weak verbs with stronger directives
  // ---------------------------------------------------------------------------

  var VAGUE_VERB_MAP = [
    { regex: /^tell\s+me\s+(all\s+)?about\b/i, replacement: "Explain" },
    { regex: /^give\s+me\s+(some\s+)?(info|information)\s+(on|about)\b/i, replacement: "Describe" },
    { regex: /^talk\s+about\b/i, replacement: "Analyze" },
    { regex: /^do\s+(something|stuff)\s+(with|about|on)\b/i, replacement: "Work on" },
    { regex: /^help\s+(me\s+)?(with|understand)\b/i, replacement: "Explain" },
    { regex: /^what\s+is\b/i, replacement: "Define and explain" },
    { regex: /^what\s+are\b/i, replacement: "List and explain" },
    { regex: /^how\s+do\s+i\b/i, replacement: "Provide step-by-step instructions for how to" },
    { regex: /^how\s+does\b/i, replacement: "Explain the mechanism by which" },
  ];

  function upgradeVerb(text) {
    for (var i = 0; i < VAGUE_VERB_MAP.length; i++) {
      if (VAGUE_VERB_MAP[i].regex.test(text)) {
        return text.replace(VAGUE_VERB_MAP[i].regex, VAGUE_VERB_MAP[i].replacement);
      }
    }
    return text;
  }

  // ---------------------------------------------------------------------------
  // Extract subject/topic from a prompt for scope injection
  // ---------------------------------------------------------------------------

  function extractSubject(text) {
    // Try to pull the main topic — everything after the verb phrase
    var match = text.match(/(?:about|regarding|on|for|of)\s+(.+?)(?:\.|$)/i);
    if (match) return match[1].trim();
    // Fallback: just take the last significant noun phrase
    var words = text.split(/\s+/);
    if (words.length <= 3) return text;
    return words.slice(Math.max(0, words.length - 4)).join(" ");
  }

  // ---------------------------------------------------------------------------
  // Domain-specific scope injectors
  // ---------------------------------------------------------------------------

  function buildScopeClause(domain, subject) {
    switch (domain) {
      case "code":
        return ", including implementation approach, error handling, and performance considerations";
      case "writing":
        return ", covering key points, structure, and tone appropriate for the target audience";
      case "data":
        return ", including relevant metrics, data sources, and actionable insights";
      case "research":
        return ", covering current evidence, key arguments on each side, and practical implications";
      case "creative":
        return ", with vivid details, compelling narrative arc, and distinctive voice";
      default:
        return ", covering the most important aspects with specific examples and practical takeaways";
    }
  }

  // ---------------------------------------------------------------------------
  // Domain-specific output expectations (as natural prose, not markdown)
  // ---------------------------------------------------------------------------

  function buildOutputExpectation(domain) {
    switch (domain) {
      case "code":
        return "Include working code with brief comments, error handling, and a usage example.";
      case "writing":
        return "Structure the response with clear sections, lead with the key takeaway, and keep paragraphs concise.";
      case "data":
        return "Present findings with specific numbers, distinguish observations from insights, and highlight actionable recommendations.";
      case "research":
        return "Organize the comparison with clear criteria, present evidence for each position, and include a recommendation with reasoning.";
      case "creative":
        return "Focus on vivid, specific details and show rather than tell.";
      default:
        return "Organize the response clearly, lead with the most important information, and include specific examples.";
    }
  }

  // ---------------------------------------------------------------------------
  // Domain-specific constraint clauses (inline, not sections)
  // ---------------------------------------------------------------------------

  function buildConstraintClause(domain) {
    switch (domain) {
      case "code":
        return " Keep the solution simple, readable, and production-ready.";
      case "writing":
        return " Use active voice and keep each paragraph focused on one idea.";
      case "data":
        return " Cite specific data points and flag any assumptions.";
      case "research":
        return " Be objective and distinguish well-supported claims from speculation.";
      default:
        return " Be concrete and actionable rather than generic.";
    }
  }

  // ---------------------------------------------------------------------------
  // Main improve function
  // ---------------------------------------------------------------------------

  function improve(originalText, scoreResult, toolName) {
    if (!originalText || !scoreResult || !scoreResult.dimensions) {
      return null;
    }

    var text = originalText.trim();
    if (text.length < 5) return null;

    // If score is already good, no improvement needed
    if (scoreResult.overall >= 75) {
      return null;
    }

    var dims = scoreResult.dimensions;
    var changes = [];
    var domain = detectDomain(text);

    // Clean filler and upgrade verb
    var core = cleanFiller(text);
    if (core !== text.trim()) changes.push("Removed filler words");

    var upgraded = upgradeVerb(core);
    if (upgraded !== core) {
      core = upgraded;
      changes.push("Strengthened directive verb");
    }

    // Remove trailing period for composition
    core = core.replace(/\.\s*$/, "");

    var specScore = getScore(dims.specificity);
    var ctxScore = getScore(dims.contextEngineering);
    var outputScore = getScore(dims.outputSpecification);
    var decompScore = getScore(dims.taskDecomposition);

    // --- Build the improved prompt as natural prose ---

    var parts = [];

    // Start with the core ask, potentially with scope injection
    if (specScore < 50) {
      var subject = extractSubject(core);
      var scope = buildScopeClause(domain, subject);
      // Inject scope into the core ask
      parts.push(core + scope + ".");
      changes.push("Added specific scope");
    } else {
      // Ensure it ends with a period
      parts.push(core + (/[.!?]$/.test(core) ? "" : "."));
    }

    // Add context/constraint hints as inline prose (not markdown sections)
    if (ctxScore < 45 && specScore < 55) {
      parts.push(buildConstraintClause(domain));
      changes.push("Added inline constraints");
    }

    // Add output expectation as a natural sentence
    if (outputScore < 45) {
      parts.push(buildOutputExpectation(domain));
      changes.push("Added output expectations");
    }

    // If the prompt has multiple tasks, help structure them
    if (decompScore < 40 && text.split(/\s+/).length > 30) {
      // For long prompts, add a structuring hint
      parts.push("Address each aspect in a separate section with clear headings.");
      changes.push("Added structure guidance");
    }

    // --- Assemble ---

    var result = parts.join(" ").replace(/\s{2,}/g, " ").trim();

    // Don't return if nothing meaningful changed
    if (result === text.trim() || changes.length === 0) {
      return null;
    }

    // Validate against tool-specific limits
    if (toolName && TOOL_MAX_LENGTHS[toolName]) {
      var maxLen = TOOL_MAX_LENGTHS[toolName];
      if (result.length > maxLen) {
        // Trim from the end (output/constraint clauses are least critical)
        result = parts.slice(0, -1).join(" ").replace(/\s{2,}/g, " ").trim();
        if (result.length > maxLen) {
          result = parts[0]; // Just the improved core
        }
      }
    }

    return {
      improved: result,
      changes: changes,
      originalLength: text.length,
      improvedLength: result.length,
      domain: domain,
    };
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function getScore(dim) {
    if (!dim) return 100;
    if (typeof dim === "number") return dim;
    return dim.score || 100;
  }

  // ---------------------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------------------

  var PromptImprover = { improve: improve };

  if (typeof globalThis !== "undefined") {
    globalThis.PromptImprover = PromptImprover;
  }
  if (typeof self !== "undefined") {
    self.PromptImprover = PromptImprover;
  }
})();
