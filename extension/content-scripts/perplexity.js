/**
 * Measurably Content Script — Perplexity
 *
 * Watches for prompt submissions on perplexity.ai,
 * scores them locally via the scoring engine, and injects a small
 * tooltip badge near the input area.
 *
 * Privacy: raw prompt text never leaves the page context.
 */

(function () {
  "use strict";

  const TAG = "[Measurably][Perplexity]";
  const DEBUG = false;
  var _turnCount = 0;

  // ---------------------------------------------------------------------------
  // DOM Selector Adapter — centralised so selectors are easy to update
  // ---------------------------------------------------------------------------

  const Selectors = {
    // The main prompt input — Perplexity uses a textarea, contenteditable div,
    // or a search-style input depending on page state (home vs. thread).
    promptInput: () =>
      document.querySelector('textarea[placeholder*="Ask"]') ||
      document.querySelector('textarea[placeholder*="ask"]') ||
      document.querySelector('textarea[placeholder*="Follow"]') ||
      document.querySelector('textarea[placeholder*="follow"]') ||
      document.querySelector('textarea[placeholder*="Search"]') ||
      document.querySelector('textarea[placeholder*="search"]') ||
      document.querySelector('div[contenteditable="true"][role="textbox"]') ||
      document.querySelector('div[contenteditable="true"]') ||
      document.querySelector("textarea") ||
      document.querySelector('input[type="text"][placeholder*="Ask"]') ||
      document.querySelector('input[type="text"][placeholder*="Search"]'),

    // The form / container that wraps the input
    form: () =>
      document.querySelector("form") ||
      (Selectors.promptInput() && Selectors.promptInput().closest("form")),

    // Send button — Perplexity uses an arrow/submit button, often an SVG icon
    sendButton: () =>
      document.querySelector('button[aria-label="Submit"]') ||
      document.querySelector('button[aria-label="submit"]') ||
      document.querySelector('button[aria-label="Send"]') ||
      document.querySelector('button[aria-label="send"]') ||
      document.querySelector('button[type="submit"]') ||
      document.querySelector('form button:has(svg[data-icon="arrow-right"])') ||
      document.querySelector('form button:has(svg)') ||
      (Selectors.form() &&
        Selectors.form().querySelector('button:last-of-type')),

    // Container to anchor the tooltip badge near
    inputContainer: () =>
      Selectors.promptInput() &&
      (Selectors.promptInput().closest('[class*="input"]') ||
        Selectors.promptInput().closest('[class*="search"]') ||
        Selectors.promptInput().closest('[class*="query"]') ||
        Selectors.promptInput().closest("form") ||
        Selectors.promptInput().closest("div.relative") ||
        Selectors.promptInput().parentElement),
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
      chrome.runtime.sendMessage({
        type: "PROMPT_SCORED",
        payload: {
          tool: "perplexity",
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
          chrome.runtime.sendMessage({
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
  // MutationObserver — re-attach if DOM changes (Perplexity re-renders on navigation)
  // ---------------------------------------------------------------------------

  let _observerTimer = null;

  function startObserver() {
    const observer = new MutationObserver(() => {
      clearTimeout(_observerTimer);
      _observerTimer = setTimeout(() => {
        attachListeners();
      }, 200);
    });

    observer.observe(document.body, {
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
})();
