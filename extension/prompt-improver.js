/**
 * Measurably Prompt Improver (Vanilla JS)
 *
 * Takes a raw prompt and its score result, then produces a genuinely
 * improved version by restructuring, adding missing context, constraints,
 * output specifications, and removing filler. Runs entirely locally.
 *
 * The improvement is guided by which scoring dimensions are weakest,
 * and the prompt's detected domain (code, writing, data, general).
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
  // Filler/preamble cleaning (same as before, these work well)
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
  // Extract the core task from a prompt
  // ---------------------------------------------------------------------------

  function extractCoreTask(text) {
    // Remove greetings and filler to get the actual ask
    var core = cleanFiller(text);
    // Remove trailing periods for cleaner composition
    core = core.replace(/\.\s*$/, "");
    return core;
  }

  // ---------------------------------------------------------------------------
  // Role prefixes by domain
  // ---------------------------------------------------------------------------

  var ROLE_BY_DOMAIN = {
    code: "You are a senior software engineer with expertise in clean, production-ready code.",
    writing: "You are an experienced writer who produces clear, engaging, and well-structured content.",
    data: "You are a data analyst skilled at extracting actionable insights from complex datasets.",
    research: "You are a thorough researcher who evaluates evidence objectively and presents balanced findings.",
    creative: "You are a creative writer with a distinctive voice and strong storytelling instincts.",
    general: "",
  };

  // ---------------------------------------------------------------------------
  // Context section builders (triggered by weak dimension scores)
  // ---------------------------------------------------------------------------

  function needsContextSection(text) {
    // Check if the prompt already has background/context
    return !/\b(i'm\s+(working|building)|we're\s+(building|working)|the\s+project|background|context)\s*:/i.test(text) &&
           !/^#{1,4}\s+(context|background)/im.test(text);
  }

  function buildContextHint(text, domain) {
    switch (domain) {
      case "code":
        return "\n\n## Context\n[Describe your tech stack, project type, and relevant constraints here]";
      case "writing":
        return "\n\n## Context\nAudience: [target reader]\nTone: [formal/casual/technical]\nLength: [word count or format]";
      case "data":
        return "\n\n## Context\nDataset: [describe your data source, format, and size]\nGoal: [what decision or insight should this support?]";
      case "research":
        return "\n\n## Context\nPurpose: [why you need this research]\nScope: [what should be included/excluded]";
      default:
        return "\n\n## Context\n[Add relevant background about your situation, goals, and constraints]";
    }
  }

  // ---------------------------------------------------------------------------
  // Output specification builders
  // ---------------------------------------------------------------------------

  function hasOutputSpec(text) {
    return /\b(format|return\s+as|respond\s+with|give\s+me\s+a|as\s+json|as\s+a\s+table|as\s+a\s+list|in\s+markdown|bullet|numbered|include|with\s+examples?|show\s+me)\b/i.test(text);
  }

  function buildOutputSpec(text, domain) {
    switch (domain) {
      case "code":
        return "\n\n## Expected Output\n- Working, production-ready code\n- Brief inline comments for non-obvious logic\n- Include error handling for edge cases\n- Add a usage example showing how to call the code";
      case "writing":
        return "\n\n## Format\n- Use clear headings and short paragraphs\n- Lead with the key takeaway\n- Include a brief summary at the end";
      case "data":
        return "\n\n## Expected Output\n- Present key findings first with supporting data\n- Include relevant numbers and percentages\n- Highlight actionable insights separately from observations";
      case "research":
        return "\n\n## Expected Output\n- Organized comparison with clear criteria\n- Pros and cons for each option\n- A recommendation with reasoning";
      case "creative":
        return "\n\n## Format\n- Focus on vivid, specific details over generic descriptions\n- Show don't tell where possible";
      default:
        return "\n\n## Expected Output\n- Organize the response with clear sections\n- Lead with the most important information\n- Be specific and actionable";
    }
  }

  // ---------------------------------------------------------------------------
  // Task decomposition: restructure into clear steps
  // ---------------------------------------------------------------------------

  function hasStructure(text) {
    return /^\s*\d+[.)]\s/m.test(text) ||
           /^\s*[-*]\s/m.test(text) ||
           /^#{1,4}\s+/m.test(text);
  }

  function decomposeTask(text) {
    // Split on sentence boundaries and conjunctions
    var parts = text
      .split(/(?<=[.!?])\s+|\s+(?:and\s+(?:then|also)\s+|also\s+|additionally\s+|then\s+|next\s+|finally\s+)/i)
      .filter(function (s) { return s.trim().length > 5; });

    if (parts.length < 2) return null;

    // Only decompose if there are distinct tasks
    var steps = parts.map(function (s, i) {
      var cleaned = s.trim();
      // Remove leading conjunctions
      cleaned = cleaned.replace(/^(and|but|then|also|next|finally|additionally)\s+/i, "");
      // Capitalize
      if (cleaned.length > 0) {
        cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
      }
      // Ensure period at end
      if (!/[.!?]$/.test(cleaned)) cleaned += ".";
      return (i + 1) + ". " + cleaned;
    });

    return steps.join("\n");
  }

  // ---------------------------------------------------------------------------
  // Constraint injection for specificity boost
  // ---------------------------------------------------------------------------

  function hasConstraints(text) {
    return /\b(must|must\s+not|do\s+not|don't|ensure|make\s+sure|constraint|requirement|limit|avoid|only\s+use|prefer)\b/i.test(text);
  }

  function buildConstraints(text, domain) {
    switch (domain) {
      case "code":
        return "\n\n## Constraints\n- Follow established patterns in the codebase\n- Handle error cases gracefully\n- Keep the solution simple and readable";
      case "writing":
        return "\n\n## Constraints\n- Avoid jargon unless writing for a technical audience\n- Keep paragraphs focused on one idea each\n- Use active voice";
      case "data":
        return "\n\n## Constraints\n- Cite specific numbers from the data\n- Distinguish correlation from causation\n- Flag any assumptions or data limitations";
      default:
        return "\n\n## Constraints\n- Be specific and concrete, not generic\n- Focus on practical, actionable advice\n- Prioritize quality over quantity";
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

    // Extract and clean the core ask
    var coreTask = extractCoreTask(text);

    // ---------------------------------------------------------------------------
    // Build the improved prompt from sections
    // ---------------------------------------------------------------------------

    var sections = [];

    // Section 1: Role prefix (if context engineering is weak)
    var ctxScore = getScore(dims.contextEngineering);
    var hasExistingRole = /\b(you\s+are\s+a|act\s+as\s+a|as\s+a\s+senior|as\s+an?\s+expert)\b/i.test(coreTask);
    if (ctxScore < 45 && !hasExistingRole && ROLE_BY_DOMAIN[domain]) {
      sections.push(ROLE_BY_DOMAIN[domain]);
      changes.push("Added expert role framing");
    }

    // Section 2: The core task (cleaned of filler)
    var taskSection = coreTask;

    // If task decomposition is weak and the prompt has multiple tasks, restructure
    var decompScore = getScore(dims.taskDecomposition);
    if (decompScore < 50 && !hasStructure(coreTask)) {
      var words = coreTask.split(/\s+/).filter(Boolean).length;
      if (words > 25) {
        var decomposed = decomposeTask(coreTask);
        if (decomposed) {
          taskSection = "## Task\n" + decomposed;
          changes.push("Broke task into clear steps");
        }
      }
    }

    // If specificity is weak, upgrade vague parts
    var specScore = getScore(dims.specificity);
    if (specScore < 50) {
      // Replace vague words with specific placeholders
      var VAGUE_UPGRADES = [
        { regex: /\bsomething\b/gi, hint: "[specify what]" },
        { regex: /\bstuff\b/gi, hint: "[specify what]" },
        { regex: /\bthings\b/gi, hint: "[list specific items]" },
        { regex: /\bsomehow\b/gi, hint: "[describe the approach]" },
        { regex: /\bwhatever\b/gi, hint: "[specify criteria]" },
        { regex: /\ba\s+bit\b/gi, hint: "[specify amount]" },
        { regex: /\bpretty\s+much\b/gi, hint: "[be precise]" },
      ];
      for (var v = 0; v < VAGUE_UPGRADES.length; v++) {
        var before = taskSection;
        taskSection = taskSection.replace(VAGUE_UPGRADES[v].regex, VAGUE_UPGRADES[v].hint);
        if (taskSection !== before) changes.push("Flagged vague term for specificity");
      }
    }

    sections.push(taskSection);

    // Section 3: Context (if context engineering is weak and no existing context)
    if (ctxScore < 40 && needsContextSection(text)) {
      sections.push(buildContextHint(text, domain));
      changes.push("Added context template");
    }

    // Section 4: Constraints (if specificity or context is weak and none exist)
    if ((specScore < 45 || ctxScore < 45) && !hasConstraints(text)) {
      sections.push(buildConstraints(text, domain));
      changes.push("Added constraints");
    }

    // Section 5: Output specification (if output spec is weak)
    var outputScore = getScore(dims.outputSpecification);
    if (outputScore < 45 && !hasOutputSpec(text)) {
      sections.push(buildOutputSpec(text, domain));
      changes.push("Added output format specification");
    }

    // ---------------------------------------------------------------------------
    // Assemble final prompt
    // ---------------------------------------------------------------------------

    var result = sections.join("\n").replace(/\n{3,}/g, "\n\n").trim();

    // Don't return if nothing meaningful changed
    if (result === text.trim() || changes.length === 0) {
      return null;
    }

    // Validate against tool-specific limits
    if (toolName && TOOL_MAX_LENGTHS[toolName]) {
      var maxLen = TOOL_MAX_LENGTHS[toolName];
      if (result.length > maxLen) {
        // Strip the least important sections (constraints first, then context)
        var trimmed = sections.slice(0, -1).join("\n").replace(/\n{3,}/g, "\n\n").trim();
        if (trimmed.length > maxLen) {
          trimmed = sections.slice(0, -2).join("\n").replace(/\n{3,}/g, "\n\n").trim();
        }
        result = trimmed || coreTask;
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
