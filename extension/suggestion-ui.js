/**
 * Measurably Suggestion Panel UI v4 — Branded, Input-Anchored, Unified
 *
 * Features:
 * - Branded collapsed pill (M logo + arc gauge + 6 dimension dots)
 * - Two-column expanded panel (360px) with score ring + coaching tip
 * - Unified submit handling (badge merge — replaces badge-ui.js)
 * - State machine: HIDDEN → PILL → EXPANDED → IMPROVE_RESULT
 * - Input-anchored positioning with container re-discovery
 * - Gamification: streak counter, daily best, personal records
 * - First-use onboarding tooltip tour
 * - Smooth score animations with spring easing
 * - Free AI uses counter (5/day for free users)
 * - No emojis — all SVG icons
 *
 * Exported via self.SuggestionPanel.
 */

(function () {
  "use strict";
  if (self._measurablySuggestionUILoaded) return;
  self._measurablySuggestionUILoaded = true;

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
    google: '<svg width="16" height="16" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>',
  };

  // ---------------------------------------------------------------------------
  // M Logo SVG — Teal gradient mark with unique ID per instance
  // ---------------------------------------------------------------------------

  var _logoUid = Math.random().toString(36).slice(2, 8);

  function mLogo(size) {
    size = size || 20;
    var id = 'm-bg-' + _logoUid;
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 32 32" fill="none">' +
      '<defs><linearGradient id="' + id + '" x1="0" y1="0" x2="32" y2="32">' +
      '<stop stop-color="#0d9488"/><stop offset="1" stop-color="#06b6d4"/>' +
      '</linearGradient></defs>' +
      '<rect width="32" height="32" rx="8" fill="url(#' + id + ')"/>' +
      '<path d="M8 22V14l4-4 4 6 4-8 4 6v8" stroke="#fff" stroke-width="2.5" ' +
      'stroke-linecap="round" stroke-linejoin="round" fill="none"/>' +
      '</svg>';
  }

  // ---------------------------------------------------------------------------
  // State Machine
  // ---------------------------------------------------------------------------

  var STATE = { HIDDEN: 0, PILL: 1, EXPANDED: 2, IMPROVE_RESULT: 3, IDLE: 4 };
  var _state = STATE.HIDDEN;

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------

  var _panelEl = null;
  var _containerEl = null;
  var _inputEl = null;
  var _containerFinder = null; // function set by setContainerFinder
  var _acceptCallbacks = [];
  var _lastScore = null;
  var _lastDimensions = null;
  var _previousScore = null;
  var _originalText = null;
  var _improved = false;
  var _improvedScore = null;
  var _improvedDimensions = null;
  var _improvedFeedback = "";
  var _enhanceLoading = false;
  var _enhanceError = null; // inline error shown inside the enhance panel
  var _authenticated = false;
  var _subscriptionTier = "free";
  var _showSignInForm = false;
  var _signInLoading = false;
  var _signInError = null;
  var _googleAuthPending = false;

  // Supabase auth constants (same as popup-auth.js)
  var SUPABASE_URL = "https://tspsdaswrxhcdgwykblc.supabase.co";
  var SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRzcHNkYXN3cnhoY2Rnd3lrYmxjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzMwMDM2OTEsImV4cCI6MjA4ODU3OTY5MX0.QD1AnNQfkyteqRH_0BnfJUuTIqz-SCw6-X7VybkSxqs";
  var _userDragged = false;
  var _isDragging = false;
  var _dragOffsetX = 0;
  var _dragOffsetY = 0;
  var _freeUsesRemaining = 5;
  var _freeUsesTotal = 5;
  var _promptText = "";
  var _dimsDetailVisible = false;

  // Gamification state
  var _streak = 0;
  var _todayBest = 0;
  var _todayPromptCount = 0;
  var _personalRecord = 0;
  var _rewrittenText = null;
  var _isLocalImprovement = false;
  var _enhanceCount = 0;
  var MAX_ENHANCES = 3;
  var _preEnhanceScore = null;
  var _preEnhanceDimensions = null;

  // Onboarding
  var _onboardingStep = -1;

  // Animation
  var _animatedScore = 0;
  var _scoreAnimFrame = null;

  // Positioning
  var _containerObserver = null;

  // Submit flash
  var _submitFlashTimer = null;

  // Post-submit auto-collapse timer
  var _postSubmitTimer = null;

  // Pending celebration (deferred when in pill state)
  var _pendingCelebration = null; // null | "record" | "best"

  // Hide fade timer (cancel on show to prevent stale timeout)
  var _hideFadeTimer = null;

  // Typewriter state
  var _typewriterTimer = null;
  var _typewriterIndex = 0;
  var _typewriterPhrase = "";

  // Pill persistence — once shown, stays visible
  var _hasBeenShown = false;

  // Pill DOM references for incremental updates (avoid full re-render)
  var _pillCreated = false;
  var _pillScoreText = null;
  var _pillArcFg = null;
  var _pillDots = [];

  // Dimension descriptions for hover tooltips
  var DIM_DESCRIPTIONS = {
    specificity: "How specific and detailed your prompt is",
    contextEngineering: "Background context and constraints provided",
    taskDecomposition: "Breaking complex tasks into clear steps",
    iterationQuality: "Building on previous conversation turns",
    tokenEfficiency: "Concise language without redundancy",
    outputSpecification: "Defining expected output format clearly"
  };

  // Dimension abbreviations for dot labels
  var DIM_ABBREVS = {
    specificity: "Sp",
    contextEngineering: "Cx",
    taskDecomposition: "Dc",
    iterationQuality: "It",
    tokenEfficiency: "Ef",
    outputSpecification: "Os"
  };

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function escapeHtml(str) {
    var div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }

  // ---------------------------------------------------------------------------
  // Idle Typing Phrases
  // ---------------------------------------------------------------------------

  var IDLE_PHRASES = [
    "Analyzing...",
    "Reading this...",
    "Scoring...",
    "Processing...",
    "Evaluating...",
    "Scanning...",
    "Let me cook...",
    "Hmm, interesting...",
    "One sec...",
    "Almost there...",
    "Not bad so far...",
    "Keep going...",
    "I see you...",
    "Hold that thought...",
    "Go on...",
    "Getting warmer...",
    "Show me more...",
    "Good start...",
    "Intriguing...",
    "Tell me more...",
    "Ooh, spicy...",
    "Chef's kiss incoming...",
    "Big brain energy...",
    "Still here...",
    "Watching you think...",
    "Galaxy brain mode...",
    "Brewing something...",
    "Don't mind me...",
    "Patience, young padawan...",
    "Thinking thoughts...",
    "Loading genius...",
    "Slay, continue...",
    "This is giving...",
    "Immaculate vibes...",
  ];

  function randomPhrase() {
    return IDLE_PHRASES[Math.floor(Math.random() * IDLE_PHRASES.length)];
  }

  function stopTypewriter() {
    if (_typewriterTimer !== null) {
      clearInterval(_typewriterTimer);
      clearTimeout(_typewriterTimer);
      _typewriterTimer = null;
    }
    _typewriterIndex = 0;
    _typewriterPhrase = "";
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

  function dotOpacity(score) {
    if (score >= 70) return 1;
    if (score >= 40) return 0.5;
    return 0.25;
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

    // Expanded score ring
    var scoreNum = _panelEl.querySelector(".measurably-score-number");
    if (scoreNum) scoreNum.textContent = _animatedScore;

    var scoreRing = _panelEl.querySelector(".measurably-score-ring-fg");
    if (scoreRing) {
      var circumference = 2 * Math.PI * 21;
      var offset = circumference - (circumference * _animatedScore / 100);
      scoreRing.style.strokeDashoffset = offset;
      scoreRing.style.stroke = scoreColor(_animatedScore);
    }

    // Collapsed pill arc gauge — control fill via dasharray, not dashoffset
    var arcGauge = _panelEl.querySelector(".measurably-pill-arc-fg");
    if (arcGauge) {
      var arcR = 14;
      var arcCirc = 2 * Math.PI * arcR;
      var arcFraction = 0.75; // 270 degrees
      var arcLen = arcCirc * arcFraction;
      var fillLen = arcLen * _animatedScore / 100;
      arcGauge.setAttribute("stroke-dasharray", fillLen + " " + arcCirc);
      arcGauge.style.stroke = scoreColor(_animatedScore);
    }
    var pillScore = _panelEl.querySelector(".measurably-pill-score-text");
    if (pillScore) pillScore.textContent = _animatedScore;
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
    if (document.getElementById("measurably-suggest-v4-styles")) return;
    // Remove v2 styles if present
    var old = document.getElementById("measurably-suggest-v2-styles");
    if (old) old.remove();
    var style = document.createElement("style");
    style.id = "measurably-suggest-v4-styles";
    style.textContent = '\
      .measurably-panel-v2 {\
        position: fixed;\
        z-index: 10000;\
        font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;\
        font-size: 13px;\
        line-height: 1.4;\
        color: #e2e8f0;\
        pointer-events: auto;\
        transition: opacity 0.25s ease-out;\
      }\
      .measurably-panel-v2 * { box-sizing: border-box; margin: 0; padding: 0; }\
\
      /* ─── Collapsed Pill ─── */\
      .measurably-pill {\
        display: flex;\
        align-items: center;\
        gap: 10px;\
        height: 44px;\
        padding: 0 14px 0 10px;\
        border-radius: 22px;\
        background: rgba(8, 10, 18, 0.92);\
        backdrop-filter: blur(24px) saturate(150%);\
        -webkit-backdrop-filter: blur(24px) saturate(150%);\
        border: 1px solid rgba(255,255,255,0.08);\
        box-shadow: 0 12px 32px rgba(0,0,0,0.25), 0 0 0 1px rgba(255,255,255,0.06);\
        cursor: pointer;\
        transition: transform 0.2s ease, box-shadow 0.2s ease;\
        position: relative;\
        user-select: none;\
        white-space: nowrap;\
      }\
      .measurably-pill-enter {\
        animation: measurably-pill-in 0.25s cubic-bezier(0.34, 1.56, 0.64, 1);\
      }\
      .measurably-pill:hover {\
        transform: scale(1.02);\
        box-shadow: 0 16px 40px rgba(0,0,0,0.35), 0 0 0 1px rgba(255,255,255,0.08);\
      }\
      @keyframes measurably-pill-in {\
        from { opacity: 0; transform: scale(0.9) translateX(10px); }\
        to { opacity: 1; transform: scale(1) translateX(0); }\
      }\
      .measurably-pill-logo {\
        display: flex;\
        align-items: center;\
        justify-content: center;\
        flex-shrink: 0;\
      }\
      .measurably-pill-divider {\
        width: 1px;\
        height: 16px;\
        background: rgba(255,255,255,0.06);\
        flex-shrink: 0;\
      }\
      .measurably-pill-gauge {\
        position: relative;\
        width: 34px;\
        height: 34px;\
        flex-shrink: 0;\
      }\
      .measurably-pill-gauge svg {\
        display: block;\
      }\
      .measurably-pill-score-text {\
        position: absolute;\
        inset: 0;\
        display: flex;\
        align-items: center;\
        justify-content: center;\
        font-size: 13px;\
        font-weight: 700;\
        font-variant-numeric: tabular-nums;\
        line-height: 1;\
      }\
      .measurably-pill-arc-bg {\
        fill: none;\
        stroke: rgba(255,255,255,0.06);\
        stroke-width: 2.5;\
      }\
      .measurably-pill-arc-fg {\
        fill: none;\
        stroke-width: 2.5;\
        stroke-linecap: round;\
        transition: stroke 0.4s ease;\
      }\
      .measurably-pill-dots {\
        display: flex;\
        align-items: center;\
        gap: 4px;\
      }\
      .measurably-pill-dot {\
        width: 7px;\
        height: 7px;\
        border-radius: 50%;\
        transition: opacity 0.3s ease;\
      }\
      .measurably-pill-streak {\
        position: absolute;\
        top: -4px;\
        right: -4px;\
        min-width: 16px;\
        height: 16px;\
        border-radius: 8px;\
        background: #f59e0b;\
        color: #fff;\
        font-size: 9px;\
        font-weight: 700;\
        display: flex;\
        align-items: center;\
        justify-content: center;\
        padding: 0 3px;\
        line-height: 1;\
      }\
      .measurably-pill-flash {\
        animation: measurably-pill-flash-anim 0.6s cubic-bezier(0.34, 1.56, 0.64, 1);\
      }\
      @keyframes measurably-pill-flash-anim {\
        0% { transform: scale(1); box-shadow: 0 12px 32px rgba(0,0,0,0.25); }\
        40% { transform: scale(1.08); box-shadow: 0 12px 32px rgba(0,0,0,0.25), 0 0 20px rgba(13,148,136,0.4); }\
        100% { transform: scale(1); box-shadow: 0 12px 32px rgba(0,0,0,0.25); }\
      }\
      .measurably-pill-refining .measurably-pill-arc-fg {\
        animation: measurably-refine-pulse 1.5s ease-in-out infinite;\
      }\
      @keyframes measurably-refine-pulse {\
        0%, 100% { opacity: 1; }\
        50% { opacity: 0.5; }\
      }\
\
      /* ─── Expanded Panel ─── */\
      .measurably-expanded {\
        width: 360px;\
        background: rgba(8, 10, 18, 0.92);\
        backdrop-filter: blur(24px) saturate(150%);\
        -webkit-backdrop-filter: blur(24px) saturate(150%);\
        border: 1px solid rgba(255,255,255,0.06);\
        border-radius: 20px;\
        box-shadow: 0 24px 48px -12px rgba(0,0,0,0.5), 0 0 0 0.5px rgba(255,255,255,0.06);\
        overflow: visible;\
        transform-origin: bottom center;\
        animation: measurably-slide-in 0.28s cubic-bezier(0.34, 1.56, 0.64, 1);\
        position: relative;\
      }\
      @keyframes measurably-slide-in {\
        from { opacity: 0; transform: translateY(6px) scale(0.97); }\
        to { opacity: 1; transform: translateY(0) scale(1); }\
      }\
\
      /* ─── Header bar ─── */\
      .measurably-header-bar {\
        display: flex;\
        align-items: center;\
        padding: 10px 12px;\
        border-bottom: 1px solid rgba(255,255,255,0.04);\
      }\
      .measurably-header-brand {\
        display: flex;\
        align-items: center;\
        gap: 6px;\
        flex: 1;\
        min-width: 0;\
      }\
      .measurably-header-brand svg {\
        flex-shrink: 0;\
      }\
      .measurably-header-wordmark {\
        font-size: 13px;\
        font-weight: 500;\
        color: rgba(255,255,255,0.5);\
      }\
      .measurably-header-saved {\
        font-size: 11px;\
        font-weight: 600;\
        color: #10b981;\
        margin-left: 8px;\
        opacity: 1;\
        transition: opacity 0.4s ease;\
      }\
      .measurably-header-saved.measurably-fade-out {\
        opacity: 0;\
      }\
      .measurably-header-actions {\
        display: flex;\
        align-items: center;\
        gap: 4px;\
      }\
\
      /* ─── Two-column main ─── */\
      .measurably-main {\
        display: flex;\
        align-items: flex-start;\
        gap: 14px;\
        padding: 14px 16px;\
        cursor: grab;\
        user-select: none;\
      }\
      .measurably-main:active { cursor: grabbing; }\
\
      /* Left column — score ring */\
      .measurably-main-left {\
        display: flex;\
        flex-direction: column;\
        align-items: center;\
        width: 80px;\
        flex-shrink: 0;\
        gap: 6px;\
      }\
      .measurably-ring-wrap {\
        position: relative;\
        width: 48px;\
        height: 48px;\
        flex-shrink: 0;\
      }\
      .measurably-ring-wrap svg {\
        width: 48px;\
        height: 48px;\
        transform: rotate(-90deg);\
      }\
      .measurably-score-ring-bg {\
        fill: none;\
        stroke: rgba(255,255,255,0.06);\
        stroke-width: 3;\
      }\
      .measurably-score-ring-fg {\
        fill: none;\
        stroke-width: 3;\
        stroke-linecap: round;\
        transition: stroke 0.4s ease;\
      }\
      .measurably-score-center {\
        position: absolute;\
        inset: 0;\
        display: flex;\
        flex-direction: column;\
        align-items: center;\
        justify-content: center;\
      }\
      .measurably-score-number {\
        font-size: 17px;\
        font-weight: 700;\
        font-variant-numeric: tabular-nums;\
        line-height: 1;\
      }\
      .measurably-delta {\
        font-size: 11px;\
        font-weight: 600;\
        display: flex;\
        align-items: center;\
        gap: 4px;\
      }\
      .measurably-delta-positive { color: #10b981; }\
      .measurably-delta-negative { color: #ef4444; }\
      .measurably-delta-neutral { color: rgba(255,255,255,0.4); }\
      .measurably-delta svg { flex-shrink: 0; }\
      .measurably-streak-pill {\
        display: inline-flex;\
        align-items: center;\
        gap: 3px;\
        font-size: 11px;\
        font-weight: 600;\
        color: #f59e0b;\
        background: rgba(245,158,11,0.1);\
        padding: 2px 7px;\
        border-radius: 8px;\
      }\
      .measurably-streak-pill svg { color: #f59e0b; }\
\
      /* Right column — coaching */\
      .measurably-main-right {\
        flex: 1;\
        min-width: 0;\
        display: flex;\
        flex-direction: column;\
        gap: 6px;\
      }\
      .measurably-coach-dim-tag {\
        font-size: 10px;\
        font-weight: 600;\
        text-transform: uppercase;\
        letter-spacing: 0.06em;\
        display: flex;\
        align-items: center;\
        gap: 5px;\
      }\
      .measurably-coach-dim-tag svg {\
        width: 12px;\
        height: 12px;\
      }\
      .measurably-coach-text {\
        font-size: 13px;\
        font-weight: 400;\
        color: rgba(255,255,255,0.8);\
        line-height: 1.55;\
      }\
      .measurably-coach-secondary {\
        font-size: 11.5px;\
        font-weight: 400;\
        color: rgba(255,255,255,0.35);\
        line-height: 1.5;\
        margin-top: 4px;\
        padding-left: 10px;\
        border-left: 2px solid currentColor;\
      }\
      .measurably-coach-good {\
        font-size: 13px;\
        font-weight: 500;\
        color: #10b981;\
        line-height: 1.55;\
      }\
\
      /* ─── Dimension dots row ─── */\
      .measurably-dims-row {\
        display: flex;\
        align-items: center;\
        justify-content: center;\
        gap: 8px;\
        padding: 4px 16px 10px;\
      }\
      .measurably-dim-dot-btn {\
        display: flex;\
        flex-direction: column;\
        align-items: center;\
        gap: 2px;\
        cursor: pointer;\
        background: none;\
        border: none;\
        padding: 4px 2px;\
        border-radius: 6px;\
        transition: background 0.15s;\
        font-family: inherit;\
        position: relative;\
      }\
      .measurably-dim-dot-btn:hover {\
        background: rgba(255,255,255,0.06);\
      }\
      .measurably-dim-dot-circle {\
        width: 6px;\
        height: 6px;\
        border-radius: 50%;\
        transition: opacity 0.3s ease, transform 0.15s ease;\
      }\
      .measurably-dim-dot-btn:hover .measurably-dim-dot-circle {\
        transform: scale(1.3);\
      }\
\
      /* ─── Dimension hover tooltip ─── */\
      .measurably-dim-tooltip {\
        position: absolute;\
        bottom: calc(100% + 10px);\
        left: 50%;\
        transform: translateX(-50%) translateY(4px);\
        width: 200px;\
        padding: 10px 12px;\
        background: rgba(8, 10, 18, 0.95);\
        backdrop-filter: blur(20px);\
        -webkit-backdrop-filter: blur(20px);\
        border: 1px solid rgba(255,255,255,0.08);\
        border-radius: 12px;\
        box-shadow: 0 12px 32px rgba(0,0,0,0.4);\
        opacity: 0;\
        pointer-events: none;\
        transition: opacity 0.15s ease, transform 0.15s ease;\
        z-index: 10002;\
      }\
      .measurably-dim-tooltip::after {\
        content: "";\
        position: absolute;\
        top: 100%;\
        left: 50%;\
        transform: translateX(-50%);\
        border: 6px solid transparent;\
        border-top-color: rgba(8, 10, 18, 0.95);\
      }\
      .measurably-dim-dot-btn:hover .measurably-dim-tooltip {\
        opacity: 1;\
        transform: translateX(-50%) translateY(0);\
        pointer-events: auto;\
      }\
      .measurably-dim-tooltip-header {\
        display: flex;\
        align-items: center;\
        justify-content: space-between;\
        margin-bottom: 6px;\
      }\
      .measurably-dim-tooltip-name {\
        font-size: 12px;\
        font-weight: 600;\
        color: #e2e8f0;\
      }\
      .measurably-dim-tooltip-score {\
        font-size: 12px;\
        font-weight: 700;\
        font-variant-numeric: tabular-nums;\
      }\
      .measurably-dim-tooltip-bar {\
        width: 100%;\
        height: 4px;\
        border-radius: 2px;\
        background: rgba(255,255,255,0.06);\
        margin-bottom: 6px;\
        overflow: hidden;\
      }\
      .measurably-dim-tooltip-bar-fill {\
        height: 100%;\
        border-radius: 2px;\
        transition: width 0.3s ease;\
      }\
      .measurably-dim-tooltip-desc {\
        font-size: 11px;\
        color: rgba(255,255,255,0.45);\
        line-height: 1.4;\
      }\
      .measurably-dim-dot-label {\
        font-size: 8px;\
        font-weight: 600;\
        text-transform: uppercase;\
        color: rgba(255,255,255,0.35);\
        letter-spacing: 0.04em;\
      }\
\
      /* ─── Dimension detail bars (toggled) ─── */\
      .measurably-dims-detail {\
        display: none;\
        padding: 0 16px 10px;\
        flex-direction: column;\
        gap: 8px;\
      }\
      .measurably-dims-detail.measurably-dims-visible {\
        display: flex;\
      }\
      .measurably-dim-row {\
        display: flex;\
        flex-direction: column;\
        gap: 4px;\
      }\
      .measurably-dim-label-row {\
        display: flex;\
        align-items: center;\
        gap: 6px;\
      }\
      .measurably-dim-icon {\
        flex-shrink: 0;\
        width: 12px;\
        height: 12px;\
        display: flex;\
        align-items: center;\
        justify-content: center;\
      }\
      .measurably-dim-icon svg {\
        width: 12px;\
        height: 12px;\
      }\
      .measurably-dim-name {\
        font-size: 11px;\
        font-weight: 500;\
        color: rgba(255,255,255,0.5);\
        flex: 1;\
      }\
      .measurably-dim-score {\
        font-size: 11px;\
        font-weight: 600;\
        font-variant-numeric: tabular-nums;\
      }\
      .measurably-dim-bar-track {\
        width: 100%;\
        height: 3px;\
        border-radius: 1.5px;\
        background: rgba(255,255,255,0.04);\
        overflow: hidden;\
      }\
      .measurably-dim-bar-fill {\
        height: 100%;\
        border-radius: 1.5px;\
        width: 0%;\
        transition: width 600ms cubic-bezier(0.34, 1.56, 0.64, 1);\
      }\
      .measurably-dim-bar-pulse {\
        animation: measurably-bar-pulse 2s ease-in-out infinite;\
      }\
      @keyframes measurably-bar-pulse {\
        0%, 100% { opacity: 1; }\
        50% { opacity: 0.7; }\
      }\
\
      /* ─── Collapse button ─── */\
      .measurably-collapse-btn {\
        width: 26px;\
        height: 26px;\
        border-radius: 50%;\
        border: none;\
        background: rgba(255,255,255,0.04);\
        color: rgba(255,255,255,0.5);\
        cursor: pointer;\
        display: flex;\
        align-items: center;\
        justify-content: center;\
        transition: all 0.15s;\
        flex-shrink: 0;\
        overflow: visible;\
      }\
      .measurably-collapse-btn:hover {\
        background: rgba(255,255,255,0.1);\
        color: #fff;\
      }\
      .measurably-reset-pos-btn {\
        display: none;\
      }\
      .measurably-panel--dragged .measurably-reset-pos-btn {\
        display: flex;\
      }\
\
      /* ─── Enhance button ─── */\
      .measurably-enhance-wrap {\
        padding: 0 16px 12px;\
      }\
      .measurably-enhance-btn {\
        width: 100%;\
        padding: 11px 16px;\
        border: none;\
        border-radius: 12px;\
        background: #0d9488;\
        color: #fff;\
        font-size: 13px;\
        font-weight: 600;\
        font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;\
        cursor: pointer;\
        display: flex;\
        align-items: center;\
        justify-content: center;\
        gap: 8px;\
        transition: all 0.2s;\
        position: relative;\
        overflow: hidden;\
      }\
      .measurably-enhance-btn:hover:not(:disabled) {\
        background: #0f766e;\
        box-shadow: 0 0 0 3px rgba(13,148,136,0.12);\
      }\
      .measurably-enhance-btn:active:not(:disabled) {\
        transform: scale(0.98);\
      }\
      .measurably-enhance-btn:disabled {\
        opacity: 0.5;\
        cursor: not-allowed;\
      }\
      .measurably-enhance-btn svg { flex-shrink: 0; }\
      .measurably-uses-badge {\
        font-size: 11px;\
        font-weight: 500;\
        color: rgba(255,255,255,0.45);\
        margin-left: auto;\
      }\
      .measurably-upgrade-link {\
        display: flex;\
        align-items: center;\
        justify-content: center;\
        gap: 6px;\
        font-size: 11px;\
        font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;\
        color: #f59e0b;\
        text-decoration: none;\
        padding: 10px 16px 12px;\
        transition: color 0.15s;\
      }\
      .measurably-upgrade-link:hover { color: #fbbf24; }\
      .measurably-upgrade-link svg { flex-shrink: 0; }\
\
      /* ─── Loading spinner ─── */\
      .measurably-spinner {\
        width: 14px;\
        height: 14px;\
        border: 2px solid rgba(255,255,255,0.2);\
        border-top-color: #fff;\
        border-radius: 50%;\
        animation: measurably-spin 0.6s linear infinite;\
      }\
      @keyframes measurably-spin {\
        to { transform: rotate(360deg); }\
      }\
\
      /* ─── Footer stats ─── */\
      .measurably-footer {\
        padding: 6px 16px 14px;\
        display: flex;\
        align-items: center;\
        justify-content: space-between;\
        font-size: 11px;\
        color: rgba(255,255,255,0.28);\
      }\
      .measurably-footer-left { font-weight: 400; }\
      .measurably-pr {\
        display: flex;\
        align-items: center;\
        gap: 3px;\
        color: #f59e0b;\
        font-weight: 600;\
      }\
      .measurably-pr svg { color: #f59e0b; }\
\
      /* ─── Improvement result view ─── */\
      .measurably-improve-result {\
        padding: 12px 16px;\
      }\
      .measurably-before-after {\
        display: flex;\
        align-items: center;\
        gap: 8px;\
        margin-bottom: 12px;\
      }\
      .measurably-ba-score {\
        font-size: 22px;\
        font-weight: 800;\
        font-variant-numeric: tabular-nums;\
        letter-spacing: -0.03em;\
      }\
      .measurably-ba-arrow {\
        color: rgba(255,255,255,0.3);\
        font-size: 16px;\
      }\
      .measurably-improve-method {\
        text-align: center;\
        margin-bottom: 8px;\
        font-size: 11px;\
        font-weight: 600;\
        letter-spacing: 0.04em;\
        display: flex;\
        align-items: center;\
        justify-content: center;\
        gap: 5px;\
      }\
      .measurably-dim-delta {\
        display: flex;\
        align-items: center;\
        justify-content: space-between;\
        padding: 6px 0;\
        border-bottom: 1px solid rgba(255,255,255,0.04);\
        font-size: 12px;\
      }\
      .measurably-dim-delta:last-child { border-bottom: none; }\
      .measurably-dim-delta-change {\
        display: flex;\
        align-items: center;\
        gap: 4px;\
      }\
      .measurably-action-btns {\
        display: flex;\
        gap: 6px;\
        margin-top: 12px;\
      }\
      .measurably-action-btn {\
        flex: 1;\
        padding: 10px 12px;\
        border-radius: 12px;\
        border: 1px solid rgba(255,255,255,0.08);\
        background: rgba(255,255,255,0.04);\
        color: #e2e8f0;\
        font-size: 13px;\
        font-weight: 600;\
        font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;\
        cursor: pointer;\
        text-align: center;\
        transition: all 0.15s;\
      }\
      .measurably-action-btn:hover {\
        background: rgba(255,255,255,0.08);\
        border-color: rgba(255,255,255,0.15);\
      }\
      .measurably-action-btn-primary {\
        background: #0d9488;\
        border-color: transparent;\
        color: #fff;\
      }\
      .measurably-action-btn-primary:hover {\
        background: #0f766e;\
        box-shadow: 0 0 0 3px rgba(13,148,136,0.12);\
      }\
      .measurably-action-btn-reenhance {\
        flex: 1 1 100%;\
        margin-top: 4px;\
        background: rgba(13,148,136,0.08);\
        border-color: rgba(13,148,136,0.2);\
        color: #5eead4;\
        display: inline-flex;\
        align-items: center;\
        justify-content: center;\
        gap: 6px;\
      }\
      .measurably-action-btn-reenhance:hover {\
        background: rgba(13,148,136,0.15);\
        border-color: rgba(13,148,136,0.3);\
      }\
\
      /* ─── Improve Result Dimension Bars ─── */\
      .measurably-ir-dims {\
        display: grid;\
        grid-template-columns: 1fr 1fr;\
        gap: 8px 14px;\
      }\
      .measurably-ir-dim-row {\
        display: flex;\
        flex-direction: column;\
        gap: 3px;\
      }\
      .measurably-ir-dim-header {\
        display: flex;\
        align-items: center;\
        justify-content: space-between;\
        font-size: 11px;\
      }\
      .measurably-ir-dim-name {\
        color: rgba(255,255,255,0.55);\
        font-weight: 500;\
      }\
      .measurably-ir-dim-scores {\
        display: flex;\
        align-items: center;\
        gap: 4px;\
        font-weight: 600;\
        font-variant-numeric: tabular-nums;\
      }\
      .measurably-ir-dim-delta {\
        font-size: 10px;\
        font-weight: 700;\
        margin-left: 2px;\
      }\
      .measurably-ir-dim-bar-track {\
        position: relative;\
        height: 6px;\
        border-radius: 3px;\
        background: rgba(255,255,255,0.06);\
        overflow: hidden;\
      }\
      .measurably-ir-dim-bar-old {\
        position: absolute;\
        top: 0;\
        left: 0;\
        height: 100%;\
        border-radius: 3px;\
        background: rgba(255,255,255,0.08);\
      }\
      .measurably-ir-dim-bar-new {\
        position: absolute;\
        top: 0;\
        left: 0;\
        height: 100%;\
        border-radius: 3px;\
        transition: width 0.6s cubic-bezier(0.22, 1, 0.36, 1);\
      }\
      .measurably-ring-glow {\
        animation: measurably-ring-pulse 2s ease-in-out 1;\
      }\
      @keyframes measurably-ring-pulse {\
        0%, 100% { filter: drop-shadow(0 0 8px rgba(13,148,136,0.15)); }\
        50% { filter: drop-shadow(0 0 16px rgba(13,148,136,0.4)); }\
      }\
      .measurably-improve-badge {\
        text-align: center;\
      }\
\
      /* ─── AI Feedback Block ─── */\
      .measurably-ir-feedback {\
        margin: 0 16px 10px;\
        padding: 10px 12px;\
        background: rgba(13,148,136,0.1);\
        border-left: 2px solid #0d9488;\
        border-radius: 6px;\
      }\
      .measurably-ir-feedback-label {\
        display: flex;\
        align-items: center;\
        gap: 4px;\
        font-size: 10px;\
        font-weight: 600;\
        color: #0d9488;\
        letter-spacing: 0.05em;\
        text-transform: uppercase;\
        margin-bottom: 4px;\
      }\
      .measurably-ir-feedback-text {\
        font-size: 12px;\
        color: rgba(255,255,255,0.8);\
        line-height: 1.5;\
        margin: 0;\
      }\
\
      /* ─── Wide panel for diff view ─── */\
      .measurably-expanded-wide {\
        width: min(600px, calc(100vw - 40px));\
        transition: width 0.3s cubic-bezier(0.22, 1, 0.36, 1);\
      }\
      .measurably-ir-header {\
        display: flex;\
        align-items: center;\
        padding: 12px 16px 8px;\
        cursor: grab;\
      }\
      .measurably-ir-header:active { cursor: grabbing; }\
      .measurably-er-wrap {\
        margin: 0 16px 10px;\
      }\
      .measurably-er-header {\
        display: flex;\
        align-items: center;\
        justify-content: space-between;\
        margin-bottom: 6px;\
      }\
      .measurably-er-label {\
        font-size: 10px;\
        font-weight: 600;\
        text-transform: uppercase;\
        letter-spacing: 0.5px;\
        color: #0d9488;\
      }\
      .measurably-er-copy {\
        font-size: 11px;\
        font-weight: 500;\
        color: rgba(255,255,255,0.45);\
        background: none;\
        border: 1px solid rgba(255,255,255,0.1);\
        border-radius: 6px;\
        padding: 2px 8px;\
        cursor: pointer;\
        transition: all 0.15s;\
      }\
      .measurably-er-copy:hover {\
        color: rgba(255,255,255,0.8);\
        border-color: rgba(255,255,255,0.25);\
      }\
      .measurably-er-text {\
        font-size: 12px;\
        line-height: 1.55;\
        color: rgba(255,255,255,0.85);\
        background: rgba(255,255,255,0.04);\
        border: 1px solid rgba(255,255,255,0.08);\
        border-radius: 10px;\
        padding: 10px 12px;\
        max-height: 130px;\
        overflow-y: auto;\
        white-space: pre-wrap;\
        word-break: break-word;\
      }\
\
      /* ─── Loading skeleton ─── */\
      .measurably-skeleton {\
        background: linear-gradient(90deg, rgba(255,255,255,0.04) 25%, rgba(255,255,255,0.08) 50%, rgba(255,255,255,0.04) 75%);\
        background-size: 200% 100%;\
        animation: measurably-shimmer 1.5s infinite;\
        border-radius: 8px;\
      }\
      @keyframes measurably-shimmer {\
        0% { background-position: 200% 0; }\
        100% { background-position: -200% 0; }\
      }\
\
      /* ─── Celebration ─── */\
      .measurably-celebration {\
        position: absolute;\
        inset: 0;\
        pointer-events: none;\
        overflow: hidden;\
      }\
      .measurably-confetti {\
        position: absolute;\
        width: 6px;\
        height: 6px;\
        border-radius: 1px;\
        animation: measurably-confetti-fall 1.2s cubic-bezier(0.25, 0.46, 0.45, 0.94) forwards;\
      }\
      @keyframes measurably-confetti-fall {\
        0% { transform: translateY(0) rotate(0deg) scale(1); opacity: 1; }\
        100% { transform: translateY(100px) rotate(720deg) scale(0.3); opacity: 0; }\
      }\
\
      /* ─── Onboarding tooltip ─── */\
      .measurably-tooltip {\
        position: absolute;\
        background: #0d9488;\
        color: #fff;\
        padding: 10px 14px;\
        border-radius: 12px;\
        font-size: 12px;\
        line-height: 1.4;\
        max-width: 220px;\
        box-shadow: 0 8px 30px rgba(0,0,0,0.3);\
        z-index: 10001;\
        animation: measurably-tooltip-in 0.3s ease-out;\
      }\
      .measurably-tooltip::after {\
        content: "";\
        position: absolute;\
        border: 6px solid transparent;\
      }\
      .measurably-tooltip-top::after {\
        bottom: -12px;\
        left: 50%;\
        transform: translateX(-50%);\
        border-top-color: #0d9488;\
      }\
      @keyframes measurably-tooltip-in {\
        from { opacity: 0; transform: translateY(-4px); }\
        to { opacity: 1; transform: translateY(0); }\
      }\
      .measurably-tooltip-actions {\
        display: flex;\
        align-items: center;\
        justify-content: space-between;\
        margin-top: 8px;\
      }\
      .measurably-tooltip-skip {\
        font-size: 11px;\
        opacity: 0.7;\
        cursor: pointer;\
        background: none;\
        border: none;\
        color: #fff;\
        font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;\
      }\
      .measurably-tooltip-next {\
        font-size: 11px;\
        font-weight: 600;\
        cursor: pointer;\
        background: rgba(255,255,255,0.2);\
        border: none;\
        color: #fff;\
        padding: 4px 12px;\
        border-radius: 6px;\
        font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;\
      }\
\
      /* ─── Score ring hover glow ─── */\
      .measurably-ring-wrap {\
        transition: filter 0.2s ease;\
      }\
      .measurably-ring-wrap:hover {\
        filter: drop-shadow(0 0 10px currentColor) !important;\
      }\
      .measurably-ring-wrap:hover .measurably-score-number {\
        transform: scale(1.08);\
        transition: transform 0.15s ease;\
      }\
      .measurably-score-number {\
        transition: transform 0.15s ease;\
      }\
\
      /* ─── Coaching card hover ─── */\
      .measurably-coach-secondary {\
        transition: border-left-width 0.15s ease, opacity 0.15s ease;\
      }\
      .measurably-main-right:hover .measurably-coach-secondary {\
        border-left-width: 3px;\
        opacity: 1;\
      }\
\
      /* ─── Enhance button shimmer ─── */\
      .measurably-enhance-btn::before {\
        content: "";\
        position: absolute;\
        top: 0;\
        left: -100%;\
        width: 50%;\
        height: 100%;\
        background: linear-gradient(90deg, transparent, rgba(255,255,255,0.15), transparent);\
        transition: none;\
      }\
      .measurably-enhance-btn:hover:not(:disabled)::before {\
        animation: measurably-shimmer-sweep 0.8s ease;\
      }\
      @keyframes measurably-shimmer-sweep {\
        0% { left: -50%; }\
        100% { left: 150%; }\
      }\
\
      /* ─── Footer tooltips ─── */\
      .measurably-footer-left,\
      .measurably-pr {\
        position: relative;\
        cursor: default;\
      }\
      .measurably-footer-tip {\
        position: absolute;\
        bottom: calc(100% + 8px);\
        left: 50%;\
        transform: translateX(-50%) translateY(4px);\
        padding: 6px 10px;\
        background: rgba(8, 10, 18, 0.95);\
        backdrop-filter: blur(16px);\
        border: 1px solid rgba(255,255,255,0.08);\
        border-radius: 8px;\
        box-shadow: 0 8px 24px rgba(0,0,0,0.3);\
        font-size: 11px;\
        color: #e2e8f0;\
        white-space: nowrap;\
        opacity: 0;\
        pointer-events: none;\
        transition: opacity 0.15s ease, transform 0.15s ease;\
        z-index: 10002;\
      }\
      .measurably-footer-tip::after {\
        content: "";\
        position: absolute;\
        top: 100%;\
        left: 50%;\
        transform: translateX(-50%);\
        border: 5px solid transparent;\
        border-top-color: rgba(8, 10, 18, 0.95);\
      }\
      .measurably-footer-left:hover .measurably-footer-tip,\
      .measurably-pr:hover .measurably-footer-tip {\
        opacity: 1;\
        transform: translateX(-50%) translateY(0);\
      }\
\
      /* ─── Collapse button tooltip + chevron rotation ─── */\
      .measurably-collapse-btn {\
        position: relative;\
      }\
      .measurably-collapse-tip {\
        position: absolute;\
        bottom: calc(100% + 8px);\
        left: 50%;\
        transform: translateX(-50%) translateY(4px);\
        padding: 4px 8px;\
        background: rgba(8, 10, 18, 0.95);\
        border: 1px solid rgba(255,255,255,0.08);\
        border-radius: 6px;\
        box-shadow: 0 4px 12px rgba(0,0,0,0.3);\
        font-size: 10px;\
        color: #e2e8f0;\
        white-space: nowrap;\
        opacity: 0;\
        pointer-events: none;\
        transition: opacity 0.15s ease, transform 0.15s ease;\
        z-index: 10002;\
      }\
      .measurably-collapse-btn:hover .measurably-collapse-tip {\
        opacity: 1;\
        transform: translateX(-50%) translateY(0);\
      }\
      .measurably-collapse-btn svg {\
        transition: transform 0.25s ease;\
      }\
      .measurably-collapse-btn[data-action=collapse] svg {\
        transform: rotate(0deg);\
      }\
\
      /* ─── Smooth expand/collapse transitions ─── */\
      .measurably-pill-collapsing {\
        animation: measurably-pill-collapse 0.15s ease forwards;\
      }\
      @keyframes measurably-pill-collapse {\
        from { opacity: 1; transform: scale(1); }\
        to { opacity: 0; transform: scale(0.95); }\
      }\
      .measurably-expanded-collapsing {\
        animation: measurably-expand-collapse 0.2s ease forwards;\
      }\
      @keyframes measurably-expand-collapse {\
        from { opacity: 1; transform: scale(1); }\
        to { opacity: 0; transform: scale(0.95); }\
      }\
\
      /* ─── Light mode ─── */\
      /* ─── Typing Pill ─── */\
      .measurably-pill-typing {\
        display: flex;\
        align-items: center;\
        gap: 0;\
        overflow: hidden;\
        max-width: 160px;\
      }\
      .measurably-pill-typing-text {\
        font-size: 12px;\
        font-weight: 500;\
        color: rgba(255,255,255,0.6);\
        white-space: nowrap;\
        font-family: "Inter", -apple-system, BlinkMacSystemFont, sans-serif;\
      }\
      .measurably-pill-cursor {\
        font-size: 12px;\
        font-weight: 300;\
        color: rgba(13,148,136,0.8);\
        animation: measurably-cursor-blink 0.8s step-end infinite;\
      }\
      @keyframes measurably-cursor-blink {\
        0%, 100% { opacity: 1; }\
        50% { opacity: 0; }\
      }\
\
      @media (prefers-color-scheme: light) {\
        .measurably-pill {\
          background: rgba(255, 255, 255, 0.94);\
          border-color: rgba(0,0,0,0.06);\
          box-shadow: 0 12px 32px rgba(0,0,0,0.08), 0 0 0 1px rgba(0,0,0,0.04);\
        }\
        .measurably-pill:hover {\
          box-shadow: 0 16px 40px rgba(0,0,0,0.12), 0 0 0 1px rgba(0,0,0,0.04);\
        }\
        .measurably-pill-divider { background: rgba(0,0,0,0.06); }\
        .measurably-pill-typing-text { color: rgba(0,0,0,0.5); }\
        .measurably-pill-cursor { color: rgba(13,148,136,0.6); }\
        @keyframes measurably-pill-flash-anim {\
          0% { transform: scale(1); box-shadow: 0 12px 32px rgba(0,0,0,0.08); }\
          40% { transform: scale(1.08); box-shadow: 0 12px 32px rgba(0,0,0,0.08), 0 0 20px rgba(13,148,136,0.3); }\
          100% { transform: scale(1); box-shadow: 0 12px 32px rgba(0,0,0,0.08); }\
        }\
        .measurably-dim-tooltip, .measurably-footer-tip, .measurably-collapse-tip {\
          background: rgba(255, 255, 255, 0.95);\
          border-color: rgba(0,0,0,0.06);\
          color: #1e293b;\
        }\
        .measurably-dim-tooltip::after { border-top-color: rgba(255, 255, 255, 0.95); }\
        .measurably-footer-tip::after { border-top-color: rgba(255, 255, 255, 0.95); }\
        .measurably-dim-tooltip-name { color: #1e293b; }\
        .measurably-dim-tooltip-desc { color: rgba(0,0,0,0.4); }\
        .measurably-dim-tooltip-bar { background: rgba(0,0,0,0.06); }\
        .measurably-pill-arc-bg { stroke: rgba(0,0,0,0.06); }\
        .measurably-expanded {\
          background: rgba(255, 255, 255, 0.94);\
          border-color: rgba(0,0,0,0.06);\
          box-shadow: 0 24px 48px -12px rgba(0,0,0,0.08), 0 0 0 1px rgba(0,0,0,0.04);\
          color: #1e293b;\
        }\
        .measurably-header-bar {\
          border-bottom-color: rgba(0,0,0,0.04);\
        }\
        .measurably-header-wordmark { color: rgba(0,0,0,0.4); }\
        .measurably-score-ring-bg { stroke: rgba(0,0,0,0.06); }\
        .measurably-score-number { color: #0f172a; }\
        .measurably-delta-neutral { color: rgba(0,0,0,0.35); }\
        .measurably-coach-text { color: #475569; }\
        .measurably-coach-secondary { color: rgba(0,0,0,0.3); }\
        .measurably-dim-name { color: rgba(0,0,0,0.4); }\
        .measurably-dim-bar-track { background: rgba(0,0,0,0.04); }\
        .measurably-dim-dot-label { color: rgba(0,0,0,0.35); }\
        .measurably-footer { color: rgba(0,0,0,0.25); }\
        .measurably-collapse-btn { background: rgba(0,0,0,0.04); color: rgba(0,0,0,0.4); }\
        .measurably-collapse-btn:hover { background: rgba(0,0,0,0.08); color: #1e293b; }\
        .measurably-action-btn { border-color: rgba(0,0,0,0.08); background: rgba(0,0,0,0.02); color: #1e293b; }\
        .measurably-action-btn:hover { background: rgba(0,0,0,0.05); }\
        .measurably-dim-delta { border-bottom-color: rgba(0,0,0,0.04); color: #475569; }\
        .measurably-ba-arrow { color: rgba(0,0,0,0.25); }\
        .measurably-ba-score { color: #0f172a; }\
        .measurably-enhance-btn { color: #fff; }\
        .measurably-dim-dot-btn:hover { background: rgba(0,0,0,0.04); }\
        .measurably-ir-dim-name { color: rgba(0,0,0,0.55); }\
        .measurably-ir-dim-bar-track { background: rgba(0,0,0,0.06); }\
        .measurably-ir-dim-bar-old { background: rgba(0,0,0,0.08); }\
        .measurably-action-btn-reenhance { background: rgba(13,148,136,0.06); color: #0d9488; }\
        .measurably-action-btn-reenhance:hover { background: rgba(13,148,136,0.12); }\
        .measurably-er-label { color: #0a7a70; }\
        .measurably-er-copy { color: rgba(0,0,0,0.4); border-color: rgba(0,0,0,0.1); }\
        .measurably-er-copy:hover { color: rgba(0,0,0,0.7); border-color: rgba(0,0,0,0.2); }\
        .measurably-er-text { color: rgba(0,0,0,0.82); background: rgba(0,0,0,0.03); border-color: rgba(0,0,0,0.08); }\
        .measurably-action-btn-primary { background: #0d9488 !important; color: #fff !important; border-color: #0d9488 !important; }\
        .measurably-signin-input { background: rgba(0,0,0,0.04) !important; border-color: rgba(0,0,0,0.12) !important; color: #1e293b !important; }\
        .measurably-signin-input:focus { border-color: #0d9488 !important; }\
        .measurably-signin-input::placeholder { color: rgba(0,0,0,0.35) !important; }\
        .measurably-signin-divider span { background: rgba(250,250,250,1); color: rgba(0,0,0,0.35); }\
        .measurably-signin-google { background: #fff !important; border-color: rgba(0,0,0,0.15) !important; color: #1e293b !important; }\
        .measurably-signin-google:hover { background: #f8fafc !important; }\
        .measurably-signin-error { color: #dc2626 !important; }\
        .measurably-signin-back { color: rgba(0,0,0,0.4) !important; }\
        .measurably-signin-back:hover { color: rgba(0,0,0,0.7) !important; }\
      }\
\
      /* ─── Sign-in CTA + Form ─── */\
      .measurably-signin-cta {\
        width: 100%;\
        padding: 12px 16px;\
        border: none;\
        border-radius: 12px;\
        background: linear-gradient(135deg, #0d9488, #06b6d4);\
        color: #fff;\
        font-size: 13px;\
        font-weight: 600;\
        font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;\
        cursor: pointer;\
        display: flex;\
        align-items: center;\
        justify-content: center;\
        gap: 8px;\
        transition: all 0.2s;\
        position: relative;\
        overflow: hidden;\
      }\
      .measurably-signin-cta:hover {\
        filter: brightness(1.1);\
        box-shadow: 0 0 0 3px rgba(13,148,136,0.15);\
      }\
      .measurably-signin-cta:active { transform: scale(0.98); }\
      .measurably-signin-form {\
        padding: 0 16px 14px;\
      }\
      .measurably-signin-form-header {\
        display: flex;\
        justify-content: space-between;\
        align-items: center;\
        margin-bottom: 10px;\
      }\
      .measurably-signin-input {\
        all: unset;\
        display: block;\
        width: 100%;\
        box-sizing: border-box;\
        padding: 9px 12px;\
        margin-bottom: 8px;\
        border-radius: 8px;\
        border: 1px solid rgba(255,255,255,0.1);\
        background: rgba(255,255,255,0.06);\
        color: #e2e8f0;\
        font-size: 13px;\
        font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;\
        transition: border-color 0.15s;\
      }\
      .measurably-signin-input:focus {\
        border-color: #0d9488;\
        outline: none;\
      }\
      .measurably-signin-input::placeholder {\
        color: rgba(255,255,255,0.3);\
      }\
      .measurably-signin-divider {\
        display: flex;\
        align-items: center;\
        gap: 8px;\
        margin: 10px 0;\
        color: rgba(255,255,255,0.25);\
        font-size: 11px;\
      }\
      .measurably-signin-divider::before,\
      .measurably-signin-divider::after {\
        content: "";\
        flex: 1;\
        height: 1px;\
        background: rgba(255,255,255,0.08);\
      }\
      .measurably-signin-divider span {\
        padding: 0 4px;\
        color: rgba(255,255,255,0.3);\
      }\
      .measurably-signin-google {\
        width: 100%;\
        padding: 9px 12px;\
        border: 1px solid rgba(255,255,255,0.12);\
        border-radius: 8px;\
        background: rgba(255,255,255,0.06);\
        color: #e2e8f0;\
        font-size: 13px;\
        font-weight: 500;\
        font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;\
        cursor: pointer;\
        display: flex;\
        align-items: center;\
        justify-content: center;\
        gap: 8px;\
        transition: all 0.15s;\
      }\
      .measurably-signin-google:hover {\
        background: rgba(255,255,255,0.1);\
        border-color: rgba(255,255,255,0.2);\
      }\
      .measurably-signin-error {\
        font-size: 12px;\
        color: #fca5a5;\
        margin-bottom: 8px;\
        line-height: 1.3;\
      }\
      .measurably-signin-back {\
        all: unset;\
        cursor: pointer;\
        color: rgba(255,255,255,0.4);\
        font-size: 16px;\
        line-height: 1;\
        padding: 2px 4px;\
        border-radius: 4px;\
        transition: color 0.15s;\
      }\
      .measurably-signin-back:hover { color: rgba(255,255,255,0.7); }\
      .measurably-signin-pending {\
        text-align: center;\
        padding: 16px 12px;\
        color: rgba(255,255,255,0.6);\
        font-size: 12px;\
        line-height: 1.5;\
      }\
    ';
    document.head.appendChild(style);
  }

  // ---------------------------------------------------------------------------
  // Input-anchored positioning
  // ---------------------------------------------------------------------------

  function rediscoverContainer() {
    // Try containerFinder first
    if (_containerFinder) {
      try {
        var found = _containerFinder();
        if (found && found.isConnected) {
          _containerEl = found;
          return true;
        }
      } catch (e) {}
    }
    // Try input's form or parent
    if (_inputEl && _inputEl.isConnected) {
      var form = _inputEl.closest("form");
      if (form) { _containerEl = form; return true; }
      if (_inputEl.parentElement) { _containerEl = _inputEl.parentElement; return true; }
    }
    return false;
  }

  function positionNearInput() {
    if (!_panelEl || _userDragged) return;

    // If container is gone, try to re-discover
    if (!_containerEl || !_containerEl.isConnected) {
      if (!rediscoverContainer()) {
        // Fall back to bottom-right fixed
        _panelEl.style.right = "16px";
        _panelEl.style.bottom = "80px";
        _panelEl.style.left = "auto";
        _panelEl.style.top = "auto";
        return;
      }
    }

    var containerRect = _containerEl.getBoundingClientRect();

    // Container is offscreen or hidden
    if (containerRect.width === 0 && containerRect.height === 0) {
      return;
    }

    var gap = 10;

    requestAnimationFrame(function () {
      if (!_panelEl) return;
      var panelWidth = _panelEl.offsetWidth || (_state === STATE.PILL ? 160 : 360);
      var panelHeight = _panelEl.offsetHeight;
      var viewportWidth = window.innerWidth;
      var viewportHeight = window.innerHeight;

      // Left-align with input container
      var left = containerRect.left;
      // Place above input
      var top = containerRect.top - panelHeight - gap;

      // If no room above, place below
      if (top < 10) {
        top = containerRect.bottom + gap;
      }

      // Clamp to viewport
      left = clamp(left, 10, viewportWidth - panelWidth - 10);
      top = clamp(top, 10, viewportHeight - panelHeight - 10);

      _panelEl.style.left = left + "px";
      _panelEl.style.top = top + "px";
      _panelEl.style.right = "auto";
      _panelEl.style.bottom = "auto";
    });
  }

  function makeThrottled(fn, delay) {
    var timer = null;
    return function () {
      if (timer) return;
      timer = setTimeout(function () {
        timer = null;
        fn();
      }, delay);
    };
  }

  var onScrollThrottled = makeThrottled(positionNearInput, 100);
  var onResizeThrottled = makeThrottled(positionNearInput, 100);

  function observeContainer() {
    if (_containerObserver) _containerObserver.disconnect();
    if (!_containerEl || !_containerEl.isConnected) return;

    try {
      _containerObserver = new IntersectionObserver(function () {
        positionNearInput();
      }, { threshold: [0, 0.5, 1] });
      _containerObserver.observe(_containerEl);
    } catch (e) {}
  }

  // ---------------------------------------------------------------------------
  // Build collapsed pill
  // ---------------------------------------------------------------------------

  /**
   * Create the idle pill — logo-only, no score or gauge.
   */
  function createIdlePill() {
    _panelEl.innerHTML = '<div class="measurably-pill" data-action="expand">' +
      '<span class="measurably-pill-logo">' + mLogo(20) + '</span>' +
      '</div>';
    _pillCreated = false;
    _pillScoreText = null;
    _pillArcFg = null;
    _pillDots = [];
    bindActions();
    _panelEl.style.display = "";
    _panelEl.style.opacity = "1";
    positionNearInput();
  }

  /**
   * Create the typing pill — logo + typewriter text with blinking cursor.
   */
  function createTypingPill() {
    stopTypewriter();
    _typewriterPhrase = randomPhrase();

    _panelEl.innerHTML = '<div class="measurably-pill measurably-pill-enter" data-action="expand">' +
      '<span class="measurably-pill-logo">' + mLogo(20) + '</span>' +
      '<span class="measurably-pill-typing">' +
        '<span class="measurably-pill-typing-text"></span>' +
        '<span class="measurably-pill-cursor">|</span>' +
      '</span>' +
    '</div>';

    _pillCreated = false;
    bindActions();
    _panelEl.style.display = "";
    _panelEl.style.opacity = "1";
    positionNearInput();

    var textEl = _panelEl.querySelector(".measurably-pill-typing-text");
    function tick() {
      if (!_panelEl || !_panelEl.contains(textEl)) {
        clearInterval(_typewriterTimer);
        clearTimeout(_typewriterTimer);
        _typewriterTimer = null; return;
      }
      _typewriterIndex++;
      textEl.textContent = _typewriterPhrase.slice(0, _typewriterIndex);
      if (_typewriterIndex >= _typewriterPhrase.length) {
        clearInterval(_typewriterTimer);
        // Pause, then pick a new phrase and cycle
        _typewriterTimer = setTimeout(function () {
          if (!_panelEl || !_panelEl.contains(textEl)) { _typewriterTimer = null; return; }
          _typewriterIndex = 0;
          _typewriterPhrase = randomPhrase();
          _typewriterTimer = setInterval(tick, 40);
        }, 1800);
      }
    }
    _typewriterTimer = setInterval(tick, 40);
  }

  /**
   * Create the pill DOM once (first render). Stores references for incremental updates.
   */
  function createPill() {
    var score = _lastScore || 0;
    var color = scoreColor(score);

    // Arc gauge: 270-degree arc (34x34, r=14)
    // Fill is controlled via stroke-dasharray (not dashoffset) so it grows from the start
    var arcR = 14;
    var arcCirc = 2 * Math.PI * arcR;
    var arcFraction = 0.75; // 270 degrees
    var arcLen = arcCirc * arcFraction;
    var fillLen = arcLen * score / 100;
    var arcRotate = 135;

    var arcSvg = '<svg width="34" height="34" viewBox="0 0 34 34">' +
      '<circle class="measurably-pill-arc-bg" cx="17" cy="17" r="' + arcR + '" ' +
        'stroke-dasharray="' + arcLen + ' ' + (arcCirc - arcLen) + '" ' +
        'transform="rotate(' + arcRotate + ' 17 17)"/>' +
      '<circle class="measurably-pill-arc-fg" cx="17" cy="17" r="' + arcR + '" ' +
        'stroke-dasharray="' + fillLen + ' ' + arcCirc + '" ' +
        'style="stroke:' + color + '" ' +
        'transform="rotate(' + arcRotate + ' 17 17)"/>' +
      '</svg>';

    // Dimension dots
    var allDims = getDimArray();
    var dotsHtml = '';
    for (var i = 0; i < allDims.length; i++) {
      var d = allDims[i];
      var op = dotOpacity(d.score);
      dotsHtml += '<span class="measurably-pill-dot" data-dim-index="' + i + '" style="background:' + d.color + ';opacity:' + op + '"></span>';
    }

    // Streak badge
    var streakHtml = _streak > 0 ? '<span class="measurably-pill-streak">' + SVG_ICONS.flame + _streak + '</span>' : '';

    _panelEl.innerHTML = '<div class="measurably-pill measurably-pill-enter" data-action="expand">' +
      '<span class="measurably-pill-logo">' + mLogo(20) + '</span>' +
      '<span class="measurably-pill-gauge">' +
        arcSvg +
        '<span class="measurably-pill-score-text" style="color:' + color + '">' + score + '</span>' +
      '</span>' +
      '<span class="measurably-pill-divider"></span>' +
      '<span class="measurably-pill-dots">' + dotsHtml + '</span>' +
      streakHtml +
      '</div>';

    // Store references for incremental updates
    _pillScoreText = _panelEl.querySelector(".measurably-pill-score-text");
    _pillArcFg = _panelEl.querySelector(".measurably-pill-arc-fg");
    _pillDots = Array.prototype.slice.call(_panelEl.querySelectorAll(".measurably-pill-dot"));
    _pillCreated = true;

    // Remove entrance animation class after it plays
    var pillEl = _panelEl.querySelector(".measurably-pill");
    if (pillEl) {
      setTimeout(function () {
        if (pillEl) pillEl.classList.remove("measurably-pill-enter");
      }, 260);
    }
  }

  /**
   * Update pill in-place without destroying DOM. No re-render, no animation replay.
   * Score text and arc gauge are owned by updateScoreDisplay() / animateScoreTo(),
   * so we only update dimension dots here to avoid double-write flashes.
   */
  function updatePill() {
    var allDims = getDimArray();
    for (var i = 0; i < _pillDots.length && i < allDims.length; i++) {
      _pillDots[i].style.opacity = dotOpacity(allDims[i].score);
      _pillDots[i].style.background = allDims[i].color;
    }
    var pillEl = _panelEl && _panelEl.querySelector(".measurably-pill");
    if (pillEl) {
      if (_aiScorePending) pillEl.classList.add("measurably-pill-refining");
      else pillEl.classList.remove("measurably-pill-refining");
    }
  }

  // ---------------------------------------------------------------------------
  // Build expanded panel
  // ---------------------------------------------------------------------------

  function headerBarHtml() {
    return '<div class="measurably-header-bar">' +
      '<div class="measurably-header-brand">' +
        mLogo(20) +
        '<span class="measurably-header-wordmark">Measurably</span>' +
      '</div>' +
      '<div class="measurably-header-actions">' +
        '<button class="measurably-collapse-btn measurably-reset-pos-btn" data-action="reset-position" title="Reset position">' +
          SVG_ICONS.crosshair +
          '<span class="measurably-collapse-tip">Reset</span>' +
        '</button>' +
        '<button class="measurably-collapse-btn" data-action="collapse">' +
          SVG_ICONS.chevronDown +
          '<span class="measurably-collapse-tip">Minimize</span>' +
        '</button>' +
      '</div>' +
    '</div>';
  }

  function getDimArray() {
    if (self.SuggestionEngine) {
      return self.SuggestionEngine.getAllDimensionScores({ dimensions: _lastDimensions || {}, overall: _lastScore || 0 });
    }
    return [];
  }

  function buildExpandedPanel() {
    var score = _lastScore || 0;
    var circumference = 2 * Math.PI * 21;
    var offset = circumference - (circumference * score / 100);
    var color = scoreColor(score);

    var delta = _previousScore != null ? score - _previousScore : 0;
    var deltaClass, deltaHtml;
    if (delta > 0) {
      deltaClass = "measurably-delta-positive";
      deltaHtml = '<span style="display:inline-flex;align-items:center;gap:2px">' + SVG_ICONS.arrowUp + '+' + delta + ' pts</span>';
    } else if (delta < 0) {
      deltaClass = "measurably-delta-negative";
      deltaHtml = '<span style="display:inline-flex;align-items:center;gap:2px">' + SVG_ICONS.arrowDown + delta + ' pts</span>';
    } else {
      deltaClass = "measurably-delta-neutral";
      deltaHtml = 'First prompt';
    }

    // Streak pill
    var streakHtml = '';
    if (_streak > 0) {
      streakHtml = '<span class="measurably-streak-pill"><span style="display:inline-flex">' + SVG_ICONS.flame + '</span>' + _streak + '</span>';
    }

    // Ring glow
    var glowFilter = 'filter:drop-shadow(0 0 6px ' + color + '15)';

    // Scoring method badge
    var methodBadge;
    if (_scoringMethod === "llm") {
      methodBadge = '<div style="font-size:9px;color:#0d9488;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:4px;font-weight:600">AI Scored</div>';
    } else if (_aiScorePending) {
      methodBadge = '<div style="font-size:9px;color:rgba(255,255,255,0.45);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:4px;font-weight:500">' +
        '<span style="display:inline-block;animation:measurably-refine-pulse 1.5s ease-in-out infinite">Refining\u2026</span></div>';
    } else {
      methodBadge = '<div style="font-size:9px;color:rgba(255,255,255,0.3);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:4px">Estimated</div>';
    }

    // Coaching content (right column) — use LLM feedback if available
    var coachHtml = methodBadge;
    if (_scoringMethod === "llm" && _llmFeedback) {
      coachHtml += '<div class="measurably-coach-text">' + escapeHtml(_llmFeedback) + '</div>';
    } else {
      var suggestions = self.SuggestionEngine ? self.SuggestionEngine.getSuggestions({ dimensions: _lastDimensions || {}, overall: score }, _promptText) : [];
      if (suggestions.length > 0) {
        var s = suggestions[0];
        var secondaryHtml = "";
        if (suggestions.length > 1) {
          var s2 = suggestions[1];
          secondaryHtml = '<div class="measurably-coach-secondary" style="border-left-color:' + s2.color + '">' +
            escapeHtml(s2.suggestion) + '</div>';
        }
        coachHtml += '<div class="measurably-coach-dim-tag" style="color:' + s.color + '">' +
          '<span style="display:inline-flex">' + s.icon + '</span>' +
          escapeHtml(s.dimensionName) +
          '</div>' +
          '<div class="measurably-coach-text">' + escapeHtml(s.suggestion) + '</div>' +
          secondaryHtml;
      } else {
        coachHtml += '<div class="measurably-coach-good">Your prompt covers all key dimensions</div>';
      }
    }

    // Dimension dots row
    var allDims = getDimArray();
    var dotsRowHtml = allDims.map(function (d) {
      var op = dotOpacity(d.score);
      var abbr = DIM_ABBREVS[d.key] || d.shortName || d.key.slice(0, 2);
      var dimScore = Math.round(d.score);
      var dimColor = scoreColor(dimScore);
      var desc = DIM_DESCRIPTIONS[d.key] || "";
      var tooltip = '<div class="measurably-dim-tooltip">' +
        '<div class="measurably-dim-tooltip-header">' +
          '<span class="measurably-dim-tooltip-name">' + escapeHtml(d.displayName) + '</span>' +
          '<span class="measurably-dim-tooltip-score" style="color:' + dimColor + '">' + dimScore + '/100</span>' +
        '</div>' +
        '<div class="measurably-dim-tooltip-bar">' +
          '<div class="measurably-dim-tooltip-bar-fill" style="width:' + dimScore + '%;background:' + d.color + '"></div>' +
        '</div>' +
        (desc ? '<div class="measurably-dim-tooltip-desc">' + escapeHtml(desc) + '</div>' : '') +
        '</div>';
      return '<button class="measurably-dim-dot-btn" data-action="toggle-dims">' +
        '<span class="measurably-dim-dot-circle" style="background:' + d.color + ';opacity:' + op + '"></span>' +
        '<span class="measurably-dim-dot-label">' + abbr + '</span>' +
        tooltip +
        '</button>';
    }).join("");

    // Full dimension detail bars (hidden by default)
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

    // Enhance button / Sign-in area
    var enhanceHtml = "";
    if (!_authenticated) {
      // Unauthenticated: show sign-in CTA or inline form
      if (_showSignInForm) {
        enhanceHtml = buildSignInForm();
      } else {
        enhanceHtml = '<div class="measurably-enhance-wrap">' +
          '<button class="measurably-signin-cta" data-action="show-signin">' +
          '<span style="display:inline-flex">' + SVG_ICONS.lock + '</span> Sign in to Enhance' +
          '</button></div>';
      }
    } else if (_subscriptionTier !== "free" || _freeUsesRemaining > 0) {
      var usesLabel = "";
      if (_subscriptionTier === "free") {
        var usesColor = _freeUsesRemaining <= 1 ? "#f59e0b" : "rgba(255,255,255,0.5)";
        usesLabel = '<span class="measurably-uses-badge" style="color:' + usesColor + '">' +
          _freeUsesRemaining + ' left</span>';
      }
      if (_enhanceLoading) {
        enhanceHtml = '<div class="measurably-enhance-wrap">' +
          '<button class="measurably-enhance-btn" disabled>' +
          '<div class="measurably-spinner"></div>' +
          '</button></div>';
      } else if (_enhanceError) {
        enhanceHtml = '<div class="measurably-enhance-wrap">' +
          '<div style="background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.25);border-radius:10px;padding:10px 12px;font-size:12px;color:#fca5a5;line-height:1.4;">' +
          escapeHtml(_enhanceError) +
          '</div>' +
          '<button class="measurably-enhance-btn" data-action="enhance" style="margin-top:8px;opacity:0.85;">' +
          '<span style="display:inline-flex">' + SVG_ICONS.wand + '</span> Try Again' + usesLabel +
          '</button></div>';
      } else {
        enhanceHtml = '<div class="measurably-enhance-wrap">' +
          '<button class="measurably-enhance-btn" data-action="enhance">' +
          '<span style="display:inline-flex">' + SVG_ICONS.wand + '</span> Enhance Prompt' + usesLabel +
          '</button></div>';
      }
    } else {
      enhanceHtml = '<div class="measurably-enhance-wrap">' +
        '<a class="measurably-upgrade-link" href="https://measurably.dev/dashboard/settings?upgrade=pro" target="_blank" rel="noopener">' +
        SVG_ICONS.lock + ' Free enhances used up \u2014 <strong>Upgrade to Pro</strong>' +
        '</a>' +
        '</div>';
    }

    // Footer stats with hover tooltips
    var footerHtml = '<div class="measurably-footer">' +
      '<span class="measurably-footer-left">' + _todayPromptCount + ' prompts today' +
        '<span class="measurably-footer-tip">You\u2019ve scored ' + _todayPromptCount + ' prompt' + (_todayPromptCount !== 1 ? 's' : '') + ' today. Keep going!</span>' +
      '</span>' +
      (_personalRecord > 0 ? '<span class="measurably-pr"><span style="display:inline-flex">' + SVG_ICONS.star + '</span> PR ' + _personalRecord +
        '<span class="measurably-footer-tip">Your all-time best score</span>' +
      '</span>' : '') +
      '</div>';

    return '<div class="measurably-expanded">' +
      headerBarHtml() +
      // Two-column main
      '<div class="measurably-main" data-action="drag">' +
        '<div class="measurably-main-left">' +
          '<div class="measurably-ring-wrap" style="' + glowFilter + '">' +
            '<svg viewBox="0 0 48 48">' +
              '<circle class="measurably-score-ring-bg" cx="24" cy="24" r="21"/>' +
              '<circle class="measurably-score-ring-fg" cx="24" cy="24" r="21" ' +
                'stroke-dasharray="' + circumference + '" ' +
                'stroke-dashoffset="' + offset + '" ' +
                'style="stroke:' + color + '"/>' +
            '</svg>' +
            '<div class="measurably-score-center">' +
              '<span class="measurably-score-number" style="color:' + color + '">' + score + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="measurably-delta ' + deltaClass + '">' + deltaHtml + '</div>' +
          streakHtml +
        '</div>' +
        '<div class="measurably-main-right">' +
          coachHtml +
        '</div>' +
      '</div>' +
      // Dimension dots row
      '<div class="measurably-dims-row">' + dotsRowHtml + '</div>' +
      // Dimension detail bars (hidden)
      '<div class="measurably-dims-detail' + (_dimsDetailVisible ? ' measurably-dims-visible' : '') + '">' + barsHtml + '</div>' +
      enhanceHtml +
      footerHtml +
      '</div>';
  }

  function buildImproveResult() {
    var before = _lastScore || 0;
    var after = _improvedScore || 0;
    var delta = after - before;
    var deltaColor;
    if (delta > 0) deltaColor = "#10b981";
    else if (delta < 0) deltaColor = "#ef4444";
    else deltaColor = "rgba(255,255,255,0.4)";
    var circumference = 2 * Math.PI * 21;

    // Method indicator
    var methodHtml = '<span style="color:#0d9488;display:inline-flex;align-items:center;gap:4px">' + SVG_ICONS.wand + ' AI Enhanced</span>';

    var pointsBadge = '';
    if (delta > 0) {
      pointsBadge = '<div class="measurably-improve-badge" style="color:#10b981;font-size:13px;font-weight:700;margin-top:2px">+' + delta + ' points</div>';
    } else if (delta < 0) {
      pointsBadge = '<div class="measurably-improve-badge" style="color:#ef4444;font-size:13px;font-weight:700;margin-top:2px">' + delta + ' points</div>';
    }

    // Animated dimension bars — use DIMENSION_META when available for canonical keys/names
    var dimBarsHtml = "";
    var META = self.SuggestionEngine ? self.SuggestionEngine.DIMENSION_META : null;
    var DIM_KEYS_FALLBACK = ["specificity", "contextEngineering", "taskDecomposition", "iterationQuality", "tokenEfficiency", "outputSpecification"];
    var DIM_NAMES_FALLBACK = { specificity: "Specificity", contextEngineering: "Context", taskDecomposition: "Decomposition", iterationQuality: "Iteration", tokenEfficiency: "Efficiency", outputSpecification: "Output Spec" };
    var dimKeys = META ? Object.keys(META) : DIM_KEYS_FALLBACK;
    for (var i = 0; i < dimKeys.length; i++) {
      var key = dimKeys[i];
      var oldVal = 0;
      var newVal = 0;
      if (_lastDimensions) {
        var dim = _lastDimensions[key];
        if (dim != null) oldVal = Math.round(typeof dim === "object" ? dim.score : dim);
      }
      if (_improvedDimensions) {
        var iDim = _improvedDimensions[key];
        if (iDim != null) newVal = Math.round(typeof iDim === "object" ? iDim.score : iDim);
      }
      var d = newVal - oldVal;
      var dSign = d > 0 ? "+" : "";
      var dColor;
      if (d > 0) dColor = "#10b981";
      else if (d < 0) dColor = "#ef4444";
      else dColor = "rgba(255,255,255,0.3)";
      var barColor = scoreColor(newVal);
      var delay = i * 80;
      var name = META && META[key] ? META[key].displayName : (DIM_NAMES_FALLBACK[key] || key);

      dimBarsHtml += '<div class="measurably-ir-dim-row">' +
        '<div class="measurably-ir-dim-header">' +
          '<span class="measurably-ir-dim-name">' + escapeHtml(name) + '</span>' +
          '<span class="measurably-ir-dim-scores">' +
            '<span style="color:rgba(255,255,255,0.4)">' + oldVal + '</span>' +
            '<span style="color:rgba(255,255,255,0.25)">\u2192</span>' +
            '<span style="color:' + barColor + '">' + newVal + '</span>' +
            (d !== 0 ? '<span class="measurably-ir-dim-delta" style="color:' + dColor + '">' + dSign + d + '</span>' : '') +
          '</span>' +
        '</div>' +
        '<div class="measurably-ir-dim-bar-track">' +
          '<div class="measurably-ir-dim-bar-old" style="width:' + oldVal + '%"></div>' +
          '<div class="measurably-ir-dim-bar-new" style="background:' + barColor + ';width:0%;transition-delay:' + delay + 'ms" data-target-width="' + newVal + '%"></div>' +
        '</div>' +
        '</div>';
    }

    // Re-enhance button
    var reEnhanceHtml = "";
    if (_enhanceCount < MAX_ENHANCES) {
      var reLabel = "Enhance Again";
      if (_enhanceCount > 0) reLabel += " (" + (_enhanceCount + 1) + "/" + MAX_ENHANCES + ")";
      reEnhanceHtml = '<button class="measurably-action-btn measurably-action-btn-reenhance" data-action="re-enhance">' +
        '<span style="display:inline-flex">' + SVG_ICONS.wand + '</span> ' + reLabel +
        '</button>';
    }

    // Enhanced result
    var enhancedResultHtml = '<div class="measurably-er-wrap">' +
      '<div class="measurably-er-header">' +
        '<span class="measurably-er-label">Enhanced prompt</span>' +
        '<button class="measurably-er-copy" data-action="copy-enhanced">Copy</button>' +
      '</div>' +
      '<div class="measurably-er-text">' + escapeHtml(_rewrittenText || "") + '</div>' +
      '</div>';

    var feedbackHtml = "";
    if (_improvedFeedback) {
      feedbackHtml = '<div class="measurably-ir-feedback">' +
        '<span class="measurably-ir-feedback-label">' + SVG_ICONS.wand + ' What improved</span>' +
        '<p class="measurably-ir-feedback-text">' + escapeHtml(_improvedFeedback) + '</p>' +
      '</div>';
    }

    return '<div class="measurably-expanded measurably-expanded-wide">' +
      headerBarHtml() +
      '<div class="measurably-ir-header" data-action="drag">' +
        '<div class="measurably-ring-wrap measurably-ring-glow" style="filter:drop-shadow(0 0 8px ' + scoreColor(after) + '30);width:40px;height:40px">' +
          '<svg viewBox="0 0 48 48">' +
            '<circle class="measurably-score-ring-bg" cx="24" cy="24" r="21"/>' +
            '<circle class="measurably-score-ring-fg" cx="24" cy="24" r="21" ' +
              'stroke-dasharray="' + circumference + '" ' +
              'stroke-dashoffset="' + (circumference - (circumference * after / 100)) + '" ' +
              'style="stroke:' + scoreColor(after) + '"/>' +
          '</svg>' +
          '<div class="measurably-score-center">' +
            '<span class="measurably-score-number" style="color:' + scoreColor(after) + ';font-size:14px">' + after + '</span>' +
          '</div>' +
        '</div>' +
        '<div style="margin-left:12px">' +
          '<div>' + methodHtml + '</div>' +
          '<div class="measurably-before-after" style="margin-top:2px">' +
            '<span class="measurably-ba-score" style="color:rgba(255,255,255,0.4)">' + before + '</span>' +
            '<span class="measurably-ba-arrow">\u2192</span>' +
            '<span class="measurably-ba-score" style="color:' + scoreColor(after) + '">' + after + '</span>' +
            (delta > 0 ? '<span style="color:#10b981;font-weight:700;margin-left:6px">+' + delta + '</span>' : '') +
          '</div>' +
        '</div>' +
      '</div>' +
      // Enhanced result
      enhancedResultHtml +
      // AI feedback on what changed
      feedbackHtml +
      // Dimension bars
      '<div class="measurably-ir-dims" style="padding:0 16px 8px">' + dimBarsHtml + '</div>' +
      '<div class="measurably-action-btns" style="padding:0 16px 12px">' +
        '<button class="measurably-action-btn measurably-action-btn-primary" data-action="apply">Apply Enhanced</button>' +
        '<button class="measurably-action-btn" data-action="undo">Keep Original</button>' +
        reEnhanceHtml +
      '</div>' +
      '</div>';
  }

  // ---------------------------------------------------------------------------
  // Render (state machine switch)
  // ---------------------------------------------------------------------------

  function render() {
    if (!_panelEl) return;

    switch (_state) {
      case STATE.HIDDEN:
        _panelEl.style.display = "none";
        return;

      case STATE.PILL:
        if (_pillCreated && _panelEl.querySelector(".measurably-pill")) {
          updatePill();
          // Incremental update — actions already bound, just reposition
          _panelEl.style.display = "";
          positionNearInput();
          return;
        } else {
          createPill();
        }
        break;

      case STATE.EXPANDED:
        _pillCreated = false; // Pill DOM destroyed — force re-creation on next collapse
        _pillScoreText = null;
        _pillArcFg = null;
        _pillDots = [];
        _panelEl.innerHTML = buildExpandedPanel();
        // Trigger staggered bar fill animations if detail visible
        if (_dimsDetailVisible) {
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
        // Reposition after browser has laid out the full expanded panel height
        requestAnimationFrame(function () {
          requestAnimationFrame(function () {
            if (_panelEl) positionNearInput();
          });
        });
        break;

      case STATE.IMPROVE_RESULT:
        _pillCreated = false;
        _pillScoreText = null;
        _pillArcFg = null;
        _pillDots = [];
        _panelEl.innerHTML = buildImproveResult();
        // Animate dimension bars after paint, then reposition once panel is at full size
        requestAnimationFrame(function () {
          if (!_panelEl) return;
          requestAnimationFrame(function () {
            if (!_panelEl) return;
            var bars = _panelEl.querySelectorAll(".measurably-ir-dim-bar-new");
            bars.forEach(function (bar) {
              var target = bar.getAttribute("data-target-width");
              if (target) bar.style.width = target;
            });
            // Reposition now that panel has reached its final expanded dimensions
            positionNearInput();
          });
        });
        break;

      case STATE.IDLE:
        // If typewriter is active or just finished, leave the typing pill alone
        if (_typewriterTimer !== null || _typewriterPhrase) return;
        // After reset/SPA nav, don't show idle pill unless user was already viewing it
        if (!_hasBeenShown) {
          _panelEl.style.display = "none";
          return;
        }
        createIdlePill();
        return; // createIdlePill handles display, position, and actions
    }

    _panelEl.style.display = "";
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

    // Copy enhanced
    _panelEl.querySelectorAll("[data-action=copy-enhanced]").forEach(function (el) {
      el.addEventListener("click", function (e) {
        e.stopPropagation();
        if (_rewrittenText) {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(_rewrittenText).then(function () {
              showToast("Copied to clipboard", "success");
            }).catch(function () {
              showToast("Copy failed \u2014 select text manually", "error");
            });
          } else {
            showToast("Copy failed \u2014 select text manually", "error");
          }
        }
      });
    });

    // Re-enhance
    _panelEl.querySelectorAll("[data-action=re-enhance]").forEach(function (el) {
      el.addEventListener("click", function (e) {
        e.stopPropagation();
        if (_rewrittenText && _enhanceCount < MAX_ENHANCES) {
          // Save original scores on first re-enhance so undo can restore them
          if (_preEnhanceScore == null) {
            _preEnhanceScore = _lastScore;
            _preEnhanceDimensions = _lastDimensions;
          }
          // Update baseline to current improved values for the next round
          _lastScore = _improvedScore;
          _lastDimensions = _improvedDimensions;
          handleEnhance(_rewrittenText);
        }
      });
    });

    // Sign-in actions
    _panelEl.querySelectorAll("[data-action=show-signin]").forEach(function (el) {
      el.addEventListener("click", function (e) {
        e.stopPropagation();
        _showSignInForm = true;
        _signInError = null;
        render();
      });
    });
    _panelEl.querySelectorAll("[data-action=hide-signin]").forEach(function (el) {
      el.addEventListener("click", function (e) {
        e.stopPropagation();
        _showSignInForm = false;
        _signInError = null;
        render();
      });
    });
    _panelEl.querySelectorAll("[data-action=signin-submit]").forEach(function (el) {
      el.addEventListener("click", function (e) {
        e.stopPropagation();
        handleEmailSignIn();
      });
    });
    _panelEl.querySelectorAll("[data-action=signin-google]").forEach(function (el) {
      el.addEventListener("click", function (e) {
        e.stopPropagation();
        handleGoogleSignIn();
      });
    });
    // Prevent sign-in inputs from bubbling keyboard events to the host page
    _panelEl.querySelectorAll(".measurably-signin-input").forEach(function (el) {
      ["keydown", "keyup", "keypress", "input"].forEach(function (evt) {
        el.addEventListener(evt, function (e) { e.stopPropagation(); });
      });
      // Enter key in password field submits
      if (el.getAttribute("type") === "password") {
        el.addEventListener("keydown", function (e) {
          if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            handleEmailSignIn();
          }
        });
      }
    });

    // Toggle dimension detail
    _panelEl.querySelectorAll("[data-action=toggle-dims]").forEach(function (el) {
      el.addEventListener("click", function (e) {
        e.stopPropagation();
        toggleDimsDetail();
      });
    });

    // Drag
    var dragArea = _panelEl.querySelector("[data-action=drag]");
    if (dragArea) {
      dragArea.addEventListener("mousedown", startDrag);
      dragArea.addEventListener("touchstart", startDragTouch, { passive: false });
    }
  }

  function toggleDimsDetail() {
    _dimsDetailVisible = !_dimsDetailVisible;
    var detail = _panelEl && _panelEl.querySelector(".measurably-dims-detail");
    if (detail) {
      detail.classList.toggle("measurably-dims-visible", _dimsDetailVisible);
      // Animate bars on show
      if (_dimsDetailVisible) {
        requestAnimationFrame(function () {
          if (!_panelEl) return;
          var bars = _panelEl.querySelectorAll(".measurably-dim-bar-fill");
          bars.forEach(function (bar) {
            var target = bar.getAttribute("data-target-width");
            if (target) {
              requestAnimationFrame(function () { bar.style.width = target; });
            }
          });
        });
      }
    }
    positionNearInput();
  }

  // ---------------------------------------------------------------------------
  // Drag
  // ---------------------------------------------------------------------------

  function isDragIgnoreTarget(target) {
    return target.closest("[data-action=collapse]") ||
      target.closest("[data-action=enhance]") ||
      target.closest("[data-action=re-enhance]") ||
      target.closest("[data-action=reset-position]") ||
      target.closest("[data-action=toggle-dims]") ||
      target.closest("[data-action=show-signin]") ||
      target.closest("[data-action=hide-signin]") ||
      target.closest("[data-action=signin-submit]") ||
      target.closest("[data-action=signin-google]") ||
      target.closest(".measurably-signin-input");
  }

  function startDrag(e) {
    if (isDragIgnoreTarget(e.target)) return;
    _isDragging = true;
    var rect = _panelEl.getBoundingClientRect();
    _dragOffsetX = e.clientX - rect.left;
    _dragOffsetY = e.clientY - rect.top;
    document.addEventListener("mousemove", onDrag);
    document.addEventListener("mouseup", stopDrag);
    e.preventDefault();
  }

  function startDragTouch(e) {
    if (isDragIgnoreTarget(e.target)) return;
    _isDragging = true;
    var touch = e.touches[0];
    var rect = _panelEl.getBoundingClientRect();
    _dragOffsetX = touch.clientX - rect.left;
    _dragOffsetY = touch.clientY - rect.top;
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
        var stats = resp.stats || resp;
        _todayPromptCount = Math.max(_todayPromptCount, stats.promptCount || 0);
        _todayBest = Math.max(_todayBest, stats.bestScore || 0);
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
      if (_state === STATE.EXPANDED || _state === STATE.IMPROVE_RESULT) {
        showCelebration(true);
      } else {
        _pendingCelebration = "record";
      }
      return;
    }
    if (score > _todayBest) {
      _todayBest = score;
      if (_state === STATE.EXPANDED || _state === STATE.IMPROVE_RESULT) {
        showCelebration(false);
      } else {
        _pendingCelebration = "best";
      }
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
          if (_subscriptionTier === "free") {
            chrome.runtime.sendMessage({ type: "GET_FREE_AI_USES" }, function (usesResp) {
              if (chrome.runtime.lastError || !usesResp) return;
              var enhance = usesResp.enhance || usesResp;
              _freeUsesRemaining = enhance.remaining != null ? enhance.remaining : 5;
              _freeUsesTotal = enhance.total || 5;
              render();
            });
          }
        });
      });
    } catch (e) {}
  }

  // ---------------------------------------------------------------------------
  // Sign-in form builder + auth handlers
  // ---------------------------------------------------------------------------

  function buildSignInForm() {
    var errorHtml = _signInError
      ? '<div class="measurably-signin-error">' + escapeHtml(_signInError) + '</div>'
      : '';

    var formContent;
    if (_googleAuthPending) {
      formContent = '<div class="measurably-signin-pending">' +
        '<div class="measurably-spinner" style="margin:0 auto 8px"></div>' +
        'Completing sign-in in new tab\u2026</div>';
    } else if (_signInLoading) {
      formContent = '<div class="measurably-signin-pending">' +
        '<div class="measurably-spinner" style="margin:0 auto"></div></div>';
    } else {
      formContent = errorHtml +
        '<input class="measurably-signin-input" type="email" placeholder="Email" data-signin-field="email" autocomplete="email" />' +
        '<input class="measurably-signin-input" type="password" placeholder="Password" data-signin-field="password" autocomplete="current-password" />' +
        '<button class="measurably-enhance-btn" data-action="signin-submit" style="margin-bottom:0">' +
        'Sign In</button>' +
        '<div class="measurably-signin-divider"><span>or</span></div>' +
        '<button class="measurably-signin-google" data-action="signin-google">' +
        SVG_ICONS.google + ' Sign in with Google</button>';
    }

    return '<div class="measurably-signin-form">' +
      '<div class="measurably-signin-form-header">' +
        '<span style="font-size:12px;font-weight:600;color:#0d9488;">Sign in to Measurably</span>' +
        '<button class="measurably-signin-back" data-action="hide-signin">\u00d7</button>' +
      '</div>' +
      formContent +
      '</div>';
  }

  function handleEmailSignIn() {
    if (!_panelEl) return;
    var emailEl = _panelEl.querySelector('[data-signin-field="email"]');
    var passEl = _panelEl.querySelector('[data-signin-field="password"]');
    if (!emailEl || !passEl) return;

    var email = emailEl.value.trim();
    var password = passEl.value;

    if (!email || !password) {
      _signInError = "Email and password are required.";
      render();
      return;
    }

    _signInError = "Account pairing is temporarily unavailable while secure device pairing is rebuilt.";
    render();
    return;

    _signInLoading = true;
    _signInError = null;
    render();

    var controller = new AbortController();
    var timeoutId = setTimeout(function () { controller.abort(); }, 10000);

    fetch(SUPABASE_URL + "/auth/v1/token?grant_type=password", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: SUPABASE_ANON_KEY,
      },
      body: JSON.stringify({ email: email, password: password }),
      signal: controller.signal,
    })
      .then(function (resp) {
        clearTimeout(timeoutId);
        if (!resp.ok) {
          return resp.json().catch(function () { return {}; }).then(function (errData) {
            throw new Error(errData.error_description || errData.msg || "Invalid email or password.");
          });
        }
        return resp.json();
      })
      .then(function (data) {
        var token = data.access_token;
        if (!token) {
          _signInLoading = false;
          _signInError = "Sign-in failed. Please try again.";
          render();
          return;
        }
        var refreshToken = data.refresh_token;
        var userEmail = (data.user && data.user.email) ? data.user.email : email;

        chrome.runtime.sendMessage({
          type: "SET_AUTH",
          token: token,
          refreshToken: refreshToken,
          email: userEmail,
        }, function (resp) {
          if (chrome.runtime.lastError || !resp || !resp.success) {
            _signInLoading = false;
            _signInError = "Failed to save auth. Try again.";
            render();
            return;
          }
          onAuthSuccess();
        });
      })
      .catch(function (err) {
        _signInLoading = false;
        _signInError = err.name === "AbortError"
          ? "Request timed out. Please try again."
          : (err.message || "Network error. Please try again.");
        render();
      });
  }

  function handleGoogleSignIn() {
    _googleAuthPending = true;
    _signInError = null;
    render();

    chrome.runtime.sendMessage({ type: "INIT_EXTENSION_AUTH" }, function (resp) {
      if (chrome.runtime.lastError || !resp || !resp.started) {
        _googleAuthPending = false;
        _signInError = "Could not start sign-in. Please try again.";
        render();
      }
      // Completion handled by onMessage listener for EXTENSION_AUTH_COMPLETE
    });
  }

  function onAuthSuccess() {
    _authenticated = true;
    _showSignInForm = false;
    _signInLoading = false;
    _signInError = null;
    _googleAuthPending = false;
    showToast("Signed in successfully!", "success");
    loadFreeUses(); // re-fetches subscription tier and free uses, then calls render()
    render();
  }

  // ---------------------------------------------------------------------------
  // Enhance flow
  // ---------------------------------------------------------------------------

  function handleEnhance(reEnhanceText) {
    if (_enhanceLoading || !_inputEl) return;

    var text = reEnhanceText || extractInputText();
    if (!text || text.length < 5) return;

    var isReEnhance = !!reEnhanceText;
    // Save baseline so we can roll back on re-enhance failure
    var savedScore = _lastScore;
    var savedDimensions = _lastDimensions;
    // Only set original text on first enhance, not re-enhances
    if (!_originalText) _originalText = extractInputText();
    _enhanceLoading = true;
    _enhanceError = null;
    render();

    function rollbackOnFailure() {
      if (isReEnhance) {
        _lastScore = savedScore;
        _lastDimensions = savedDimensions;
      }
    }

    chrome.runtime.sendMessage({
      type: "AI_REWRITE",
      prompt: text,
      tool: self._measurablyToolName || "unknown",
      scoreBefore: _lastScore,
    }, function (resp) {
      _enhanceLoading = false;
      if (chrome.runtime.lastError) {
        rollbackOnFailure();
        showToast("Extension error — try reloading the page", "error");
        render();
        return;
      }
      if (!resp || resp.error) {
        rollbackOnFailure();
        var errCode = resp && resp.error;
        if (errCode === "upgrade_required") {
          // Free uses exhausted — force UI update and show upgrade toast
          _freeUsesRemaining = 0;
          _enhanceError = null;
          showToast("Free enhances used up \u2014 upgrade to Pro for unlimited", "error");
        } else {
          // Show inline error for transient failures; toast for auth/config issues
          var INLINE_ERRORS = {
            api_error: "Enhancement failed. Please try again.",
            server_error: "Enhancement failed. Please try again.",
            service_unavailable: "AI service is unavailable. Contact support.",
            timeout: "Request timed out. Try a shorter prompt.",
          };
          var TOAST_ERRORS = {
            rate_limited: "AI Enhance limit reached. Resets daily.",
          };
          // Handle auth errors by reverting to sign-in CTA
          if (errCode === "not_authenticated" || errCode === "session_expired") {
            _authenticated = false;
            _showSignInForm = false;
            render();
            return;
          }
          if (INLINE_ERRORS[errCode]) {
            _enhanceError = INLINE_ERRORS[errCode];
          } else {
            _enhanceError = null;
            showToast(TOAST_ERRORS[errCode] || "AI Enhance failed \u2014 please try again", "error");
          }
        }
        render();
        return;
      }

      if (resp.rewritten) {
        _enhanceError = null;
        _rewrittenText = resp.rewritten;
        _isLocalImprovement = false;
        _improved = true;
        _state = STATE.IMPROVE_RESULT;
        if (isReEnhance) _enhanceCount++;

        if (self.PromptScorer) {
          var newScore = self.PromptScorer.scorePrompt(resp.rewritten);
          _improvedScore = newScore.overall;
          _improvedDimensions = newScore.dimensions;
        }

        if (resp.aiScore) {
          _improvedScore = resp.aiScore.overall || _improvedScore;
          // Extract only the 6 dimension scores — aiScore is flat and includes
          // extra keys (overall, feedback) that would corrupt dimension display
          var DIM_KEYS = ["specificity", "contextEngineering", "taskDecomposition", "iterationQuality", "tokenEfficiency", "outputSpecification"];
          var filteredDims = {};
          for (var di = 0; di < DIM_KEYS.length; di++) {
            var dk = DIM_KEYS[di];
            if (typeof resp.aiScore[dk] === "number") filteredDims[dk] = resp.aiScore[dk];
          }
          _improvedDimensions = Object.keys(filteredDims).length === 6 ? filteredDims : (resp.aiScore.dimensions || _improvedDimensions);
          _improvedFeedback = (typeof resp.aiScore.feedback === "string") ? resp.aiScore.feedback : "";
        }

        if (_subscriptionTier === "free") {
          _freeUsesRemaining = Math.max(0, _freeUsesRemaining - 1);
        }

        render();

        try {
          chrome.runtime.sendMessage({
            type: "SUGGESTION_EVENT",
            payload: {
              action: "ai_enhance_used",
              scoreBefore: _lastScore,
              scoreAfter: _improvedScore
            }
          });
        } catch (e) {}
      } else {
        showToast("AI Enhance returned an empty result — please try again", "error");
        render();
      }
    });
  }

  // _tryLocalImprove removed — Quick Improve killed, AI Enhance is the only path

  function applyImprovement() {
    if (!_inputEl || !_improved || !_rewrittenText) return;

    var appliedText = _rewrittenText;

    // Stash the AI-generated score so handlePromptSubmission can propagate it
    // instead of re-scoring via heuristic (which would show a different number).
    if (_improvedScore != null) {
      // Bind to the exact text so _base.js only consumes this override for the
      // correct prompt (prevents cross-prompt contamination on rapid submission).
      self._measurablyAiEnhancedScore = {
        score: _improvedScore,
        dimensions: Object.assign({}, _improvedDimensions),
        forText: appliedText,
      };
    }
    setInputText(appliedText);

    // Promote improved score to baseline so the expanded panel shows the right number
    _previousScore = _lastScore;
    if (_improvedScore != null) _lastScore = _improvedScore;
    if (_improvedDimensions) _lastDimensions = _improvedDimensions;

    // Clear all improvement state (mirror undoImprovement cleanup)
    _state = STATE.EXPANDED;
    _improved = false;
    _improvedScore = null;
    _improvedDimensions = null;
    _improvedFeedback = "";
    _rewrittenText = null;
    _isLocalImprovement = false;
    _enhanceCount = 0;
    _enhanceError = null;
    _originalText = null;
    _preEnhanceScore = null;
    _preEnhanceDimensions = null;
    _dimsDetailVisible = false;
    render();

    for (var i = 0; i < _acceptCallbacks.length; i++) {
      try { _acceptCallbacks[i](appliedText); } catch (e) {}
    }
  }

  function undoImprovement() {
    if (!_inputEl || !_originalText) return;
    setInputText(_originalText);
    _state = STATE.EXPANDED;
    _improved = false;
    _improvedScore = null;
    _improvedDimensions = null;
    _improvedFeedback = "";
    _rewrittenText = null;
    _isLocalImprovement = false;
    _enhanceCount = 0;
    _enhanceError = null;
    _originalText = null;
    _dimsDetailVisible = false;
    // Restore pre-enhance baseline scores if re-enhance had overwritten them
    if (_preEnhanceScore != null) {
      _lastScore = _preEnhanceScore;
      _lastDimensions = _preEnhanceDimensions;
      _preEnhanceScore = null;
      _preEnhanceDimensions = null;
    }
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
    } else {
      _inputEl.innerText = text;
    }
    _inputEl.dispatchEvent(new Event("input", { bubbles: true }));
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

    var rect = targetEl.getBoundingClientRect();
    var panelRect = _panelEl.getBoundingClientRect();
    tooltip.style.left = (rect.left - panelRect.left + rect.width / 2 - 110) + "px";
    tooltip.style.bottom = (panelRect.bottom - rect.top + 12) + "px";

    var expanded = _panelEl.querySelector(".measurably-expanded");
    if (expanded) {
      expanded.style.position = "relative";
      expanded.appendChild(tooltip);
    }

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
  // Submit flash animation
  // ---------------------------------------------------------------------------

  function triggerPillFlash() {
    if (!_panelEl) return;
    var pill = _panelEl.querySelector(".measurably-pill");
    if (!pill) return;
    pill.classList.remove("measurably-pill-flash");
    void pill.offsetWidth;
    pill.classList.add("measurably-pill-flash");
    clearTimeout(_submitFlashTimer);
    _submitFlashTimer = setTimeout(function () {
      if (pill) pill.classList.remove("measurably-pill-flash");
    }, 700);
  }

  function showSavedBadge() {
    if (!_panelEl) return;
    var brand = _panelEl.querySelector(".measurably-header-brand");
    if (!brand) return;
    // Remove existing
    var existing = brand.querySelector(".measurably-header-saved");
    if (existing) existing.remove();
    var badge = document.createElement("span");
    badge.className = "measurably-header-saved";
    badge.textContent = "Saved \u2713";
    brand.appendChild(badge);
    setTimeout(function () { badge.classList.add("measurably-fade-out"); }, 1500);
    setTimeout(function () { if (badge.parentNode) badge.remove(); }, 2000);
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  function collapse() {
    _dimsDetailVisible = false;
    // Smooth collapse: animate expanded panel out, then swap to pill
    if (_panelEl && _state === STATE.EXPANDED) {
      var expanded = _panelEl.querySelector(".measurably-expanded");
      if (expanded) {
        expanded.classList.add("measurably-expanded-collapsing");
        setTimeout(function () {
          _state = STATE.PILL;
          _pillCreated = false; // Force pill re-creation after expanded view
          render();
        }, 200);
        return;
      }
    }
    _state = STATE.PILL;
    _pillCreated = false;
    render();
  }

  function expand() {
    loadInterFont();
    clearTimeout(_postSubmitTimer); // Cancel auto-collapse if user expands
    // Smooth expand: animate pill out, then swap to expanded
    if (_panelEl && (_state === STATE.PILL || _state === STATE.IDLE)) {
      var pill = _panelEl.querySelector(".measurably-pill");
      if (pill) {
        pill.classList.add("measurably-pill-collapsing");
        setTimeout(function () {
          _state = STATE.EXPANDED;
          _pillCreated = false; // Reset pill state so next collapse creates fresh
          render();
          if (_pendingCelebration) {
            showCelebration(_pendingCelebration === "record");
            _pendingCelebration = null;
          }
          if (_onboardingStep === -1) {
            setTimeout(checkOnboarding, 500);
          }
        }, 150);
        return;
      }
    }
    _state = STATE.EXPANDED;
    _pillCreated = false;
    render();
    if (_pendingCelebration) {
      showCelebration(_pendingCelebration === "record");
      _pendingCelebration = null;
    }
    if (_onboardingStep === -1) {
      setTimeout(checkOnboarding, 500);
    }
  }

  function updateScore(score, dimensions) {
    stopTypewriter();
    _previousScore = _lastScore;
    _lastScore = score;
    _lastDimensions = dimensions;
    _animatedScore = _previousScore || 0;
    _improved = false;
    _improvedFeedback = "";
    _enhanceCount = 0;
    _originalText = null;
    _preEnhanceScore = null;
    _preEnhanceDimensions = null;
    _dimsDetailVisible = false;

    if (_state === STATE.IMPROVE_RESULT) {
      _state = STATE.EXPANDED;
    }
    render();
    animateScoreTo(score, 600);

    // Pulse the collapsed pill
    if (_state === STATE.PILL) {
      triggerPillFlash();
    }
  }

  function setPromptText(text) {
    _promptText = text || "";
  }

  function ensurePanel() {
    injectStyles();
    loadInterFont();

    if (!_panelEl) {
      _panelEl = document.createElement("div");
      _panelEl.className = "measurably-panel-v2";
      document.body.appendChild(_panelEl);

      _panelEl.style.right = "16px";
      _panelEl.style.bottom = "80px";

      restoreDragPosition();
      loadGamificationData();
      loadFreeUses();

      window.addEventListener("scroll", onScrollThrottled, true);
      window.addEventListener("resize", onResizeThrottled);
    }
  }

  function show(inputEl, containerEl) {
    _inputEl = inputEl;
    _containerEl = containerEl;

    ensurePanel();
    observeContainer();

    // Cancel any pending hide fade to prevent stale timeout from hiding this new show
    clearTimeout(_hideFadeTimer);
    _hideFadeTimer = null;

    stopTypewriter();

    if (_state === STATE.HIDDEN || _state === STATE.IDLE) {
      _state = STATE.PILL;
    }
    _panelEl.style.display = "";
    _panelEl.style.opacity = "1";
    _hasBeenShown = true;
    render();
  }

  function hide(force) {
    // Once shown, the pill persists — only hide on page navigation or explicit force
    if (_hasBeenShown && !force) return;
    stopTypewriter();
    clearTimeout(_postSubmitTimer);
    if (_panelEl) {
      _panelEl.style.opacity = "0";
      clearTimeout(_hideFadeTimer);
      _hideFadeTimer = setTimeout(function () {
        if (_panelEl) _panelEl.style.display = "none";
        _hideFadeTimer = null;
      }, 250);
    }
    _state = STATE.HIDDEN;
  }

  /**
   * onSubmit — called by _base.js on prompt submission (replaces badge-ui.js)
   */
  function onSubmitHandler(scoreResult, containerEl, inputEl) {
    _inputEl = inputEl || _inputEl;
    _containerEl = containerEl || _containerEl;

    stopTypewriter();
    ensurePanel();
    observeContainer();

    _previousScore = _lastScore;
    _lastScore = scoreResult.overall;
    _lastDimensions = scoreResult.dimensions;
    _animatedScore = _previousScore || 0;
    _todayPromptCount++;
    _enhanceCount = 0;
    _originalText = null;
    _preEnhanceScore = null;
    _preEnhanceDimensions = null;
    _scoringMethod = "heuristic"; // Reset — will be updated when LLM score arrives
    _aiScorePending = true;
    _llmFeedback = null;

    if (_state === STATE.HIDDEN || _state === STATE.IDLE) {
      _state = STATE.PILL;
      _panelEl.style.display = "";
      _panelEl.style.opacity = "1";
      _hasBeenShown = true;
    } else if (_state === STATE.IMPROVE_RESULT) {
      _state = STATE.EXPANDED;
    }

    render();
    animateScoreTo(scoreResult.overall, 600);

    if (_state === STATE.PILL) {
      triggerPillFlash();
    } else {
      showSavedBadge();
    }

    checkNewRecord(scoreResult.overall);

    // Auto-collapse to IDLE after 3 seconds
    clearTimeout(_postSubmitTimer);
    _postSubmitTimer = setTimeout(function () {
      stopTypewriter();
      _aiScorePending = false;
      _state = STATE.IDLE;
      _hasBeenShown = false;
      _lastScore = 0;
      _lastDimensions = null;
      _previousScore = 0;
      _animatedScore = 0;
      _pillCreated = false;
      render();
    }, 3000);
  }

  /**
   * setContainerFinder — set the function used to re-discover the container
   */
  function setContainerFinderFn(fn) {
    _containerFinder = fn;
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

  function reset() {
    stopTypewriter();
    clearTimeout(_postSubmitTimer);
    _state = STATE.IDLE;
    _hasBeenShown = false;
    _lastScore = 0;
    _lastDimensions = null;
    _previousScore = 0;
    _animatedScore = 0;
    _enhanceCount = 0;
    _originalText = null;
    _preEnhanceScore = null;
    _scoringMethod = "heuristic";
    _llmFeedback = null;
    _aiScorePending = false;
    _pillCreated = false;
    _dimsDetailVisible = false;
    _showSignInForm = false;
    _signInLoading = false;
    _signInError = null;
    _googleAuthPending = false;
    render();
  }

  function cleanup() {
    stopTypewriter();
    clearTimeout(_submitFlashTimer);
    clearTimeout(_hideFadeTimer);
    clearTimeout(_postSubmitTimer);
    if (_scoreAnimFrame) cancelAnimationFrame(_scoreAnimFrame);
    _submitFlashTimer = null;
    _hideFadeTimer = null;
    _scoreAnimFrame = null;
    if (_panelEl) {
      _panelEl.remove();
      _panelEl = null;
    }
    _state = STATE.HIDDEN;
    _hasBeenShown = false;
    _pillCreated = false;
    _pillScoreText = null;
    _pillArcFg = null;
    _pillDots = [];
    removeTooltip();
    if (_containerObserver) { _containerObserver.disconnect(); _containerObserver = null; }
    window.removeEventListener("scroll", onScrollThrottled, true);
    window.removeEventListener("resize", onResizeThrottled);
  }

  // ---------------------------------------------------------------------------
  // LLM Score Replacement (heuristic → AI scored)
  // ---------------------------------------------------------------------------

  var _scoringMethod = "heuristic"; // "heuristic" | "llm"
  var _llmFeedback = null; // feedback text from LLM scorer
  var _aiScorePending = false; // true while waiting for AI score refinement

  // Listen for AI_SCORE_RESULT messages from background.js
  try {
    chrome.runtime && chrome.runtime.onMessage && chrome.runtime.onMessage.addListener(function (message) {
      // Google OAuth completion from background
      if (message && message.type === "EXTENSION_AUTH_COMPLETE") {
        _googleAuthPending = false;
        onAuthSuccess();
        return;
      }
      if (message && message.type === "EXTENSION_AUTH_TIMEOUT") {
        _googleAuthPending = false;
        _signInError = "Sign-in timed out. Please try again.";
        render();
        return;
      }
      if (message && message.type === "AI_SCORE_RESULT" && message.aiScore) {
        // Ignore stale LLM scores if we've already transitioned away
        if (_state === STATE.IDLE || _state === STATE.HIDDEN) return;
        var ai = message.aiScore;
        // Replace the current score with the LLM score
        _aiScorePending = false;
        _scoringMethod = "llm";
        _llmFeedback = ai.feedback || null;
        _lastScore = ai.overall;
        // Convert flat dimension scores to dimension objects for compatibility
        var dimKeys = ["specificity", "contextEngineering", "taskDecomposition", "iterationQuality", "tokenEfficiency", "outputSpecification"];
        var newDims = {};
        for (var i = 0; i < dimKeys.length; i++) {
          var k = dimKeys[i];
          if (_lastDimensions && _lastDimensions[k]) {
            // Keep the existing dimension object structure, just update the score
            newDims[k] = Object.assign({}, _lastDimensions[k], { score: typeof ai[k] === "number" ? ai[k] : (_lastDimensions[k].score || 0) });
          } else {
            newDims[k] = { name: k, score: typeof ai[k] === "number" ? ai[k] : 0, feedback: "", tips: [] };
          }
        }
        _lastDimensions = newDims;

        // Persist updated scores back to background.js for sync
        // Flatten dimension objects to numeric values for daily metrics compatibility
        var flatDims = {};
        for (var dk in newDims) {
          if (newDims.hasOwnProperty(dk)) {
            flatDims[dk] = typeof newDims[dk].score === "number" ? newDims[dk].score : 0;
          }
        }
        try {
          chrome.runtime.sendMessage({
            type: "UPDATE_INTERACTION_SCORE",
            payload: {
              timestamp: message.timestamp,
              score: ai.overall,
              dimensions: flatDims,
              scoringMethod: "llm",
            },
          });
        } catch (e) {}

        // Animate score transition
        render();
        animateScoreTo(ai.overall, 400);

        // Pulse the pill to indicate score updated
        if (_state === STATE.PILL) {
          triggerPillFlash();
        }

        // Restart post-submit timer so user sees LLM score for 3s
        clearTimeout(_postSubmitTimer);
        _postSubmitTimer = setTimeout(function () {
          stopTypewriter();
          _aiScorePending = false;
          _state = STATE.IDLE;
          _hasBeenShown = false;
          _lastScore = 0;
          _lastDimensions = null;
          _previousScore = 0;
          _animatedScore = 0;
          _pillCreated = false;
          render();
        }, 3000);
      }
    });
  } catch (e) {
    // Extension context may not be available
  }

  // ---------------------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------------------

  /**
   * Show the typing pill with typewriter animation while waiting for score.
   */
  function showTyping(containerEl, inputEl) {
    // Don't show typing pill if already showing a score
    if (_state === STATE.PILL || _state === STATE.EXPANDED || _state === STATE.IMPROVE_RESULT) return;
    // Already showing typing pill (animating or finished) — don't restart
    if (_state === STATE.IDLE && (_typewriterTimer !== null || _typewriterPhrase)) return;

    _inputEl = inputEl || _inputEl;
    _containerEl = containerEl || _containerEl;

    ensurePanel();
    observeContainer();

    _state = STATE.IDLE;
    createTypingPill();
  }

  var SuggestionPanel = {
    updateScore: updateScore,
    setPromptText: setPromptText,
    show: show,
    hide: hide,
    collapse: collapse,
    expand: expand,
    onAcceptCallback: onAcceptCallback,
    onAccept: onAcceptCallback,
    setTier: setTier,
    setAuthenticated: setAuthenticated,
    cleanup: cleanup,
    onSubmit: onSubmitHandler,
    reset: reset,
    showTyping: showTyping,
    setContainerFinder: setContainerFinderFn,
    // Backward compat for _base.js (init/update)
    init: function (containerEl, inputEl) { show(inputEl, containerEl); },
    update: function (scoreResult, text) {
      setPromptText(text);
      updateScore(scoreResult.overall, scoreResult.dimensions);
    },
  };

  if (typeof globalThis !== "undefined") globalThis.SuggestionPanel = SuggestionPanel;
  if (typeof self !== "undefined") self.SuggestionPanel = SuggestionPanel;
})();
