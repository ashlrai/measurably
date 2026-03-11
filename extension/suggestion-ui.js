/**
 * Measurably Suggestion Panel UI (Vanilla JS)
 *
 * Renders a compact floating panel near the prompt input showing:
 * - Live AES score ring
 * - One-click "Improve Prompt" button that optimizes the prompt
 * - Undo to revert to original
 * - Link to measurably.dev dashboard
 *
 * Exported via self.SuggestionPanel.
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
  var _originalText = null; // For undo
  var _improved = false;
  var _loading = false;
  var _authenticated = false;
  var _aiDisclosureShown = false;
  var _lastAiScore = null; // AI LLM score result
  var _scoreBeforeRewrite = null; // Heuristic score before AI rewrite
  var _pendingDisclosureCb = null; // Callback after disclosure accepted
  var _disclosureActive = false; // Whether disclosure panel is currently showing
  var _userDragged = false; // Whether user has manually repositioned the panel
  var _isDragging = false;
  var _dragOffsetX = 0;
  var _dragOffsetY = 0;

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function escapeHtml(str) {
    var d = document.createElement("div");
    d.textContent = str;
    return d.innerHTML;
  }

  // ---------------------------------------------------------------------------
  // Drag handling
  // ---------------------------------------------------------------------------

  function onDragStart(e) {
    if (e.target.closest("button")) return; // Don't drag when clicking buttons
    e.preventDefault();
    _isDragging = true;
    var rect = _panelEl.getBoundingClientRect();
    _dragOffsetX = e.clientX - rect.left;
    _dragOffsetY = e.clientY - rect.top;
    var header = _panelEl.querySelector(".measurably-suggest-header");
    if (header) header.classList.add("measurably-dragging");
    document.addEventListener("mousemove", onDragMove);
    document.addEventListener("mouseup", onDragEnd);
  }

  function onDragMove(e) {
    if (!_isDragging || !_panelEl) return;
    var left = e.clientX - _dragOffsetX;
    var top = e.clientY - _dragOffsetY;
    // Clamp to viewport
    left = Math.max(0, Math.min(left, window.innerWidth - 60));
    top = Math.max(0, Math.min(top, window.innerHeight - 60));
    _panelEl.style.left = left + "px";
    _panelEl.style.top = top + "px";
  }

  function onDragEnd() {
    if (!_isDragging) return;
    _isDragging = false;
    _userDragged = true;
    var header = _panelEl.querySelector(".measurably-suggest-header");
    if (header) header.classList.remove("measurably-dragging");
    document.removeEventListener("mousemove", onDragMove);
    document.removeEventListener("mouseup", onDragEnd);
  }

  // ---------------------------------------------------------------------------
  // Styles
  // ---------------------------------------------------------------------------

  function ensureStyles() {
    if (document.getElementById("measurably-suggest-styles")) return;
    var style = document.createElement("style");
    style.id = "measurably-suggest-styles";
    style.textContent = '\
      .measurably-suggest-panel {\
        position: fixed;\
        z-index: 10000;\
        width: 220px;\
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
        border: 1px solid rgba(13, 148, 136, 0.2);\
        box-shadow: 0 12px 40px rgba(0,0,0,0.5), 0 0 1px rgba(13,148,136,0.15);\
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
        border-radius: 50%;\
        overflow: visible;\
      }\
      .measurably-suggest-panel.measurably-suggest-collapsed .measurably-suggest-ring {\
        padding: 4px;\
      }\
      .measurably-suggest-header {\
        display: flex;\
        align-items: center;\
        gap: 10px;\
        padding: 10px 12px;\
        cursor: grab;\
        user-select: none;\
      }\
      .measurably-suggest-header.measurably-dragging {\
        cursor: grabbing;\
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
      .measurably-suggest-score-label {\
        font-size: 10px;\
        text-transform: uppercase;\
        letter-spacing: 0.1em;\
        color: #64748b;\
        font-weight: 700;\
      }\
      .measurably-suggest-hint {\
        font-size: 10px;\
        color: #475569;\
        margin-top: 1px;\
        white-space: nowrap;\
        overflow: hidden;\
        text-overflow: ellipsis;\
      }\
      .measurably-suggest-toggle {\
        background: none;\
        border: none;\
        color: #475569;\
        cursor: pointer;\
        padding: 4px;\
        border-radius: 6px;\
        line-height: 1;\
        transition: color 0.15s ease, background 0.15s ease;\
        display: flex;\
        align-items: center;\
        justify-content: center;\
        width: 24px;\
        height: 24px;\
        flex-shrink: 0;\
      }\
      .measurably-suggest-toggle:hover {\
        color: #94a3b8;\
        background: rgba(255,255,255,0.06);\
      }\
      .measurably-suggest-body {\
        padding: 0 12px 10px;\
      }\
      .measurably-suggest-improve-btn {\
        width: 100%;\
        display: flex;\
        align-items: center;\
        justify-content: center;\
        gap: 6px;\
        padding: 8px 12px;\
        border-radius: 8px;\
        border: none;\
        background: linear-gradient(135deg, #0d9488, #0891b2);\
        color: #fff;\
        font-size: 12px;\
        font-weight: 600;\
        font-family: inherit;\
        cursor: pointer;\
        transition: all 0.2s ease;\
        letter-spacing: 0.01em;\
      }\
      .measurably-suggest-improve-btn:hover {\
        filter: brightness(1.15);\
        transform: translateY(-1px);\
        box-shadow: 0 4px 16px rgba(13, 148, 136, 0.3);\
      }\
      .measurably-suggest-improve-btn:active {\
        transform: translateY(0);\
      }\
      .measurably-suggest-improve-btn:disabled {\
        opacity: 0.5;\
        cursor: default;\
        filter: none;\
        transform: none;\
        box-shadow: none;\
      }\
      .measurably-suggest-improve-btn.measurably-suggest-loading {\
        pointer-events: none;\
        opacity: 0.7;\
      }\
      .measurably-suggest-improve-btn.measurably-suggest-loading .measurably-suggest-spinner {\
        animation: measurably-spin 0.8s linear infinite;\
      }\
      @keyframes measurably-spin {\
        from { transform: rotate(0deg); }\
        to { transform: rotate(360deg); }\
      }\
      .measurably-suggest-panel.measurably-suggest-loading-border {\
        border-color: rgba(13, 148, 136, 0.5);\
        animation: measurably-pulse-border 1.5s ease-in-out infinite;\
      }\
      @keyframes measurably-pulse-border {\
        0%, 100% { border-color: rgba(13, 148, 136, 0.2); }\
        50% { border-color: rgba(13, 148, 136, 0.6); }\
      }\
      .measurably-suggest-ai-score-link {\
        font-size: 10px;\
        color: #0d9488;\
        cursor: pointer;\
        font-weight: 600;\
        margin-top: 2px;\
        transition: color 0.15s ease;\
      }\
      .measurably-suggest-ai-score-link:hover {\
        color: #5eead4;\
      }\
      .measurably-suggest-ai-feedback {\
        font-size: 10px;\
        color: #64748b;\
        margin-top: 6px;\
        line-height: 1.4;\
        font-style: italic;\
      }\
      .measurably-suggest-toast {\
        position: fixed;\
        bottom: 24px;\
        right: 24px;\
        z-index: 10001;\
        background: #1a1a2e;\
        color: #e2e8f0;\
        font-size: 12px;\
        font-family: -apple-system, BlinkMacSystemFont, sans-serif;\
        padding: 8px 14px;\
        border-radius: 8px;\
        border: 1px solid rgba(13, 148, 136, 0.3);\
        box-shadow: 0 8px 24px rgba(0,0,0,0.4);\
        opacity: 0;\
        transform: translateY(8px);\
        transition: opacity 0.2s ease, transform 0.2s ease;\
      }\
      .measurably-suggest-toast.measurably-suggest-toast-visible {\
        opacity: 1;\
        transform: translateY(0);\
      }\
      .measurably-suggest-upgrade-msg {\
        font-size: 11px;\
        color: #f59e0b;\
        margin-top: 6px;\
        display: flex;\
        align-items: center;\
        gap: 4px;\
      }\
      .measurably-suggest-upgrade-msg a {\
        color: #f59e0b;\
        text-decoration: underline;\
        cursor: pointer;\
      }\
      .measurably-suggest-score-delta {\
        display: inline-flex;\
        align-items: center;\
        gap: 3px;\
        font-size: 10px;\
        font-weight: 700;\
        padding: 1px 5px;\
        border-radius: 4px;\
        margin-left: 4px;\
      }\
      .measurably-suggest-score-delta.positive {\
        color: #34d399;\
        background: rgba(52, 211, 153, 0.1);\
      }\
      .measurably-suggest-score-delta.negative {\
        color: #f87171;\
        background: rgba(248, 113, 113, 0.1);\
      }\
      .measurably-suggest-dim-bars {\
        display: flex;\
        flex-direction: column;\
        gap: 3px;\
        margin-top: 8px;\
        padding: 0 12px 8px;\
      }\
      .measurably-suggest-dim-bar-row {\
        display: flex;\
        align-items: center;\
        gap: 6px;\
      }\
      .measurably-suggest-dim-bar-label {\
        font-size: 9px;\
        font-weight: 600;\
        color: #64748b;\
        width: 52px;\
        flex-shrink: 0;\
        text-align: right;\
      }\
      .measurably-suggest-dim-bar-track {\
        flex: 1;\
        height: 4px;\
        border-radius: 2px;\
        background: rgba(255,255,255,0.06);\
        overflow: hidden;\
      }\
      .measurably-suggest-dim-bar-fill {\
        height: 100%;\
        border-radius: 2px;\
        transition: width 0.4s ease-out;\
      }\
      .measurably-suggest-dim-bar-value {\
        font-size: 9px;\
        font-weight: 700;\
        width: 22px;\
        text-align: right;\
        font-variant-numeric: tabular-nums;\
      }\
      .measurably-suggest-disclosure {\
        padding: 8px 12px;\
        font-size: 10px;\
        line-height: 1.4;\
        color: #94a3b8;\
        background: rgba(13, 148, 136, 0.06);\
        border-top: 1px solid rgba(13, 148, 136, 0.1);\
        border-bottom: 1px solid rgba(13, 148, 136, 0.1);\
      }\
      .measurably-suggest-disclosure-actions {\
        display: flex;\
        gap: 8px;\
        margin-top: 4px;\
      }\
      .measurably-suggest-disclosure-btn {\
        font-size: 10px;\
        font-weight: 600;\
        font-family: inherit;\
        padding: 3px 8px;\
        border-radius: 4px;\
        border: none;\
        cursor: pointer;\
        transition: all 0.15s ease;\
      }\
      .measurably-suggest-disclosure-btn.primary {\
        background: #0d9488;\
        color: #fff;\
      }\
      .measurably-suggest-disclosure-btn.secondary {\
        background: transparent;\
        color: #64748b;\
      }\
      .measurably-suggest-improve-btn svg {\
        flex-shrink: 0;\
      }\
      .measurably-suggest-undo-row {\
        display: flex;\
        align-items: center;\
        justify-content: space-between;\
        margin-top: 6px;\
      }\
      .measurably-suggest-undo-btn {\
        background: none;\
        border: none;\
        color: #64748b;\
        font-size: 11px;\
        font-family: inherit;\
        cursor: pointer;\
        padding: 2px 6px;\
        border-radius: 4px;\
        transition: color 0.15s ease, background 0.15s ease;\
        display: flex;\
        align-items: center;\
        gap: 4px;\
      }\
      .measurably-suggest-undo-btn:hover {\
        color: #94a3b8;\
        background: rgba(255,255,255,0.06);\
      }\
      .measurably-suggest-improved-label {\
        font-size: 10px;\
        font-weight: 600;\
        color: #34d399;\
        display: flex;\
        align-items: center;\
        gap: 4px;\
      }\
      .measurably-suggest-weak-dims {\
        display: flex;\
        flex-wrap: wrap;\
        gap: 4px;\
        margin-top: 8px;\
      }\
      .measurably-suggest-dim-tag {\
        font-size: 9px;\
        font-weight: 600;\
        padding: 2px 6px;\
        border-radius: 4px;\
        background: rgba(255,255,255,0.04);\
        color: #64748b;\
        letter-spacing: 0.02em;\
      }\
      .measurably-suggest-footer {\
        display: flex;\
        align-items: center;\
        justify-content: space-between;\
        padding: 6px 12px 7px;\
        border-top: 1px solid rgba(255,255,255,0.04);\
      }\
      .measurably-suggest-brand-link {\
        font-size: 9px;\
        font-weight: 600;\
        letter-spacing: 0.08em;\
        text-transform: uppercase;\
        color: #334155;\
        text-decoration: none;\
        transition: color 0.15s ease;\
      }\
      .measurably-suggest-brand-link:hover {\
        color: #0d9488;\
      }\
      .measurably-suggest-dash-link {\
        font-size: 10px;\
        color: #0d9488;\
        text-decoration: none;\
        font-weight: 600;\
        cursor: pointer;\
        transition: color 0.15s ease;\
      }\
      .measurably-suggest-dash-link:hover {\
        color: #5eead4;\
      }\
      .measurably-suggest-improve-btn:focus-visible,\
      .measurably-suggest-undo-btn:focus-visible,\
      .measurably-suggest-toggle:focus-visible {\
        outline: 2px solid #5eead4;\
        outline-offset: 2px;\
      }\
      @media (prefers-color-scheme: light) {\
        .measurably-suggest-panel {\
          background: #ffffff;\
          color: #1e293b;\
          border-color: rgba(13, 148, 136, 0.15);\
          box-shadow: 0 8px 32px rgba(0,0,0,0.12), 0 0 1px rgba(0,0,0,0.08);\
        }\
        .measurably-suggest-header {\
          border-bottom-color: rgba(0,0,0,0.06);\
        }\
        .measurably-suggest-score-label {\
          color: #94a3b8;\
        }\
        .measurably-suggest-hint {\
          color: #94a3b8;\
        }\
        .measurably-suggest-toggle {\
          color: #94a3b8;\
        }\
        .measurably-suggest-toggle:hover {\
          color: #64748b;\
          background: rgba(0,0,0,0.04);\
        }\
        .measurably-suggest-dim-tag {\
          background: rgba(0,0,0,0.04);\
          color: #94a3b8;\
        }\
        .measurably-suggest-undo-btn {\
          color: #94a3b8;\
        }\
        .measurably-suggest-undo-btn:hover {\
          color: #64748b;\
          background: rgba(0,0,0,0.04);\
        }\
        .measurably-suggest-footer {\
          border-top-color: rgba(0,0,0,0.06);\
        }\
        .measurably-suggest-brand-link {\
          color: #cbd5e1;\
        }\
        .measurably-suggest-brand-link:hover {\
          color: #0d9488;\
        }\
        .measurably-suggest-dash-link {\
          color: #0d9488;\
        }\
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
    score = Math.round(score);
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
  // Icons (inline SVG)
  // ---------------------------------------------------------------------------

  var ICONS = {
    improve: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M8 1v4M8 11v4M1 8h4M11 8h4M3.5 3.5l2.5 2.5M10 10l2.5 2.5M12.5 3.5L10 6M6 10l-2.5 2.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    spinner: '<svg class="measurably-suggest-spinner" width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="2" stroke-dasharray="28" stroke-dashoffset="8" stroke-linecap="round"/></svg>',
    undo: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M3 7h7a3 3 0 010 6H8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M6 4L3 7l3 3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    check: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M3 8.5l3.5 3.5 6.5-7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    collapse: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    arrow: '<svg width="10" height="10" viewBox="0 0 16 16" fill="none"><path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };

  // ---------------------------------------------------------------------------
  // Toast notification
  // ---------------------------------------------------------------------------

  var _activeToast = null;

  function showToast(message) {
    // Remove previous toast to prevent stacking
    if (_activeToast && _activeToast.parentNode) {
      _activeToast.parentNode.removeChild(_activeToast);
    }
    var toast = document.createElement("div");
    toast.className = "measurably-suggest-toast";
    toast.textContent = message;
    document.body.appendChild(toast);
    _activeToast = toast;
    requestAnimationFrame(function () {
      toast.classList.add("measurably-suggest-toast-visible");
    });
    setTimeout(function () {
      toast.classList.remove("measurably-suggest-toast-visible");
      setTimeout(function () {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
        if (_activeToast === toast) _activeToast = null;
      }, 300);
    }, 2500);
  }

  // ---------------------------------------------------------------------------
  // Safe chrome.runtime.sendMessage wrapper
  // ---------------------------------------------------------------------------

  function safeSendMessage(msg, cb, timeoutMs) {
    timeoutMs = timeoutMs || 10000;
    if (!chrome || !chrome.runtime || !chrome.runtime.id) {
      if (cb) cb(null);
      return;
    }
    var done = false;
    var timer = setTimeout(function () {
      if (!done) {
        done = true;
        if (cb) cb(null);
      }
    }, timeoutMs);
    try {
      chrome.runtime.sendMessage(msg, function (response) {
        if (!done) {
          done = true;
          clearTimeout(timer);
          if (cb) cb(response);
        }
      });
    } catch (e) {
      if (!done) {
        done = true;
        clearTimeout(timer);
        if (cb) cb(null);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Auth status check (cached)
  // ---------------------------------------------------------------------------

  function checkAuthStatus() {
    safeSendMessage({ type: "GET_AUTH_STATUS" }, function (resp) {
      if (resp && resp.authenticated) {
        _authenticated = true;
      }
    });
    try {
      // Check AI disclosure
      chrome.storage.local.get(["ai_disclosure_shown"], function (result) {
        _aiDisclosureShown = !!result.ai_disclosure_shown;
      });
    } catch (e) { /* not in extension context */ }
  }

  // Check auth on load
  checkAuthStatus();

  // ---------------------------------------------------------------------------
  // Dimension short names for tags
  // ---------------------------------------------------------------------------

  var DIM_SHORT = {
    specificity: "Specificity",
    contextEngineering: "Context",
    taskDecomposition: "Structure",
    iterationQuality: "Iteration",
    tokenEfficiency: "Efficiency",
    outputSpecification: "Format",
  };

  // ---------------------------------------------------------------------------
  // Text insertion
  // ---------------------------------------------------------------------------

  function setInputText(inputEl, text) {
    if (!inputEl || typeof text !== "string") return;

    try {
      if (inputEl.getAttribute("contenteditable") === "true") {
        inputEl.focus();
        // Select all content and replace
        var sel = window.getSelection();
        var range = document.createRange();
        range.selectNodeContents(inputEl);
        sel.removeAllRanges();
        sel.addRange(range);
        if (!document.execCommand("insertText", false, text)) {
          inputEl.textContent = text;
          inputEl.dispatchEvent(new InputEvent("input", { bubbles: true }));
        }
      } else if (inputEl.tagName === "TEXTAREA" || inputEl.tagName === "INPUT") {
        inputEl.focus();
        inputEl.value = text;
        inputEl.dispatchEvent(new Event("input", { bubbles: true }));
        inputEl.dispatchEvent(new Event("change", { bubbles: true }));
        inputEl.selectionStart = inputEl.selectionEnd = text.length;
      }
    } catch (err) {
      console.error(TAG, "Error setting input text:", err);
    }
  }

  function getInputText(inputEl) {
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
  // Positioning
  // ---------------------------------------------------------------------------

  function positionPanel(containerEl) {
    if (!_panelEl || !containerEl) return;
    if (_userDragged) return; // User manually positioned — don't override

    var containerRect = containerEl.getBoundingClientRect();
    var panelWidth = _collapsed ? 48 : 220;
    var gap = 8;

    // If container is very wide (full-width form), narrow the reference
    var refRight = containerRect.right;
    if (containerRect.width > 700) {
      var center = (containerRect.left + containerRect.right) / 2;
      refRight = center + 300;
    }

    // Default: above input, right-aligned
    var left = refRight - panelWidth;
    if (left < 8) left = 8;
    if (left + panelWidth > window.innerWidth - 8) {
      left = window.innerWidth - panelWidth - 8;
    }

    _panelEl.style.left = left + "px";

    requestAnimationFrame(function () {
      if (!_panelEl) return;
      var panelRect = _panelEl.getBoundingClientRect();
      var panelHeight = panelRect.height || 100;
      var finalTop = containerRect.top - panelHeight - gap;
      if (finalTop < 8) {
        finalTop = containerRect.bottom + gap;
      }
      _panelEl.style.top = finalTop + "px";
    });
  }

  // ---------------------------------------------------------------------------
  // Panel rendering
  // ---------------------------------------------------------------------------

  function createPanel() {
    var panel = document.createElement("div");
    panel.className = "measurably-suggest-panel";
    panel.setAttribute("role", "complementary");
    panel.setAttribute("aria-label", "Measurably prompt improvement");
    return panel;
  }

  function getWeakDimensions(scoreResult) {
    if (!scoreResult || !scoreResult.dimensions) return [];
    var weak = [];
    for (var key in scoreResult.dimensions) {
      var dim = scoreResult.dimensions[key];
      var score = typeof dim === "object" ? dim.score : dim;
      if (score < 65 && DIM_SHORT[key]) {
        weak.push({ key: key, name: DIM_SHORT[key], score: Math.round(score) });
      }
    }
    weak.sort(function (a, b) { return a.score - b.score; });
    return weak.slice(0, 3);
  }

  function getHintText(scoreResult, weakDims) {
    if (scoreResult.overall >= 80) return "Looking good";
    if (scoreResult.overall >= 65) return "Minor improvements possible";
    if (weakDims.length > 0) return weakDims.length + " area" + (weakDims.length > 1 ? "s" : "") + " to improve";
    return "Room to improve";
  }

  function renderDimensionBars(aiScore) {
    if (!aiScore) return '';
    var dims = [
      { key: "specificity", label: "Specific" },
      { key: "contextEngineering", label: "Context" },
      { key: "taskDecomposition", label: "Structure" },
      { key: "iterationQuality", label: "Iteration" },
      { key: "tokenEfficiency", label: "Efficiency" },
      { key: "outputSpecification", label: "Format" },
    ];
    var html = '<div class="measurably-suggest-dim-bars">';
    for (var i = 0; i < dims.length; i++) {
      var val = aiScore[dims[i].key];
      if (typeof val !== "number") continue;
      val = Math.round(Math.max(0, Math.min(100, val)));
      var color = getScoreColor(val);
      html += '<div class="measurably-suggest-dim-bar-row">';
      html += '<span class="measurably-suggest-dim-bar-label">' + dims[i].label + '</span>';
      html += '<div class="measurably-suggest-dim-bar-track"><div class="measurably-suggest-dim-bar-fill" style="width:' + val + '%;background:' + color + '"></div></div>';
      html += '<span class="measurably-suggest-dim-bar-value" style="color:' + color + '">' + val + '</span>';
      html += '</div>';
    }
    html += '</div>';
    return html;
  }

  function renderPanel(scoreResult) {
    if (!_panelEl) return;

    // Don't overwrite panel while disclosure is showing
    if (_disclosureActive) return;

    var score = Math.round(scoreResult.overall || 0);

    // Collapsed: just the ring
    if (_collapsed) {
      _panelEl.innerHTML =
        '<div class="measurably-suggest-ring" title="AES ' + score + ' — click to expand">' +
          renderRing(score, 36) +
        '</div>';

      var ring = _panelEl.querySelector(".measurably-suggest-ring");
      if (ring) {
        ring.addEventListener("click", function (e) {
          e.stopPropagation();
          _collapsed = false;
          _panelEl.classList.remove("measurably-suggest-collapsed");
          renderPanel(scoreResult);
          positionPanel(_containerEl);
        });
      }
      return;
    }

    var weakDims = getWeakDimensions(scoreResult);
    var hint = getHintText(scoreResult, weakDims);
    var canImprove = score < 80 && self.PromptImprover;

    // Toggle loading border animation
    if (_loading) {
      _panelEl.classList.add("measurably-suggest-loading-border");
    } else {
      _panelEl.classList.remove("measurably-suggest-loading-border");
    }

    var html = '';

    // Header: ring + label + collapse
    html += '<div class="measurably-suggest-header">';
    html += '<div class="measurably-suggest-ring">' + renderRing(score, 36) + '</div>';
    html += '<div class="measurably-suggest-header-text">';
    html += '<div class="measurably-suggest-score-label">Live AES</div>';
    html += '<div class="measurably-suggest-hint">' + hint + '</div>';
    // AI Score link (only for authenticated users)
    if (_authenticated && !_lastAiScore) {
      html += '<div class="measurably-suggest-ai-score-link" data-action="ai-score">AI Score</div>';
    }
    html += '</div>';
    html += '<button class="measurably-suggest-toggle" title="Minimize">' + ICONS.collapse + '</button>';
    html += '</div>';

    // Body: improve button or improved state
    html += '<div class="measurably-suggest-body">';

    if (_loading) {
      // Loading state
      html += '<button class="measurably-suggest-improve-btn measurably-loading" disabled>';
      html += ICONS.spinner + ' Improving...';
      html += '</button>';
    } else if (_improved) {
      // Show "Improved" state with score delta and undo
      html += '<div class="measurably-suggest-undo-row">';
      html += '<span class="measurably-suggest-improved-label">' + ICONS.check + ' Improved';
      // Show score delta if we have before/after
      if (_scoreBeforeRewrite !== null) {
        var displayScore = (_lastAiScore && typeof _lastAiScore.overall === 'number') ? Math.round(_lastAiScore.overall) : score;
        var delta = displayScore - _scoreBeforeRewrite;
        if (delta > 0) {
          html += '<span class="measurably-suggest-score-delta positive">+' + Math.round(delta) + '</span>';
        } else if (delta < 0) {
          html += '<span class="measurably-suggest-score-delta negative">' + Math.round(delta) + '</span>';
        }
      }
      html += '</span>';
      html += '<button class="measurably-suggest-undo-btn">' + ICONS.undo + ' Undo</button>';
      html += '</div>';

      // Show AI feedback if available
      if (_lastAiScore && _lastAiScore.feedback) {
        html += '<div class="measurably-suggest-ai-feedback">' + escapeHtml(_lastAiScore.feedback) + '</div>';
      }
    } else if (canImprove) {
      // Button label changes based on auth status
      var btnLabel = _authenticated ? 'AI Improve' : 'Improve Prompt';
      html += '<button class="measurably-suggest-improve-btn">';
      html += ICONS.improve + ' ' + btnLabel;
      html += '</button>';

      // Show weak dimension tags
      if (weakDims.length > 0) {
        html += '<div class="measurably-suggest-weak-dims">';
        for (var i = 0; i < weakDims.length; i++) {
          html += '<span class="measurably-suggest-dim-tag">' + weakDims[i].name + ' ' + weakDims[i].score + '</span>';
        }
        html += '</div>';
      }
    }

    html += '</div>';

    // AI dimension bars (shown after AI score or AI rewrite)
    if (_lastAiScore && !_collapsed) {
      html += renderDimensionBars(_lastAiScore);
    }

    // Footer: branding + dashboard link
    html += '<div class="measurably-suggest-footer">';
    html += '<a href="https://measurably.dev" target="_blank" rel="noopener" class="measurably-suggest-brand-link">measurably.dev</a>';
    html += '<span class="measurably-suggest-dash-link" data-action="dashboard">Dashboard ' + ICONS.arrow + '</span>';
    html += '</div>';

    _panelEl.innerHTML = html;

    // Bind events
    bindEvents(scoreResult);
  }

  function bindEvents(scoreResult) {
    if (!_panelEl) return;

    // Drag handle on header
    var headerEl = _panelEl.querySelector(".measurably-suggest-header");
    if (headerEl) {
      headerEl.addEventListener("mousedown", onDragStart);
    }

    // Collapse toggle
    var toggleBtn = _panelEl.querySelector(".measurably-suggest-toggle");
    if (toggleBtn) {
      toggleBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        _collapsed = true;
        _panelEl.classList.add("measurably-suggest-collapsed");
        renderPanel(scoreResult);
        positionPanel(_containerEl);
      });
    }

    // Improve button
    var improveBtn = _panelEl.querySelector(".measurably-suggest-improve-btn");
    if (improveBtn) {
      improveBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        handleImprove(scoreResult);
      });
    }

    // Undo button
    var undoBtn = _panelEl.querySelector(".measurably-suggest-undo-btn");
    if (undoBtn) {
      undoBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        handleUndo();
      });
    }

    // Dashboard link
    var dashLink = _panelEl.querySelector('[data-action="dashboard"]');
    if (dashLink) {
      dashLink.addEventListener("click", function (e) {
        e.stopPropagation();
        safeSendMessage({ type: "OPEN_DASHBOARD" });
      });
    }

    // AI Score link
    var aiScoreLink = _panelEl.querySelector('[data-action="ai-score"]');
    if (aiScoreLink) {
      aiScoreLink.addEventListener("click", function (e) {
        e.stopPropagation();
        handleAiScore(scoreResult);
      });
    }
  }

  function detectToolName() {
    var host = window.location.hostname;
    if (host.includes("chatgpt") || host.includes("chat.openai")) return "chatgpt";
    if (host.includes("claude.ai")) return "claude";
    if (host.includes("gemini.google")) return "gemini";
    if (host.includes("grok.com") || host.includes("grok.x.ai") || host.includes("x.com")) return "grok";
    if (host.includes("deepseek")) return "deepseek";
    if (host.includes("perplexity")) return "perplexity";
    if (host.includes("github.com/copilot")) return "github-copilot";
    if (host.includes("copilot.microsoft")) return "microsoft-copilot";
    if (host.includes("codex.openai")) return "openai-codex";
    // Custom tool: use name set by background script, or derive from hostname
    if (self._measurablyToolName) return self._measurablyToolName;
    return null;
  }

  function handleImprove(scoreResult) {
    if (!_inputEl) return;
    if (_loading) return;

    var currentText = getInputText(_inputEl);
    if (!currentText || currentText.length < 5) return;

    var toolName = detectToolName();

    // If authenticated, try AI rewrite first
    if (_authenticated) {
      // One-time privacy disclosure — show inline notice and wait for consent
      if (!_aiDisclosureShown) {
        _pendingDisclosureCb = function () {
          // Re-invoke after consent
          handleImprove(scoreResult);
        };
        showDisclosure(scoreResult);
        return;
      }

      _scoreBeforeRewrite = scoreResult.overall;
      _loading = true;
      renderPanel(scoreResult);
      positionPanel(_containerEl);

      // Snapshot text before request to detect race condition
      var textSnapshot = currentText;

      safeSendMessage(
        {
          type: "AI_REWRITE",
          prompt: currentText,
          tool: toolName,
          scoreBefore: scoreResult.overall,
        },
        function (response) {
          _loading = false;

          if (response && response.success && response.rewritten) {
            // Race condition guard: check if user edited input while request was in-flight
            var liveText = getInputText(_inputEl);
            if (liveText !== textSnapshot) {
              showToast("Prompt changed — AI rewrite discarded");
              renderPanel(scoreResult);
              positionPanel(_containerEl);
              return;
            }

            // AI rewrite succeeded
            _originalText = currentText;
            _improved = true;
            setInputText(_inputEl, response.rewritten);

            // Update AI score if available (with shape validation)
            if (response.aiScore && typeof response.aiScore.overall === 'number') {
              _lastAiScore = response.aiScore;
            }

            // Fire accept callbacks
            for (var c = 0; c < _acceptCallbacks.length; c++) {
              try {
                _acceptCallbacks[c]({ action: "improve", method: "ai" }, _inputEl);
              } catch (err) {
                console.error(TAG, "Accept callback error:", err);
              }
            }

            // Re-score locally and re-render
            setTimeout(function () {
              if (!_inputEl || !self.PromptScorer) return;
              var newText = getInputText(_inputEl);
              if (newText && newText.length >= 5) {
                var newScore = self.PromptScorer.scorePrompt(newText);
                _lastScore = newScore;
                renderPanel(newScore);
                positionPanel(_containerEl);
              }
            }, 150);
          } else if (response && response.error === "upgrade_required") {
            // Show upgrade message in panel
            renderPanel(scoreResult);
            positionPanel(_containerEl);
            showToast("Upgrade to Pro for AI-powered rewriting");
          } else if (response && response.error === "not_authenticated") {
            renderPanel(scoreResult);
            positionPanel(_containerEl);
            showToast("Sign in for AI-powered improvement");
          } else {
            // Fallback to heuristic (null response = timeout or extension died)
            fallbackHeuristicImprove(currentText, scoreResult, toolName);
            showToast("Used local improvement");
          }
        },
        15000 // 15s timeout for AI rewrite
      );
    } else {
      // Not authenticated — use heuristic directly
      fallbackHeuristicImprove(currentText, scoreResult, toolName);
    }
  }

  function fallbackHeuristicImprove(currentText, scoreResult, toolName) {
    if (!self.PromptImprover) return;

    var result = self.PromptImprover.improve(currentText, scoreResult, toolName);
    if (!result) return;

    _originalText = currentText;
    _improved = true;
    setInputText(_inputEl, result.improved);

    for (var c = 0; c < _acceptCallbacks.length; c++) {
      try {
        _acceptCallbacks[c]({ action: "improve", changes: result.changes, method: "heuristic" }, _inputEl);
      } catch (err) {
        console.error(TAG, "Accept callback error:", err);
      }
    }

    setTimeout(function () {
      if (!_inputEl || !self.PromptScorer) return;
      var newText = getInputText(_inputEl);
      if (newText && newText.length >= 5) {
        var newScore = self.PromptScorer.scorePrompt(newText);
        _lastScore = newScore;
        renderPanel(newScore);
        positionPanel(_containerEl);
      }
    }, 150);
  }

  function handleAiScore(scoreResult) {
    if (!_inputEl || _loading) return;

    var currentText = getInputText(_inputEl);
    if (!currentText || currentText.length < 5) return;

    _loading = true;
    renderPanel(scoreResult);
    positionPanel(_containerEl);

    safeSendMessage(
      { type: "AI_SCORE", prompt: currentText },
      function (response) {
        _loading = false;

        if (response && response.success && response.aiScore && typeof response.aiScore.overall === 'number') {
          _lastAiScore = response.aiScore;
        } else if (response && response.error === "upgrade_required") {
          showToast("Upgrade to Pro for AI scoring");
        } else if (response && response.error === "not_authenticated") {
          showToast("Sign in for AI scoring");
        } else {
          showToast("AI scoring unavailable");
        }

        renderPanel(scoreResult);
        positionPanel(_containerEl);
      },
      10000
    );
  }

  function showDisclosure(scoreResult) {
    if (!_panelEl) return;
    // Clear any existing disclosure before showing new one
    var existing = _panelEl.querySelector(".measurably-suggest-disclosure");
    if (existing) existing.parentNode.removeChild(existing);
    _disclosureActive = true;
    // Inject disclosure inline into the panel
    var disclosureHtml = '<div class="measurably-suggest-disclosure">' +
      'Your prompt will be sent to xAI (Grok) for AI-powered improvement. Prompts are not stored by Measurably.' +
      '<div class="measurably-suggest-disclosure-actions">' +
      '<button class="measurably-suggest-disclosure-btn primary" data-action="accept-disclosure">Continue</button>' +
      '<button class="measurably-suggest-disclosure-btn secondary" data-action="decline-disclosure">Cancel</button>' +
      '</div></div>';

    // Insert before footer
    var footer = _panelEl.querySelector(".measurably-suggest-footer");
    if (footer) {
      footer.insertAdjacentHTML("beforebegin", disclosureHtml);
    }

    // Bind disclosure buttons
    var acceptBtn = _panelEl.querySelector('[data-action="accept-disclosure"]');
    var declineBtn = _panelEl.querySelector('[data-action="decline-disclosure"]');

    if (acceptBtn) {
      acceptBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        _aiDisclosureShown = true;
        _disclosureActive = false;
        try {
          chrome.storage.local.set({ ai_disclosure_shown: true });
        } catch (ex) { /* ignore */ }
        // Remove disclosure
        var disc = _panelEl.querySelector(".measurably-suggest-disclosure");
        if (disc) disc.parentNode.removeChild(disc);
        // Fire pending callback
        if (_pendingDisclosureCb) {
          var cb = _pendingDisclosureCb;
          _pendingDisclosureCb = null;
          cb();
        }
      });
    }
    if (declineBtn) {
      declineBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        _pendingDisclosureCb = null;
        _disclosureActive = false;
        // Remove disclosure
        var disc = _panelEl.querySelector(".measurably-suggest-disclosure");
        if (disc) disc.parentNode.removeChild(disc);
      });
    }
  }

  function handleUndo() {
    if (!_inputEl || !_originalText) return;

    setInputText(_inputEl, _originalText);
    _improved = false;
    _originalText = null;
    _scoreBeforeRewrite = null;
    _lastAiScore = null;

    // Re-score and re-render
    setTimeout(function () {
      if (!_inputEl || !self.PromptScorer) return;
      var text = getInputText(_inputEl);
      if (text && text.length >= 5) {
        var newScore = self.PromptScorer.scorePrompt(text);
        _lastScore = newScore;
        renderPanel(newScore);
        positionPanel(_containerEl);
      }
    }, 150);
  }

  // ---------------------------------------------------------------------------
  // Scroll / resize handler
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

    if (_panelEl && _panelEl.parentNode) {
      _panelEl.parentNode.removeChild(_panelEl);
    }

    _containerEl = container;
    _inputEl = inputEl;
    _improved = false;
    _originalText = null;

    _panelEl = createPanel();
    document.body.appendChild(_panelEl);

    window.addEventListener("scroll", onScrollOrResize, { passive: true, capture: true });
    window.addEventListener("resize", onScrollOrResize, { passive: true });
  }

  function update(scoreResult, currentText) {
    if (!_panelEl) return;

    _lastScore = scoreResult;

    if (!currentText || currentText.length < 10) {
      hide();
      return;
    }

    // Reset improved state if user changed the text manually
    if (_improved && _originalText) {
      var current = getInputText(_inputEl);
      // If text changed from what we set, user edited it — reset improved state
      if (_originalText !== current) {
        _improved = false;
        _originalText = null;
      }
    }

    renderPanel(scoreResult);
    positionPanel(_containerEl);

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
    _improved = false;
    _originalText = null;
    _lastAiScore = null;
    _scoreBeforeRewrite = null;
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
    _improved = false;
    _originalText = null;
    _loading = false;
    _lastAiScore = null;
    _scoreBeforeRewrite = null;
    _pendingDisclosureCb = null;
    _userDragged = false;
    _isDragging = false;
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

  window.addEventListener("pagehide", function () {
    destroy();
    _acceptCallbacks = [];
  });
})();
