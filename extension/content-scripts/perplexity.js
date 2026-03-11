/**
 * Measurably Content Script — Perplexity
 * Uses shared base module for standard behavior.
 */
(function () {
  "use strict";

  function getPromptInput() {
    return document.querySelector('#ask-input') ||
      document.querySelector('div[contenteditable="true"][role="textbox"]') ||
      document.querySelector('textarea[placeholder*="Ask" i]') ||
      document.querySelector('textarea[placeholder*="Follow" i]') ||
      document.querySelector('textarea[placeholder*="Search" i]') ||
      document.querySelector('div[contenteditable="true"]') ||
      document.querySelector("textarea");
  }

  MeasurablyBase.create({
    tag: "[Measurably][Perplexity]",
    toolName: "perplexity",
    selectors: {
      promptInput: getPromptInput,
      form: function () {
        return document.querySelector("form") ||
          (getPromptInput() && getPromptInput().closest("form"));
      },
      sendButton: function () {
        return document.querySelector('button[aria-label="Research"]') ||
          document.querySelector('button[aria-label="Submit"]') ||
          document.querySelector('button[aria-label="Send"]') ||
          document.querySelector('button[aria-label="Ask"]') ||
          document.querySelector('button[type="submit"]') ||
          document.querySelector('button[data-testid="send-button"]');
      },
      inputContainer: function () {
        var input = getPromptInput();
        return input && (
          input.closest('[class*="input"]') ||
          input.closest('[class*="search"]') ||
          input.closest('[class*="query"]') ||
          input.closest("form") ||
          input.closest("div.relative") ||
          input.parentElement
        );
      },
    },
  });
})();
