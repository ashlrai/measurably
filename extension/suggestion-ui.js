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
    undo: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M3 7h7a3 3 0 010 6H8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M6 4L3 7l3 3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    check: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M3 8.5l3.5 3.5 6.5-7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    collapse: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    arrow: '<svg width="10" height="10" viewBox="0 0 16 16" fill="none"><path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };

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
        document.execCommand("insertText", false, text);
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
        weak.push({ key: key, name: DIM_SHORT[key], score: score });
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

  function renderPanel(scoreResult) {
    if (!_panelEl) return;

    var score = scoreResult.overall || 0;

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

    var html = '';

    // Header: ring + label + collapse
    html += '<div class="measurably-suggest-header">';
    html += '<div class="measurably-suggest-ring">' + renderRing(score, 36) + '</div>';
    html += '<div class="measurably-suggest-header-text">';
    html += '<div class="measurably-suggest-score-label">Live AES</div>';
    html += '<div class="measurably-suggest-hint">' + hint + '</div>';
    html += '</div>';
    html += '<button class="measurably-suggest-toggle" title="Minimize">' + ICONS.collapse + '</button>';
    html += '</div>';

    // Body: improve button or improved state
    html += '<div class="measurably-suggest-body">';

    if (_improved) {
      // Show "Improved" state with undo
      html += '<div class="measurably-suggest-undo-row">';
      html += '<span class="measurably-suggest-improved-label">' + ICONS.check + ' Improved</span>';
      html += '<button class="measurably-suggest-undo-btn">' + ICONS.undo + ' Undo</button>';
      html += '</div>';
    } else if (canImprove) {
      // Show improve button
      html += '<button class="measurably-suggest-improve-btn">';
      html += ICONS.improve + ' Improve Prompt';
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
        chrome.runtime.sendMessage({ type: "OPEN_DASHBOARD" });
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
    if (!_inputEl || !self.PromptImprover) return;

    var currentText = getInputText(_inputEl);
    if (!currentText || currentText.length < 5) return;

    var toolName = detectToolName();
    var result = self.PromptImprover.improve(currentText, scoreResult, toolName);
    if (!result) return;

    // Save original for undo
    _originalText = currentText;
    _improved = true;

    // Replace input text
    setInputText(_inputEl, result.improved);

    // Fire accept callbacks
    for (var c = 0; c < _acceptCallbacks.length; c++) {
      try {
        _acceptCallbacks[c]({ action: "improve", changes: result.changes }, _inputEl);
      } catch (err) {
        console.error(TAG, "Accept callback error:", err);
      }
    }

    // Re-score and re-render after a tick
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

  function handleUndo() {
    if (!_inputEl || !_originalText) return;

    setInputText(_inputEl, _originalText);
    _improved = false;
    _originalText = null;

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
