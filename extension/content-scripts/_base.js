/**
 * Measurably Content Script Base
 *
 * Factory function that creates a content script with standard behavior:
 * - MutationObserver with self-mutation guard and debouncing
 * - Event listener attachment (form submit, Enter key, send button click)
 * - Prompt extraction and scoring
 * - Live suggestion panel integration
 * - Selector resilience (visibility check, caching, SELECTOR_BROKEN reporting)
 * - Cleanup on pagehide
 */

// eslint-disable-next-line no-unused-vars
var MeasurablyBase = (function () {
  "use strict";

  /**
   * @param {Object} config
   * @param {string} config.tag - Log tag, e.g. "[Measurably][ChatGPT]"
   * @param {string} config.toolName - Tool identifier, e.g. "chatgpt"
   * @param {Object} config.selectors - DOM selector functions
   * @param {Function} config.selectors.promptInput - Returns the prompt input element
   * @param {Function} config.selectors.form - Returns the form element
   * @param {Function} config.selectors.sendButton - Returns the send button
   * @param {Function} config.selectors.inputContainer - Returns the container for the badge
   * @param {Function} [config.extractText] - Custom text extraction function (optional)
   * @param {boolean} [config.debug] - Enable debug logging
   */
  function create(config) {
    var TAG = config.tag;
    var DEBUG = config.debug || false;
    var Selectors = config.selectors;
    var _turnCount = 0;
    var _observer = null;
    var _observerTimer = null;
    var _mutationFromSelf = false;
    var lastCapturedText = "";

    // Selector validation with caching
    var _selectorFailCount = 0;
    var _lastKnownInput = null;

    function getValidInput() {
      var el = Selectors.promptInput();
      if (el && isVisible(el)) {
        _lastKnownInput = el;
        _selectorFailCount = 0;
        return el;
      }
      // Try last known good
      if (_lastKnownInput && _lastKnownInput.isConnected && isVisible(_lastKnownInput)) {
        return _lastKnownInput;
      }
      _selectorFailCount++;
      if (_selectorFailCount >= 3 && chrome.runtime && chrome.runtime.id) {
        try {
          chrome.runtime.sendMessage({
            type: "SELECTOR_BROKEN",
            payload: { tool: config.toolName },
          });
        } catch (e) { /* ignore */ }
        _selectorFailCount = 0; // Reset after reporting
      }
      return null;
    }

    function isVisible(el) {
      if (!el) return false;
      try {
        var rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      } catch (e) {
        return false;
      }
    }

    // -- Prompt Extraction --
    function extractPromptText(inputEl) {
      if (config.extractText) {
        return config.extractText(inputEl);
      }
      try {
        if (!inputEl) return "";
        if (inputEl.getAttribute("contenteditable") === "true") {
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

    // -- Scoring --
    function handlePromptSubmission(text) {
      if (!text || text.length < 2) return;
      if (DEBUG) console.log(TAG, "Prompt captured (" + text.length + " chars). Scoring locally...");

      try {
        if (!self.PromptScorer) {
          console.warn(TAG, "Scoring engine not loaded.");
          return;
        }

        _turnCount++;
        var scoreResult = self.PromptScorer.scorePrompt(text, { turnNumber: _turnCount });
        if (DEBUG) console.log(TAG, "Score:", scoreResult.overall, scoreResult);

        var container = Selectors.inputContainer();
        _mutationFromSelf = true;
        if (self.MeasurablyBadge && container) {
          self.MeasurablyBadge.show(scoreResult, container);
        }
        Promise.resolve().then(function () { _mutationFromSelf = false; });

        // Send scored data to background
        chrome.runtime && chrome.runtime.id && chrome.runtime.sendMessage({
          type: "PROMPT_SCORED",
          payload: {
            tool: config.toolName,
            score: scoreResult.overall,
            dimensions: Object.fromEntries(
              Object.entries(scoreResult.dimensions).map(function (entry) { return [entry[0], entry[1].score]; })
            ),
            promptLength: scoreResult.promptLength,
            estimatedTokens: scoreResult.estimatedTokens,
            timestamp: scoreResult.timestamp,
            rawPrompt: text,
          },
        });
      } catch (err) {
        console.error(TAG, "Error scoring prompt:", err);
      }
    }

    // -- Event Listeners --
    function onSubmit() {
      try {
        var input = getValidInput();
        var text = extractPromptText(input);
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
        var form = Selectors.form();
        if (form && !form.dataset.measurablyBound) {
          form.addEventListener("submit", function () {
            setTimeout(onSubmit, 0);
          });
          form.dataset.measurablyBound = "true";
          if (DEBUG) console.log(TAG, "Attached form submit listener.");
        }

        var input = getValidInput();
        if (input && !input.dataset.measurablyBound) {
          input.addEventListener("keydown", function (e) {
            if (e.key === "Enter" && !e.shiftKey) {
              var text = extractPromptText(input);
              if (text && text.length >= 2) {
                lastCapturedText = text;
                setTimeout(function () { handlePromptSubmission(text); }, 50);
              }
            }
          });
          input.dataset.measurablyBound = "true";
          if (DEBUG) console.log(TAG, "Attached keydown listener to input.");
        }

        // Live suggestion panel
        if (input && !input.dataset.measurablySuggestBound) {
          var _suggestTimer = null;
          var onInputChange = function () {
            clearTimeout(_suggestTimer);
            _suggestTimer = setTimeout(function () {
              var text = extractPromptText(input);
              if (text && text.length >= 10 && self.PromptScorer && self.SuggestionPanel) {
                var liveScore = self.PromptScorer.scorePrompt(text);
                var container = Selectors.inputContainer();
                if (container) {
                  _mutationFromSelf = true;
                  self.SuggestionPanel.init(container, input);
                  self.SuggestionPanel.update(liveScore, text);
                  Promise.resolve().then(function () { _mutationFromSelf = false; });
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

        // Suggestion accept callback
        if (self.SuggestionPanel && !self._measurablySuggestCallbackSet) {
          self.SuggestionPanel.onAccept(function (suggestion) {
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

        // Send button
        var sendBtn = Selectors.sendButton();
        if (sendBtn && !sendBtn.dataset.measurablyBound) {
          sendBtn.addEventListener("click", function () {
            setTimeout(onSubmit, 0);
          });
          sendBtn.dataset.measurablyBound = "true";
          if (DEBUG) console.log(TAG, "Attached click listener to send button.");
        }
      } catch (err) {
        console.error(TAG, "Error attaching listeners:", err);
      }
    }

    // -- MutationObserver --
    function startObserver() {
      _observer = new MutationObserver(function () {
        if (_mutationFromSelf) return;
        clearTimeout(_observerTimer);
        _observerTimer = setTimeout(function () {
          attachListeners();
        }, 200);
      });

      _observer.observe(document.body, {
        childList: true,
        subtree: true,
      });

      if (DEBUG) console.log(TAG, "MutationObserver started.");
    }

    // -- Init --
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
      clearTimeout(_observerTimer);
      _observerTimer = null;
      if (_observer) {
        _observer.disconnect();
        _observer = null;
      }
      if (self.SuggestionPanel) {
        try { self.SuggestionPanel.hide(); } catch (e) { /* ignore */ }
      }
    });
  }

  return { create: create };
})();
