/**
 * Measurably Content Script — OpenAI Codex (ChatGPT Codex)
 * Uses shared base module for standard behavior.
 */
(function () {
  "use strict";

  function getPromptInput() {
    return document.querySelector('textarea[placeholder*="Ask"]') ||
      document.querySelector('textarea[placeholder*="message"]') ||
      document.querySelector('textarea[placeholder*="task"]') ||
      document.querySelector('textarea[aria-label*="prompt" i]') ||
      document.querySelector('[contenteditable="true"][role="textbox"]') ||
      document.querySelector('[contenteditable="true"]') ||
      document.querySelector('textarea');
  }

  MeasurablyBase.create({
    tag: "[Measurably][OpenAICodex]",
    toolName: "openai-codex",
    selectors: {
      promptInput: getPromptInput,
      form: function () {
        return (getPromptInput() && getPromptInput().closest("form")) ||
          document.querySelector("form");
      },
      sendButton: function () {
        return document.querySelector('button[aria-label="Send"]') ||
          document.querySelector('button[aria-label="Submit"]') ||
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
