/**
 * Measurably Score Badge (Vanilla JS)
 *
 * Renders a compact floating badge above the prompt input showing
 * the AES score, top dimension, and a coaching tip after submission.
 *
 * Uses fixed positioning with smart viewport collision detection.
 * No emojis — clean SVG icons and typography only.
 *
 * Exported via self.MeasurablyBadge (same pattern as self.PromptScorer).
 */

(function () {
  "use strict";

  var TAG = "[Measurably][Badge]";

  function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  var _badgeEl = null;
  var _fadeTimer = null;

  // ---------------------------------------------------------------------------
  // Styles
  // ---------------------------------------------------------------------------

  function ensureBadgeStyles() {
    if (document.getElementById("measurably-badge-styles")) return;
    var style = document.createElement("style");
    style.id = "measurably-badge-styles";
    style.textContent = '\
      .measurably-badge {\
        position: fixed;\
        z-index: 10000;\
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
        transform: translateY(6px) scale(0.98);\
        transition: opacity 0.3s cubic-bezier(0.16, 1, 0.3, 1),\
                    transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);\
        pointer-events: none;\
        max-width: 280px;\
        min-width: 220px;\
        overflow: hidden;\
      }\
      .measurably-badge.measurably-badge-visible {\
        opacity: 1;\
        transform: translateY(0) scale(1);\
        pointer-events: auto;\
      }\
      .measurably-badge-header {\
        display: flex;\
        align-items: center;\
        gap: 10px;\
        padding: 10px 12px;\
        border-bottom: 1px solid rgba(255,255,255,0.06);\
      }\
      .measurably-badge-score-ring {\
        flex-shrink: 0;\
      }\
      .measurably-badge-score-ring svg {\
        display: block;\
      }\
      .measurably-badge-header-text {\
        flex: 1;\
        min-width: 0;\
      }\
      .measurably-badge-label {\
        font-size: 10px;\
        text-transform: uppercase;\
        letter-spacing: 0.1em;\
        color: #64748b;\
        font-weight: 700;\
      }\
      .measurably-badge-top-dim {\
        font-size: 11px;\
        color: #94a3b8;\
        margin-top: 2px;\
      }\
      .measurably-badge-top-dim strong {\
        color: #5eead4;\
        font-weight: 600;\
      }\
      .measurably-badge-close {\
        font-size: 16px;\
        color: #475569;\
        cursor: pointer;\
        padding: 4px;\
        border-radius: 6px;\
        line-height: 1;\
        transition: color 0.15s ease, background 0.15s ease;\
        border: none;\
        background: none;\
        font-family: inherit;\
        display: flex;\
        align-items: center;\
        justify-content: center;\
        width: 24px;\
        height: 24px;\
        flex-shrink: 0;\
      }\
      .measurably-badge-close:hover {\
        color: #94a3b8;\
        background: rgba(255,255,255,0.06);\
      }\
      .measurably-badge-close svg {\
        display: block;\
      }\
      .measurably-badge-tip {\
        color: #94a3b8;\
        font-size: 12px;\
        line-height: 1.45;\
        padding: 8px 12px;\
      }\
      .measurably-badge-footer {\
        display: flex;\
        align-items: center;\
        justify-content: space-between;\
        padding: 6px 12px 8px;\
        border-top: 1px solid rgba(255,255,255,0.04);\
      }\
      .measurably-badge-branding {\
        font-size: 9px;\
        font-weight: 600;\
        letter-spacing: 0.12em;\
        text-transform: uppercase;\
        color: #334155;\
      }\
      .measurably-badge-link {\
        font-size: 11px;\
        color: #0d9488;\
        text-decoration: none;\
        font-weight: 600;\
        transition: color 0.15s ease;\
        cursor: pointer;\
      }\
      .measurably-badge-link:hover {\
        color: #5eead4;\
      }\
      .measurably-badge-close:focus-visible,\
      .measurably-badge-link:focus-visible {\
        outline: 2px solid #5eead4;\
        outline-offset: 2px;\
      }\
      @media (prefers-color-scheme: light) {\
        .measurably-badge {\
          background: #ffffff;\
          color: #1e293b;\
          border-color: rgba(13, 148, 136, 0.15);\
          box-shadow: 0 8px 32px rgba(0,0,0,0.12), 0 0 1px rgba(0,0,0,0.08);\
        }\
        .measurably-badge-header {\
          border-bottom-color: rgba(0,0,0,0.06);\
        }\
        .measurably-badge-label {\
          color: #94a3b8;\
        }\
        .measurably-badge-top-dim {\
          color: #64748b;\
        }\
        .measurably-badge-top-dim strong {\
          color: #0d9488;\
        }\
        .measurably-badge-close {\
          color: #94a3b8;\
        }\
        .measurably-badge-close:hover {\
          color: #64748b;\
          background: rgba(0,0,0,0.04);\
        }\
        .measurably-badge-tip {\
          color: #64748b;\
        }\
        .measurably-badge-footer {\
          border-top-color: rgba(0,0,0,0.06);\
        }\
        .measurably-badge-branding {\
          color: #cbd5e1;\
        }\
        .measurably-badge-link:hover {\
          color: #0d9488;\
        }\
      }\
    ';
    document.head.appendChild(style);
  }

  // ---------------------------------------------------------------------------
  // Score helpers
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

  var DIM_NAMES = {
    specificity: "Specificity",
    contextEngineering: "Context Engineering",
    taskDecomposition: "Task Decomposition",
    iterationQuality: "Iteration Quality",
    tokenEfficiency: "Token Efficiency",
    outputSpecification: "Output Specification",
  };

  function getTopDimension(scoreResult) {
    if (!scoreResult.dimensions) return null;
    var best = null;
    var bestScore = -1;
    for (var key in scoreResult.dimensions) {
      var val = scoreResult.dimensions[key];
      var score = typeof val === "object" ? val.score : val;
      if (score > bestScore) {
        bestScore = score;
        best = key;
      }
    }
    return best;
  }

  // ---------------------------------------------------------------------------
  // Positioning
  // ---------------------------------------------------------------------------

  function positionBadge(containerEl) {
    if (!_badgeEl || !containerEl) return;

    var rect = containerEl.getBoundingClientRect();
    var badgeWidth = 260;
    var gap = 8;

    // If container is very wide (likely a full-width form), use a narrower
    // reference to keep the badge near the actual input area
    var refRight = rect.right;
    var refLeft = rect.left;
    if (rect.width > 700) {
      // Center the reference on the container, capped at 600px
      var center = (rect.left + rect.right) / 2;
      var halfRef = 300;
      refLeft = center - halfRef;
      refRight = center + halfRef;
    }

    // Place above the input container, right-aligned
    var left = refRight - badgeWidth;

    // Clamp to viewport
    if (left < 8) left = 8;
    if (left + badgeWidth > window.innerWidth - 8) {
      left = window.innerWidth - badgeWidth - 8;
    }

    _badgeEl.style.left = left + "px";

    // Measure and anchor from bottom of badge
    requestAnimationFrame(function () {
      if (!_badgeEl) return;
      var badgeRect = _badgeEl.getBoundingClientRect();
      var badgeHeight = badgeRect.height || 120;

      var finalTop = rect.top - badgeHeight - gap;
      // If not enough room above, place below
      if (finalTop < 8) {
        finalTop = rect.bottom + gap;
      }
      _badgeEl.style.top = finalTop + "px";
    });
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  function show(scoreResult, containerEl) {
    try {
      ensureBadgeStyles();

      if (!containerEl) {
        console.warn(TAG, "No container for badge.");
        return;
      }

      if (!_badgeEl) {
        _badgeEl = document.createElement("div");
        _badgeEl.className = "measurably-badge";
        document.body.appendChild(_badgeEl);
      }

      var tip = self.PromptScorer ? self.PromptScorer.getQuickTip(scoreResult) : "";
      var topDim = getTopDimension(scoreResult);
      var topDimName = topDim ? (DIM_NAMES[topDim] || topDim) : "";
      var topDimScore = "";
      if (topDim && scoreResult.dimensions[topDim]) {
        var rawScore = typeof scoreResult.dimensions[topDim] === "object"
          ? scoreResult.dimensions[topDim].score
          : scoreResult.dimensions[topDim];
        topDimScore = Math.round(rawScore);
      }

      // Close icon SVG
      var closeIcon = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

      _badgeEl.innerHTML =
        '<div class="measurably-badge-header">' +
          '<div class="measurably-badge-score-ring">' + renderRing(scoreResult.overall, 36) + '</div>' +
          '<div class="measurably-badge-header-text">' +
            '<div class="measurably-badge-label">Prompt Score</div>' +
            (topDim ? '<div class="measurably-badge-top-dim">Best: <strong>' + topDimName + '</strong> ' + topDimScore + '</div>' : '') +
          '</div>' +
          '<button class="measurably-badge-close" title="Dismiss" aria-label="Dismiss">' + closeIcon + '</button>' +
        '</div>' +
        (tip ? '<div class="measurably-badge-tip">' + escapeHtml(tip) + '</div>' : '') +
        '<div class="measurably-badge-footer">' +
          '<a href="https://measurably.dev" target="_blank" rel="noopener" class="measurably-badge-branding" style="text-decoration:none">measurably.dev</a>' +
          '<span class="measurably-badge-link" data-action="dashboard">View Dashboard</span>' +
        '</div>';

      // Event handlers
      var closeBtn = _badgeEl.querySelector(".measurably-badge-close");
      if (closeBtn) {
        closeBtn.addEventListener("click", function (e) {
          e.stopPropagation();
          dismiss();
        });
      }

      var dashLink = _badgeEl.querySelector('[data-action="dashboard"]');
      if (dashLink) {
        dashLink.addEventListener("click", function (e) {
          e.stopPropagation();
          chrome.runtime.sendMessage({ type: "OPEN_DASHBOARD" });
        });
      }

      // Position and show
      positionBadge(containerEl);
      requestAnimationFrame(function () {
        if (_badgeEl) _badgeEl.classList.add("measurably-badge-visible");
      });

      // Auto-hide after 8 seconds
      clearTimeout(_fadeTimer);
      _fadeTimer = setTimeout(function () {
        if (_badgeEl) _badgeEl.classList.remove("measurably-badge-visible");
      }, 8000);
    } catch (err) {
      console.error(TAG, "Error showing badge:", err);
    }
  }

  function dismiss() {
    if (_badgeEl) {
      _badgeEl.classList.remove("measurably-badge-visible");
    }
    clearTimeout(_fadeTimer);
  }

  // ---------------------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------------------

  var MeasurablyBadge = { show: show, dismiss: dismiss };

  if (typeof globalThis !== "undefined") {
    globalThis.MeasurablyBadge = MeasurablyBadge;
  }
  if (typeof self !== "undefined") {
    self.MeasurablyBadge = MeasurablyBadge;
  }
})();
