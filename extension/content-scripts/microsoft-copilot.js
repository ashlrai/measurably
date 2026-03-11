/**
 * Measurably Content Script — Microsoft Copilot
 *
 * Watches for prompt submissions on copilot.microsoft.com,
 * scores them locally via the scoring engine, and injects a small
 * tooltip badge near the input area.
 *
 * Privacy: raw prompt text never leaves the page context.
 */

(function () {
  "use strict";

  const TAG = "[Measurably][MicrosoftCopilot]";
  const DEBUG = false;
  var _turnCount = 0;

  const Selectors = {
    promptInput: () => {
      // Try Shadow DOM traversal for older Bing Chat / Copilot layout
      const cibSerp = document.querySelector('cib-serp');
      if (cibSerp && cibSerp.shadowRoot) {
        const actionBar = cibSerp.shadowRoot.querySelector('cib-action-bar');
        if (actionBar && actionBar.shadowRoot) {
          const ta = actionBar.shadowRoot.querySelector('textarea');
          if (ta) return ta;
        }
      }
      // Modern Copilot layout
      return document.querySelector('textarea[placeholder*="message"]') ||
        document.querySelector('textarea[aria-label*="message"]') ||
        document.querySelector('textarea[aria-label*="copilot" i]') ||
        document.querySelector('#searchbox') ||
        document.querySelector('textarea');
    },

    form: () =>
      (Selectors.promptInput() && Selectors.promptInput().closest("form")),

    sendButton: () =>
      document.querySelector('button[aria-label="Submit"]') ||
      document.querySelector('button[aria-label="Send"]') ||
      document.querySelector('button[type="submit"]'),

    inputContainer: () =>
      Selectors.promptInput() &&
      (Selectors.promptInput().closest("div.relative") ||
        Selectors.promptInput().closest("[class*='input']") ||
        Selectors.promptInput().parentElement),
  };

  function extractPromptText(inputEl) {
    try {
      if (!inputEl) return "";
      if (inputEl.getAttribute("contenteditable") === "true") return inputEl.innerText.trim();
      if (inputEl.tagName === "TEXTAREA" || inputEl.tagName === "INPUT") return inputEl.value.trim();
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
      if (!self.PromptScorer) { console.warn(TAG, "Scoring engine not loaded."); return; }
      _turnCount++;
      const scoreResult = self.PromptScorer.scorePrompt(text, { turnNumber: _turnCount });
      if (DEBUG) console.log(TAG, "Score:", scoreResult.overall, scoreResult);
      var container = Selectors.inputContainer();
      if (self.MeasurablyBadge && container) {
        self.MeasurablyBadge.show(scoreResult, container);
      }

      chrome.runtime && chrome.runtime.id && chrome.runtime.sendMessage({
        type: "PROMPT_SCORED",
        payload: {
          tool: "microsoft-copilot",
          score: scoreResult.overall,
          dimensions: Object.fromEntries(Object.entries(scoreResult.dimensions).map(([k, v]) => [k, v.score])),
          promptLength: scoreResult.promptLength,
          estimatedTokens: scoreResult.estimatedTokens,
          timestamp: scoreResult.timestamp,
        },
      });
    } catch (err) {
      console.error(TAG, "Error scoring prompt:", err);
    }
  }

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
      const form = Selectors.form();
      if (form && !form.dataset.measurablyBound) {
        form.addEventListener("submit", () => setTimeout(onSubmit, 0));
        form.dataset.measurablyBound = "true";
        if (DEBUG) console.log(TAG, "Attached form submit listener.");
      }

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

      const sendBtn = Selectors.sendButton();
      if (sendBtn && !sendBtn.dataset.measurablyBound) {
        sendBtn.addEventListener("click", () => setTimeout(onSubmit, 0));
        sendBtn.dataset.measurablyBound = "true";
        if (DEBUG) console.log(TAG, "Attached click listener to send button.");
      }
    } catch (err) {
      console.error(TAG, "Error attaching listeners:", err);
    }
  }

  let _observer = null;
  let _observerTimer = null;

  function startObserver() {
    _observer = new MutationObserver(() => {
      clearTimeout(_observerTimer);
      _observerTimer = setTimeout(() => attachListeners(), 200);
    });
    _observer.observe(document.body, { childList: true, subtree: true });
    if (DEBUG) console.log(TAG, "MutationObserver started.");
  }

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
