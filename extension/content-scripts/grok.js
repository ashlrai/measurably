/**
 * Measurably Content Script — Grok
 * Uses shared base module for standard behavior.
 */
(function () {
  "use strict";

  function getPromptInput() {
    return document.querySelector('.tiptap.ProseMirror[contenteditable="true"]') ||
      document.querySelector('div[contenteditable="true"][role="textbox"]') ||
      document.querySelector('textarea[placeholder*="Ask"]') ||
      document.querySelector('textarea[placeholder*="ask"]') ||
      document.querySelector('textarea[placeholder*="message"]') ||
      document.querySelector('textarea[data-testid="grok-composer"]') ||
      document.querySelector("textarea") ||
      document.querySelector('div[contenteditable="true"]');
  }

  MeasurablyBase.create({
    tag: "[Measurably][Grok]",
    toolName: "grok",
    selectors: {
      promptInput: getPromptInput,
      form: function () {
        var formEl = document.querySelector("form");
        if (formEl) return formEl;
        var input = getPromptInput();
        return input && input.closest("form");
      },
      sendButton: function () {
        return document.querySelector('button[aria-label="Submit"]') ||
          document.querySelector('button[type="submit"]') ||
          document.querySelector('button[aria-label="Send"]') ||
          document.querySelector('button[aria-label="Send message"]') ||
          document.querySelector('button[data-testid="send-button"]') ||
          document.querySelector('button[data-testid="grok-send"]');
      },
      inputContainer: function () {
        var input = getPromptInput();
        if (!input) return null;
        return input.closest("div.relative") ||
          input.closest('[class*="composer"]') ||
          input.closest('[class*="input"]') ||
          input.parentElement.parentElement ||
          input.parentElement;
      },
    },
  });
})();
