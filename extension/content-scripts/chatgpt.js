/**
 * Measurably Content Script — ChatGPT
 * Uses shared base module for standard behavior.
 */
(function () {
  "use strict";

  function getPromptInput() {
    return document.querySelector("#prompt-textarea") ||
      document.querySelector('[contenteditable="true"][data-id="root"]') ||
      document.querySelector("textarea[data-id]") ||
      document.querySelector('div[contenteditable="true"]');
  }

  MeasurablyBase.create({
    tag: "[Measurably][ChatGPT]",
    toolName: "chatgpt",
    selectors: {
      promptInput: getPromptInput,
      form: function () {
        var input = getPromptInput();
        return document.querySelector("form") ||
          (input && input.closest("form"));
      },
      sendButton: function () {
        return document.querySelector('button[data-testid="send-button"]') ||
          document.querySelector('button[aria-label="Send prompt"]') ||
          document.querySelector('button[aria-label="Send"]') ||
          document.querySelector('form button[type="submit"]');
      },
      inputContainer: function () {
        var input = getPromptInput();
        return input && (input.closest("div.relative") || input.parentElement);
      },
    },
  });
})();
