/**
 * Measurably Content Script — Microsoft Copilot
 * Uses shared base module for standard behavior.
 */
(function () {
  "use strict";

  function getPromptInput() {
    // Try Shadow DOM traversal for older Bing Chat / Copilot layout
    var cibSerp = document.querySelector('cib-serp');
    if (cibSerp && cibSerp.shadowRoot) {
      var actionBar = cibSerp.shadowRoot.querySelector('cib-action-bar');
      if (actionBar && actionBar.shadowRoot) {
        var ta = actionBar.shadowRoot.querySelector('textarea');
        if (ta) return ta;
      }
    }
    // Modern Copilot layout
    return document.querySelector('textarea[placeholder*="message"]') ||
      document.querySelector('textarea[aria-label*="message"]') ||
      document.querySelector('textarea[aria-label*="copilot" i]') ||
      document.querySelector('#searchbox') ||
      document.querySelector('textarea');
  }

  MeasurablyBase.create({
    tag: "[Measurably][MicrosoftCopilot]",
    toolName: "microsoft-copilot",
    selectors: {
      promptInput: getPromptInput,
      form: function () {
        var input = getPromptInput();
        return input && input.closest("form");
      },
      sendButton: function () {
        return document.querySelector('button[aria-label="Submit"]') ||
          document.querySelector('button[aria-label="Send"]') ||
          document.querySelector('button[type="submit"]');
      },
      inputContainer: function () {
        var input = getPromptInput();
        return input && (
          input.closest("div.relative") ||
          input.closest("[class*='input']") ||
          input.parentElement
        );
      },
    },
  });
})();
