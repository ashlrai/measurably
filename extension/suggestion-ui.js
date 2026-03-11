/**
 * Measurably Suggestion Panel UI v2 — Gamified, Grammarly-smooth
 *
 * Features:
 * - 300px expanded panel with animated AES ring, dimension chips, AI suggestions
 * - Collapsed pill showing score + streak
 * - Before/After improvement view with per-dimension deltas
 * - Gamification: streak counter, daily best, personal records
 * - First-use onboarding tooltip tour
 * - Smooth score animations with easing
 * - Free AI uses counter (3/week for free users)
 *
 * Exported via self.SuggestionPanel.
 */

(function () {
  if (self._measurablySuggestionUILoaded) return;
  self._measurablySuggestionUILoaded = true;
  "use strict";

  var TAG = "[Measurably][SuggestUI]";

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------

  var _panelEl = null;
  var _containerEl = null;
  var _inputEl = null;
  var _collapsed = true; // Start collapsed
  var _acceptCallbacks = [];
  var _lastScore = null;
  var _lastDimensions = null;
  var _previousScore = null; // Score before current one (for delta)
  var _visible = false;
  var _originalText = null;
  var _improved = false;
  var _improvedScore = null;
  var _improvedDimensions = null;
  var _loading = false;
  var _authenticated = false;
  var _subscriptionTier = "free";
  var _userDragged = false;
  var _isDragging = false;
  var _dragOffsetX = 0;
  var _dragOffsetY = 0;
  var _freeUsesRemaining = 3;
  var _freeUsesTotal = 3;
  var _promptText = ""; // Current prompt text for contextual suggestions

  // Gamification state
  var _streak = 0;
  var _todayBest = 0;
  var _todayPromptCount = 0;
  var _personalRecord = 0;
  var _showingImproveResult = false;
  var _rewrittenText = null; // Stores the improved prompt text (from AI or local)
  var _isLocalImprovement = false; // true if local fallback was used

  // Onboarding
  var _onboardingStep = -1; // -1 = not active

  // Animation
  var _animatedScore = 0;
  var _scoreAnimFrame = null;

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function escapeHtml(str) {
    var div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }

  function showToast(msg) {
    var el = document.createElement("div");
    el.className = "measurably-toast";
    el.textContent = msg;
    el.style.cssText = "position:fixed;bottom:80px;right:24px;z-index:10001;background:#1e293b;color:#fff;padding:8px 16px;border-radius:8px;font-size:13px;font-family:system-ui,sans-serif;box-shadow:0 4px 12px rgba(0,0,0,0.3);opacity:0;transition:opacity 0.3s";
    document.body.appendChild(el);
    requestAnimationFrame(function () { el.style.opacity = "1"; });
    setTimeout(function () {
      el.style.opacity = "0";
      setTimeout(function () { el.remove(); }, 300);
    }, 3000);
  }

  function scoreColor(score) {
    if (score >= 80) return "#10b981";
    if (score >= 60) return "#f59e0b";
    if (score >= 40) return "#f97316";
    return "#ef4444";
  }

  function scoreColorBg(score) {
    if (score >= 80) return "rgba(16,185,129,0.12)";
    if (score >= 60) return "rgba(245,158,11,0.12)";
    if (score >= 40) return "rgba(249,115,22,0.12)";
    return "rgba(239,68,68,0.12)";
  }

  function dimChipColor(score) {
    if (score >= 80) return { bg: "rgba(16,185,129,0.15)", text: "#10b981", border: "rgba(16,185,129,0.3)" };
    if (score >= 60) return { bg: "rgba(245,158,11,0.15)", text: "#f59e0b", border: "rgba(245,158,11,0.3)" };
    return { bg: "rgba(239,68,68,0.15)", text: "#ef4444", border: "rgba(239,68,68,0.3)" };
  }

  // Smooth number animation
  function animateScoreTo(target, duration) {
    if (_scoreAnimFrame) cancelAnimationFrame(_scoreAnimFrame);
    var start = _animatedScore;
    var startTime = performance.now();
    duration = duration || 600;

    function step(now) {
      var elapsed = now - startTime;
      var progress = Math.min(elapsed / duration, 1);
      // Ease out cubic
      var eased = 1 - Math.pow(1 - progress, 3);
      _animatedScore = Math.round(start + (target - start) * eased);
      updateScoreDisplay();
      if (progress < 1) {
        _scoreAnimFrame = requestAnimationFrame(step);
      }
    }
    _scoreAnimFrame = requestAnimationFrame(step);
  }

  function updateScoreDisplay() {
    if (!_panelEl) return;
    var scoreNum = _panelEl.querySelector(".measurably-score-number");
    if (scoreNum) scoreNum.textContent = _animatedScore;

    var scoreRing = _panelEl.querySelector(".measurably-score-ring-fg");
    if (scoreRing) {
      var circumference = 2 * Math.PI * 28;
      var offset = circumference - (circumference * _animatedScore / 100);
      scoreRing.style.strokeDashoffset = offset;
      scoreRing.style.stroke = scoreColor(_animatedScore);
    }

    // Update collapsed pill
    var pill = _panelEl.querySelector(".measurably-collapsed-pill");
    if (pill) {
      var pillScore = pill.querySelector(".measurably-pill-score");
      if (pillScore) pillScore.textContent = _animatedScore;
    }
  }

  // ---------------------------------------------------------------------------
  // Styles
  // ---------------------------------------------------------------------------

  function injectStyles() {
    if (document.getElementById("measurably-suggest-v2-styles")) return;
    var style = document.createElement("style");
    style.id = "measurably-suggest-v2-styles";
    style.textContent = `
      .measurably-panel-v2 {
        position: fixed;
        z-index: 10000;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        font-size: 13px;
        line-height: 1.4;
        color: #e2e8f0;
        pointer-events: auto;
        transition: opacity 0.25s ease-out;
      }
      .measurably-panel-v2 * { box-sizing: border-box; margin: 0; padding: 0; }

      /* Expanded panel */
      .measurably-expanded {
        width: 300px;
        background: rgba(15, 23, 42, 0.95);
        backdrop-filter: blur(20px) saturate(180%);
        -webkit-backdrop-filter: blur(20px) saturate(180%);
        border: 1px solid rgba(255,255,255,0.08);
        border-radius: 16px;
        box-shadow: 0 20px 60px rgba(0,0,0,0.4), 0 0 0 1px rgba(255,255,255,0.05);
        overflow: hidden;
        transform-origin: bottom right;
        animation: measurably-slide-in 0.3s cubic-bezier(0.16, 1, 0.3, 1);
      }
      @keyframes measurably-slide-in {
        from { opacity: 0; transform: translateY(8px) scale(0.97); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }

      /* Collapsed pill */
      .measurably-collapsed-pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 6px 14px;
        background: rgba(15, 23, 42, 0.92);
        backdrop-filter: blur(16px);
        -webkit-backdrop-filter: blur(16px);
        border: 1px solid rgba(255,255,255,0.1);
        border-radius: 20px;
        cursor: pointer;
        box-shadow: 0 4px 20px rgba(0,0,0,0.3);
        transition: all 0.2s ease;
        animation: measurably-pill-in 0.25s ease-out;
      }
      .measurably-collapsed-pill:hover {
        transform: translateY(-1px);
        box-shadow: 0 6px 24px rgba(0,0,0,0.4);
        border-color: rgba(13,148,136,0.4);
      }
      @keyframes measurably-pill-in {
        from { opacity: 0; transform: scale(0.9); }
        to { opacity: 1; transform: scale(1); }
      }
      .measurably-pill-score {
        font-size: 15px;
        font-weight: 700;
        letter-spacing: -0.02em;
      }
      .measurably-pill-streak {
        font-size: 12px;
        opacity: 0.7;
      }
      .measurably-pill-pulse {
        animation: measurably-pulse 1.5s ease-in-out;
      }
      @keyframes measurably-pulse {
        0%, 100% { transform: scale(1); }
        50% { transform: scale(1.08); }
      }

      /* Header */
      .measurably-header {
        padding: 16px 16px 12px;
        display: flex;
        align-items: center;
        gap: 12px;
        cursor: grab;
        user-select: none;
        border-bottom: 1px solid rgba(255,255,255,0.06);
      }
      .measurably-header:active { cursor: grabbing; }

      /* Score ring */
      .measurably-ring-wrap {
        position: relative;
        width: 64px;
        height: 64px;
        flex-shrink: 0;
      }
      .measurably-ring-wrap svg {
        width: 64px;
        height: 64px;
        transform: rotate(-90deg);
      }
      .measurably-score-ring-bg {
        fill: none;
        stroke: rgba(255,255,255,0.06);
        stroke-width: 4;
      }
      .measurably-score-ring-fg {
        fill: none;
        stroke-width: 4;
        stroke-linecap: round;
        transition: stroke-dashoffset 0.6s cubic-bezier(0.16, 1, 0.3, 1), stroke 0.4s ease;
      }
      .measurably-score-center {
        position: absolute;
        inset: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
      }
      .measurably-score-label {
        font-size: 9px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.08em;
        color: rgba(255,255,255,0.4);
      }
      .measurably-score-number {
        font-size: 22px;
        font-weight: 800;
        letter-spacing: -0.03em;
        line-height: 1;
      }

      /* Score meta (delta + streak) */
      .measurably-score-meta {
        flex: 1;
        min-width: 0;
      }
      .measurably-delta {
        font-size: 12px;
        font-weight: 600;
        margin-bottom: 4px;
      }
      .measurably-delta-positive { color: #10b981; }
      .measurably-delta-negative { color: #ef4444; }
      .measurably-delta-neutral { color: rgba(255,255,255,0.4); }
      .measurably-streak-badge {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        font-size: 11px;
        font-weight: 600;
        color: #f59e0b;
        background: rgba(245,158,11,0.1);
        padding: 2px 8px;
        border-radius: 10px;
      }

      /* Collapse button */
      .measurably-collapse-btn {
        width: 28px;
        height: 28px;
        border-radius: 8px;
        border: none;
        background: rgba(255,255,255,0.06);
        color: rgba(255,255,255,0.5);
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: all 0.15s;
        flex-shrink: 0;
      }
      .measurably-collapse-btn:hover {
        background: rgba(255,255,255,0.12);
        color: #fff;
      }

      /* Dimension chips */
      .measurably-dims {
        padding: 8px 12px 12px;
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 6px;
      }
      .measurably-dim-chip {
        display: flex;
        flex-direction: column;
        align-items: center;
        padding: 8px 4px;
        border-radius: 10px;
        border: 1px solid transparent;
        transition: all 0.2s;
        cursor: default;
      }
      .measurably-dim-chip:hover {
        transform: translateY(-1px);
      }
      .measurably-dim-name {
        font-size: 10px;
        font-weight: 600;
        opacity: 0.7;
        margin-bottom: 2px;
      }
      .measurably-dim-score {
        font-size: 16px;
        font-weight: 700;
        letter-spacing: -0.02em;
      }

      /* Suggestion area */
      .measurably-suggestion {
        padding: 0 12px 12px;
      }
      .measurably-suggestion-card {
        padding: 10px 12px;
        background: rgba(13, 148, 136, 0.08);
        border: 1px solid rgba(13, 148, 136, 0.15);
        border-radius: 10px;
        font-size: 12px;
        line-height: 1.5;
        color: rgba(255,255,255,0.8);
      }
      .measurably-suggestion-icon {
        display: inline;
        color: #14b8a6;
        margin-right: 4px;
      }

      /* Enhance button */
      .measurably-enhance-wrap {
        padding: 0 12px 12px;
      }
      .measurably-enhance-btn {
        width: 100%;
        padding: 10px 16px;
        border: none;
        border-radius: 12px;
        background: linear-gradient(135deg, #0d9488, #06b6d4);
        color: #fff;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        transition: all 0.2s;
        position: relative;
        overflow: hidden;
      }
      .measurably-enhance-btn:hover:not(:disabled) {
        transform: translateY(-1px);
        box-shadow: 0 4px 16px rgba(13,148,136,0.4);
      }
      .measurably-enhance-btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
      .measurably-enhance-btn:active:not(:disabled) {
        transform: translateY(0);
      }
      .measurably-uses-badge {
        font-size: 11px;
        font-weight: 500;
        opacity: 0.8;
        margin-left: 4px;
      }
      .measurably-upgrade-link {
        display: block;
        text-align: center;
        font-size: 11px;
        color: #f59e0b;
        text-decoration: none;
        padding: 8px 12px;
        transition: color 0.15s;
      }
      .measurably-upgrade-link:hover { color: #fbbf24; }

      /* Footer stats */
      .measurably-footer {
        padding: 8px 12px;
        border-top: 1px solid rgba(255,255,255,0.06);
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 10px;
        color: rgba(255,255,255,0.35);
      }
      .measurably-pr { color: #f59e0b; }

      /* Improvement result view */
      .measurably-improve-result {
        padding: 12px;
      }
      .measurably-before-after {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-bottom: 12px;
      }
      .measurably-ba-score {
        font-size: 24px;
        font-weight: 800;
        letter-spacing: -0.03em;
      }
      .measurably-ba-arrow {
        color: rgba(255,255,255,0.3);
        font-size: 16px;
      }
      .measurably-dim-delta {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 6px 0;
        border-bottom: 1px solid rgba(255,255,255,0.04);
        font-size: 12px;
      }
      .measurably-dim-delta:last-child { border-bottom: none; }
      .measurably-action-btns {
        display: flex;
        gap: 6px;
        margin-top: 12px;
      }
      .measurably-action-btn {
        flex: 1;
        padding: 8px 12px;
        border-radius: 10px;
        border: 1px solid rgba(255,255,255,0.1);
        background: rgba(255,255,255,0.04);
        color: #e2e8f0;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        text-align: center;
        transition: all 0.15s;
      }
      .measurably-action-btn:hover {
        background: rgba(255,255,255,0.08);
        border-color: rgba(255,255,255,0.2);
      }
      .measurably-action-btn-primary {
        background: linear-gradient(135deg, #0d9488, #06b6d4);
        border-color: transparent;
        color: #fff;
      }
      .measurably-action-btn-primary:hover {
        box-shadow: 0 2px 12px rgba(13,148,136,0.3);
      }

      /* Loading skeleton */
      .measurably-skeleton {
        background: linear-gradient(90deg, rgba(255,255,255,0.04) 25%, rgba(255,255,255,0.08) 50%, rgba(255,255,255,0.04) 75%);
        background-size: 200% 100%;
        animation: measurably-shimmer 1.5s infinite;
        border-radius: 8px;
      }
      @keyframes measurably-shimmer {
        0% { background-position: 200% 0; }
        100% { background-position: -200% 0; }
      }

      /* Celebration */
      .measurably-celebration {
        position: absolute;
        inset: 0;
        pointer-events: none;
        overflow: hidden;
      }
      .measurably-confetti {
        position: absolute;
        width: 6px;
        height: 6px;
        border-radius: 1px;
        animation: measurably-confetti-fall 1.2s cubic-bezier(0.25, 0.46, 0.45, 0.94) forwards;
      }
      @keyframes measurably-confetti-fall {
        0% { transform: translateY(0) rotate(0deg) scale(1); opacity: 1; }
        100% { transform: translateY(100px) rotate(720deg) scale(0.3); opacity: 0; }
      }

      /* Onboarding tooltip */
      .measurably-tooltip {
        position: absolute;
        background: #0d9488;
        color: #fff;
        padding: 10px 14px;
        border-radius: 10px;
        font-size: 12px;
        line-height: 1.4;
        max-width: 220px;
        box-shadow: 0 8px 30px rgba(0,0,0,0.3);
        z-index: 10001;
        animation: measurably-tooltip-in 0.3s ease-out;
      }
      .measurably-tooltip::after {
        content: "";
        position: absolute;
        border: 6px solid transparent;
      }
      .measurably-tooltip-top::after {
        bottom: -12px;
        left: 50%;
        transform: translateX(-50%);
        border-top-color: #0d9488;
      }
      @keyframes measurably-tooltip-in {
        from { opacity: 0; transform: translateY(-4px); }
        to { opacity: 1; transform: translateY(0); }
      }
      .measurably-tooltip-actions {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-top: 8px;
      }
      .measurably-tooltip-skip {
        font-size: 11px;
        opacity: 0.7;
        cursor: pointer;
        background: none;
        border: none;
        color: #fff;
      }
      .measurably-tooltip-next {
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        background: rgba(255,255,255,0.2);
        border: none;
        color: #fff;
        padding: 4px 12px;
        border-radius: 6px;
      }

      /* Light mode */
      @media (prefers-color-scheme: light) {
        .measurably-expanded {
          background: rgba(255, 255, 255, 0.96);
          border-color: rgba(0,0,0,0.08);
          box-shadow: 0 20px 60px rgba(0,0,0,0.12);
          color: #1e293b;
        }
        .measurably-collapsed-pill {
          background: rgba(255, 255, 255, 0.95);
          border-color: rgba(0,0,0,0.1);
          box-shadow: 0 4px 20px rgba(0,0,0,0.1);
          color: #1e293b;
        }
        .measurably-header { border-bottom-color: rgba(0,0,0,0.06); }
        .measurably-score-ring-bg { stroke: rgba(0,0,0,0.06); }
        .measurably-score-label { color: rgba(0,0,0,0.4); }
        .measurably-score-number { color: #1e293b; }
        .measurably-dim-name { color: rgba(0,0,0,0.5); }
        .measurably-dim-score { color: #1e293b; }
        .measurably-suggestion-card {
          background: rgba(13, 148, 136, 0.05);
          border-color: rgba(13, 148, 136, 0.12);
          color: #475569;
        }
        .measurably-footer { border-top-color: rgba(0,0,0,0.06); color: rgba(0,0,0,0.35); }
        .measurably-collapse-btn { background: rgba(0,0,0,0.04); color: rgba(0,0,0,0.4); }
        .measurably-collapse-btn:hover { background: rgba(0,0,0,0.08); color: #1e293b; }
        .measurably-action-btn { border-color: rgba(0,0,0,0.1); background: rgba(0,0,0,0.02); color: #1e293b; }
        .measurably-action-btn:hover { background: rgba(0,0,0,0.05); }
        .measurably-dim-delta { border-bottom-color: rgba(0,0,0,0.04); color: #475569; }
        .measurably-ba-arrow { color: rgba(0,0,0,0.25); }
        .measurably-delta-neutral { color: rgba(0,0,0,0.35); }
      }
    `;
    document.head.appendChild(style);
  }

  // ---------------------------------------------------------------------------
  // Build panel HTML
  // ---------------------------------------------------------------------------

  function buildExpandedPanel() {
    var score = _lastScore || 0;
    var circumference = 2 * Math.PI * 28;
    var offset = circumference - (circumference * score / 100);
    var color = scoreColor(score);

    var delta = _previousScore != null ? score - _previousScore : 0;
    var deltaClass = delta > 0 ? "measurably-delta-positive" : delta < 0 ? "measurably-delta-negative" : "measurably-delta-neutral";
    var deltaText = delta > 0 ? "\u25B2" + delta + " from last" : delta < 0 ? "\u25BC" + Math.abs(delta) + " from last" : "First prompt";

    // Dimension chips
    var allDims = self.SuggestionEngine ? self.SuggestionEngine.getAllDimensionScores({ dimensions: _lastDimensions || {}, overall: score }) : [];
    var chipsHtml = allDims.map(function (d) {
      var c = dimChipColor(d.score);
      return '<div class="measurably-dim-chip" style="background:' + c.bg + ';border-color:' + c.border + '" title="' + escapeHtml(d.displayName) + ': ' + d.score + '">' +
        '<span class="measurably-dim-name">' + escapeHtml(d.shortName) + '</span>' +
        '<span class="measurably-dim-score" style="color:' + c.text + '">' + Math.round(d.score) + '</span>' +
        '</div>';
    }).join("");

    // Top suggestion
    var suggestions = self.SuggestionEngine ? self.SuggestionEngine.getSuggestions({ dimensions: _lastDimensions || {}, overall: score }, _promptText) : [];
    var suggestionHtml = "";
    if (suggestions.length > 0) {
      var s = suggestions[0];
      suggestionHtml = '<div class="measurably-suggestion"><div class="measurably-suggestion-card">' +
        '<span class="measurably-suggestion-icon">\uD83D\uDCA1</span> ' +
        escapeHtml(s.suggestion) +
        '</div></div>';
    }

    // Enhance button
    var enhanceHtml = "";
    if (_subscriptionTier !== "free" || _freeUsesRemaining > 0) {
      var usesLabel = _subscriptionTier === "free"
        ? '<span class="measurably-uses-badge">' + _freeUsesRemaining + '/' + _freeUsesTotal + '</span>'
        : '';
      enhanceHtml = '<div class="measurably-enhance-wrap">' +
        '<button class="measurably-enhance-btn" data-action="enhance">' +
        '\u2728 Enhance Prompt' + usesLabel +
        '</button></div>';
    } else {
      enhanceHtml = '<a class="measurably-upgrade-link" href="https://measurably.dev/dashboard/settings?upgrade=pro" target="_blank" rel="noopener">' +
        '\uD83D\uDD12 Upgrade for unlimited AI enhances' +
        '</a>';
    }

    // Footer stats
    var prText = _personalRecord > 0 ? ' \u00B7 PR: ' + _personalRecord + ' \u2B50' : '';
    var footerHtml = '<div class="measurably-footer">' +
      '<span>Today: ' + _todayPromptCount + ' prompts' + (_todayBest > 0 ? ' \u00B7 Best: ' + _todayBest : '') + '</span>' +
      (_personalRecord > 0 ? '<span class="measurably-pr">PR: ' + _personalRecord + ' \u2B50</span>' : '') +
      '</div>';

    return '<div class="measurably-expanded">' +
      '<div class="measurably-header" data-action="drag">' +
        '<div class="measurably-ring-wrap">' +
          '<svg viewBox="0 0 64 64">' +
            '<circle class="measurably-score-ring-bg" cx="32" cy="32" r="28"/>' +
            '<circle class="measurably-score-ring-fg" cx="32" cy="32" r="28" ' +
              'stroke-dasharray="' + circumference + '" ' +
              'stroke-dashoffset="' + offset + '" ' +
              'style="stroke:' + color + '"/>' +
          '</svg>' +
          '<div class="measurably-score-center">' +
            '<span class="measurably-score-label">AES</span>' +
            '<span class="measurably-score-number">' + score + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="measurably-score-meta">' +
          '<div class="measurably-delta ' + deltaClass + '">' + deltaText + '</div>' +
          (_streak > 0 ? '<div class="measurably-streak-badge">\uD83D\uDD25 ' + _streak + '</div>' : '') +
        '</div>' +
        '<button class="measurably-collapse-btn" data-action="collapse" title="Collapse">' +
          '<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M11 5L7 9L3 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
        '</button>' +
      '</div>' +
      '<div class="measurably-dims">' + chipsHtml + '</div>' +
      suggestionHtml +
      enhanceHtml +
      footerHtml +
      '</div>';
  }

  function buildCollapsedPill() {
    var score = _lastScore || 0;
    var streakHtml = _streak > 0 ? '<span class="measurably-pill-streak">\uD83D\uDD25' + _streak + '</span>' : '';
    return '<div class="measurably-collapsed-pill" data-action="expand">' +
      '<span class="measurably-pill-score" style="color:' + scoreColor(score) + '">' + score + '</span>' +
      streakHtml +
      '</div>';
  }

  function buildImproveResult() {
    var before = _lastScore || 0;
    var after = _improvedScore || 0;
    var delta = after - before;
    var deltaColor = delta > 0 ? "#10b981" : delta < 0 ? "#ef4444" : "rgba(255,255,255,0.4)";

    var dimDeltasHtml = "";
    if (_lastDimensions && _improvedDimensions) {
      var keys = Object.keys(_improvedDimensions);
      for (var i = 0; i < keys.length; i++) {
        var key = keys[i];
        var oldVal = 0;
        var dim = _lastDimensions[key];
        if (dim != null) oldVal = Math.round(typeof dim === "object" ? dim.score : dim);
        var newVal = Math.round(typeof _improvedDimensions[key] === "object" ? _improvedDimensions[key].score : _improvedDimensions[key]);
        var d = newVal - oldVal;
        if (d === 0) continue;
        var meta = self.SuggestionEngine ? self.SuggestionEngine.DIMENSION_META[key] : null;
        var name = meta ? meta.shortName : key.slice(0, 6);
        dimDeltasHtml += '<div class="measurably-dim-delta">' +
          '<span>' + escapeHtml(name) + '</span>' +
          '<span>' + oldVal + ' \u2192 ' + newVal +
          ' <span style="color:' + (d > 0 ? "#10b981" : "#ef4444") + ';font-weight:700">' +
          (d > 0 ? "\u25B2" : "\u25BC") + Math.abs(d) + '</span></span>' +
          '</div>';
      }
    }

    return '<div class="measurably-expanded">' +
      '<div class="measurably-header" data-action="drag">' +
        '<div class="measurably-ring-wrap">' +
          '<svg viewBox="0 0 64 64">' +
            '<circle class="measurably-score-ring-bg" cx="32" cy="32" r="28"/>' +
            '<circle class="measurably-score-ring-fg" cx="32" cy="32" r="28" ' +
              'stroke-dasharray="' + (2 * Math.PI * 28) + '" ' +
              'stroke-dashoffset="' + (2 * Math.PI * 28 - (2 * Math.PI * 28 * after / 100)) + '" ' +
              'style="stroke:' + scoreColor(after) + '"/>' +
          '</svg>' +
          '<div class="measurably-score-center">' +
            '<span class="measurably-score-label">AES</span>' +
            '<span class="measurably-score-number">' + after + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="measurably-score-meta">' +
          '<div style="font-size:14px;font-weight:700;color:' + deltaColor + '">' +
          (delta > 0 ? "\u25B2" + delta + " improvement!" : delta < 0 ? "\u25BC" + Math.abs(delta) : "No change") +
          '</div>' +
        '</div>' +
        '<button class="measurably-collapse-btn" data-action="collapse" title="Collapse">' +
          '<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M11 5L7 9L3 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
        '</button>' +
      '</div>' +
      '<div class="measurably-improve-result">' +
        '<div class="measurably-improve-method" style="text-align:center;margin-bottom:6px;font-size:11px;font-weight:600;letter-spacing:0.5px">' +
          (_isLocalImprovement
            ? '<span style="color:#f59e0b">\u26A1 Quick Improve</span>'
            : '<span style="color:#0d9488">\u2728 AI Enhanced</span>') +
        '</div>' +
        '<div class="measurably-before-after">' +
          '<span class="measurably-ba-score" style="color:rgba(255,255,255,0.4)">' + before + '</span>' +
          '<span class="measurably-ba-arrow">\u2192</span>' +
          '<span class="measurably-ba-score" style="color:' + scoreColor(after) + '">' + after + '</span>' +
        '</div>' +
        dimDeltasHtml +
        '<div class="measurably-action-btns">' +
          '<button class="measurably-action-btn measurably-action-btn-primary" data-action="apply">Apply to Prompt</button>' +
          '<button class="measurably-action-btn" data-action="undo">Undo</button>' +
        '</div>' +
      '</div>' +
      '</div>';
  }

  function buildLoadingPanel() {
    return '<div class="measurably-expanded">' +
      '<div class="measurably-header">' +
        '<div class="measurably-ring-wrap">' +
          '<div class="measurably-skeleton" style="width:64px;height:64px;border-radius:50%"></div>' +
        '</div>' +
        '<div class="measurably-score-meta">' +
          '<div class="measurably-skeleton" style="width:100px;height:14px;margin-bottom:6px"></div>' +
          '<div class="measurably-skeleton" style="width:60px;height:12px"></div>' +
        '</div>' +
      '</div>' +
      '<div class="measurably-dims">' +
        '<div class="measurably-skeleton" style="height:52px"></div>'.repeat(6) +
      '</div>' +
      '<div style="padding:0 12px 12px">' +
        '<div class="measurably-skeleton" style="height:40px;border-radius:12px"></div>' +
      '</div>' +
      '</div>';
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  function render() {
    if (!_panelEl) return;

    if (_loading) {
      _panelEl.innerHTML = buildLoadingPanel();
      return;
    }

    if (_collapsed) {
      _panelEl.innerHTML = buildCollapsedPill();
    } else if (_showingImproveResult) {
      _panelEl.innerHTML = buildImproveResult();
    } else {
      _panelEl.innerHTML = buildExpandedPanel();
    }

    bindActions();
  }

  function bindActions() {
    if (!_panelEl) return;

    // Collapse/expand
    _panelEl.querySelectorAll("[data-action=collapse]").forEach(function (el) {
      el.addEventListener("click", function (e) { e.stopPropagation(); collapse(); });
    });
    _panelEl.querySelectorAll("[data-action=expand]").forEach(function (el) {
      el.addEventListener("click", function (e) { e.stopPropagation(); expand(); });
    });

    // Enhance
    _panelEl.querySelectorAll("[data-action=enhance]").forEach(function (el) {
      el.addEventListener("click", function (e) {
        e.stopPropagation();
        handleEnhance();
      });
    });

    // Apply / Undo
    _panelEl.querySelectorAll("[data-action=apply]").forEach(function (el) {
      el.addEventListener("click", function (e) { e.stopPropagation(); applyImprovement(); });
    });
    _panelEl.querySelectorAll("[data-action=undo]").forEach(function (el) {
      el.addEventListener("click", function (e) { e.stopPropagation(); undoImprovement(); });
    });

    // Drag
    var dragHeader = _panelEl.querySelector("[data-action=drag]");
    if (dragHeader) {
      dragHeader.addEventListener("mousedown", startDrag);
      dragHeader.addEventListener("touchstart", startDragTouch, { passive: false });
    }
  }

  // ---------------------------------------------------------------------------
  // Drag
  // ---------------------------------------------------------------------------

  function startDrag(e) {
    if (e.target.closest("[data-action=collapse]") || e.target.closest("[data-action=enhance]")) return;
    _isDragging = true;
    _dragOffsetX = e.clientX - _panelEl.getBoundingClientRect().left;
    _dragOffsetY = e.clientY - _panelEl.getBoundingClientRect().top;
    document.addEventListener("mousemove", onDrag);
    document.addEventListener("mouseup", stopDrag);
    e.preventDefault();
  }

  function startDragTouch(e) {
    if (e.target.closest("[data-action=collapse]") || e.target.closest("[data-action=enhance]")) return;
    _isDragging = true;
    var touch = e.touches[0];
    _dragOffsetX = touch.clientX - _panelEl.getBoundingClientRect().left;
    _dragOffsetY = touch.clientY - _panelEl.getBoundingClientRect().top;
    document.addEventListener("touchmove", onDragTouch, { passive: false });
    document.addEventListener("touchend", stopDrag);
    e.preventDefault();
  }

  function onDrag(e) {
    if (!_isDragging) return;
    moveTo(e.clientX - _dragOffsetX, e.clientY - _dragOffsetY);
  }

  function onDragTouch(e) {
    if (!_isDragging) return;
    var touch = e.touches[0];
    moveTo(touch.clientX - _dragOffsetX, touch.clientY - _dragOffsetY);
    e.preventDefault();
  }

  function moveTo(x, y) {
    _userDragged = true;
    _panelEl.style.left = Math.max(0, Math.min(x, window.innerWidth - 80)) + "px";
    _panelEl.style.top = Math.max(0, Math.min(y, window.innerHeight - 80)) + "px";
    _panelEl.style.right = "auto";
    _panelEl.style.bottom = "auto";
    saveDragPosition();
  }

  function stopDrag() {
    _isDragging = false;
    document.removeEventListener("mousemove", onDrag);
    document.removeEventListener("mouseup", stopDrag);
    document.removeEventListener("touchmove", onDragTouch);
    document.removeEventListener("touchend", stopDrag);
  }

  function saveDragPosition() {
    try {
      chrome.storage.local.set({
        measurably_panel_pos: {
          left: _panelEl.style.left,
          top: _panelEl.style.top,
        }
      });
    } catch (e) {}
  }

  function restoreDragPosition() {
    try {
      chrome.storage.local.get("measurably_panel_pos", function (data) {
        if (data.measurably_panel_pos && data.measurably_panel_pos.left) {
          _panelEl.style.left = data.measurably_panel_pos.left;
          _panelEl.style.top = data.measurably_panel_pos.top;
          _panelEl.style.right = "auto";
          _panelEl.style.bottom = "auto";
          _userDragged = true;
        }
      });
    } catch (e) {}
  }

  // ---------------------------------------------------------------------------
  // Gamification data
  // ---------------------------------------------------------------------------

  function loadGamificationData() {
    try {
      chrome.runtime.sendMessage({ type: "GET_TODAY_STATS" }, function (resp) {
        if (chrome.runtime.lastError || !resp) return;
        _todayPromptCount = resp.promptCount || 0;
        _todayBest = resp.bestScore || 0;
      });
      chrome.runtime.sendMessage({ type: "GET_GAMIFICATION" }, function (resp) {
        if (chrome.runtime.lastError || !resp) return;
        _streak = resp.streak || 0;
      });
      chrome.storage.local.get("measurably_personal_record", function (data) {
        _personalRecord = data.measurably_personal_record || 0;
      });
    } catch (e) {}
  }

  function checkNewRecord(score) {
    if (score > _personalRecord) {
      _personalRecord = score;
      try {
        chrome.storage.local.set({ measurably_personal_record: score });
      } catch (e) {}
      showCelebration(true);
      return;
    }
    if (score > _todayBest) {
      _todayBest = score;
      showCelebration(false);
    }
  }

  function showCelebration(isRecord) {
    if (!_panelEl) return;
    var celebEl = document.createElement("div");
    celebEl.className = "measurably-celebration";
    var colors = isRecord ? ["#f59e0b", "#fbbf24", "#10b981", "#06b6d4"] : ["#10b981", "#06b6d4", "#14b8a6"];
    for (var i = 0; i < 20; i++) {
      var conf = document.createElement("div");
      conf.className = "measurably-confetti";
      conf.style.left = Math.random() * 100 + "%";
      conf.style.top = "-10px";
      conf.style.background = colors[Math.floor(Math.random() * colors.length)];
      conf.style.animationDelay = (Math.random() * 0.4) + "s";
      conf.style.transform = "rotate(" + Math.random() * 360 + "deg)";
      celebEl.appendChild(conf);
    }
    var expanded = _panelEl.querySelector(".measurably-expanded");
    if (expanded) {
      expanded.style.position = "relative";
      expanded.appendChild(celebEl);
    }
    setTimeout(function () { celebEl.remove(); }, 2000);
  }

  // ---------------------------------------------------------------------------
  // Free AI uses
  // ---------------------------------------------------------------------------

  function loadFreeUses() {
    try {
      chrome.runtime.sendMessage({ type: "GET_AUTH_STATUS" }, function (resp) {
        if (chrome.runtime.lastError || !resp || !resp.authenticated) return;
        chrome.runtime.sendMessage({ type: "GET_SUBSCRIPTION_TIER" }, function (tierResp) {
          if (chrome.runtime.lastError) return;
          _subscriptionTier = (tierResp && tierResp.tier) || "free";
          _authenticated = true;
          // Fetch free uses
          if (_subscriptionTier === "free") {
            chrome.runtime.sendMessage({ type: "GET_FREE_AI_USES" }, function (usesResp) {
              if (chrome.runtime.lastError || !usesResp) return;
              _freeUsesRemaining = usesResp.remaining != null ? usesResp.remaining : 3;
              _freeUsesTotal = usesResp.total || 3;
              render();
            });
          }
        });
      });
    } catch (e) {}
  }

  // ---------------------------------------------------------------------------
  // Enhance flow
  // ---------------------------------------------------------------------------

  function handleEnhance() {
    if (_loading || !_inputEl) return;

    var text = extractInputText();
    if (!text || text.length < 5) return;

    _originalText = text;
    _loading = true;
    render();

    chrome.runtime.sendMessage({
      type: "AI_REWRITE",
      prompt: text,
      tool: self._measurablyToolName || "unknown",
      scoreBefore: _lastScore,
    }, function (resp) {
      _loading = false;
      if (chrome.runtime.lastError || !resp || resp.error) {
        // AI rewrite failed — fall back to local PromptImprover
        _tryLocalImprove(text);
        return;
      }

      if (resp.rewritten) {
        _rewrittenText = resp.rewritten;
        _isLocalImprovement = false;
        _improved = true;
        _showingImproveResult = true;

        // Score the rewritten prompt
        if (self.PromptScorer) {
          var newScore = self.PromptScorer.scorePrompt(resp.rewritten);
          _improvedScore = newScore.overall;
          _improvedDimensions = newScore.dimensions;
        }

        // AI score from server
        if (resp.aiScore) {
          _improvedScore = resp.aiScore.overall || _improvedScore;
          _improvedDimensions = resp.aiScore;
        }

        // Decrement free uses optimistically
        if (_subscriptionTier === "free") {
          _freeUsesRemaining = Math.max(0, _freeUsesRemaining - 1);
        }

        render();

        // Telemetry
        try {
          chrome.runtime.sendMessage({
            type: "SUGGESTION_EVENT",
            event: "ai_enhance_used",
            data: { before: _lastScore, after: _improvedScore }
          });
        } catch (e) {}
      } else {
        // Server returned no rewritten text — fall back to local
        _tryLocalImprove(text);
      }
    });
  }

  function _tryLocalImprove(text) {
    if (self.PromptImprover) {
      var localResult = self.PromptImprover.improve(
        text,
        { dimensions: _lastDimensions || {}, overall: _lastScore || 0 },
        self._measurablyToolName
      );
      if (localResult && localResult.improved) {
        _rewrittenText = localResult.improved;
        _isLocalImprovement = true;
        _improved = true;
        _showingImproveResult = true;
        if (self.PromptScorer) {
          var newScore = self.PromptScorer.scorePrompt(localResult.improved);
          _improvedScore = newScore.overall;
          _improvedDimensions = newScore.dimensions;
        }
        render();
        return;
      }
    }
    // Both AI and local failed
    showToast("Could not improve prompt. Try adding more detail.");
    render();
  }

  function applyImprovement() {
    if (!_inputEl || !_improved || !_rewrittenText) return;

    setInputText(_rewrittenText);
    _showingImproveResult = false;
    render();

    for (var i = 0; i < _acceptCallbacks.length; i++) {
      try { _acceptCallbacks[i](_rewrittenText); } catch (e) {}
    }
  }

  function undoImprovement() {
    if (!_inputEl || !_originalText) return;
    setInputText(_originalText);
    _showingImproveResult = false;
    _improved = false;
    _improvedScore = null;
    _improvedDimensions = null;
    _rewrittenText = null;
    _isLocalImprovement = false;
    render();
  }

  // ---------------------------------------------------------------------------
  // Input helpers
  // ---------------------------------------------------------------------------

  function extractInputText() {
    if (!_inputEl) return "";
    if (_inputEl.tagName === "TEXTAREA" || _inputEl.tagName === "INPUT") {
      return _inputEl.value || "";
    }
    return _inputEl.innerText || _inputEl.textContent || "";
  }

  function setInputText(text) {
    if (!_inputEl) return;
    if (_inputEl.tagName === "TEXTAREA" || _inputEl.tagName === "INPUT") {
      _inputEl.value = text;
      _inputEl.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      _inputEl.innerText = text;
      _inputEl.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }

  // ---------------------------------------------------------------------------
  // Onboarding
  // ---------------------------------------------------------------------------

  function checkOnboarding() {
    try {
      chrome.storage.local.get("measurably_onboarding_done", function (data) {
        if (!data.measurably_onboarding_done) {
          startOnboarding();
        }
      });
    } catch (e) {}
  }

  function startOnboarding() {
    _onboardingStep = 0;
    showOnboardingStep();
  }

  function showOnboardingStep() {
    removeTooltip();
    if (_onboardingStep < 0 || _onboardingStep > 2 || !_panelEl) {
      completeOnboarding();
      return;
    }

    var steps = [
      { text: "This is your live AES score \u2014 it updates as you type", target: ".measurably-ring-wrap" },
      { text: "Click Enhance to let AI improve your prompt", target: ".measurably-enhance-btn" },
      { text: "Track your streak and beat your personal record!", target: ".measurably-footer" },
    ];

    var step = steps[_onboardingStep];
    var targetEl = _panelEl.querySelector(step.target);
    if (!targetEl) {
      _onboardingStep++;
      showOnboardingStep();
      return;
    }

    var tooltip = document.createElement("div");
    tooltip.className = "measurably-tooltip measurably-tooltip-top";
    tooltip.id = "measurably-onboard-tooltip";
    tooltip.innerHTML = '<div>' + escapeHtml(step.text) + '</div>' +
      '<div class="measurably-tooltip-actions">' +
        '<button class="measurably-tooltip-skip" data-action="skip-onboard">Skip</button>' +
        '<span style="font-size:10px;opacity:0.5">' + (_onboardingStep + 1) + '/3</span>' +
        '<button class="measurably-tooltip-next" data-action="next-onboard">' + (_onboardingStep === 2 ? "Done" : "Next") + '</button>' +
      '</div>';

    // Position above the target
    var rect = targetEl.getBoundingClientRect();
    var panelRect = _panelEl.getBoundingClientRect();
    tooltip.style.left = (rect.left - panelRect.left + rect.width / 2 - 110) + "px";
    tooltip.style.bottom = (panelRect.bottom - rect.top + 12) + "px";

    var expanded = _panelEl.querySelector(".measurably-expanded");
    if (expanded) {
      expanded.style.position = "relative";
      expanded.appendChild(tooltip);
    }

    // Highlight target
    targetEl.style.boxShadow = "0 0 0 2px #0d9488, 0 0 16px rgba(13,148,136,0.3)";
    targetEl.style.borderRadius = "8px";

    tooltip.querySelector("[data-action=skip-onboard]").addEventListener("click", completeOnboarding);
    tooltip.querySelector("[data-action=next-onboard]").addEventListener("click", function () {
      targetEl.style.boxShadow = "";
      _onboardingStep++;
      showOnboardingStep();
    });
  }

  function removeTooltip() {
    var existing = document.getElementById("measurably-onboard-tooltip");
    if (existing) existing.remove();
  }

  function completeOnboarding() {
    _onboardingStep = -1;
    removeTooltip();
    try {
      chrome.storage.local.set({ measurably_onboarding_done: true });
    } catch (e) {}
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  function collapse() {
    _collapsed = true;
    _showingImproveResult = false;
    render();
  }

  function expand() {
    _collapsed = false;
    render();
    // Check onboarding on first expand
    if (_onboardingStep === -1) {
      setTimeout(checkOnboarding, 500);
    }
  }

  function updateScore(score, dimensions) {
    _previousScore = _lastScore;
    _lastScore = score;
    _lastDimensions = dimensions;
    _animatedScore = _previousScore || 0;
    _showingImproveResult = false;
    _improved = false;
    _todayPromptCount++;

    // Check records
    checkNewRecord(score);

    render();
    animateScoreTo(score, 600);

    // Pulse the collapsed pill
    if (_collapsed) {
      var pill = _panelEl && _panelEl.querySelector(".measurably-collapsed-pill");
      if (pill) {
        pill.classList.remove("measurably-pill-pulse");
        void pill.offsetWidth; // trigger reflow
        pill.classList.add("measurably-pill-pulse");
      }
    }
  }

  function setPromptText(text) {
    _promptText = text || "";
  }

  function show(inputEl, containerEl) {
    _inputEl = inputEl;
    _containerEl = containerEl;

    injectStyles();

    if (!_panelEl) {
      _panelEl = document.createElement("div");
      _panelEl.className = "measurably-panel-v2";
      document.body.appendChild(_panelEl);

      // Default position: bottom-right
      _panelEl.style.right = "16px";
      _panelEl.style.bottom = "80px";

      restoreDragPosition();
      loadGamificationData();
      loadFreeUses();
    }

    _visible = true;
    _panelEl.style.display = "";
    _panelEl.style.opacity = "1";
    render();
  }

  function hide() {
    if (_panelEl) {
      _panelEl.style.opacity = "0";
      setTimeout(function () {
        if (_panelEl) _panelEl.style.display = "none";
      }, 250);
    }
    _visible = false;
  }

  function onAcceptCallback(cb) {
    _acceptCallbacks.push(cb);
  }

  function setTier(tier) {
    _subscriptionTier = tier || "free";
  }

  function setAuthenticated(val) {
    _authenticated = !!val;
  }

  function cleanup() {
    if (_panelEl) {
      _panelEl.remove();
      _panelEl = null;
    }
    _visible = false;
    removeTooltip();
  }

  // ---------------------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------------------

  var SuggestionPanel = {
    // New API
    updateScore: updateScore,
    setPromptText: setPromptText,
    show: show,
    hide: hide,
    collapse: collapse,
    expand: expand,
    onAcceptCallback: onAcceptCallback,
    setTier: setTier,
    setAuthenticated: setAuthenticated,
    cleanup: cleanup,
    // Backward compat for _base.js (init/update/onAccept)
    init: function (containerEl, inputEl) { show(inputEl, containerEl); },
    update: function (scoreResult, text) {
      setPromptText(text);
      updateScore(scoreResult.overall, scoreResult.dimensions);
    },
    onAccept: onAcceptCallback,
  };

  if (typeof globalThis !== "undefined") globalThis.SuggestionPanel = SuggestionPanel;
  if (typeof self !== "undefined") self.SuggestionPanel = SuggestionPanel;
})();
