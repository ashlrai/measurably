/**
 * Measurably Content Script — DeepSeek
 * Uses shared base module for standard behavior.
 */
(function () {
  "use strict";

  function getPromptInput() {
    return document.querySelector("#chat-input") ||
      document.querySelector('textarea[placeholder*="Send"]') ||
      document.querySelector('textarea[placeholder*="Message"]') ||
      document.querySelector('textarea[placeholder*="Ask"]') ||
      document.querySelector("textarea.ds-input") ||
      document.querySelector('div[contenteditable="true"][role="textbox"]') ||
      document.querySelector('div[contenteditable="true"]') ||
      document.querySelector("textarea");
  }

  MeasurablyBase.create({
    tag: "[Measurably][DeepSeek]",
    toolName: "deepseek",
    selectors: {
      promptInput: getPromptInput,
      form: function () {
        return document.querySelector("form") ||
          (getPromptInput() && getPromptInput().closest("form"));
      },
      sendButton: function () {
        return document.querySelector('div[role="button"][aria-label*="Send"]') ||
          document.querySelector('button[aria-label*="Send"]') ||
          document.querySelector('button[aria-label*="send"]') ||
          document.querySelector('button[data-testid="send-button"]') ||
          document.querySelector('form button[type="submit"]') ||
          document.querySelector('div.ds-icon-button:has(svg)');
      },
      inputContainer: function () {
        var input = getPromptInput();
        return input && (
          input.closest('div[class*="input"]') ||
          input.closest("div.relative") ||
          input.closest("form") ||
          input.parentElement
        );
      },
    },
  });
})();
