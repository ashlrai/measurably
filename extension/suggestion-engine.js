/**
 * Measurably Suggestion Engine v2 — Contextual Suggestions
 *
 * Analyzes the actual prompt text to generate specific, actionable suggestions
 * instead of generic templates. Falls back to improved templates when the prompt
 * is too short to analyze.
 *
 * Exported via self.SuggestionEngine.
 */

(function () {
  "use strict";

  // ---------------------------------------------------------------------------
  // Dimension metadata: labels, SVG icons, colors
  // ---------------------------------------------------------------------------

  var ICONS = {
    specificity: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.5"/><circle cx="8" cy="8" r="2.5" fill="currentColor"/><line x1="8" y1="0.5" x2="8" y2="3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><line x1="8" y1="13" x2="8" y2="15.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><line x1="0.5" y1="8" x2="3" y2="8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><line x1="13" y1="8" x2="15.5" y2="8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    contextEngineering: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M8 1L1.5 5L8 9L14.5 5L8 1Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M1.5 8L8 12L14.5 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M1.5 11L8 15L14.5 11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    taskDecomposition: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><rect x="1" y="1.5" width="3" height="3" rx="0.75" stroke="currentColor" stroke-width="1.3"/><line x1="6.5" y1="3" x2="15" y2="3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><rect x="1" y="6.5" width="3" height="3" rx="0.75" stroke="currentColor" stroke-width="1.3"/><line x1="6.5" y1="8" x2="15" y2="8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><rect x="1" y="11.5" width="3" height="3" rx="0.75" stroke="currentColor" stroke-width="1.3"/><line x1="6.5" y1="13" x2="12" y2="13" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    iterationQuality: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M2 8a6 6 0 0110.5-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M14 8a6 6 0 01-10.5 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><polyline points="12 1.5 12.5 4 10 4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><polyline points="4 14.5 3.5 12 6 11.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    tokenEfficiency: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M2.5 12a6.5 6.5 0 1111 0" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><line x1="8" y1="11" x2="10.5" y2="5.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="11" r="1.25" fill="currentColor"/></svg>',
    outputSpecification: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><rect x="2" y="1" width="12" height="14" rx="2" stroke="currentColor" stroke-width="1.5"/><line x1="5" y1="5" x2="11" y2="5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><line x1="5" y1="8" x2="11" y2="8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><line x1="5" y1="11" x2="9" y2="11" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  };

  var DIMENSION_COLORS = {
    specificity: "#06b6d4",
    contextEngineering: "#8b5cf6",
    taskDecomposition: "#f59e0b",
    iterationQuality: "#10b981",
    tokenEfficiency: "#ec4899",
    outputSpecification: "#0d9488",
  };

  var DIMENSION_META = {
    specificity: { displayName: "Specificity", shortName: "Spec", icon: ICONS.specificity, color: DIMENSION_COLORS.specificity },
    contextEngineering: { displayName: "Context", shortName: "Ctx", icon: ICONS.contextEngineering, color: DIMENSION_COLORS.contextEngineering },
    taskDecomposition: { displayName: "Decomposition", shortName: "Dec", icon: ICONS.taskDecomposition, color: DIMENSION_COLORS.taskDecomposition },
    iterationQuality: { displayName: "Iteration", shortName: "Iter", icon: ICONS.iterationQuality, color: DIMENSION_COLORS.iterationQuality },
    tokenEfficiency: { displayName: "Efficiency", shortName: "Eff", icon: ICONS.tokenEfficiency, color: DIMENSION_COLORS.tokenEfficiency },
    outputSpecification: { displayName: "Output Spec", shortName: "Out", icon: ICONS.outputSpecification, color: DIMENSION_COLORS.outputSpecification },
  };

  // ---------------------------------------------------------------------------
  // Prompt analysis patterns
  // ---------------------------------------------------------------------------

  var TECH_PATTERNS = [
    { regex: /\b(react|vue|angular|svelte|next\.?js|nuxt|remix)\b/i, tech: "framework" },
    { regex: /\b(python|javascript|typescript|rust|go|java|ruby|php|c\+\+|swift|kotlin)\b/i, tech: "language" },
    { regex: /\b(api|endpoint|rest|graphql|grpc)\b/i, tech: "api" },
    { regex: /\b(bug|error|crash|exception|issue|broken|fix)\b/i, tech: "debugging" },
    { regex: /\b(test|spec|jest|pytest|mocha|cypress)\b/i, tech: "testing" },
    { regex: /\b(deploy|ci\/cd|docker|kubernetes|aws|vercel|netlify)\b/i, tech: "devops" },
    { regex: /\b(database|sql|postgres|mysql|mongo|supabase|firebase)\b/i, tech: "database" },
    { regex: /\b(css|style|tailwind|layout|responsive|design)\b/i, tech: "styling" },
  ];

  var DOMAIN_PATTERNS = [
    { regex: /\b(physics|chemistry|biology|astronomy|astrophysics|neuroscience|geology|ecology)\b/i, domain: "science" },
    { regex: /\b(business|marketing|finance|investment|startup|revenue|strategy|market)\b/i, domain: "business" },
    { regex: /\b(legal|law|contract|regulation|compliance|statute|litigation)\b/i, domain: "legal" },
    { regex: /\b(write|essay|article|story|novel|blog|copywriting|content|narrative)\b/i, domain: "writing" },
    { regex: /\b(medical|health|diagnosis|treatment|symptoms|clinical|patient|therapy)\b/i, domain: "medical" },
    { regex: /\b(history|philosophy|economics|sociology|psychology|anthropology)\b/i, domain: "academia" },
    { regex: /\b(gaming|game|minecraft|roblox|fortnite|esports|multiplayer|rpg|mmo|steam|playstation|xbox|nintendo)\b/i, domain: "gaming" },
    { regex: /\b(cooking|recipe|ingredient|cuisine|baking|meal|diet|nutrition)\b/i, domain: "food" },
    { regex: /\b(travel|vacation|destination|tourism|flight|hotel|itinerary)\b/i, domain: "travel" },
  ];

  var PROMPT_TYPES = {
    exploratory: /\b(learn|understand|explore|discover|tell me about|what is|overview|introduction|getting started|basics|fundamentals|deep dive|landscape|teach me|educate me|walk me through the)\b/i,
    question: /^(how|what|why|when|where|can|could|would|should|is|are|do|does)\b/i,
    instruction: /^(create|build|write|make|implement|add|set up|generate|design)\b/i,
    debugging: /\b(fix|debug|error|issue|broken|not working|fails|crash)\b/i,
    refactor: /\b(refactor|improve|optimize|clean up|simplify|restructure)\b/i,
    explain: /\b(explain|describe|walk me through|help me understand)\b/i,
  };

  function analyzePrompt(text) {
    if (!text || text.length < 10) return null;

    var lower = text.toLowerCase();
    var analysis = {
      techs: [],
      type: "general",
      hasVersions: /v?\d+\.\d+/.test(text),
      hasExamples: /\b(example|e\.g\.|for instance|such as|like this)\b/i.test(text),
      hasConstraints: /\b(must|should not|don't|avoid|only|at most|at least|limit|constraint)\b/i.test(text),
      hasOutputFormat: /\b(json|markdown|table|list|csv|xml|yaml|html|code block|format)\b/i.test(text),
      hasSteps: /\b(step|first|then|next|finally|1\.|2\.)\b/i.test(text),
      hasRole: /\b(you are|act as|as a|expert|senior|experienced)\b/i.test(text),
      wordCount: text.split(/\s+/).length,
    };

    // Detect technologies
    for (var i = 0; i < TECH_PATTERNS.length; i++) {
      var p = TECH_PATTERNS[i];
      var match = text.match(p.regex);
      if (match) {
        analysis.techs.push({ type: p.tech, name: match[0] });
      }
    }

    // Detect non-tech domain
    analysis.domain = null;
    for (var j = 0; j < DOMAIN_PATTERNS.length; j++) {
      if (DOMAIN_PATTERNS[j].regex.test(text)) {
        analysis.domain = DOMAIN_PATTERNS[j].domain;
        break;
      }
    }

    // Detect prompt type
    for (var type in PROMPT_TYPES) {
      if (PROMPT_TYPES[type].test(text)) {
        analysis.type = type;
        break;
      }
    }

    return analysis;
  }

  // ---------------------------------------------------------------------------
  // Contextual suggestion generators
  // ---------------------------------------------------------------------------

  function getContextualSuggestion(dimKey, score, analysis) {
    if (!analysis) return getFallbackSuggestion(dimKey);

    switch (dimKey) {
      case "specificity":
        return getSpecificitySuggestion(analysis);
      case "contextEngineering":
        return getContextSuggestion(analysis);
      case "taskDecomposition":
        return getDecompositionSuggestion(analysis);
      case "iterationQuality":
        return getIterationSuggestion(analysis);
      case "tokenEfficiency":
        return getEfficiencySuggestion(analysis);
      case "outputSpecification":
        return getOutputSuggestion(analysis);
      default:
        return getFallbackSuggestion(dimKey);
    }
  }

  function getSpecificitySuggestion(a) {
    if (a.type === "exploratory") {
      if (a.domain) {
        return "Try narrowing to a specific aspect \u2014 e.g. a particular era, event, or sub-topic within " + a.domain;
      }
      return "Good start! Try narrowing to a specific aspect or time period for a more focused response";
    }
    if (a.type === "debugging" && !a.hasVersions) {
      return "Include the error message and what you expected to happen";
    }
    if (a.techs.length > 0 && !a.hasVersions) {
      return "Mention your " + a.techs[0].name + " version and project setup";
    }
    if (a.type === "instruction" && !a.hasConstraints) {
      return "Add specific requirements \u2014 scope, constraints, or acceptance criteria";
    }
    if (a.domain && !a.hasConstraints) {
      return "Add scope constraints \u2014 target audience, depth level, or specific sub-topic within " + a.domain;
    }
    if (a.type === "question") {
      return "Narrow your question \u2014 what specific behavior or output do you need?";
    }
    return "Replace vague words like \u201cfix this\u201d or \u201cmake it better\u201d with concrete details";
  }

  function getContextSuggestion(a) {
    if (a.type === "exploratory") {
      return "Tell the AI your knowledge level \u2014 \u201cI\u2019m a beginner\u201d vs \u201cI know the basics\u201d shapes the response depth";
    }
    if (!a.hasRole && a.techs.length > 0) {
      return "Add project context \u2014 your " + a.techs[0].name + " version, project type, and constraints";
    }
    if (!a.hasRole) {
      return "Tell the AI who it should be \u2014 \u201cYou are a senior engineer working on...\u201d";
    }
    if (a.techs.length === 0 && a.domain) {
      return "Add domain context \u2014 your specific sub-field, audience, and purpose within " + a.domain;
    }
    if (a.techs.length === 0) {
      return "Mention the tools, frameworks, or domain you\u2019re working in";
    }
    return "Add background about your project \u2014 what exists, what\u2019s the goal";
  }

  function getDecompositionSuggestion(a) {
    if (a.type === "exploratory") {
      return "Ask for a structured overview \u2014 e.g. \u201cCover the key eras, major milestones, and impact\u201d";
    }
    if (a.wordCount > 50 && !a.hasSteps) {
      return "This is a complex request \u2014 break it into numbered steps or sub-tasks";
    }
    if (a.type === "instruction" && !a.hasSteps) {
      return "List the steps you want \u2014 e.g. \u201c1. Set up... 2. Implement... 3. Test...\u201d";
    }
    return "Break your task into smaller, sequential steps for better results";
  }

  function getIterationSuggestion(a) {
    if (a.type === "refactor") {
      return "Specify what to keep vs. change \u2014 \u201cImprove X while preserving Y\u201d";
    }
    return "Add a follow-up instruction: \u201cIf the first approach doesn\u2019t work, try...\u201d";
  }

  function getEfficiencySuggestion(a) {
    if (a.wordCount > 100) {
      return "Your prompt is " + a.wordCount + " words \u2014 trim filler phrases and redundant context";
    }
    if (a.hasExamples && a.wordCount > 60) {
      return "Your examples are helpful but verbose \u2014 keep one concise example";
    }
    return "Remove unnecessary qualifiers and get straight to the point";
  }

  function getOutputSuggestion(a) {
    if (a.type === "exploratory") {
      return "Specify what format works best \u2014 \u201cGive me a timeline\u201d or \u201cSummarize in 5 key points\u201d";
    }
    if (!a.hasOutputFormat && a.type === "instruction") {
      return "Tell the AI what format you want \u2014 JSON, markdown, code with comments?";
    }
    if (!a.hasOutputFormat && a.type === "question") {
      return "Specify how detailed you want the answer \u2014 brief summary or deep explanation?";
    }
    if (a.type === "debugging") {
      return "Ask for the fix + explanation of why it broke, not just the code";
    }
    return "Add output constraints: format, length, structure, or tone";
  }

  function getFallbackSuggestion(dimKey) {
    var fallbacks = {
      specificity: "Add concrete details, names, and numbers to your prompt",
      contextEngineering: "Include background context about your project and goals",
      taskDecomposition: "Break your request into clear, sequential steps",
      iterationQuality: "Add refinement instructions for iterating on the output",
      tokenEfficiency: "Trim filler words and keep your prompt focused",
      outputSpecification: "Specify the output format, length, and structure you want",
    };
    return fallbacks[dimKey] || "Improve this dimension for a better score";
  }

  // ---------------------------------------------------------------------------
  // Main: getSuggestions(scoreResult, promptText) → Suggestion[]
  // ---------------------------------------------------------------------------

  function getSuggestions(scoreResult, promptText) {
    if (!scoreResult || !scoreResult.dimensions) {
      return [];
    }

    var analysis = analyzePrompt(promptText || "");

    var entries = Object.entries(scoreResult.dimensions)
      .map(function (entry) {
        var key = entry[0];
        var dim = entry[1];
        return {
          key: key,
          score: typeof dim === "object" ? dim.score : dim,
        };
      })
      .filter(function (e) {
        return e.score < 70;
      })
      .sort(function (a, b) {
        return a.score - b.score;
      })
      .slice(0, 3);

    var suggestions = entries.map(function (entry) {
      var meta = DIMENSION_META[entry.key] || {};
      var suggestion = getContextualSuggestion(entry.key, entry.score, analysis);

      return {
        dimension: entry.key,
        dimensionName: meta.displayName || entry.key,
        shortName: meta.shortName || entry.key.slice(0, 4),
        icon: meta.icon || ICONS.specificity,
        color: meta.color || "#14b8a6",
        suggestion: suggestion,
        currentScore: entry.score,
      };
    });

    // Affirming opener for exploratory/explain prompts with low dimension scores
    if (analysis && (analysis.type === "exploratory" || analysis.type === "explain") &&
        scoreResult.overall < 55 && suggestions.length > 0) {
      var s = suggestions[0].suggestion;
      suggestions[0].suggestion = "Valid prompt! To get an even better response: " +
        s.charAt(0).toLowerCase() + s.slice(1);
    }

    return suggestions;
  }

  // ---------------------------------------------------------------------------
  // getAllDimensionScores — for the chip display
  // ---------------------------------------------------------------------------

  function getAllDimensionScores(scoreResult) {
    if (!scoreResult || !scoreResult.dimensions) return [];
    return Object.entries(scoreResult.dimensions).map(function (entry) {
      var key = entry[0];
      var dim = entry[1];
      var meta = DIMENSION_META[key] || {};
      return {
        key: key,
        shortName: meta.shortName || key.slice(0, 4),
        displayName: meta.displayName || key,
        score: typeof dim === "object" ? dim.score : dim,
        color: meta.color || "#14b8a6",
        icon: meta.icon || "",
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------------------

  var SuggestionEngine = {
    getSuggestions: getSuggestions,
    getAllDimensionScores: getAllDimensionScores,
    DIMENSION_META: DIMENSION_META,
    DIMENSION_COLORS: DIMENSION_COLORS,
  };

  if (typeof globalThis !== "undefined") {
    globalThis.SuggestionEngine = SuggestionEngine;
  }
  if (typeof self !== "undefined") {
    self.SuggestionEngine = SuggestionEngine;
  }
})();
