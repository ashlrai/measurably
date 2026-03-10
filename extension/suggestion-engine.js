/**
 * Measurably Suggestion Engine (Vanilla JS)
 *
 * Analyzes score results from PromptScorer and generates actionable
 * suggestions with template text that users can apply to improve
 * their prompts in real time.
 *
 * Exported via self.SuggestionEngine (same pattern as self.PromptScorer).
 */

(function () {
  "use strict";

  // ---------------------------------------------------------------------------
  // Dimension metadata: labels, emojis, and template addendums
  // ---------------------------------------------------------------------------

  const DIMENSION_META = {
    specificity: {
      displayName: "Specificity",
      emoji: "\uD83C\uDFAF", // dart
      label: "Add detail",
      template: "\n\nSpecifically, I need [detail about scope, constraints, or requirements].",
    },
    contextEngineering: {
      displayName: "Context Engineering",
      emoji: "\uD83E\udDE9", // puzzle piece
      label: "Add context",
      template: "\n\nContext: You are a [role/expert]. Background: [relevant project/domain context].",
    },
    taskDecomposition: {
      displayName: "Task Decomposition",
      emoji: "\uD83D\uDCCB", // clipboard
      label: "Break into steps",
      template: "\n\nPlease break this into steps:\n1. [first step]\n2. [second step]\n3. [third step]",
    },
    iterationQuality: {
      displayName: "Iteration Quality",
      emoji: "\uD83D\uDD04", // arrows cycle
      label: "Refine output",
      template: "\n\nBuilding on the previous response, specifically improve [aspect] while keeping [what worked].",
    },
    tokenEfficiency: {
      displayName: "Token Efficiency",
      emoji: "\u26A1", // lightning
      label: "Trim filler",
      template: null, // no template — this dimension suggests removal, not addition
    },
    outputSpecification: {
      displayName: "Output Specification",
      emoji: "\uD83D\uDCC4", // page
      label: "Specify format",
      template: "\n\nFormat: Respond as a [JSON object / markdown table / numbered list]. Keep it under [length/word count].",
    },
  };

  // ---------------------------------------------------------------------------
  // Main: getSuggestions(scoreResult) → Suggestion[]
  // ---------------------------------------------------------------------------

  function getSuggestions(scoreResult) {
    if (!scoreResult || !scoreResult.dimensions) {
      return [];
    }

    // Collect all dimensions with their scores
    const entries = Object.entries(scoreResult.dimensions)
      .map(function (entry) {
        var key = entry[0];
        var dim = entry[1];
        return {
          key: key,
          score: typeof dim === "object" ? dim.score : dim,
          dim: dim,
        };
      })
      // Filter to dimensions scoring below 70
      .filter(function (e) {
        return e.score < 70;
      })
      // Sort ascending (worst first)
      .sort(function (a, b) {
        return a.score - b.score;
      })
      // Take the 3 lowest
      .slice(0, 3);

    return entries.map(function (entry) {
      var meta = DIMENSION_META[entry.key] || {};
      var dim = entry.dim;

      // Extract the first tip from the dimension's tips array
      var detail = "";
      if (dim && typeof dim === "object" && dim.tips && dim.tips.length > 0) {
        detail = dim.tips[0];
      } else if (dim && typeof dim === "object" && dim.feedback) {
        detail = dim.feedback;
      }

      return {
        dimension: entry.key,
        dimensionName: meta.displayName || entry.key,
        emoji: meta.emoji || "\uD83D\uDCA1",
        label: meta.label || "Improve",
        detail: detail,
        template: meta.template || null,
        currentScore: entry.score,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------------------

  var SuggestionEngine = { getSuggestions: getSuggestions };

  if (typeof globalThis !== "undefined") {
    globalThis.SuggestionEngine = SuggestionEngine;
  }
  if (typeof self !== "undefined") {
    self.SuggestionEngine = SuggestionEngine;
  }
})();
