/**
 * Measurably Content Script — Grok
 *
 * Watches for prompt submissions on grok.x.ai and x.com/grok,
 * scores them locally via the scoring engine, and injects a small
 * tooltip badge near the input area.
 *
 * Privacy: raw prompt text never leaves the page context.
 */

(function () {
  "use strict";

  const TAG = "[Measurably][Grok]";
  const DEBUG = false;
  var _turnCount = 0;

  // ---------------------------------------------------------------------------
  // DOM Selector Adapter — centralised so selectors are easy to update
  // ---------------------------------------------------------------------------

  const Selectors = {
    // The main prompt input — grok.com uses a TipTap/ProseMirror contenteditable div
    promptInput: () =>
      document.querySelector('.tiptap.ProseMirror[contenteditable="true"]') ||
      document.querySelector('div[contenteditable="true"][role="textbox"]') ||
      document.querySelector('textarea[placeholder*="Ask"]') ||
      document.querySelector('textarea[placeholder*="ask"]') ||
      document.querySelector('textarea[placeholder*="message"]') ||
      document.querySelector('textarea[data-testid="grok-composer"]') ||
      document.querySelector("textarea") ||
      document.querySelector('div[contenteditable="true"]'),

    // The form / container that wraps the input
    form: () => {
      var formEl = document.querySelector("form");
      if (formEl) return formEl;
      var input = Selectors.promptInput();
      return input && input.closest("form");
    },

    // Send button
    sendButton: () =>
      document.querySelector('button[aria-label="Submit"]') ||
      document.querySelector('button[type="submit"]') ||
      document.querySelector('button[aria-label="Send"]') ||
      document.querySelector('button[aria-label="Send message"]') ||
      document.querySelector('button[data-testid="send-button"]') ||
      document.querySelector('button[data-testid="grok-send"]'),

    // Container to anchor the tooltip badge near
    // On grok.com the form is full-width — use the tighter div.relative wrapper instead
    inputContainer: () => {
      var input = Selectors.promptInput();
      if (!input) return null;
      return input.closest("div.relative") ||
        input.closest('[class*="composer"]') ||
        input.closest('[class*="input"]') ||
        input.parentElement.parentElement ||
        input.parentElement;
    },
  };

  // ---------------------------------------------------------------------------
  // Prompt Extraction & Scoring
  // ---------------------------------------------------------------------------

  function extractPromptText(inputEl) {
    try {
      if (!inputEl) return "";
      // contenteditable div
      if (inputEl.getAttribute("contenteditable") === "true") {
        return inputEl.innerText.trim();
      }
      // textarea fallback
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
          tool: "grok",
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
          // Small delay to capture text before it clears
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
            // Capture text before it's cleared on submit
            const text = extractPromptText(input);
            if (text && text.length >= 2) {
              lastCapturedText = text;
              // Score after a tick so the submit goes through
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
  // MutationObserver — re-attach if DOM changes (Grok re-renders often)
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
