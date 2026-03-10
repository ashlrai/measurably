/**
 * Measurably Prompt Improver (Vanilla JS)
 *
 * Takes a raw prompt and its score result, then produces an improved version
 * by cleaning filler, restructuring, and adding missing elements.
 * Runs entirely locally — no API calls.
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
  // Text replacement rules (filler → concise)
  // ---------------------------------------------------------------------------

  var REPLACEMENTS = [
    // Preamble/greeting removal
    { regex: /^(hi|hey|hello|greetings)[,!.\s]*/i, replacement: "" },
    { regex: /^(dear\s+ai|dear\s+assistant)[,!.\s]*/i, replacement: "" },
    // Hedging → direct
    { regex: /\bi was wondering if you could\b/gi, replacement: "" },
    { regex: /\bi would like you to\b/gi, replacement: "" },
    { regex: /\bi want you to\b/gi, replacement: "" },
    { regex: /\bi need you to\b/gi, replacement: "" },
    { regex: /\bcan you please\b/gi, replacement: "" },
    { regex: /\bcould you please\b/gi, replacement: "" },
    { regex: /\bplease help me\b/gi, replacement: "" },
    { regex: /\bwould you be so kind as to\b/gi, replacement: "" },
    { regex: /\bif you don't mind\b/gi, replacement: "" },
    // Wordy → concise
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

  // ---------------------------------------------------------------------------
  // Structure builders
  // ---------------------------------------------------------------------------

  /**
   * If prompt is long (>40 words) and has no structure, try to split
   * on sentence boundaries and number them.
   */
  function addStructure(text, dims) {
    var decomp = getOrDefault(dims.taskDecomposition);
    if (decomp.score >= 55) return text;

    // Don't restructure if already has lists/steps
    if (/^\s*\d+[.)]\s/m.test(text)) return text;
    if (/^\s*[-*]\s/m.test(text)) return text;

    var words = text.split(/\s+/).filter(Boolean).length;
    if (words < 40) return text;

    // Split into sentences
    var sentences = text.split(/(?<=[.!?])\s+/).filter(function (s) {
      return s.trim().length > 5;
    });

    if (sentences.length < 3) return text;

    // Number them
    var numbered = sentences.map(function (s, i) {
      return (i + 1) + ". " + s.trim();
    });

    return numbered.join("\n");
  }

  /**
   * Add a "Please respond with..." suffix if output spec is weak.
   */
  function addOutputHint(text, dims) {
    var outputSpec = getOrDefault(dims.outputSpecification);
    if (outputSpec.score >= 40) return text;

    // Don't add if already has format indicators
    if (/\b(format|return as|respond with|give me a|as json|as a table|as a list|in markdown)\b/i.test(text)) {
      return text;
    }

    // Detect likely code request
    var isCodeRequest = /\b(function|class|component|implement|build|create|write|code|script|api|endpoint)\b/i.test(text);
    if (isCodeRequest) {
      return text + "\n\nInclude clear code with comments explaining key decisions.";
    }

    return text + "\n\nProvide a structured response with clear sections.";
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
    var result = text;

    // Step 1: Apply text replacements (remove filler, simplify wordy phrases)
    for (var i = 0; i < REPLACEMENTS.length; i++) {
      var rule = REPLACEMENTS[i];
      var before = result;
      result = result.replace(rule.regex, rule.replacement);
      if (result !== before) {
        changes.push("Removed filler/wordy phrase");
      }
    }

    // Clean up: collapse multiple spaces, trim leading space
    result = result.replace(/\s{2,}/g, " ").trim();

    // Capitalize first letter if it was lowered by removal
    if (result.length > 0 && result[0] !== result[0].toUpperCase()) {
      result = result.charAt(0).toUpperCase() + result.slice(1);
    }

    // Snapshot after filler cleanup (used for length fallback)
    var cleaned = result;

    // Step 2: Highlight remaining vague terms that the user should specify
    var VAGUE_HIGHLIGHTS = [
      { regex: /\bsomething\b/gi, hint: "[specify what]" },
      { regex: /\bstuff\b/gi, hint: "[specify what]" },
      { regex: /\bthings\b/gi, hint: "[specify which]" },
      { regex: /\bsomehow\b/gi, hint: "[specify how]" },
      { regex: /\bwhatever\b/gi, hint: "[specify what]" },
    ];

    for (var v = 0; v < VAGUE_HIGHLIGHTS.length; v++) {
      var rule = VAGUE_HIGHLIGHTS[v];
      if (rule.regex.test(result)) {
        var before = result;
        result = result.replace(rule.regex, rule.hint);
        if (result !== before) {
          changes.push("Highlighted vague term for specificity");
        }
      }
    }

    // Step 3: Upgrade vague verbs to concrete alternatives
    var VERB_UPGRADES = [
      { regex: /\bMake\b/, replacement: "Create" },
      { regex: /\bmake\b/g, replacement: "create" },
      { regex: /\bDo\b(?!\s+not)/, replacement: "Implement" },
      { regex: /\bdo\b(?!\s+not)/g, replacement: "implement" },
      { regex: /\bGet\b/, replacement: "Retrieve" },
      { regex: /\bget\b/g, replacement: "retrieve" },
      { regex: /\bFix\b/, replacement: "Debug and resolve" },
      { regex: /\bfix\b/g, replacement: "debug and resolve" },
    ];

    for (var u = 0; u < VERB_UPGRADES.length; u++) {
      var vrule = VERB_UPGRADES[u];
      var vbefore = result;
      result = result.replace(vrule.regex, vrule.replacement);
      if (result !== vbefore) {
        changes.push("Upgraded vague verb");
      }
    }

    // Step 4: Add structure if task decomposition is weak
    var beforeStructure = result;
    result = addStructure(result, dims);
    if (result !== beforeStructure) {
      changes.push("Added numbered structure");
    }

    // Step 5: Add output format hint if output spec is weak
    var beforeOutput = result;
    result = addOutputHint(result, dims);
    if (result !== beforeOutput) {
      changes.push("Added output format guidance");
    }

    // Step 6: Add context framing if context engineering is very weak
    var ctxDim = getOrDefault(dims.contextEngineering);
    if (ctxDim.score < 30) {
      var hasRole = /\b(you\s+are\s+a|act\s+as\s+a|as\s+a\s+senior|as\s+an?\s+expert)\b/i.test(result);
      if (!hasRole) {
        // Detect domain to suggest appropriate role
        var isCode = /\b(function|class|component|api|code|typescript|javascript|python|react|css|html|sql)\b/i.test(result);
        var isWriting = /\b(write|draft|essay|article|blog|email|letter|copy|content)\b/i.test(result);
        var isData = /\b(data|analysis|chart|report|metrics|statistics|dashboard)\b/i.test(result);

        var rolePrefix = "";
        if (isCode) rolePrefix = "You are an experienced software engineer. ";
        else if (isWriting) rolePrefix = "You are a skilled writer. ";
        else if (isData) rolePrefix = "You are a data analyst. ";

        if (rolePrefix) {
          result = rolePrefix + result;
          changes.push("Added role context");
        }
      }
    }

    // Only return if we actually changed something meaningful
    result = result.trim();
    if (result === text.trim()) {
      return null;
    }

    // Step 7: Validate against tool-specific limits
    if (toolName && TOOL_MAX_LENGTHS[toolName]) {
      var maxLen = TOOL_MAX_LENGTHS[toolName];
      if (result.length > maxLen) {
        // Trim output hint if it pushes over the limit
        result = cleaned.trim();
      }
    }

    return {
      improved: result,
      changes: changes,
      originalLength: text.length,
      improvedLength: result.length,
    };
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function getOrDefault(dim) {
    if (!dim) return { score: 100 };
    if (typeof dim === "number") return { score: dim };
    return dim;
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
