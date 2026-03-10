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
  // Dimension metadata: labels, SVG icons, and template addendums
  // ---------------------------------------------------------------------------

  // Compact inline SVG icons (16x16 viewBox, no emoji)
  var ICONS = {
    // Crosshair / target
    specificity: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.5"/><circle cx="8" cy="8" r="2.5" fill="currentColor"/><line x1="8" y1="0.5" x2="8" y2="3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><line x1="8" y1="13" x2="8" y2="15.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><line x1="0.5" y1="8" x2="3" y2="8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><line x1="13" y1="8" x2="15.5" y2="8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    // Layers / stack
    contextEngineering: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M8 1L1.5 5L8 9L14.5 5L8 1Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M1.5 8L8 12L14.5 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M1.5 11L8 15L14.5 11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    // List / steps
    taskDecomposition: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><rect x="1" y="1.5" width="3" height="3" rx="0.75" stroke="currentColor" stroke-width="1.3"/><line x1="6.5" y1="3" x2="15" y2="3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><rect x="1" y="6.5" width="3" height="3" rx="0.75" stroke="currentColor" stroke-width="1.3"/><line x1="6.5" y1="8" x2="15" y2="8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><rect x="1" y="11.5" width="3" height="3" rx="0.75" stroke="currentColor" stroke-width="1.3"/><line x1="6.5" y1="13" x2="12" y2="13" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    // Refresh / iterate
    iterationQuality: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M2 8a6 6 0 0110.5-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M14 8a6 6 0 01-10.5 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><polyline points="12 1.5 12.5 4 10 4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><polyline points="4 14.5 3.5 12 6 11.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    // Gauge / meter
    tokenEfficiency: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M2.5 12a6.5 6.5 0 1111 0" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><line x1="8" y1="11" x2="10.5" y2="5.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="11" r="1.25" fill="currentColor"/></svg>',
    // Document / format
    outputSpecification: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><rect x="2" y="1" width="12" height="14" rx="2" stroke="currentColor" stroke-width="1.5"/><line x1="5" y1="5" x2="11" y2="5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><line x1="5" y1="8" x2="11" y2="8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><line x1="5" y1="11" x2="9" y2="11" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  };

  var DIMENSION_META = {
    specificity: {
      displayName: "Specificity",
      icon: ICONS.specificity,
      label: "Add detail",
      template: "\n\nSpecifically, I need [detail about scope, constraints, or requirements].",
    },
    contextEngineering: {
      displayName: "Context Engineering",
      icon: ICONS.contextEngineering,
      label: "Add context",
      template: "\n\nContext: You are a [role/expert]. Background: [relevant project/domain context].",
    },
    taskDecomposition: {
      displayName: "Task Decomposition",
      icon: ICONS.taskDecomposition,
      label: "Break into steps",
      template: "\n\nPlease break this into steps:\n1. [first step]\n2. [second step]\n3. [third step]",
    },
    iterationQuality: {
      displayName: "Iteration Quality",
      icon: ICONS.iterationQuality,
      label: "Refine output",
      template: "\n\nBuilding on the previous response, specifically improve [aspect] while keeping [what worked].",
    },
    tokenEfficiency: {
      displayName: "Token Efficiency",
      icon: ICONS.tokenEfficiency,
      label: "Trim filler",
      template: null, // no template — this dimension suggests removal, not addition
    },
    outputSpecification: {
      displayName: "Output Specification",
      icon: ICONS.outputSpecification,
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
    var entries = Object.entries(scoreResult.dimensions)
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
        icon: meta.icon || ICONS.specificity,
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
