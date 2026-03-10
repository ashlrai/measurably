/**
 * Measurably Suggestion Panel UI (Vanilla JS)
 *
 * Renders a floating "Grammarly-style" panel next to the prompt input that
 * shows a live AES score ring and up to 3 actionable suggestion chips.
 * Clicking "Apply" appends template text to the user's prompt input.
 *
 * Exported via self.SuggestionPanel (same pattern as self.PromptScorer).
 */

(function () {
  "use strict";

  var TAG = "[Measurably][SuggestUI]";

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------

  var _panelEl = null;
  var _containerEl = null;
  var _inputEl = null;
  var _collapsed = false;
  var _acceptCallbacks = [];
  var _lastScore = null;
  var _visible = false;

  // ---------------------------------------------------------------------------
  // Styles — injected once, scoped with .measurably-suggest-* prefix
  // ---------------------------------------------------------------------------

  function ensureStyles() {
    if (document.getElementById("measurably-suggest-styles")) return;
    var style = document.createElement("style");
    style.id = "measurably-suggest-styles";
    style.textContent = '\
      .measurably-suggest-panel {\
        position: absolute;\
        top: 0;\
        right: -260px;\
        z-index: 10000;\
        width: 240px;\
        display: flex;\
        flex-direction: column;\
        gap: 8px;\
        padding: 12px;\
        border-radius: 14px;\
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;\
        font-size: 13px;\
        line-height: 1.4;\
        color: #e2e8f0;\
        background: rgba(30, 30, 46, 0.97);\
        border: 1px solid rgba(13, 148, 136, 0.4);\
        box-shadow: 0 8px 24px rgba(0,0,0,0.4), 0 0 0 1px rgba(13,148,136,0.1);\
        backdrop-filter: blur(12px);\
        opacity: 0;\
        transform: translateX(12px);\
        transition: opacity 0.3s ease-out, transform 0.3s ease-out;\
        pointer-events: none;\
        will-change: transform, opacity;\
      }\
      .measurably-suggest-panel.measurably-suggest-visible {\
        opacity: 1;\
        transform: translateX(0);\
        pointer-events: auto;\
      }\
      .measurably-suggest-panel.measurably-suggest-collapsed {\
        width: auto;\
        padding: 4px;\
        gap: 0;\
        right: -52px;\
      }\
      .measurably-suggest-panel.measurably-suggest-above {\
        right: 0;\
        top: auto;\
        bottom: calc(100% + 8px);\
      }\
      .measurably-suggest-header {\
        display: flex;\
        align-items: center;\
        gap: 8px;\
      }\
      .measurably-suggest-ring {\
        flex-shrink: 0;\
        cursor: pointer;\
      }\
      .measurably-suggest-ring svg {\
        display: block;\
      }\
      .measurably-suggest-ring-label {\
        font-size: 10px;\
        text-transform: uppercase;\
        letter-spacing: 0.06em;\
        color: #94a3b8;\
        font-weight: 600;\
      }\
      .measurably-suggest-toggle {\
        margin-left: auto;\
        background: none;\
        border: none;\
        color: #64748b;\
        cursor: pointer;\
        font-size: 14px;\
        padding: 2px 4px;\
        border-radius: 4px;\
        line-height: 1;\
        transition: color 0.15s ease, background 0.15s ease;\
        font-family: inherit;\
      }\
      .measurably-suggest-toggle:hover {\
        color: #e2e8f0;\
        background: rgba(255,255,255,0.1);\
      }\
      .measurably-suggest-chips {\
        display: flex;\
        flex-direction: column;\
        gap: 6px;\
      }\
      .measurably-suggest-chip {\
        display: flex;\
        align-items: center;\
        gap: 6px;\
        padding: 6px 8px;\
        border-radius: 8px;\
        background: rgba(255,255,255,0.05);\
        border: 1px solid rgba(255,255,255,0.08);\
        transition: background 0.15s ease, border-color 0.15s ease;\
      }\
      .measurably-suggest-chip:hover {\
        background: rgba(255,255,255,0.08);\
        border-color: rgba(13, 148, 136, 0.3);\
      }\
      .measurably-suggest-chip-emoji {\
        font-size: 14px;\
        flex-shrink: 0;\
      }\
      .measurably-suggest-chip-body {\
        flex: 1;\
        min-width: 0;\
      }\
      .measurably-suggest-chip-label {\
        font-size: 12px;\
        font-weight: 600;\
        color: #e2e8f0;\
        white-space: nowrap;\
        overflow: hidden;\
        text-overflow: ellipsis;\
      }\
      .measurably-suggest-chip-score {\
        font-size: 10px;\
        color: #94a3b8;\
      }\
      .measurably-suggest-chip-apply {\
        flex-shrink: 0;\
        background: rgba(13, 148, 136, 0.2);\
        color: #5eead4;\
        border: 1px solid rgba(13, 148, 136, 0.3);\
        border-radius: 6px;\
        padding: 3px 8px;\
        font-size: 11px;\
        font-weight: 600;\
        cursor: pointer;\
        font-family: inherit;\
        transition: background 0.15s ease, color 0.15s ease;\
      }\
      .measurably-suggest-chip-apply:hover {\
        background: rgba(13, 148, 136, 0.35);\
        color: #fff;\
      }\
      .measurably-suggest-chip-apply.measurably-suggest-applied {\
        background: rgba(34, 197, 94, 0.3);\
        border-color: rgba(34, 197, 94, 0.5);\
        color: #86efac;\
      }\
      .measurably-suggest-chip-detail {\
        font-size: 10px;\
        color: #78859b;\
        margin-top: 2px;\
        line-height: 1.3;\
        display: block;\
      }\
      .measurably-suggest-apply:focus-visible,\
      .measurably-suggest-chip-apply:focus-visible,\
      .measurably-suggest-toggle:focus-visible {\
        outline: 2px solid #5eead4;\
        outline-offset: 2px;\
      }\
      @keyframes measurably-pulse-green {\
        0% { box-shadow: 0 0 0 0 rgba(34, 197, 94, 0.4); }\
        70% { box-shadow: 0 0 0 6px rgba(34, 197, 94, 0); }\
        100% { box-shadow: 0 0 0 0 rgba(34, 197, 94, 0); }\
      }\
      .measurably-suggest-chip.measurably-suggest-chip-pulsing {\
        animation: measurably-pulse-green 0.6s ease-out;\
      }\
    ';
    document.head.appendChild(style);
  }

  // ---------------------------------------------------------------------------
  // Score Ring SVG
  // ---------------------------------------------------------------------------

  function getScoreColor(score) {
    if (score >= 75) return "#34d399";
    if (score >= 50) return "#fbbf24";
    return "#f87171";
  }

  function renderRing(score, size) {
    var s = size || 40;
    var strokeWidth = 3;
    var radius = (s - strokeWidth) / 2;
    var circumference = 2 * Math.PI * radius;
    var progress = Math.max(0, Math.min(100, score)) / 100;
    var dashOffset = circumference * (1 - progress);
    var color = getScoreColor(score);

    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 ' + s + ' ' + s + '">' +
      '<circle cx="' + (s / 2) + '" cy="' + (s / 2) + '" r="' + radius + '" ' +
        'fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="' + strokeWidth + '"/>' +
      '<circle cx="' + (s / 2) + '" cy="' + (s / 2) + '" r="' + radius + '" ' +
        'fill="none" stroke="' + color + '" stroke-width="' + strokeWidth + '" ' +
        'stroke-dasharray="' + circumference + '" stroke-dashoffset="' + dashOffset + '" ' +
        'stroke-linecap="round" transform="rotate(-90 ' + (s / 2) + ' ' + (s / 2) + ')"/>' +
      '<text x="50%" y="50%" text-anchor="middle" dominant-baseline="central" ' +
        'fill="' + color + '" font-size="' + (s * 0.3) + '" font-weight="800" ' +
        'font-family="-apple-system, BlinkMacSystemFont, sans-serif">' + score + '</text>' +
    '</svg>';
  }

  // ---------------------------------------------------------------------------
  // Text insertion helpers
  // ---------------------------------------------------------------------------

  function appendToInput(inputEl, text) {
    if (!inputEl || !text) return;

    try {
      if (inputEl.getAttribute("contenteditable") === "true") {
        // For contenteditable: focus, move cursor to end, insert text
        inputEl.focus();

        // Move selection to end
        var sel = window.getSelection();
        var range = document.createRange();
        range.selectNodeContents(inputEl);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);

        // Use insertText command for proper undo support + event dispatch
        document.execCommand("insertText", false, text);
      } else if (inputEl.tagName === "TEXTAREA" || inputEl.tagName === "INPUT") {
        // For textarea/input: append to value
        inputEl.focus();
        var curVal = inputEl.value;
        inputEl.value = curVal + text;

        // Dispatch input event so frameworks pick up the change
        inputEl.dispatchEvent(new Event("input", { bubbles: true }));
        inputEl.dispatchEvent(new Event("change", { bubbles: true }));

        // Move cursor to end
        inputEl.selectionStart = inputEl.selectionEnd = inputEl.value.length;
      }
    } catch (err) {
      console.error(TAG, "Error appending text to input:", err);
    }
  }

  // ---------------------------------------------------------------------------
  // Panel rendering
  // ---------------------------------------------------------------------------

  function createPanel() {
    var panel = document.createElement("div");
    panel.className = "measurably-suggest-panel";
    panel.setAttribute("role", "complementary");
    panel.setAttribute("aria-label", "Prompt improvement suggestions");
    return panel;
  }

  function renderPanel(scoreResult, suggestions) {
    if (!_panelEl) return;

    var score = scoreResult.overall || 0;

    if (_collapsed) {
      _panelEl.innerHTML =
        '<div class="measurably-suggest-ring" title="AES: ' + score + ' — Click to expand">' +
          renderRing(score, 40) +
        '</div>';

      // Expand on click
      var ring = _panelEl.querySelector(".measurably-suggest-ring");
      if (ring) {
        ring.setAttribute("aria-label", "Expand suggestion panel");
        ring.addEventListener("click", function (e) {
          e.stopPropagation();
          _collapsed = false;
          _panelEl.classList.remove("measurably-suggest-collapsed");
          renderPanel(scoreResult, suggestions);
        });
      }
      return;
    }

    // Build full panel HTML
    var html = '<div class="measurably-suggest-header">' +
      '<div class="measurably-suggest-ring">' + renderRing(score, 40) + '</div>' +
      '<div>' +
        '<div class="measurably-suggest-ring-label">Live AES</div>' +
      '</div>' +
      '<button class="measurably-suggest-toggle" title="Collapse" aria-label="Collapse suggestion panel">\u2039</button>' +
    '</div>';

    if (suggestions && suggestions.length > 0) {
      html += '<div class="measurably-suggest-chips">';
      for (var i = 0; i < suggestions.length; i++) {
        var s = suggestions[i];
        var hasTemplate = s.template !== null;
        var btnLabel = hasTemplate ? 'Apply' : 'Review';
        var ariaLabel = hasTemplate ? 'Apply suggestion: ' + escapeHtml(s.label) : 'Review suggestion: ' + escapeHtml(s.label);
        html += '<div class="measurably-suggest-chip" data-idx="' + i + '">' +
          '<span class="measurably-suggest-chip-emoji">' + s.emoji + '</span>' +
          '<div class="measurably-suggest-chip-body">' +
            '<div class="measurably-suggest-chip-label">' + escapeHtml(s.label) + ' <span class="measurably-suggest-chip-score">(' + s.currentScore + ')</span></div>' +
            (s.detail ? '<div class="measurably-suggest-chip-detail">' + escapeHtml(s.detail) + '</div>' : '') +
          '</div>' +
          '<button class="measurably-suggest-chip-apply" data-idx="' + i + '" aria-label="' + ariaLabel + '">' + btnLabel + '</button>' +
        '</div>';
      }
      html += '</div>';
    }

    _panelEl.innerHTML = html;

    // Bind collapse toggle
    var toggleBtn = _panelEl.querySelector(".measurably-suggest-toggle");
    if (toggleBtn) {
      toggleBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        _collapsed = true;
        _panelEl.classList.add("measurably-suggest-collapsed");
        renderPanel(scoreResult, suggestions);
      });
    }

    // Bind apply buttons
    var applyBtns = _panelEl.querySelectorAll(".measurably-suggest-chip-apply");
    for (var j = 0; j < applyBtns.length; j++) {
      (function (btn) {
        btn.addEventListener("click", function (e) {
          e.stopPropagation();
          var idx = parseInt(btn.getAttribute("data-idx"), 10);
          var suggestion = suggestions[idx];
          if (!suggestion) return;

          // If template is null (e.g. token efficiency), don't append text
          if (suggestion.template) {
            appendToInput(_inputEl, suggestion.template);
          }

          // Visual feedback: checkmark + green pulse on chip
          var chip = btn.closest(".measurably-suggest-chip");
          btn.classList.add("measurably-suggest-applied");
          btn.textContent = "\u2713";
          if (chip) {
            chip.classList.add("measurably-suggest-chip-pulsing");
          }
          setTimeout(function () {
            btn.classList.remove("measurably-suggest-applied");
            btn.textContent = suggestion.template ? "Apply" : "Review";
            if (chip) {
              chip.classList.remove("measurably-suggest-chip-pulsing");
            }
          }, 1500);

          // Fire accept callbacks
          for (var c = 0; c < _acceptCallbacks.length; c++) {
            try {
              _acceptCallbacks[c](suggestion, _inputEl);
            } catch (err) {
              console.error(TAG, "Accept callback error:", err);
            }
          }

          // Re-score after a short delay to let the input update
          setTimeout(function () {
            if (!_inputEl || !self.PromptScorer || !self.SuggestionEngine) return;
            var text = extractText(_inputEl);
            if (text && text.length >= 10) {
              var newScore = self.PromptScorer.scorePrompt(text);
              var newSuggestions = self.SuggestionEngine.getSuggestions(newScore);
              _lastScore = newScore;
              renderPanel(newScore, newSuggestions);
            }
          }, 200);
        });
      })(applyBtns[j]);
    }
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function escapeHtml(str) {
    if (!str) return "";
    return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
              .replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  function extractText(inputEl) {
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
      return "";
    }
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  function init(container, inputEl) {
    if (!container || !inputEl) return;

    ensureStyles();

    // If already initialized on this container, just update refs
    if (_panelEl && _containerEl === container) {
      _inputEl = inputEl;
      return;
    }

    // Clean up old panel if container changed
    if (_panelEl && _panelEl.parentNode) {
      _panelEl.parentNode.removeChild(_panelEl);
    }

    _containerEl = container;
    _inputEl = inputEl;

    // Ensure container is positioned
    var pos = getComputedStyle(container).position;
    if (pos === "static") {
      container.style.position = "relative";
    }

    _panelEl = createPanel();
    container.appendChild(_panelEl);
  }

  function update(scoreResult, currentText) {
    if (!_panelEl) return;

    _lastScore = scoreResult;

    // Only show if text is 10+ characters
    if (!currentText || currentText.length < 10) {
      hide();
      return;
    }

    var suggestions = [];
    if (self.SuggestionEngine) {
      suggestions = self.SuggestionEngine.getSuggestions(scoreResult);
    }

    // If no suggestions (all dimensions >= 70), still show the score ring
    renderPanel(scoreResult, suggestions);

    // Show panel
    if (!_visible) {
      _visible = true;
      requestAnimationFrame(function () {
        if (_panelEl) {
          _panelEl.classList.add("measurably-suggest-visible");

          // Viewport collision: flip above if extending beyond right edge
          requestAnimationFrame(function () {
            if (_panelEl) {
              var rect = _panelEl.getBoundingClientRect();
              if (rect.right > window.innerWidth - 8) {
                _panelEl.classList.add('measurably-suggest-above');
              } else {
                _panelEl.classList.remove('measurably-suggest-above');
              }
            }
          });
        }
      });
    }
  }

  function hide() {
    if (_panelEl) {
      _panelEl.classList.remove("measurably-suggest-visible");
    }
    _visible = false;
  }

  function destroy() {
    if (_panelEl && _panelEl.parentNode) {
      _panelEl.parentNode.removeChild(_panelEl);
    }
    _panelEl = null;
    _containerEl = null;
    _inputEl = null;
    _collapsed = false;
    _visible = false;
    _lastScore = null;
  }

  function onAccept(callback) {
    if (typeof callback === "function") {
      _acceptCallbacks.push(callback);
    }
  }

  // ---------------------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------------------

  var SuggestionPanel = {
    init: init,
    update: update,
    hide: hide,
    destroy: destroy,
    onAccept: onAccept,
  };

  if (typeof globalThis !== "undefined") {
    globalThis.SuggestionPanel = SuggestionPanel;
  }
  if (typeof self !== "undefined") {
    self.SuggestionPanel = SuggestionPanel;
  }
})();
