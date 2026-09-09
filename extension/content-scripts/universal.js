/**
 * Measurably Content Script — Universal (Custom Tools)
 *
 * Auto-detects chat input elements on any page.
 * Injected dynamically by the background service worker
 * when the user adds a custom AI tool.
 *
 * Uses heuristic-based detection to find:
 * - The prompt input (textarea, contenteditable, ProseMirror, etc.)
 * - The send/submit button
 * - The input container for badge positioning
 *
 * Privacy: raw prompt text never leaves the page context.
 */

(function () {
  "use strict";

  // Prevent double-injection
  if (self._measurablyUniversalLoaded) return;
  self._measurablyUniversalLoaded = true;

  var TAG = "[Measurably][Universal]";
  var DEBUG = false;
  var _turnCount = 0;

  // Tool name is set by the background script before injection
  var _toolName = self._measurablyToolName || "custom";

  // ---------------------------------------------------------------------------
  // Heuristic Input Detection
  // ---------------------------------------------------------------------------

  // Keywords that indicate an AI chat input
  var INPUT_HINTS = /ask|message|prompt|chat|query|search|question|type|send|write|enter/i;

  function scoreInputCandidate(el) {
    var score = 0;

    // Prefer elements that look like chat inputs
    var placeholder = el.getAttribute("placeholder") || "";
    var ariaLabel = el.getAttribute("aria-label") || "";
    var role = el.getAttribute("role") || "";
    var id = el.id || "";
    var className = el.className || "";

    if (INPUT_HINTS.test(placeholder)) score += 30;
    if (INPUT_HINTS.test(ariaLabel)) score += 25;
    if (INPUT_HINTS.test(id)) score += 20;
    if (role === "textbox") score += 15;

    // ProseMirror / TipTap / Quill editors are common in AI tools
    if (className.includes("ProseMirror")) score += 25;
    if (className.includes("ql-editor")) score += 25;
    if (className.includes("tiptap")) score += 25;

    // Contenteditable divs used as inputs
    if (el.getAttribute("contenteditable") === "true") score += 10;

    // Textareas get a base score
    if (el.tagName === "TEXTAREA") score += 15;

    // Larger elements are more likely to be main inputs
    var rect = el.getBoundingClientRect();
    if (rect.width > 200) score += 10;
    if (rect.height > 30) score += 5;

    // Visible elements only
    if (rect.width === 0 || rect.height === 0) score -= 100;
    var style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") score -= 100;

    // Inside a form is a plus
    if (el.closest("form")) score += 5;

    return score;
  }

  function detectInput() {
    var candidates = [];

    // Collect all potential input elements
    var textareas = document.querySelectorAll("textarea");
    var editables = document.querySelectorAll('[contenteditable="true"]');

    for (var i = 0; i < textareas.length; i++) candidates.push(textareas[i]);
    for (var j = 0; j < editables.length; j++) candidates.push(editables[j]);

    if (candidates.length === 0) return null;

    // Score and pick the best
    var best = null;
    var bestScore = -Infinity;

    for (var k = 0; k < candidates.length; k++) {
      var s = scoreInputCandidate(candidates[k]);
      if (s > bestScore) {
        bestScore = s;
        best = candidates[k];
      }
    }

    return bestScore > 0 ? best : null;
  }

  // ---------------------------------------------------------------------------
  // Heuristic Button Detection
  // ---------------------------------------------------------------------------

  var BUTTON_HINTS = /send|submit|go|ask|research|search|generate|run|enter/i;

  function detectSendButton(inputEl) {
    if (!inputEl) return null;

    // Strategy 1: aria-label match on buttons near the input
    var container = inputEl.closest("form") || inputEl.parentElement.parentElement || inputEl.parentElement;
    var buttons = container.querySelectorAll("button");

    for (var i = 0; i < buttons.length; i++) {
      var btn = buttons[i];
      var label = btn.getAttribute("aria-label") || "";
      if (BUTTON_HINTS.test(label)) return btn;
    }

    // Strategy 2: submit type
    var submitBtn = container.querySelector('button[type="submit"]');
    if (submitBtn) return submitBtn;

    // Strategy 3: button with SVG (icon button) — pick last one near input
    var svgButtons = container.querySelectorAll("button:has(svg)");
    if (svgButtons.length > 0) return svgButtons[svgButtons.length - 1];

    // Strategy 4: broader search on page
    var allButtons = document.querySelectorAll("button");
    for (var b = 0; b < allButtons.length; b++) {
      var lbl = allButtons[b].getAttribute("aria-label") || "";
      if (BUTTON_HINTS.test(lbl)) return allButtons[b];
    }

    return null;
  }

  // ---------------------------------------------------------------------------
  // Selectors (dynamic, re-detected on each call)
  // ---------------------------------------------------------------------------

  var _cachedInput = null;
  var _cachedButton = null;
  var _cacheTime = 0;
  var CACHE_TTL = 2000;

  var Selectors = {
    promptInput: function () {
      var now = Date.now();
      if (_cachedInput && now - _cacheTime < CACHE_TTL) {
        // Verify cached element is still in DOM
        if (document.contains(_cachedInput)) return _cachedInput;
      }
      _cachedInput = detectInput();
      _cachedButton = null; // invalidate button cache too
      _cacheTime = now;
      return _cachedInput;
    },

    form: function () {
      var input = Selectors.promptInput();
      if (!input) return null;
      return input.closest("form") || null;
    },

    sendButton: function () {
      var now = Date.now();
      if (_cachedButton && now - _cacheTime < CACHE_TTL) {
        if (document.contains(_cachedButton)) return _cachedButton;
      }
      _cachedButton = detectSendButton(Selectors.promptInput());
      return _cachedButton;
    },

    inputContainer: function () {
      var input = Selectors.promptInput();
      if (!input) return null;
      return input.closest("form") ||
        input.closest("div.relative") ||
        input.closest('[class*="input"]') ||
        input.closest('[class*="chat"]') ||
        input.parentElement;
    },
  };

  // ---------------------------------------------------------------------------
  // Prompt Extraction & Scoring
  // ---------------------------------------------------------------------------

  function extractPromptText(inputEl) {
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
      if (self.SuggestionPanel && container) {
        self.SuggestionPanel.onSubmit(scoreResult, container, Selectors.promptInput());
      }

      chrome.runtime && chrome.runtime.id && chrome.runtime.sendMessage({
        type: "PROMPT_SCORED",
        payload: {
          tool: _toolName,
          score: scoreResult.overall,
          dimensions: Object.fromEntries(
            Object.entries(scoreResult.dimensions).map(function (entry) {
              return [entry[0], entry[1].score];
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

  // ---------------------------------------------------------------------------
  // Event Listeners
  // ---------------------------------------------------------------------------

  var lastCapturedText = "";
  var _suggestTimerU = null;
  var _lastUrlU = location.href;
  var _urlPollIntervalU = null;
  var _nextPromptControllerU = null;

  function onSubmit() {
    try {
      if (_nextPromptControllerU) _nextPromptControllerU.reset();
      var input = Selectors.promptInput();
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
          if (_nextPromptControllerU) _nextPromptControllerU.reset();
          setTimeout(onSubmit, 0);
        });
        form.dataset.measurablyBound = "true";
        if (DEBUG) console.log(TAG, "Attached form submit listener.");
      }

      var input = Selectors.promptInput();
      if (input && self.MeasurablyNextPrompt) {
        if (!_nextPromptControllerU) {
          _nextPromptControllerU = self.MeasurablyNextPrompt.createController({
            getPromptText: extractPromptText,
          });
        }
        _nextPromptControllerU.attach(input, Selectors.inputContainer());
      }
      if (input && !input.dataset.measurablyBound) {
        input.addEventListener("keydown", function (e) {
          if (e.key === "Enter" && !e.shiftKey) {
            if (_nextPromptControllerU) _nextPromptControllerU.reset();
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
          clearTimeout(_suggestTimerU);
          var text = extractPromptText(input);
          // Hide pill when input is empty or too short
          if (!text || text.length < 10) {
            if (self.SuggestionPanel) self.SuggestionPanel.hide(true);
            return;
          }
          // Show typing pill immediately (before debounce)
          var container = Selectors.inputContainer();
          if (self.SuggestionPanel && container) {
            self.SuggestionPanel.showTyping(container, input);
          }
          _suggestTimerU = setTimeout(function () {
            var text = extractPromptText(input);
            if (text && text.length >= 10 && self.PromptScorer && self.SuggestionPanel) {
              var liveScore = self.PromptScorer.scorePrompt(text);
              var container = Selectors.inputContainer();
              if (container) {
                self.SuggestionPanel.init(container, input);
                self.SuggestionPanel.setContainerFinder(Selectors.inputContainer);
                self.SuggestionPanel.update(liveScore, text);
              }
            }
          }, 1500);
        };
        input.addEventListener("input", onInputChange);
        input.addEventListener("keyup", onInputChange);
        input.dataset.measurablySuggestBound = "true";
      }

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

      var sendBtn = Selectors.sendButton();
      if (sendBtn && !sendBtn.dataset.measurablyBound) {
        sendBtn.addEventListener("click", function () {
          if (_nextPromptControllerU) _nextPromptControllerU.reset();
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
  // MutationObserver
  // ---------------------------------------------------------------------------

  var _observer = null;
  var _observerTimer = null;

  function startObserver() {
    _observer = new MutationObserver(function () {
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

  // ---------------------------------------------------------------------------
  // Init
  // ---------------------------------------------------------------------------

  function init() {
    if (DEBUG) console.log(TAG, "Initializing for tool:", _toolName);
    attachListeners();
    startObserver();

    // URL change detection for SPA navigation resets
    _urlPollIntervalU = setInterval(function () {
      if (location.href !== _lastUrlU) {
        _lastUrlU = location.href;
        lastCapturedText = "";
        clearTimeout(_suggestTimerU);
        _turnCount = 0;
        if (self.SuggestionPanel) self.SuggestionPanel.reset();
        if (_nextPromptControllerU) _nextPromptControllerU.reset();
      }
    }, 1000);
    window.addEventListener("popstate", function () {
      if (location.href !== _lastUrlU) {
        _lastUrlU = location.href;
        lastCapturedText = "";
        clearTimeout(_suggestTimerU);
        _turnCount = 0;
        if (self.SuggestionPanel) self.SuggestionPanel.reset();
        if (_nextPromptControllerU) _nextPromptControllerU.reset();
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
    clearTimeout(_observerTimer); _observerTimer = null;
    clearTimeout(_suggestTimerU);
    clearInterval(_urlPollIntervalU);
    if (_observer) { _observer.disconnect(); _observer = null; }
    if (self.SuggestionPanel) {
      try { self.SuggestionPanel.hide(true); } catch (e) { /* ignore */ }
    }
    if (_nextPromptControllerU) {
      try { _nextPromptControllerU.cleanup(); } catch (e) { /* ignore */ }
      _nextPromptControllerU = null;
    }
  });
})();
