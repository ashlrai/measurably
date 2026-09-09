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
    var _scoringReady = !!self.PromptScorer;
    var _pendingPrompts = [];
    var _suggestTimer = null;
    var _lastUrl = location.href;
    var _urlPollInterval = null;
    var _nextPromptController = null;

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
        // Suppress warning on non-chat pages (settings, login, pricing, etc.)
        var path = location.pathname.toLowerCase();
        var nonChatPaths = /\/(settings|login|signup|pricing|billing|account|admin|help|docs|api|manage|auth|projects|gpts|profile|teams)/;
        if (!nonChatPaths.test(path)) {
          try {
            chrome.runtime.sendMessage({
              type: "SELECTOR_BROKEN",
              payload: { tool: config.toolName },
            });
          } catch (e) { /* ignore */ }
          showSelectorWarning();
        }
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

    // -- Selector Warning --
    function showSelectorWarning() {
      if (document.getElementById("measurably-selector-warn")) return;

      // Inject animation keyframes if not already present
      if (!document.getElementById("measurably-warn-style")) {
        var style = document.createElement("style");
        style.id = "measurably-warn-style";
        style.textContent = "@keyframes measurably-warn-in{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}";
        document.head.appendChild(style);
      }

      var warn = document.createElement("div");
      warn.id = "measurably-selector-warn";
      warn.style.cssText = "position:fixed;bottom:16px;right:16px;z-index:9999;background:rgba(239,68,68,0.9);backdrop-filter:blur(12px);color:#fff;padding:8px 14px;border-radius:10px;font-family:'Inter',-apple-system,BlinkMacSystemFont,sans-serif;font-size:12px;box-shadow:0 4px 16px rgba(0,0,0,0.2);cursor:pointer;display:flex;align-items:center;gap:6px;animation:measurably-warn-in 0.3s ease-out";
      warn.innerHTML = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M7 1L13 12H1L7 1Z" stroke="#fff" stroke-width="1.3" stroke-linejoin="round"/><line x1="7" y1="5" x2="7" y2="8" stroke="#fff" stroke-width="1.3" stroke-linecap="round"/><circle cx="7" cy="10" r="0.75" fill="#fff"/></svg>Measurably can\'t detect the input on this page';
      warn.addEventListener("click", function () { warn.remove(); });
      document.body.appendChild(warn);

      // Auto-dismiss after 10 seconds
      setTimeout(function () {
        if (warn.parentNode) warn.remove();
      }, 10000);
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
    function processPendingPrompts() {
      if (!_scoringReady || _pendingPrompts.length === 0) return;
      var queued = _pendingPrompts.slice();
      _pendingPrompts = [];
      for (var i = 0; i < queued.length; i++) {
        handlePromptSubmission(queued[i]);
      }
    }

    function handlePromptSubmission(text) {
      if (!text || text.length < 2) return;

      // If scoring engine isn't ready yet, queue for later
      if (!_scoringReady) {
        if (!self.PromptScorer) {
          if (DEBUG) console.log(TAG, "Scoring engine not ready, queuing prompt.");
          _pendingPrompts.push(text);
          return;
        }
        // PromptScorer just became available
        _scoringReady = true;
      }

      // Skip non-prompts entirely — greetings, acks, fragments
      if (self.PromptScorer.isPrompt && !self.PromptScorer.isPrompt(text)) {
        if (DEBUG) console.log(TAG, "Non-prompt detected, skipping local scoring.");
        return;
      }

      if (DEBUG) console.log(TAG, "Prompt captured (" + text.length + " chars). Scoring locally...");

      try {
        _turnCount++;
        var scoreResult = self.PromptScorer.scorePrompt(text, { turnNumber: _turnCount });
        if (DEBUG) console.log(TAG, "Score:", scoreResult.overall, scoreResult);

        var container = Selectors.inputContainer();
        var input = getValidInput();
        _mutationFromSelf = true;
        if (self.SuggestionPanel && container) {
          self.SuggestionPanel.onSubmit(scoreResult, container, input);
        }
        Promise.resolve().then(function () { _mutationFromSelf = false; });

        // Older builds cached transformed prompt text to bind a preview score.
        // Local rules are deterministic and cheap, so always rescore at submit
        // and clear any stale cross-version cache without reading its contents.
        if (self._measurablyAiEnhancedScore) self._measurablyAiEnhancedScore = null;

        // Send scored data to background
        chrome.runtime && chrome.runtime.id && chrome.runtime.sendMessage({
          type: "PROMPT_SCORED",
          payload: {
            tool: config.toolName,
            score: scoreResult.overall,
            dimensions: Object.fromEntries(
              Object.entries(scoreResult.dimensions).map(function (entry) {
                var value = entry[1];
                return [entry[0], typeof value === "number" ? value : value.score];
              })
            ),
            promptLength: scoreResult.promptLength,
            estimatedTokens: scoreResult.estimatedTokens,
            timestamp: scoreResult.timestamp,
            scoringMethod: "heuristic",
          },
        });
      } catch (err) {
        console.error(TAG, "Error scoring prompt:", err);
      }
    }

    // -- Event Listeners --
    function onSubmit() {
      try {
        if (_nextPromptController) _nextPromptController.reset();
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
            if (_nextPromptController) _nextPromptController.reset();
            setTimeout(onSubmit, 0);
          });
          form.dataset.measurablyBound = "true";
          if (DEBUG) console.log(TAG, "Attached form submit listener.");
        }

        var input = getValidInput();
        if (input && self.MeasurablyNextPrompt) {
          if (!_nextPromptController) {
            _nextPromptController = self.MeasurablyNextPrompt.createController({
              getPromptText: extractPromptText,
            });
          }
          _nextPromptController.attach(input, Selectors.inputContainer());
        }
        if (input && !input.dataset.measurablyBound) {
          input.addEventListener("keydown", function (e) {
            if (e.key === "Enter" && !e.shiftKey) {
              if (_nextPromptController) _nextPromptController.reset();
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
          var onInputChange = function () {
            clearTimeout(_suggestTimer);
            var text = extractPromptText(input);
            // Hide pill when input is empty or too short
            if (!text || text.length < 10) {
              if (self.SuggestionPanel) self.SuggestionPanel.hide(true);
              return;
            }
            // Show typing pill immediately (before debounce)
            var container = Selectors.inputContainer();
            if (self.SuggestionPanel && container) {
              _mutationFromSelf = true;
              self.SuggestionPanel.showTyping(container, input);
              Promise.resolve().then(function () { _mutationFromSelf = false; });
            }
            _suggestTimer = setTimeout(function () {
              var text = extractPromptText(input);
              if (text && text.length >= 10 && self.PromptScorer && self.SuggestionPanel && (!self.PromptScorer.isPrompt || self.PromptScorer.isPrompt(text))) {
                var liveScore = self.PromptScorer.scorePrompt(text);
                var container = Selectors.inputContainer();
                if (container) {
                  _mutationFromSelf = true;
                  self.SuggestionPanel.init(container, input);
                  self.SuggestionPanel.setContainerFinder(Selectors.inputContainer);
                  self.SuggestionPanel.update(liveScore, text);
                  Promise.resolve().then(function () { _mutationFromSelf = false; });
                }
              }
            }, 1500);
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
            if (_nextPromptController) _nextPromptController.reset();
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

      // Poll briefly for PromptScorer if it hasn't loaded yet (injected as separate script)
      if (self.PromptScorer && !_scoringReady) {
        _scoringReady = true;
        if (DEBUG) console.log(TAG, "Scoring engine now available.");
        processPendingPrompts();
      } else if (!_scoringReady) {
        var readyCheck = setInterval(function () {
          if (self.PromptScorer) {
            _scoringReady = true;
            clearInterval(readyCheck);
            if (DEBUG) console.log(TAG, "Scoring engine loaded (deferred).");
            processPendingPrompts();
          }
        }, 50);
        // Stop polling after 5 seconds — if not loaded by then, something is wrong
        setTimeout(function () { clearInterval(readyCheck); }, 5000);
      }

      // URL change detection for SPA navigation resets
      _urlPollInterval = setInterval(function () {
        if (location.href !== _lastUrl) {
          _lastUrl = location.href;
          lastCapturedText = "";
          clearTimeout(_suggestTimer);
          _turnCount = 0;
          if (self.SuggestionPanel) self.SuggestionPanel.reset();
          if (_nextPromptController) _nextPromptController.reset();
        }
      }, 1000);
      window.addEventListener("popstate", function () {
        if (location.href !== _lastUrl) {
          _lastUrl = location.href;
          lastCapturedText = "";
          clearTimeout(_suggestTimer);
          _turnCount = 0;
          if (self.SuggestionPanel) self.SuggestionPanel.reset();
          if (_nextPromptController) _nextPromptController.reset();
        }
      });

      if (DEBUG) console.log(TAG, "Ready.");
    }

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init);
    } else {
      init();
    }

    window.addEventListener("pagehide", function () {
      clearTimeout(_observerTimer);
      clearTimeout(_suggestTimer);
      clearInterval(_urlPollInterval);
      _observerTimer = null;
      if (_observer) {
        _observer.disconnect();
        _observer = null;
      }
      if (self.SuggestionPanel) {
        try { self.SuggestionPanel.hide(true); } catch (e) { /* ignore */ }
      }
      if (_nextPromptController) {
        try { _nextPromptController.cleanup(); } catch (e) { /* ignore */ }
        _nextPromptController = null;
      }
    });
  }

  return { create: create };
})();
