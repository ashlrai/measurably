/**
 * Measurably Suggestion Panel UI v3 — Premium Redesign
 *
 * Features:
 * - 340px expanded panel with Inter font, animated AES ring, progress bars
 * - Input-anchored positioning (above/below prompt input)
 * - Collapsed score orb (42x42 circle)
 * - Before/After improvement view with SVG icons
 * - Gamification: streak counter, daily best, personal records
 * - First-use onboarding tooltip tour
 * - Smooth score animations with spring easing
 * - Free AI uses counter (3/week for free users)
 * - No emojis — all SVG icons
 *
 * Exported via self.SuggestionPanel.
 */

(function () {
  if (self._measurablySuggestionUILoaded) return;
  self._measurablySuggestionUILoaded = true;
  "use strict";

  var TAG = "[Measurably][SuggestUI]";

  // ---------------------------------------------------------------------------
  // SVG Icons (14x14 viewBox)
  // ---------------------------------------------------------------------------

  var SVG_ICONS = {
    wand: '<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M10.5 1.5L12.5 3.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M1.5 12.5L9.5 4.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M9.5 2.5L11.5 4.5L9.5 4.5L9.5 2.5Z" fill="currentColor"/><circle cx="3" cy="2.5" r="0.75" fill="currentColor"/><circle cx="5.5" cy="1" r="0.75" fill="currentColor"/><circle cx="12.5" cy="6" r="0.75" fill="currentColor"/></svg>',
    flame: '<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M7 1C7 1 4 4.5 4 7.5C4 9.5 5.3 11 7 11C8.7 11 10 9.5 10 7.5C10 4.5 7 1 7 1Z" fill="currentColor" opacity="0.9"/><path d="M7 6C7 6 5.8 7.5 5.8 8.8C5.8 9.6 6.3 10.2 7 10.2C7.7 10.2 8.2 9.6 8.2 8.8C8.2 7.5 7 6 7 6Z" fill="currentColor" opacity="0.4"/></svg>',
    lock: '<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><rect x="3" y="6" width="8" height="6" rx="1.5" stroke="currentColor" stroke-width="1.3"/><path d="M5 6V4.5C5 3.4 5.9 2.5 7 2.5C8.1 2.5 9 3.4 9 4.5V6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><circle cx="7" cy="9" r="1" fill="currentColor"/></svg>',
    star: '<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M7 1L8.8 4.6L12.8 5.2L9.9 8L10.6 12L7 10.1L3.4 12L4.1 8L1.2 5.2L5.2 4.6L7 1Z" fill="currentColor"/></svg>',
    bolt: '<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M7.5 1L3 8H6.5L6 13L11 6H7.5L7.5 1Z" fill="currentColor"/></svg>',
    arrowUp: '<svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M5 2L8 6H2L5 2Z" fill="currentColor"/></svg>',
    arrowDown: '<svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M5 8L2 4H8L5 8Z" fill="currentColor"/></svg>',
    chevronDown: '<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M3.5 5.25L7 8.75L10.5 5.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    crosshair: '<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><circle cx="7" cy="7" r="4.5" stroke="currentColor" stroke-width="1.2"/><circle cx="7" cy="7" r="1" fill="currentColor"/><line x1="7" y1="0.5" x2="7" y2="3" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><line x1="7" y1="11" x2="7" y2="13.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><line x1="0.5" y1="7" x2="3" y2="7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><line x1="11" y1="7" x2="13.5" y2="7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>',
  };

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
  var _enhanceLoading = false;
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

  // Positioning
  var _scrollThrottleTimer = null;
  var _resizeThrottleTimer = null;

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function escapeHtml(str) {
    var div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }

  function showToast(msg, type) {
    type = type || "info";
    var bg = type === "error" ? "rgba(239,68,68,0.92)" : "rgba(8,10,18,0.92)";
    var el = document.createElement("div");
    el.className = "measurably-toast";
    el.textContent = msg;
    el.style.cssText = "position:fixed;bottom:80px;right:24px;z-index:10001;background:" + bg + ";color:#e2e8f0;padding:10px 18px;border-radius:12px;font-size:13px;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;box-shadow:0 12px 32px rgba(0,0,0,0.4);border:1px solid rgba(255,255,255,0.06);opacity:0;transition:opacity 0.3s";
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

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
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
      var circumference = 2 * Math.PI * 24;
      var offset = circumference - (circumference * _animatedScore / 100);
      scoreRing.style.strokeDashoffset = offset;
      scoreRing.style.stroke = scoreColor(_animatedScore);
    }

    // Update collapsed orb
    var orb = _panelEl.querySelector(".measurably-orb");
    if (orb) {
      var orbScore = orb.querySelector(".measurably-orb-score");
      if (orbScore) orbScore.textContent = _animatedScore;
      orb.style.borderColor = scoreColor(_animatedScore);
    }
  }

  // ---------------------------------------------------------------------------
  // Styles
  // ---------------------------------------------------------------------------

  var _fontLoaded = false;
  function loadInterFont() {
    if (_fontLoaded) return;
    _fontLoaded = true;
    if (!document.getElementById("measurably-inter-font")) {
      var link = document.createElement("link");
      link.id = "measurably-inter-font";
      link.rel = "stylesheet";
      link.href = "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap";
      document.head.appendChild(link);
    }
  }

  function injectStyles() {
    if (document.getElementById("measurably-suggest-v2-styles")) return;
    var style = document.createElement("style");
    style.id = "measurably-suggest-v2-styles";
    style.textContent = `
      .measurably-panel-v2 {
        position: fixed;
        z-index: 10000;
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        font-size: 13px;
        line-height: 1.4;
        color: #e2e8f0;
        pointer-events: auto;
        transition: opacity 0.25s ease-out;
      }
      .measurably-panel-v2 * { box-sizing: border-box; margin: 0; padding: 0; }

      /* Expanded panel */
      .measurably-expanded {
        width: 340px;
        background: rgba(8, 10, 18, 0.92);
        backdrop-filter: blur(24px) saturate(150%);
        -webkit-backdrop-filter: blur(24px) saturate(150%);
        border: 1px solid rgba(255,255,255,0.06);
        border-radius: 20px;
        box-shadow: 0 24px 48px -12px rgba(0,0,0,0.5), 0 0 0 0.5px rgba(255,255,255,0.06);
        overflow: visible;
        transform-origin: bottom center;
        animation: measurably-slide-in 0.28s cubic-bezier(0.34, 1.56, 0.64, 1);
        position: relative;
      }

      /* Caret arrow pointing toward input */
      .measurably-expanded::after {
        content: "";
        position: absolute;
        bottom: -8px;
        left: 50%;
        transform: translateX(-50%);
        width: 0;
        height: 0;
        border-left: 8px solid transparent;
        border-right: 8px solid transparent;
        border-top: 8px solid rgba(8, 10, 18, 0.92);
      }
      .measurably-expanded.measurably-caret-top::after {
        bottom: auto;
        top: -8px;
        border-top: none;
        border-bottom: 8px solid rgba(8, 10, 18, 0.92);
      }

      @keyframes measurably-slide-in {
        from { opacity: 0; transform: translateY(6px) scale(0.97); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }

      /* Collapsed orb */
      .measurably-orb {
        width: 42px;
        height: 42px;
        border-radius: 50%;
        background: rgba(8, 10, 18, 0.92);
        backdrop-filter: blur(24px);
        -webkit-backdrop-filter: blur(24px);
        border: 2px solid #10b981;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        box-shadow: 0 8px 24px rgba(0,0,0,0.3), 0 0 0 0.5px rgba(255,255,255,0.06);
        transition: transform 0.2s ease, box-shadow 0.2s ease;
        animation: measurably-orb-in 0.25s cubic-bezier(0.34, 1.56, 0.64, 1);
        position: relative;
      }
      .measurably-orb:hover {
        transform: scale(1.06);
      }
      @keyframes measurably-orb-in {
        from { opacity: 0; transform: scale(0.8); }
        to { opacity: 1; transform: scale(1); }
      }
      .measurably-orb-score {
        font-size: 15px;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        line-height: 1;
      }
      .measurably-orb-pulse {
        animation: measurably-orb-pulse 0.8s cubic-bezier(0.34, 1.56, 0.64, 1);
      }
      @keyframes measurably-orb-pulse {
        0%, 100% { transform: scale(1); }
        40% { transform: scale(1.1); }
      }
      .measurably-orb-streak {
        position: absolute;
        top: -4px;
        right: -4px;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background: #f59e0b;
        color: #fff;
        font-size: 9px;
        font-weight: 700;
        display: flex;
        align-items: center;
        justify-content: center;
        line-height: 1;
      }

      /* Header */
      .measurably-header {
        padding: 16px 16px 12px;
        display: flex;
        align-items: center;
        gap: 12px;
        cursor: grab;
        user-select: none;
      }
      .measurably-header:active { cursor: grabbing; }

      /* Score ring */
      .measurably-ring-wrap {
        position: relative;
        width: 56px;
        height: 56px;
        flex-shrink: 0;
      }
      .measurably-ring-wrap svg {
        width: 56px;
        height: 56px;
        transform: rotate(-90deg);
      }
      .measurably-score-ring-bg {
        fill: none;
        stroke: rgba(255,255,255,0.06);
        stroke-width: 3.5;
      }
      .measurably-score-ring-fg {
        fill: none;
        stroke-width: 3.5;
        stroke-linecap: round;
        transition: stroke-dashoffset 0.6s cubic-bezier(0.34, 1.56, 0.64, 1), stroke 0.4s ease;
      }
      .measurably-score-center {
        position: absolute;
        inset: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
      }
      .measurably-score-number {
        font-size: 20px;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        line-height: 1;
      }

      /* Score meta (delta + streak) */
      .measurably-score-meta {
        flex: 1;
        min-width: 0;
      }
      .measurably-score-title {
        font-size: 12px;
        font-weight: 500;
        color: rgba(255,255,255,0.45);
        margin-bottom: 4px;
      }
      .measurably-delta {
        font-size: 12px;
        font-weight: 600;
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .measurably-delta-positive { color: #10b981; }
      .measurably-delta-negative { color: #ef4444; }
      .measurably-delta-neutral { color: rgba(255,255,255,0.4); }
      .measurably-delta svg { flex-shrink: 0; }
      .measurably-streak-pill {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        font-size: 11px;
        font-weight: 600;
        color: #f59e0b;
        background: rgba(245,158,11,0.1);
        padding: 2px 7px;
        border-radius: 8px;
      }
      .measurably-streak-pill svg { color: #f59e0b; }

      /* Collapse button */
      .measurably-collapse-btn {
        width: 26px;
        height: 26px;
        border-radius: 50%;
        border: none;
        background: rgba(255,255,255,0.04);
        color: rgba(255,255,255,0.5);
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: all 0.15s;
        flex-shrink: 0;
      }
      .measurably-collapse-btn:hover {
        background: rgba(255,255,255,0.1);
        color: #fff;
      }

      /* Reset position button — hidden until user drags */
      .measurably-reset-pos-btn {
        display: none;
      }
      .measurably-panel--dragged .measurably-reset-pos-btn {
        display: flex;
      }

      /* Dimension progress bars */
      .measurably-dims {
        padding: 6px 16px 14px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .measurably-dim-row {
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .measurably-dim-label-row {
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .measurably-dim-icon {
        flex-shrink: 0;
        width: 12px;
        height: 12px;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .measurably-dim-icon svg {
        width: 12px;
        height: 12px;
      }
      .measurably-dim-name {
        font-size: 11px;
        font-weight: 500;
        color: rgba(255,255,255,0.5);
        flex: 1;
      }
      .measurably-dim-score {
        font-size: 11px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
      }
      .measurably-dim-bar-track {
        width: 100%;
        height: 3px;
        border-radius: 1.5px;
        background: rgba(255,255,255,0.04);
        overflow: hidden;
      }
      .measurably-dim-bar-fill {
        height: 100%;
        border-radius: 1.5px;
        width: 0%;
        transition: width 600ms cubic-bezier(0.34, 1.56, 0.64, 1);
      }
      .measurably-dim-bar-pulse {
        animation: measurably-bar-pulse 2s ease-in-out infinite;
      }
      @keyframes measurably-bar-pulse {
        0%, 100% { opacity: 1; }
        50% { opacity: 0.7; }
      }

      /* Suggestion coach card */
      .measurably-coach-card {
        padding: 14px 16px;
        margin: 0 16px 12px;
        background: rgba(13, 148, 136, 0.05);
        border: 1px solid rgba(13, 148, 136, 0.08);
        border-radius: 14px;
        animation: measurably-card-in 0.25s ease-out 0.15s both;
      }
      @keyframes measurably-card-in {
        from { opacity: 0; transform: translateY(4px); }
        to { opacity: 1; transform: translateY(0); }
      }
      .measurably-coach-dim {
        font-size: 10px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        display: flex;
        align-items: center;
        gap: 5px;
        margin-bottom: 6px;
      }
      .measurably-coach-dim svg {
        width: 12px;
        height: 12px;
      }
      .measurably-coach-text {
        font-size: 13px;
        font-weight: 400;
        color: rgba(255,255,255,0.8);
        line-height: 1.55;
      }
      .measurably-coach-secondary {
        font-size: 11.5px;
        font-weight: 400;
        color: rgba(255,255,255,0.35);
        line-height: 1.5;
        margin-top: 8px;
        padding-left: 10px;
        border-left: 2px solid currentColor;
      }
      .measurably-coach-good {
        font-size: 13px;
        font-weight: 500;
        color: #10b981;
        line-height: 1.55;
      }

      /* Enhance button */
      .measurably-enhance-wrap {
        padding: 0 16px 12px;
      }
      .measurably-enhance-btn {
        width: 100%;
        padding: 11px 16px;
        border: none;
        border-radius: 12px;
        background: #0d9488;
        color: #fff;
        font-size: 13px;
        font-weight: 600;
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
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
        background: #0f766e;
        box-shadow: 0 0 0 3px rgba(13,148,136,0.12);
      }
      .measurably-enhance-btn:active:not(:disabled) {
        transform: scale(0.98);
      }
      .measurably-enhance-btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
      .measurably-enhance-btn svg {
        flex-shrink: 0;
      }
      .measurably-uses-badge {
        font-size: 11px;
        font-weight: 500;
        color: rgba(255,255,255,0.45);
        margin-left: auto;
      }
      .measurably-upgrade-link {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        font-size: 11px;
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        color: #f59e0b;
        text-decoration: none;
        padding: 10px 16px 12px;
        transition: color 0.15s;
      }
      .measurably-upgrade-link:hover { color: #fbbf24; }
      .measurably-upgrade-link svg { flex-shrink: 0; }

      /* Loading spinner */
      .measurably-spinner {
        width: 14px;
        height: 14px;
        border: 2px solid rgba(255,255,255,0.2);
        border-top-color: #fff;
        border-radius: 50%;
        animation: measurably-spin 0.6s linear infinite;
      }
      @keyframes measurably-spin {
        to { transform: rotate(360deg); }
      }

      /* Footer stats */
      .measurably-footer {
        padding: 6px 16px 14px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 11px;
        color: rgba(255,255,255,0.28);
      }
      .measurably-footer-left {
        font-weight: 400;
      }
      .measurably-pr {
        display: flex;
        align-items: center;
        gap: 3px;
        color: #f59e0b;
        font-weight: 600;
      }
      .measurably-pr svg { color: #f59e0b; }

      /* Improvement result view */
      .measurably-improve-result {
        padding: 12px 16px;
      }
      .measurably-before-after {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-bottom: 12px;
      }
      .measurably-ba-score {
        font-size: 22px;
        font-weight: 800;
        font-variant-numeric: tabular-nums;
        letter-spacing: -0.03em;
      }
      .measurably-ba-arrow {
        color: rgba(255,255,255,0.3);
        font-size: 16px;
      }
      .measurably-improve-method {
        text-align: center;
        margin-bottom: 8px;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.04em;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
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
      .measurably-dim-delta-change {
        display: flex;
        align-items: center;
        gap: 4px;
      }
      .measurably-action-btns {
        display: flex;
        gap: 6px;
        margin-top: 12px;
      }
      .measurably-action-btn {
        flex: 1;
        padding: 10px 12px;
        border-radius: 12px;
        border: 1px solid rgba(255,255,255,0.08);
        background: rgba(255,255,255,0.04);
        color: #e2e8f0;
        font-size: 13px;
        font-weight: 600;
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        cursor: pointer;
        text-align: center;
        transition: all 0.15s;
      }
      .measurably-action-btn:hover {
        background: rgba(255,255,255,0.08);
        border-color: rgba(255,255,255,0.15);
      }
      .measurably-action-btn-primary {
        background: #0d9488;
        border-color: transparent;
        color: #fff;
      }
      .measurably-action-btn-primary:hover {
        background: #0f766e;
        box-shadow: 0 0 0 3px rgba(13,148,136,0.12);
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
        border-radius: 12px;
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
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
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
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      }

      /* Light mode */
      @media (prefers-color-scheme: light) {
        .measurably-expanded {
          background: rgba(255, 255, 255, 0.94);
          border-color: rgba(0,0,0,0.06);
          box-shadow: 0 24px 48px -12px rgba(0,0,0,0.08), 0 0 0 1px rgba(0,0,0,0.04);
          color: #1e293b;
        }
        .measurably-expanded::after {
          border-top-color: rgba(255, 255, 255, 0.94);
        }
        .measurably-expanded.measurably-caret-top::after {
          border-top-color: transparent;
          border-bottom-color: rgba(255, 255, 255, 0.94);
        }
        .measurably-orb {
          background: rgba(255, 255, 255, 0.94);
          box-shadow: 0 8px 24px rgba(0,0,0,0.08), 0 0 0 1px rgba(0,0,0,0.04);
        }
        .measurably-orb-score { color: #0f172a; }
        .measurably-header { cursor: grab; }
        .measurably-score-ring-bg { stroke: rgba(0,0,0,0.06); }
        .measurably-score-number { color: #0f172a; }
        .measurably-score-title { color: rgba(0,0,0,0.4); }
        .measurably-dim-name { color: rgba(0,0,0,0.4); }
        .measurably-dim-bar-track { background: rgba(0,0,0,0.04); }
        .measurably-coach-card {
          background: rgba(13, 148, 136, 0.03);
          border-color: rgba(13, 148, 136, 0.06);
        }
        .measurably-coach-text { color: #475569; }
        .measurably-coach-secondary { color: rgba(0,0,0,0.3); }
        .measurably-footer { color: rgba(0,0,0,0.25); }
        .measurably-collapse-btn { background: rgba(0,0,0,0.04); color: rgba(0,0,0,0.4); }
        .measurably-collapse-btn:hover { background: rgba(0,0,0,0.08); color: #1e293b; }
        .measurably-action-btn { border-color: rgba(0,0,0,0.08); background: rgba(0,0,0,0.02); color: #1e293b; }
        .measurably-action-btn:hover { background: rgba(0,0,0,0.05); }
        .measurably-dim-delta { border-bottom-color: rgba(0,0,0,0.04); color: #475569; }
        .measurably-ba-arrow { color: rgba(0,0,0,0.25); }
        .measurably-delta-neutral { color: rgba(0,0,0,0.35); }
        .measurably-ba-score { color: #0f172a; }
        .measurably-enhance-btn { color: #fff; }
      }
    `;
    document.head.appendChild(style);
  }

  // ---------------------------------------------------------------------------
  // Input-anchored positioning
  // ---------------------------------------------------------------------------

  function positionNearInput() {
    if (!_panelEl || _userDragged) return;

    // If container is gone (SPA re-render), fall back to bottom-right
    if (!_containerEl || !_containerEl.isConnected) {
      _panelEl.style.right = "16px";
      _panelEl.style.bottom = "80px";
      _panelEl.style.left = "auto";
      _panelEl.style.top = "auto";
      return;
    }

    var containerRect = _containerEl.getBoundingClientRect();

    // Container is offscreen or hidden
    if (containerRect.width === 0 && containerRect.height === 0) {
      return;
    }

    var panelWidth = _collapsed ? 42 : 340;
    var gap = 10;

    // Measure panel height after render
    requestAnimationFrame(function () {
      if (!_panelEl) return;
      var panelHeight = _panelEl.offsetHeight;
      var viewportWidth = window.innerWidth;
      var viewportHeight = window.innerHeight;

      // Right-align with input container
      var left = containerRect.right - panelWidth;
      // Place above input
      var top = containerRect.top - panelHeight - gap;
      var caretTop = false;

      // If no room above, place below
      if (top < 10) {
        top = containerRect.bottom + gap;
        caretTop = true;
      }

      // Clamp to viewport
      left = clamp(left, 10, viewportWidth - panelWidth - 10);
      top = clamp(top, 10, viewportHeight - panelHeight - 10);

      _panelEl.style.left = left + "px";
      _panelEl.style.top = top + "px";
      _panelEl.style.right = "auto";
      _panelEl.style.bottom = "auto";

      // Update caret direction
      var expanded = _panelEl.querySelector(".measurably-expanded");
      if (expanded) {
        expanded.classList.toggle("measurably-caret-top", caretTop);
      }
    });
  }

  function onScrollThrottled() {
    if (_scrollThrottleTimer) return;
    _scrollThrottleTimer = setTimeout(function () {
      _scrollThrottleTimer = null;
      positionNearInput();
    }, 100);
  }

  function onResizeThrottled() {
    if (_resizeThrottleTimer) return;
    _resizeThrottleTimer = setTimeout(function () {
      _resizeThrottleTimer = null;
      positionNearInput();
    }, 100);
  }

  // ---------------------------------------------------------------------------
  // Build panel HTML
  // ---------------------------------------------------------------------------

  function buildExpandedPanel() {
    var score = _lastScore || 0;
    var circumference = 2 * Math.PI * 24;
    var offset = circumference - (circumference * score / 100);
    var color = scoreColor(score);

    var delta = _previousScore != null ? score - _previousScore : 0;
    var deltaClass = delta > 0 ? "measurably-delta-positive" : delta < 0 ? "measurably-delta-negative" : "measurably-delta-neutral";
    var deltaHtml;
    if (delta > 0) {
      deltaHtml = '<span style="display:inline-flex;align-items:center;gap:2px">' + SVG_ICONS.arrowUp + '+' + delta + ' pts</span>';
    } else if (delta < 0) {
      deltaHtml = '<span style="display:inline-flex;align-items:center;gap:2px">' + SVG_ICONS.arrowDown + delta + ' pts</span>';
    } else {
      deltaHtml = 'First prompt';
    }

    // Streak pill
    var streakHtml = '';
    if (_streak > 0) {
      streakHtml = '<span class="measurably-streak-pill"><span style="display:inline-flex">' + SVG_ICONS.flame + '</span>' + _streak + '</span>';
    }

    // Dimension progress bars
    var allDims = self.SuggestionEngine ? self.SuggestionEngine.getAllDimensionScores({ dimensions: _lastDimensions || {}, overall: score }) : [];
    var barsHtml = allDims.map(function (d, idx) {
      var dimScore = Math.round(d.score);
      var dimScoreColor = scoreColor(dimScore);
      var pulseClass = dimScore < 50 ? " measurably-dim-bar-pulse" : "";
      var delay = idx * 50;
      return '<div class="measurably-dim-row">' +
        '<div class="measurably-dim-label-row">' +
          '<span class="measurably-dim-icon" style="color:' + d.color + '">' + d.icon + '</span>' +
          '<span class="measurably-dim-name">' + escapeHtml(d.displayName) + '</span>' +
          '<span class="measurably-dim-score" style="color:' + dimScoreColor + '">' + dimScore + '</span>' +
        '</div>' +
        '<div class="measurably-dim-bar-track">' +
          '<div class="measurably-dim-bar-fill' + pulseClass + '" style="background:' + d.color + ';width:0%;transition-delay:' + delay + 'ms" data-target-width="' + dimScore + '%"></div>' +
        '</div>' +
      '</div>';
    }).join("");

    // Coach card (suggestions)
    var suggestions = self.SuggestionEngine ? self.SuggestionEngine.getSuggestions({ dimensions: _lastDimensions || {}, overall: score }, _promptText) : [];
    var coachHtml = "";
    if (suggestions.length > 0) {
      var s = suggestions[0];
      var secondaryHtml = "";
      if (suggestions.length > 1) {
        var s2 = suggestions[1];
        secondaryHtml = '<div class="measurably-coach-secondary" style="border-left-color:' + s2.color + '">' +
          escapeHtml(s2.suggestion) + '</div>';
      }
      coachHtml = '<div class="measurably-coach-card">' +
        '<div class="measurably-coach-dim" style="color:' + s.color + '">' +
          '<span style="display:inline-flex">' + s.icon + '</span>' +
          escapeHtml(s.dimensionName) +
        '</div>' +
        '<div class="measurably-coach-text">' + escapeHtml(s.suggestion) + '</div>' +
        secondaryHtml +
      '</div>';
    } else if (allDims.length > 0) {
      // All scores >= 70
      coachHtml = '<div class="measurably-coach-card">' +
        '<div class="measurably-coach-good">Your prompt covers all key dimensions</div>' +
      '</div>';
    }

    // Enhance button
    var enhanceHtml = "";
    if (_subscriptionTier !== "free" || _freeUsesRemaining > 0) {
      var usesLabel = _subscriptionTier === "free"
        ? '<span class="measurably-uses-badge">' + _freeUsesRemaining + '/' + _freeUsesTotal + '</span>'
        : '';
      if (_enhanceLoading) {
        enhanceHtml = '<div class="measurably-enhance-wrap">' +
          '<button class="measurably-enhance-btn" disabled>' +
          '<div class="measurably-spinner"></div>' +
          '</button></div>';
      } else {
        enhanceHtml = '<div class="measurably-enhance-wrap">' +
          '<button class="measurably-enhance-btn" data-action="enhance">' +
          '<span style="display:inline-flex">' + SVG_ICONS.wand + '</span> Enhance' + usesLabel +
          '</button></div>';
      }
    } else {
      enhanceHtml = '<a class="measurably-upgrade-link" href="https://measurably.dev/dashboard/settings?upgrade=pro" target="_blank" rel="noopener">' +
        '<span style="display:inline-flex">' + SVG_ICONS.lock + '</span> Upgrade for unlimited' +
        '</a>';
    }

    // Footer stats
    var footerHtml = '<div class="measurably-footer">' +
      '<span class="measurably-footer-left">' + _todayPromptCount + ' prompts today</span>' +
      (_personalRecord > 0 ? '<span class="measurably-pr"><span style="display:inline-flex">' + SVG_ICONS.star + '</span>' + _personalRecord + '</span>' : '') +
      '</div>';

    // Ring glow
    var glowFilter = 'filter:drop-shadow(0 0 6px ' + color + '15)';

    return '<div class="measurably-expanded">' +
      '<div class="measurably-header" data-action="drag">' +
        '<div class="measurably-ring-wrap" style="' + glowFilter + '">' +
          '<svg viewBox="0 0 56 56">' +
            '<circle class="measurably-score-ring-bg" cx="28" cy="28" r="24"/>' +
            '<circle class="measurably-score-ring-fg" cx="28" cy="28" r="24" ' +
              'stroke-dasharray="' + circumference + '" ' +
              'stroke-dashoffset="' + offset + '" ' +
              'style="stroke:' + color + '"/>' +
          '</svg>' +
          '<div class="measurably-score-center">' +
            '<span class="measurably-score-number" style="color:' + color + '">' + score + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="measurably-score-meta">' +
          '<div class="measurably-score-title">Prompt Score</div>' +
          '<div class="measurably-delta ' + deltaClass + '">' + deltaHtml + streakHtml + '</div>' +
        '</div>' +
        '<button class="measurably-collapse-btn measurably-reset-pos-btn" data-action="reset-position" title="Reset position">' +
          SVG_ICONS.crosshair +
        '</button>' +
        '<button class="measurably-collapse-btn" data-action="collapse" title="Collapse">' +
          SVG_ICONS.chevronDown +
        '</button>' +
      '</div>' +
      '<div class="measurably-dims">' + barsHtml + '</div>' +
      coachHtml +
      enhanceHtml +
      footerHtml +
      '</div>';
  }

  function buildCollapsedOrb() {
    var score = _lastScore || 0;
    var color = scoreColor(score);
    var streakHtml = _streak > 0 ? '<span class="measurably-orb-streak">' + _streak + '</span>' : '';
    return '<div class="measurably-orb" data-action="expand" style="border-color:' + color + '">' +
      '<span class="measurably-orb-score" style="color:' + color + '">' + score + '</span>' +
      streakHtml +
      '</div>';
  }

  function buildImproveResult() {
    var before = _lastScore || 0;
    var after = _improvedScore || 0;
    var delta = after - before;
    var deltaColor = delta > 0 ? "#10b981" : delta < 0 ? "#ef4444" : "rgba(255,255,255,0.4)";
    var circumference = 2 * Math.PI * 24;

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
        var name = meta ? meta.displayName : key.slice(0, 6);
        var arrowIcon = d > 0 ? SVG_ICONS.arrowUp : SVG_ICONS.arrowDown;
        var arrowColor = d > 0 ? "#10b981" : "#ef4444";
        dimDeltasHtml += '<div class="measurably-dim-delta">' +
          '<span>' + escapeHtml(name) + '</span>' +
          '<span class="measurably-dim-delta-change">' + oldVal + ' \u2192 ' + newVal +
          ' <span style="color:' + arrowColor + ';font-weight:700;display:inline-flex;align-items:center;gap:2px">' +
          arrowIcon + Math.abs(d) + '</span></span>' +
          '</div>';
      }
    }

    // Method indicator
    var methodHtml;
    if (_isLocalImprovement) {
      methodHtml = '<span style="color:#f59e0b;display:inline-flex;align-items:center;gap:4px">' + SVG_ICONS.bolt + ' Quick Improve</span>';
    } else {
      methodHtml = '<span style="color:#0d9488;display:inline-flex;align-items:center;gap:4px">' + SVG_ICONS.wand + ' AI Enhanced</span>';
    }

    // Delta display
    var deltaDisplay;
    if (delta > 0) {
      deltaDisplay = '<span style="display:inline-flex;align-items:center;gap:2px">' + SVG_ICONS.arrowUp + '+' + delta + ' improvement!</span>';
    } else if (delta < 0) {
      deltaDisplay = '<span style="display:inline-flex;align-items:center;gap:2px">' + SVG_ICONS.arrowDown + Math.abs(delta) + '</span>';
    } else {
      deltaDisplay = 'No change';
    }

    return '<div class="measurably-expanded">' +
      '<div class="measurably-header" data-action="drag">' +
        '<div class="measurably-ring-wrap" style="filter:drop-shadow(0 0 6px ' + scoreColor(after) + '15)">' +
          '<svg viewBox="0 0 56 56">' +
            '<circle class="measurably-score-ring-bg" cx="28" cy="28" r="24"/>' +
            '<circle class="measurably-score-ring-fg" cx="28" cy="28" r="24" ' +
              'stroke-dasharray="' + circumference + '" ' +
              'stroke-dashoffset="' + (circumference - (circumference * after / 100)) + '" ' +
              'style="stroke:' + scoreColor(after) + '"/>' +
          '</svg>' +
          '<div class="measurably-score-center">' +
            '<span class="measurably-score-number" style="color:' + scoreColor(after) + '">' + after + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="measurably-score-meta">' +
          '<div style="font-size:14px;font-weight:700;color:' + deltaColor + '">' + deltaDisplay + '</div>' +
        '</div>' +
        '<button class="measurably-collapse-btn measurably-reset-pos-btn" data-action="reset-position" title="Reset position">' +
          SVG_ICONS.crosshair +
        '</button>' +
        '<button class="measurably-collapse-btn" data-action="collapse" title="Collapse">' +
          SVG_ICONS.chevronDown +
        '</button>' +
      '</div>' +
      '<div class="measurably-improve-result">' +
        '<div class="measurably-improve-method">' + methodHtml + '</div>' +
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
          '<div class="measurably-skeleton" style="width:56px;height:56px;border-radius:50%"></div>' +
        '</div>' +
        '<div class="measurably-score-meta">' +
          '<div class="measurably-skeleton" style="width:80px;height:12px;margin-bottom:6px;border-radius:4px"></div>' +
          '<div class="measurably-skeleton" style="width:60px;height:12px;border-radius:4px"></div>' +
        '</div>' +
      '</div>' +
      '<div class="measurably-dims" style="gap:8px">' +
        ('<div style="padding:0"><div class="measurably-skeleton" style="height:3px;border-radius:1.5px;margin-top:16px"></div></div>').repeat(6) +
      '</div>' +
      '<div style="padding:0 16px 12px">' +
        '<div class="measurably-skeleton" style="height:44px;border-radius:12px"></div>' +
      '</div>' +
      '</div>';
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  function render() {
    if (!_panelEl) return;

    if (_collapsed) {
      _panelEl.innerHTML = buildCollapsedOrb();
    } else if (_showingImproveResult) {
      _panelEl.innerHTML = buildImproveResult();
    } else {
      _panelEl.innerHTML = buildExpandedPanel();
      // Trigger staggered bar fill animations
      requestAnimationFrame(function () {
        if (!_panelEl) return;
        var bars = _panelEl.querySelectorAll(".measurably-dim-bar-fill");
        bars.forEach(function (bar) {
          var target = bar.getAttribute("data-target-width");
          if (target) {
            requestAnimationFrame(function () {
              bar.style.width = target;
            });
          }
        });
      });
    }

    bindActions();
    positionNearInput();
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

    // Reset position
    _panelEl.querySelectorAll("[data-action=reset-position]").forEach(function (el) {
      el.addEventListener("click", function (e) {
        e.stopPropagation();
        resetPanelPosition();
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
    if (e.target.closest("[data-action=collapse]") || e.target.closest("[data-action=enhance]") || e.target.closest("[data-action=reset-position]")) return;
    _isDragging = true;
    _dragOffsetX = e.clientX - _panelEl.getBoundingClientRect().left;
    _dragOffsetY = e.clientY - _panelEl.getBoundingClientRect().top;
    document.addEventListener("mousemove", onDrag);
    document.addEventListener("mouseup", stopDrag);
    e.preventDefault();
  }

  function startDragTouch(e) {
    if (e.target.closest("[data-action=collapse]") || e.target.closest("[data-action=enhance]") || e.target.closest("[data-action=reset-position]")) return;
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
    _panelEl.classList.add("measurably-panel--dragged");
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
        if (!_panelEl) return;
        if (data.measurably_panel_pos && data.measurably_panel_pos.left) {
          _panelEl.style.left = data.measurably_panel_pos.left;
          _panelEl.style.top = data.measurably_panel_pos.top;
          _panelEl.style.right = "auto";
          _panelEl.style.bottom = "auto";
          _userDragged = true;
          _panelEl.classList.add("measurably-panel--dragged");
        }
      });
    } catch (e) {}
  }

  function resetPanelPosition() {
    _userDragged = false;
    if (_panelEl) {
      _panelEl.classList.remove("measurably-panel--dragged");
    }
    try {
      chrome.storage.local.remove("measurably_panel_pos");
    } catch (e) {}
    positionNearInput();
    // Brief toast
    if (_panelEl) {
      var toast = document.createElement("div");
      toast.textContent = "Position reset";
      toast.style.cssText = "position:absolute;bottom:-30px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,0.75);color:#fff;font-size:11px;padding:4px 10px;border-radius:6px;white-space:nowrap;pointer-events:none;opacity:1;transition:opacity 0.4s;z-index:10001;font-family:Inter,system-ui,sans-serif;";
      _panelEl.appendChild(toast);
      setTimeout(function () { toast.style.opacity = "0"; }, 1200);
      setTimeout(function () { if (toast.parentNode) toast.parentNode.removeChild(toast); }, 1600);
    }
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
    if (_enhanceLoading || _loading || !_inputEl) return;

    var text = extractInputText();
    if (!text || text.length < 5) return;

    _originalText = text;
    _enhanceLoading = true;
    render();

    chrome.runtime.sendMessage({
      type: "AI_REWRITE",
      prompt: text,
      tool: self._measurablyToolName || "unknown",
      scoreBefore: _lastScore,
    }, function (resp) {
      _enhanceLoading = false;
      if (chrome.runtime.lastError) {
        showToast("Extension error — try reloading the page", "error");
        render();
        return;
      }
      if (!resp || resp.error) {
        var errCode = resp && resp.error;
        if (errCode === "not_authenticated") {
          showToast("Sign in to use AI Enhance", "error");
          render();
        } else if (errCode === "rate_limited") {
          showToast("AI Enhance limit reached. Resets weekly.", "error");
          render();
        } else if (errCode === "server_error") {
          showToast("AI Enhance is temporarily unavailable", "error");
          render();
        } else {
          // Unknown error — fall back to local PromptImprover
          _tryLocalImprove(text);
        }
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
          _improvedDimensions = resp.aiScore.dimensions || resp.aiScore;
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
    _enhanceLoading = false;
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
    if (text.length < 20) {
      showToast("Add more detail to your prompt for improvement suggestions", "info");
    } else {
      showToast("Could not find improvements. Your prompt may already be well-structured!", "info");
    }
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
      { text: "This is your live prompt score \u2014 it updates as you type", target: ".measurably-ring-wrap" },
      { text: "Click Enhance to improve your prompt with AI", target: ".measurably-enhance-btn" },
      { text: "Track your progress and beat your personal record", target: ".measurably-footer" },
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
      targetEl.style.borderRadius = "";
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
    loadInterFont();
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

    render();
    animateScoreTo(score, 600);

    // Check records after render so celebration confetti isn't wiped
    checkNewRecord(score);

    // Pulse the collapsed orb
    if (_collapsed) {
      var orb = _panelEl && _panelEl.querySelector(".measurably-orb");
      if (orb) {
        orb.classList.remove("measurably-orb-pulse");
        void orb.offsetWidth; // trigger reflow
        orb.classList.add("measurably-orb-pulse");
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

      // Default position: bottom-right (fallback if no container)
      _panelEl.style.right = "16px";
      _panelEl.style.bottom = "80px";

      restoreDragPosition();
      loadGamificationData();
      loadFreeUses();

      // Scroll + resize listeners for input-anchored positioning
      window.addEventListener("scroll", onScrollThrottled, true);
      window.addEventListener("resize", onResizeThrottled);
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
    window.removeEventListener("scroll", onScrollThrottled, true);
    window.removeEventListener("resize", onResizeThrottled);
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
