/**
 * Measurably Suggestion Panel UI (Vanilla JS)
 *
 * Renders a floating panel above the prompt input that shows a live AES
 * score ring and up to 3 actionable suggestion chips with inline SVG icons.
 * Clicking a chip's action button appends template text to the input.
 *
 * Positioning: anchored above the input container, right-aligned, with
 * smart viewport collision detection to stay fully on-screen.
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
        position: fixed;\
        z-index: 10000;\
        width: 260px;\
        display: flex;\
        flex-direction: column;\
        gap: 0;\
        padding: 0;\
        border-radius: 12px;\
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;\
        font-size: 13px;\
        line-height: 1.4;\
        color: #e2e8f0;\
        background: #1a1a2e;\
        border: 1px solid rgba(13, 148, 136, 0.25);\
        box-shadow: 0 12px 40px rgba(0,0,0,0.5), 0 0 1px rgba(13,148,136,0.2);\
        opacity: 0;\
        transform: translateY(6px);\
        transition: opacity 0.25s ease-out, transform 0.25s ease-out;\
        pointer-events: none;\
        will-change: transform, opacity;\
        overflow: hidden;\
      }\
      .measurably-suggest-panel.measurably-suggest-visible {\
        opacity: 1;\
        transform: translateY(0);\
        pointer-events: auto;\
      }\
      .measurably-suggest-panel.measurably-suggest-collapsed {\
        width: auto;\
        padding: 0;\
        gap: 0;\
        border-radius: 50%;\
        background: #1a1a2e;\
        overflow: visible;\
      }\
      .measurably-suggest-panel.measurably-suggest-collapsed .measurably-suggest-ring {\
        padding: 4px;\
      }\
      .measurably-suggest-header {\
        display: flex;\
        align-items: center;\
        gap: 10px;\
        padding: 10px 12px 8px;\
        border-bottom: 1px solid rgba(255,255,255,0.06);\
      }\
      .measurably-suggest-ring {\
        flex-shrink: 0;\
        cursor: pointer;\
      }\
      .measurably-suggest-ring svg {\
        display: block;\
      }\
      .measurably-suggest-header-text {\
        flex: 1;\
        min-width: 0;\
      }\
      .measurably-suggest-ring-label {\
        font-size: 10px;\
        text-transform: uppercase;\
        letter-spacing: 0.1em;\
        color: #64748b;\
        font-weight: 700;\
      }\
      .measurably-suggest-ring-sublabel {\
        font-size: 10px;\
        color: #475569;\
        margin-top: 1px;\
      }\
      .measurably-suggest-toggle {\
        margin-left: auto;\
        background: none;\
        border: none;\
        color: #475569;\
        cursor: pointer;\
        font-size: 16px;\
        padding: 4px;\
        border-radius: 6px;\
        line-height: 1;\
        transition: color 0.15s ease, background 0.15s ease;\
        font-family: inherit;\
        display: flex;\
        align-items: center;\
        justify-content: center;\
        width: 24px;\
        height: 24px;\
      }\
      .measurably-suggest-toggle:hover {\
        color: #94a3b8;\
        background: rgba(255,255,255,0.06);\
      }\
      .measurably-suggest-chips {\
        display: flex;\
        flex-direction: column;\
        gap: 1px;\
        padding: 4px;\
      }\
      .measurably-suggest-chip {\
        display: flex;\
        align-items: center;\
        gap: 8px;\
        padding: 8px 10px;\
        border-radius: 8px;\
        background: transparent;\
        transition: background 0.15s ease;\
        cursor: default;\
      }\
      .measurably-suggest-chip:hover {\
        background: rgba(255,255,255,0.04);\
      }\
      .measurably-suggest-chip-icon {\
        flex-shrink: 0;\
        width: 28px;\
        height: 28px;\
        border-radius: 7px;\
        display: flex;\
        align-items: center;\
        justify-content: center;\
        background: rgba(13, 148, 136, 0.1);\
        color: #5eead4;\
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
        display: flex;\
        align-items: center;\
        gap: 6px;\
      }\
      .measurably-suggest-chip-score {\
        font-size: 10px;\
        font-weight: 700;\
        font-variant-numeric: tabular-nums;\
        padding: 1px 5px;\
        border-radius: 4px;\
        background: rgba(255,255,255,0.06);\
        color: #64748b;\
      }\
      .measurably-suggest-chip-apply {\
        flex-shrink: 0;\
        background: none;\
        color: #0d9488;\
        border: 1px solid rgba(13, 148, 136, 0.25);\
        border-radius: 6px;\
        padding: 4px 10px;\
        font-size: 11px;\
        font-weight: 600;\
        cursor: pointer;\
        font-family: inherit;\
        transition: all 0.15s ease;\
        letter-spacing: 0.02em;\
      }\
      .measurably-suggest-chip-apply:hover {\
        background: rgba(13, 148, 136, 0.12);\
        border-color: rgba(13, 148, 136, 0.4);\
        color: #5eead4;\
      }\
      .measurably-suggest-chip-apply.measurably-suggest-applied {\
        background: rgba(34, 197, 94, 0.12);\
        border-color: rgba(34, 197, 94, 0.3);\
        color: #86efac;\
      }\
      .measurably-suggest-chip-detail {\
        font-size: 10px;\
        color: #475569;\
        margin-top: 2px;\
        line-height: 1.3;\
        display: block;\
        overflow: hidden;\
        text-overflow: ellipsis;\
        white-space: nowrap;\
      }\
      .measurably-suggest-branding {\
        display: flex;\
        align-items: center;\
        justify-content: center;\
        padding: 5px 12px 7px;\
        border-top: 1px solid rgba(255,255,255,0.04);\
      }\
      .measurably-suggest-branding-text {\
        font-size: 9px;\
        font-weight: 600;\
        letter-spacing: 0.12em;\
        text-transform: uppercase;\
        color: #334155;\
      }\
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
    var s = size || 36;
    var strokeWidth = 3;
    var radius = (s - strokeWidth) / 2;
    var circumference = 2 * Math.PI * radius;
    var progress = Math.max(0, Math.min(100, score)) / 100;
    var dashOffset = circumference * (1 - progress);
    var color = getScoreColor(score);

    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 ' + s + ' ' + s + '">' +
      '<circle cx="' + (s / 2) + '" cy="' + (s / 2) + '" r="' + radius + '" ' +
        'fill="none" stroke="rgba(255,255,255,0.06)" stroke-width="' + strokeWidth + '"/>' +
      '<circle cx="' + (s / 2) + '" cy="' + (s / 2) + '" r="' + radius + '" ' +
        'fill="none" stroke="' + color + '" stroke-width="' + strokeWidth + '" ' +
        'stroke-dasharray="' + circumference + '" stroke-dashoffset="' + dashOffset + '" ' +
        'stroke-linecap="round" transform="rotate(-90 ' + (s / 2) + ' ' + (s / 2) + ')"/>' +
      '<text x="50%" y="50%" text-anchor="middle" dominant-baseline="central" ' +
        'fill="' + color + '" font-size="' + (s * 0.32) + '" font-weight="800" ' +
        'font-family="-apple-system, BlinkMacSystemFont, sans-serif" ' +
        'style="font-variant-numeric: tabular-nums">' + score + '</text>' +
    '</svg>';
  }

  // ---------------------------------------------------------------------------
  // Text insertion helpers
  // ---------------------------------------------------------------------------

  function appendToInput(inputEl, text) {
    if (!inputEl || !text) return;

    try {
      if (inputEl.getAttribute("contenteditable") === "true") {
        inputEl.focus();
        var sel = window.getSelection();
        var range = document.createRange();
        range.selectNodeContents(inputEl);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand("insertText", false, text);
      } else if (inputEl.tagName === "TEXTAREA" || inputEl.tagName === "INPUT") {
        inputEl.focus();
        var curVal = inputEl.value;
        inputEl.value = curVal + text;
        inputEl.dispatchEvent(new Event("input", { bubbles: true }));
        inputEl.dispatchEvent(new Event("change", { bubbles: true }));
        inputEl.selectionStart = inputEl.selectionEnd = inputEl.value.length;
      }
    } catch (err) {
      console.error(TAG, "Error appending text to input:", err);
    }
  }

  // ---------------------------------------------------------------------------
  // Positioning — place panel above input, right-aligned, fully on-screen
  // ---------------------------------------------------------------------------

  function positionPanel(containerEl) {
    if (!_panelEl || !containerEl) return;

    var containerRect = containerEl.getBoundingClientRect();
    var panelWidth = 260;
    var gap = 8;

    // Default: above the input, right-aligned with container
    var top = containerRect.top - gap;
    var left = containerRect.right - panelWidth;

    // Clamp left edge so panel doesn't go off-screen left
    if (left < 8) left = 8;

    // Clamp right edge
    if (left + panelWidth > window.innerWidth - 8) {
      left = window.innerWidth - panelWidth - 8;
    }

    // If not enough room above, place below
    if (top < 60) {
      top = containerRect.bottom + gap;
    }

    _panelEl.style.top = top + "px";
    _panelEl.style.left = left + "px";

    // Let panel height determine anchor: bottom of panel at `top` position
    // Measure panel to anchor from bottom
    requestAnimationFrame(function () {
      if (!_panelEl) return;
      var panelRect = _panelEl.getBoundingClientRect();
      // If panel was placed above, adjust so bottom of panel is at the gap
      if (panelRect.bottom > containerRect.top && top < containerRect.top) {
        _panelEl.style.top = (containerRect.top - panelRect.height - gap) + "px";
      }
    });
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
        '<div class="measurably-suggest-ring" title="AES ' + score + ' — click to expand">' +
          renderRing(score, 36) +
        '</div>';

      var ring = _panelEl.querySelector(".measurably-suggest-ring");
      if (ring) {
        ring.setAttribute("aria-label", "Expand suggestion panel");
        ring.addEventListener("click", function (e) {
          e.stopPropagation();
          _collapsed = false;
          _panelEl.classList.remove("measurably-suggest-collapsed");
          renderPanel(scoreResult, suggestions);
          positionPanel(_containerEl);
        });
      }
      return;
    }

    // Collapse chevron SVG
    var collapseIcon = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    // Build panel HTML
    var html = '<div class="measurably-suggest-header">' +
      '<div class="measurably-suggest-ring">' + renderRing(score, 36) + '</div>' +
      '<div class="measurably-suggest-header-text">' +
        '<div class="measurably-suggest-ring-label">Live AES</div>' +
        (suggestions.length > 0 ? '<div class="measurably-suggest-ring-sublabel">' + suggestions.length + ' suggestion' + (suggestions.length > 1 ? 's' : '') + '</div>' : '<div class="measurably-suggest-ring-sublabel">Looking good</div>') +
      '</div>' +
      '<button class="measurably-suggest-toggle" title="Minimize" aria-label="Minimize suggestion panel">' + collapseIcon + '</button>' +
    '</div>';

    if (suggestions && suggestions.length > 0) {
      html += '<div class="measurably-suggest-chips">';
      for (var i = 0; i < suggestions.length; i++) {
        var s = suggestions[i];
        var hasTemplate = s.template !== null;
        var btnLabel = hasTemplate ? "Fix" : "View";
        var ariaLabel = hasTemplate ? "Apply: " + escapeHtml(s.label) : "Review: " + escapeHtml(s.label);
        html += '<div class="measurably-suggest-chip" data-idx="' + i + '">' +
          '<div class="measurably-suggest-chip-icon">' + s.icon + '</div>' +
          '<div class="measurably-suggest-chip-body">' +
            '<div class="measurably-suggest-chip-label">' + escapeHtml(s.label) + ' <span class="measurably-suggest-chip-score">' + s.currentScore + '</span></div>' +
            (s.detail ? '<div class="measurably-suggest-chip-detail">' + escapeHtml(s.detail) + '</div>' : '') +
          '</div>' +
          '<button class="measurably-suggest-chip-apply" data-idx="' + i + '" aria-label="' + ariaLabel + '">' + btnLabel + '</button>' +
        '</div>';
      }
      html += '</div>';
    }

    // Branding footer
    html += '<div class="measurably-suggest-branding"><span class="measurably-suggest-branding-text">Measurably</span></div>';

    _panelEl.innerHTML = html;

    // Bind collapse toggle
    var toggleBtn = _panelEl.querySelector(".measurably-suggest-toggle");
    if (toggleBtn) {
      toggleBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        _collapsed = true;
        _panelEl.classList.add("measurably-suggest-collapsed");
        renderPanel(scoreResult, suggestions);
        positionPanel(_containerEl);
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

          if (suggestion.template) {
            appendToInput(_inputEl, suggestion.template);
          }

          // Visual feedback
          var chip = btn.closest(".measurably-suggest-chip");
          btn.classList.add("measurably-suggest-applied");
          // Checkmark SVG
          btn.innerHTML = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M3 8.5l3.5 3.5 6.5-7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
          if (chip) {
            chip.classList.add("measurably-suggest-chip-pulsing");
          }
          setTimeout(function () {
            btn.classList.remove("measurably-suggest-applied");
            btn.textContent = suggestion.template ? "Fix" : "View";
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

          // Re-score after a short delay
          setTimeout(function () {
            if (!_inputEl || !self.PromptScorer || !self.SuggestionEngine) return;
            var text = extractText(_inputEl);
            if (text && text.length >= 10) {
              var newScore = self.PromptScorer.scorePrompt(text);
              var newSuggestions = self.SuggestionEngine.getSuggestions(newScore);
              _lastScore = newScore;
              renderPanel(newScore, newSuggestions);
              positionPanel(_containerEl);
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
  // Scroll / resize handler to keep panel positioned
  // ---------------------------------------------------------------------------

  var _rafId = null;
  function onScrollOrResize() {
    if (_rafId) return;
    _rafId = requestAnimationFrame(function () {
      _rafId = null;
      if (_visible && _containerEl) {
        positionPanel(_containerEl);
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  function init(container, inputEl) {
    if (!container || !inputEl) return;

    ensureStyles();

    if (_panelEl && _containerEl === container) {
      _inputEl = inputEl;
      return;
    }

    // Clean up old panel
    if (_panelEl && _panelEl.parentNode) {
      _panelEl.parentNode.removeChild(_panelEl);
    }

    _containerEl = container;
    _inputEl = inputEl;

    _panelEl = createPanel();
    // Append to body for fixed positioning
    document.body.appendChild(_panelEl);

    // Listen for scroll/resize to keep position updated
    window.addEventListener("scroll", onScrollOrResize, { passive: true, capture: true });
    window.addEventListener("resize", onScrollOrResize, { passive: true });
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

    renderPanel(scoreResult, suggestions);
    positionPanel(_containerEl);

    // Show panel
    if (!_visible) {
      _visible = true;
      requestAnimationFrame(function () {
        if (_panelEl) {
          _panelEl.classList.add("measurably-suggest-visible");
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
    window.removeEventListener("scroll", onScrollOrResize, { capture: true });
    window.removeEventListener("resize", onScrollOrResize);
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
