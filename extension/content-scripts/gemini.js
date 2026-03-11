/**
 * Measurably Content Script — Google Gemini
 *
 * Watches for prompt submissions on gemini.google.com, scores them locally
 * via the scoring engine, and injects a small tooltip badge near
 * the input area.
 *
 * Privacy: raw prompt text never leaves the page context.
 */

(function () {
  "use strict";

  const TAG = "[Measurably][Gemini]";
  const DEBUG = false;
  var _turnCount = 0;

  // ---------------------------------------------------------------------------
  // DOM Selector Adapter — centralised so selectors are easy to update
  // ---------------------------------------------------------------------------

  const Selectors = {
    // Gemini uses rich-textarea, Quill editor, or contenteditable divs for input
    promptInput: () =>
      document.querySelector("rich-textarea .ql-editor[contenteditable='true']") ||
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
      document.querySelector("div[contenteditable='true']"),

    // The form / container wrapping the input
    form: () => {
      const input = Selectors.promptInput();
      return (
        document.querySelector("form") ||
        (input && input.closest("form")) ||
        (input && input.closest(".input-area-container")) ||
        (input && input.closest("[class*='input-area']")) ||
        (input && input.closest("[class*='chat-input']")) ||
        (input && input.closest("rich-textarea") && input.closest("rich-textarea").parentElement) ||
        (input && input.parentElement)
      );
    },

    // Send button
    sendButton: () =>
      document.querySelector('button[aria-label="Send message"]') ||
      document.querySelector('button[aria-label="Send"]') ||
      document.querySelector('button[aria-label="Submit"]') ||
      document.querySelector("button.send-button") ||
      document.querySelector("button[mat-icon-button][aria-label*='send' i]") ||
      document.querySelector("button[mat-icon-button][aria-label*='submit' i]") ||
      document.querySelector("button[class*='send']") ||
      document.querySelector("button[class*='submit']") ||
      (() => {
        // Fallback: look for a button with an SVG arrow near the input
        const form = Selectors.form();
        if (!form) return null;
        const buttons = form.querySelectorAll("button");
        for (const btn of buttons) {
          if (btn.querySelector("svg") && !btn.querySelector("svg + span")) {
            return btn;
          }
        }
        // Second fallback: look for mat-icon-button elements near the input
        const iconButtons = form.querySelectorAll("button[mat-icon-button], button[mattooltip]");
        for (const btn of iconButtons) {
          const label = (btn.getAttribute("aria-label") || "").toLowerCase();
          if (label.includes("send") || label.includes("submit")) {
            return btn;
          }
        }
        return null;
      })(),

    // Container to anchor the tooltip badge near
    inputContainer: () => {
      const input = Selectors.promptInput();
      return (
        input &&
        (input.closest(".input-area-container") ||
          input.closest("[class*='input-area']") ||
          input.closest("[class*='chat-input']") ||
          input.closest("rich-textarea") ||
          input.closest("div.relative") ||
          input.closest("form") ||
          input.parentElement)
      );
    },
  };

  // ---------------------------------------------------------------------------
  // Prompt Extraction & Scoring
  // ---------------------------------------------------------------------------

  function extractPromptText(inputEl) {
    try {
      if (!inputEl) return "";
      // Gemini rich-textarea / Quill editor uses contenteditable divs
      if (inputEl.getAttribute("contenteditable") === "true") {
        // Quill stores content in <p> tags
        const paragraphs = inputEl.querySelectorAll("p");
        if (paragraphs.length > 0) {
          return Array.from(paragraphs)
            .map((p) => p.textContent)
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
      console.error(TAG, "Error extracting prompt text:", err);
      return "";
    }
  }

  function handlePromptSubmission(text) {
    if (!text || text.length < 2) return;

    if (DEBUG) console.log(TAG, `Prompt captured (${text.length} chars). Scoring locally...`);

    try {
      if (!self.PromptScorer) {
        console.warn(TAG, "Scoring engine not loaded.");
        return;
      }

      _turnCount++;
      const scoreResult = self.PromptScorer.scorePrompt(text, { turnNumber: _turnCount });
      if (DEBUG) console.log(TAG, "Score:", scoreResult.overall, scoreResult);

      var container = Selectors.inputContainer();
      if (self.MeasurablyBadge && container) {
        self.MeasurablyBadge.show(scoreResult, container);
      }

      // Send scored data (NOT the raw prompt) to the background service worker
      chrome.runtime && chrome.runtime.id && chrome.runtime.sendMessage({
        type: "PROMPT_SCORED",
        payload: {
          tool: "gemini",
          score: scoreResult.overall,
          dimensions: Object.fromEntries(
            Object.entries(scoreResult.dimensions).map(([k, v]) => [k, v.score])
          ),
          promptLength: scoreResult.promptLength,
          estimatedTokens: scoreResult.estimatedTokens,
          timestamp: scoreResult.timestamp,
        },
      });
    } catch (err) {
      console.error(TAG, "Error scoring prompt:", err);
    }
  }

  // ---------------------------------------------------------------------------
  // Event Listeners
  // ---------------------------------------------------------------------------

  let lastCapturedText = "";

  function onSubmit() {
    try {
      const input = Selectors.promptInput();
      const text = extractPromptText(input);
      if (text && text !== lastCapturedText) {
        lastCapturedText = text;
        handlePromptSubmission(text);
      }
    } catch (err) {
      console.error(TAG, "Error in onSubmit:", err);
    }
  }

  function attachListeners() {
    try {
      // Watch the form for submit events
      const form = Selectors.form();
      if (form && !form.dataset.measurablyBound) {
        form.addEventListener("submit", () => {
          setTimeout(onSubmit, 0);
        });
        form.dataset.measurablyBound = "true";
        if (DEBUG) console.log(TAG, "Attached form submit listener.");
      }

      // Watch for Enter key on the input
      const input = Selectors.promptInput();
      if (input && !input.dataset.measurablyBound) {
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            const text = extractPromptText(input);
            if (text && text.length >= 2) {
              lastCapturedText = text;
              setTimeout(() => handlePromptSubmission(text), 50);
            }
          }
        });
        input.dataset.measurablyBound = "true";
        if (DEBUG) console.log(TAG, "Attached keydown listener to input.");
      }

      // Live suggestion panel: debounced input listener
      if (input && !input.dataset.measurablySuggestBound) {
        let _suggestTimer = null;
        const onInputChange = () => {
          clearTimeout(_suggestTimer);
          _suggestTimer = setTimeout(() => {
            const text = extractPromptText(input);
            if (text && text.length >= 10 && self.PromptScorer && self.SuggestionPanel) {
              const liveScore = self.PromptScorer.scorePrompt(text);
              const container = Selectors.inputContainer();
              if (container) {
                self.SuggestionPanel.init(container, input);
                self.SuggestionPanel.update(liveScore, text);
              }
            } else if (self.SuggestionPanel) {
              self.SuggestionPanel.hide();
            }
          }, 400);
        };
        input.addEventListener("input", onInputChange);
        input.addEventListener("keyup", onInputChange);
        input.dataset.measurablySuggestBound = "true";
      }

      // Set up suggestion accept callback (once)
      if (self.SuggestionPanel && !self._measurablySuggestCallbackSet) {
        self.SuggestionPanel.onAccept((suggestion, inputEl) => {
          chrome.runtime && chrome.runtime.id && chrome.runtime.sendMessage({
            type: "SUGGESTION_EVENT",
            payload: {
              action: "accept",
              dimension: suggestion.dimension,
              scoreBefore: suggestion.currentScore,
            },
          });
        });
        self._measurablySuggestCallbackSet = true;
      }

      // Watch the send button for clicks
      const sendBtn = Selectors.sendButton();
      if (sendBtn && !sendBtn.dataset.measurablyBound) {
        sendBtn.addEventListener("click", () => {
          setTimeout(onSubmit, 0);
        });
        sendBtn.dataset.measurablyBound = "true";
        if (DEBUG) console.log(TAG, "Attached click listener to send button.");
      }
    } catch (err) {
      console.error(TAG, "Error attaching listeners:", err);
    }
  }

  // ---------------------------------------------------------------------------
  // MutationObserver — re-attach if DOM changes (Gemini re-renders often)
  // ---------------------------------------------------------------------------

  let _observer = null;
  let _observerTimer = null;

  function startObserver() {
    _observer = new MutationObserver(() => {
      clearTimeout(_observerTimer);
      _observerTimer = setTimeout(() => {
        attachListeners();
      }, 200);
    });

    _observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    if (DEBUG) console.log(TAG, "MutationObserver started.");
  }

  // ---------------------------------------------------------------------------
  // Init
  // ---------------------------------------------------------------------------

  function init() {
    if (DEBUG) console.log(TAG, "Initializing...");
    attachListeners();
    startObserver();
    if (DEBUG) console.log(TAG, "Ready.");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  window.addEventListener("pagehide", function () {
    clearTimeout(_observerTimer); _observerTimer = null;
    if (_observer) { _observer.disconnect(); _observer = null; }
  });
})();
