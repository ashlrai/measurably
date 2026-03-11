/**
 * Measurably Content Script — Google Gemini
 * Uses shared base module for standard behavior.
 */
(function () {
  "use strict";

  function getPromptInput() {
    return document.querySelector("rich-textarea .ql-editor[contenteditable='true']") ||
      document.querySelector("rich-textarea div[contenteditable='true']") ||
      document.querySelector("rich-textarea textarea") ||
      document.querySelector(".ql-editor[contenteditable='true']") ||
      document.querySelector("textarea[aria-label*='prompt' i]") ||
      document.querySelector("textarea[aria-label*='message' i]") ||
      document.querySelector("textarea[placeholder*='prompt' i]") ||
      document.querySelector("textarea[placeholder*='message' i]") ||
      document.querySelector("div[contenteditable='true'][aria-label*='prompt' i]") ||
      document.querySelector("div[contenteditable='true'][aria-label*='message' i]") ||
      document.querySelector("div[contenteditable='true'][role='textbox']") ||
      document.querySelector("textarea") ||
      document.querySelector("div[contenteditable='true']");
  }

  function getForm() {
    var input = getPromptInput();
    return document.querySelector("form") ||
      (input && input.closest("form")) ||
      (input && input.closest(".input-area-container")) ||
      (input && input.closest("[class*='input-area']")) ||
      (input && input.closest("[class*='chat-input']")) ||
      (input && input.closest("rich-textarea") && input.closest("rich-textarea").parentElement) ||
      (input && input.parentElement);
  }

  function getSendButton() {
    var btn =
      document.querySelector('button[aria-label="Send message"]') ||
      document.querySelector('button[aria-label="Send"]') ||
      document.querySelector('button[aria-label="Submit"]') ||
      document.querySelector("button.send-button") ||
      document.querySelector("button[mat-icon-button][aria-label*='send' i]") ||
      document.querySelector("button[mat-icon-button][aria-label*='submit' i]") ||
      document.querySelector("button[class*='send']") ||
      document.querySelector("button[class*='submit']");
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
    // Second fallback: mat-icon-button elements
    var iconButtons = form.querySelectorAll("button[mat-icon-button], button[mattooltip]");
    for (var j = 0; j < iconButtons.length; j++) {
      var label = (iconButtons[j].getAttribute("aria-label") || "").toLowerCase();
      if (label.includes("send") || label.includes("submit")) {
        return iconButtons[j];
      }
    }
    return null;
  }

  MeasurablyBase.create({
    tag: "[Measurably][Gemini]",
    toolName: "gemini",
    selectors: {
      promptInput: getPromptInput,
      form: getForm,
      sendButton: getSendButton,
      inputContainer: function () {
        var input = getPromptInput();
        return input && (
          input.closest(".input-area-container") ||
          input.closest("[class*='input-area']") ||
          input.closest("[class*='chat-input']") ||
          input.closest("rich-textarea") ||
          input.closest("div.relative") ||
          input.closest("form") ||
          input.parentElement
        );
      },
    },
    // Gemini Quill editor stores content in <p> tags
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
        console.error("[Measurably][Gemini]", "Error extracting prompt text:", err);
        return "";
      }
    },
  });
})();
