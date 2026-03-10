/**
 * Measurably Prompt Improver (Vanilla JS)
 *
 * Takes a raw prompt and its score result, then produces an improved version
 * by adding structure, context framing, and specificity based on which
 * dimensions scored low. Runs entirely locally — no API calls.
 *
 * Exported via self.PromptImprover.
 */

(function () {
  "use strict";

  // ---------------------------------------------------------------------------
  // Improvement strategies per dimension
  // ---------------------------------------------------------------------------

  /**
   * Each strategy checks if improvement is needed (score < threshold)
   * and returns additions/modifications to apply.
   */

  function improveSpecificity(text, dim) {
    if (dim.score >= 65) return null;

    // Check what's missing
    var hasNumbers = /\d/.test(text);
    var hasConstraints = /\b(must|should|at least|no more than|between|within|limit|maximum|minimum|exactly|only)\b/i.test(text);
    var hasScope = /\b(specifically|in particular|focus on|regarding|about|related to)\b/i.test(text);

    var additions = [];

    if (!hasScope) {
      additions.push("Be specific about the scope and focus area.");
    }
    if (!hasConstraints) {
      additions.push("Include any constraints, requirements, or boundaries.");
    }
    if (!hasNumbers) {
      additions.push("Add concrete numbers, quantities, or measurable criteria where relevant.");
    }

    return additions.length > 0 ? { section: "Specificity", tips: additions } : null;
  }

  function improveContext(text, dim) {
    if (dim.score >= 65) return null;

    var hasRole = /\b(you are|act as|as a|role of|expert in|specialist)\b/i.test(text);
    var hasBackground = /\b(background|context|situation|scenario|given that|assuming)\b/i.test(text);
    var hasAudience = /\b(audience|reader|user|beginner|advanced|technical|non-technical)\b/i.test(text);

    var additions = [];

    if (!hasRole) {
      additions.push("Define the role or expertise level for the AI (e.g., 'You are an experienced...').");
    }
    if (!hasBackground) {
      additions.push("Provide relevant background context for your situation.");
    }
    if (!hasAudience) {
      additions.push("Specify the target audience or skill level.");
    }

    return additions.length > 0 ? { section: "Context", tips: additions } : null;
  }

  function improveDecomposition(text, dim) {
    if (dim.score >= 65) return null;

    var hasSteps = /\b(step[s]?|first|then|next|finally|phase|stage)\b/i.test(text);
    var hasList = /\b(\d+[\.\)]\s|[-*]\s)/m.test(text);
    var isLong = text.length > 200;

    var additions = [];

    if (!hasSteps && !hasList && isLong) {
      additions.push("Break this into numbered steps or phases for clarity.");
    } else if (!hasSteps && !hasList) {
      additions.push("Consider structuring as sequential steps if the task has multiple parts.");
    }

    return additions.length > 0 ? { section: "Structure", tips: additions } : null;
  }

  function improveOutputSpec(text, dim) {
    if (dim.score >= 65) return null;

    var hasFormat = /\b(format|markdown|json|table|list|bullet|heading|paragraph|code block|csv)\b/i.test(text);
    var hasLength = /\b(brief|concise|detailed|short|long|words|sentences|paragraphs|pages)\b/i.test(text);
    var hasStructure = /\b(include|sections|with a|containing|organized|structured)\b/i.test(text);

    var additions = [];

    if (!hasFormat) {
      additions.push("Specify the desired output format (e.g., bullet points, numbered list, table, code block).");
    }
    if (!hasLength) {
      additions.push("Indicate the desired length or level of detail.");
    }
    if (!hasStructure) {
      additions.push("Describe what sections or elements the response should include.");
    }

    return additions.length > 0 ? { section: "Output format", tips: additions } : null;
  }

  function improveTokenEfficiency(text, dim) {
    if (dim.score >= 65) return null;

    // Detect common filler patterns
    var fillerPatterns = [
      { regex: /\bi want you to\b/gi, fix: "Direct instruction instead of 'I want you to'" },
      { regex: /\bcan you please\b/gi, fix: "Direct instruction instead of 'can you please'" },
      { regex: /\bplease help me\b/gi, fix: "State what you need directly" },
      { regex: /\bi would like you to\b/gi, fix: "Direct instruction instead of 'I would like you to'" },
      { regex: /\bi need you to\b/gi, fix: "Direct instruction instead of 'I need you to'" },
      { regex: /\bcould you\b/gi, fix: "Use direct instructions" },
      { regex: /\bif you don't mind\b/gi, fix: "Remove hedging language" },
      { regex: /\bkind of\b/gi, fix: "Be precise instead of 'kind of'" },
      { regex: /\bsort of\b/gi, fix: "Be precise instead of 'sort of'" },
    ];

    var found = [];
    for (var i = 0; i < fillerPatterns.length; i++) {
      if (fillerPatterns[i].regex.test(text)) {
        found.push(fillerPatterns[i].fix);
      }
    }

    if (found.length > 0) {
      return { section: "Efficiency", tips: found.slice(0, 2) };
    }

    return null;
  }

  // ---------------------------------------------------------------------------
  // Main: buildImprovedPrompt
  // ---------------------------------------------------------------------------

  /**
   * Generates an improved version of the prompt.
   * Returns { improved: string, changes: string[] } or null if no improvement needed.
   */
  function improve(originalText, scoreResult) {
    if (!originalText || !scoreResult || !scoreResult.dimensions) {
      return null;
    }

    var text = originalText.trim();
    if (text.length < 5) return null;

    // If score is already good, minor polish only
    if (scoreResult.overall >= 75) {
      return null;
    }

    var dims = scoreResult.dimensions;
    var improvements = [];
    var changes = [];

    // Step 1: Clean up the original text
    var cleaned = text;

    // Remove common filler openings
    var fillerOpenings = [
      /^(hi|hey|hello)[,!.]?\s*/i,
      /^(i want you to|can you|could you|please|i need you to|i would like you to)\s*/i,
    ];

    for (var f = 0; f < fillerOpenings.length; f++) {
      var before = cleaned;
      cleaned = cleaned.replace(fillerOpenings[f], "");
      if (cleaned !== before && cleaned.length > 0) {
        // Capitalize first letter after removal
        cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
        changes.push("Removed filler opening");
      }
    }

    // Step 2: Analyze what's missing and build structured additions
    var specResult = improveSpecificity(text, getOrDefault(dims.specificity));
    var ctxResult = improveContext(text, getOrDefault(dims.contextEngineering));
    var decompResult = improveDecomposition(text, getOrDefault(dims.taskDecomposition));
    var outputResult = improveOutputSpec(text, getOrDefault(dims.outputSpecification));
    var effResult = improveTokenEfficiency(text, getOrDefault(dims.tokenEfficiency));

    if (specResult) improvements.push(specResult);
    if (ctxResult) improvements.push(ctxResult);
    if (decompResult) improvements.push(decompResult);
    if (outputResult) improvements.push(outputResult);
    if (effResult) improvements.push(effResult);

    if (improvements.length === 0 && cleaned === text) {
      return null;
    }

    // Step 3: Build the improved prompt
    var result = cleaned;

    // Add a structured improvement guide as inline comments
    if (improvements.length > 0) {
      result += "\n";

      for (var j = 0; j < improvements.length; j++) {
        var imp = improvements[j];
        changes.push(imp.section);

        // Add the most impactful tip as actual prompt text
        if (imp.section === "Context" && !hasContextSection(text)) {
          result += "\n" + "Context: [Add your relevant background, role, or situation here]";
        } else if (imp.section === "Structure" && !hasStepsSection(text)) {
          result += "\n" + "Please approach this step by step.";
        } else if (imp.section === "Output format" && !hasFormatSection(text)) {
          result += "\n" + "Format: [Specify your preferred format — bullet points, table, code, etc.]";
        }
      }
    }

    // Only return if we actually changed something meaningful
    if (result.trim() === text.trim()) {
      return null;
    }

    return {
      improved: result.trim(),
      changes: changes,
      originalLength: text.length,
      improvedLength: result.trim().length,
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

  function hasContextSection(text) {
    return /\bcontext\s*:/i.test(text);
  }

  function hasStepsSection(text) {
    return /\bstep[s]?\s*:/i.test(text) || /^\s*\d+[\.\)]/m.test(text);
  }

  function hasFormatSection(text) {
    return /\bformat\s*:/i.test(text) || /\brespond (as|in|with|using)\b/i.test(text);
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
