/**
 * Measurably Content Script — Claude.ai
 * Uses shared base module for standard behavior.
 */
(function () {
  "use strict";

  function getPromptInput() {
    return document.querySelector("div.ProseMirror[contenteditable='true']") ||
      document.querySelector('[contenteditable="true"].ProseMirror') ||
      document.querySelector("div[contenteditable='true'][class*='ProseMirror']") ||
      document.querySelector("fieldset div[contenteditable='true']") ||
      document.querySelector("div[contenteditable='true']");
  }

  function getSendButton() {
    var btn =
      document.querySelector('button[aria-label="Send Message"]') ||
      document.querySelector('button[aria-label="Send message"]') ||
      document.querySelector('button[type="submit"]') ||
      document.querySelector("button[class*='send']");
    if (btn) return btn;

    // Fallback: look for a button with an SVG arrow near the input
    var form = getForm();
    if (!form) return null;
    var buttons = form.querySelectorAll("button");
    for (var i = 0; i < buttons.length; i++) {
      if (buttons[i].querySelector("svg") && !buttons[i].querySelector("svg + span")) {
        return buttons[i];
      }
    }
    return null;
  }

  function getForm() {
    var input = getPromptInput();
    return document.querySelector("form") ||
      (input && input.closest("form")) ||
      (input && input.closest("fieldset")) ||
      (input && input.closest("[class*='composer']"));
  }

  MeasurablyBase.create({
    tag: "[Measurably][Claude]",
    toolName: "claude",
    selectors: {
      promptInput: getPromptInput,
      form: getForm,
      sendButton: getSendButton,
      inputContainer: function () {
        var input = getPromptInput();
        return input && (
          input.closest("div.relative") ||
          input.closest("fieldset") ||
          input.parentElement
        );
      },
    },
    // Claude ProseMirror stores content in <p> tags
    extractText: function (inputEl) {
      try {
        if (!inputEl) return "";
        if (inputEl.getAttribute("contenteditable") === "true") {
          var paragraphs = inputEl.querySelectorAll("p");
          if (paragraphs.length > 0) {
            return Array.from(paragraphs)
              .map(function (p) { return p.textContent; })
              .join("\n")
              .trim();
          }
          return inputEl.innerText.trim();
        }
        if (inputEl.tagName === "TEXTAREA" || inputEl.tagName === "INPUT") {
          return inputEl.value.trim();
        }
        return inputEl.textContent.trim();
      } catch (err) {
        console.error("[Measurably][Claude]", "Error extracting prompt text:", err);
        return "";
      }
    },
  });
})();
