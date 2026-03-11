/**
 * Measurably Content Script — GitHub Copilot Chat
 * Uses shared base module for standard behavior.
 */
(function () {
  "use strict";

  function getPromptInput() {
    return document.querySelector('[data-target="copilot-chat.textarea"]') ||
      document.querySelector('textarea[aria-label*="opilot"]') ||
      document.querySelector('.copilot-chat textarea') ||
      document.querySelector('textarea[placeholder*="Ask"]') ||
      document.querySelector('textarea[placeholder*="message"]') ||
      document.querySelector('.copilot-chat [contenteditable="true"]');
  }

  MeasurablyBase.create({
    tag: "[Measurably][GitHubCopilot]",
    toolName: "github-copilot",
    selectors: {
      promptInput: getPromptInput,
      form: function () {
        return document.querySelector('form[data-target*="copilot"]') ||
          (getPromptInput() && getPromptInput().closest("form"));
      },
      sendButton: function () {
        return document.querySelector('button[data-target*="copilot"][type="submit"]') ||
          document.querySelector('form button[type="submit"]') ||
          document.querySelector('button[aria-label="Send"]');
      },
      inputContainer: function () {
        var input = getPromptInput();
        return input && (
          input.closest(".copilot-chat") ||
          input.closest("div.relative") ||
          input.parentElement
        );
      },
    },
  });
})();
