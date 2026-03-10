/**
 * Measurably Content Script — Google Gemini
 *
 * Watches for prompt submissions on gemini.google.com, scores them locally
 * via the scoring engine, and injects a small tooltip badge near
 * the input area.
 *
 * Privacy: raw prompt text never leaves the page context.
 */

(function () {
  "use strict";

  const TAG = "[Measurably][Gemini]";
  const DEBUG = false;

  // ---------------------------------------------------------------------------
  // DOM Selector Adapter — centralised so selectors are easy to update
  // ---------------------------------------------------------------------------

  const Selectors = {
    // Gemini uses rich-textarea, Quill editor, or contenteditable divs for input
    promptInput: () =>
      document.querySelector("rich-textarea .ql-editor[contenteditable='true']") ||
      document.querySelector("rich-textarea div[contenteditable='true']") ||
      document.querySelector("rich-textarea textarea") ||
      document.querySelector(".ql-editor[contenteditable='true']") ||
      document.querySelector("textarea[aria-label*='prompt' i]") ||
      document.querySelector("textarea[aria-label*='message' i]") ||
      document.querySelector("textarea[placeholder*='prompt' i]") ||
      document.querySelector("textarea[placeholder*='message' i]") ||
      document.querySelector("div[contenteditable='true'][aria-label*='prompt' i]") ||
      document.querySelector("div[contenteditable='true'][aria-label*='message' i]") ||
      document.querySelector("div[contenteditable='true'][role='textbox']") ||
      document.querySelector("textarea") ||
      document.querySelector("div[contenteditable='true']"),

    // The form / container wrapping the input
    form: () => {
      const input = Selectors.promptInput();
      return (
        document.querySelector("form") ||
        (input && input.closest("form")) ||
        (input && input.closest(".input-area-container")) ||
        (input && input.closest("[class*='input-area']")) ||
        (input && input.closest("[class*='chat-input']")) ||
        (input && input.closest("rich-textarea") && input.closest("rich-textarea").parentElement) ||
        (input && input.parentElement)
      );
    },

    // Send button
    sendButton: () =>
      document.querySelector('button[aria-label="Send message"]') ||
      document.querySelector('button[aria-label="Send"]') ||
      document.querySelector('button[aria-label="Submit"]') ||
      document.querySelector("button.send-button") ||
      document.querySelector("button[mat-icon-button][aria-label*='send' i]") ||
      document.querySelector("button[mat-icon-button][aria-label*='submit' i]") ||
      document.querySelector("button[class*='send']") ||
      document.querySelector("button[class*='submit']") ||
      (() => {
        // Fallback: look for a button with an SVG arrow near the input
        const form = Selectors.form();
        if (!form) return null;
        const buttons = form.querySelectorAll("button");
        for (const btn of buttons) {
          if (btn.querySelector("svg") && !btn.querySelector("svg + span")) {
            return btn;
          }
        }
        // Second fallback: look for mat-icon-button elements near the input
        const iconButtons = form.querySelectorAll("button[mat-icon-button], button[mattooltip]");
        for (const btn of iconButtons) {
          const label = (btn.getAttribute("aria-label") || "").toLowerCase();
          if (label.includes("send") || label.includes("submit")) {
            return btn;
          }
        }
        return null;
      })(),

    // Container to anchor the tooltip badge near
    inputContainer: () => {
      const input = Selectors.promptInput();
      return (
        input &&
        (input.closest(".input-area-container") ||
          input.closest("[class*='input-area']") ||
          input.closest("[class*='chat-input']") ||
          input.closest("rich-textarea") ||
          input.closest("div.relative") ||
          input.closest("form") ||
          input.parentElement)
      );
    },
  };

  // ---------------------------------------------------------------------------
  // Tooltip Badge
  // ---------------------------------------------------------------------------

  let badgeEl = null;
  let fadeTimer = null;

  function ensureBadgeStyles() {
    if (document.getElementById("measurably-badge-styles")) return;
    const style = document.createElement("style");
    style.id = "measurably-badge-styles";
    style.textContent = `
      .measurably-badge {
        position: absolute;
        top: -110px;
        right: 8px;
        z-index: 9999;
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 12px 14px;
        border-radius: 12px;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        font-size: 13px;
        line-height: 1.4;
        color: #e2e8f0;
        background: rgba(30, 30, 46, 0.97);
        border: 1px solid rgba(13, 148, 136, 0.4);
        box-shadow: 0 8px 24px rgba(0,0,0,0.4), 0 0 0 1px rgba(13,148,136,0.1);
        backdrop-filter: blur(12px);
        opacity: 0;
        transform: translateY(8px) scale(0.96);
        transition: opacity 0.35s cubic-bezier(0.16, 1, 0.3, 1),
                    transform 0.35s cubic-bezier(0.16, 1, 0.3, 1);
        pointer-events: none;
        max-width: 280px;
        min-width: 220px;
        cursor: pointer;
      }
      .measurably-badge.visible {
        opacity: 1;
        transform: translateY(0) scale(1);
        pointer-events: auto;
      }
      .measurably-badge-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .measurably-badge-score {
        font-weight: 800;
        font-size: 22px;
        min-width: 36px;
        text-align: center;
        line-height: 1;
      }
      .measurably-badge-label {
        font-size: 10px;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: #94a3b8;
        font-weight: 600;
      }
      .measurably-badge-close {
        font-size: 14px;
        color: #64748b;
        cursor: pointer;
        padding: 2px 4px;
        border-radius: 4px;
        line-height: 1;
        transition: color 0.15s ease, background 0.15s ease;
        border: none;
        background: none;
        font-family: inherit;
      }
      .measurably-badge-close:hover {
        color: #e2e8f0;
        background: rgba(255,255,255,0.1);
      }
      .measurably-badge-top-dim {
        font-size: 11px;
        color: #94a3b8;
        padding: 4px 8px;
        background: rgba(255,255,255,0.05);
        border-radius: 6px;
      }
      .measurably-badge-top-dim strong {
        color: #5eead4;
      }
      .measurably-badge-tip {
        color: #cbd5e1;
        font-size: 12px;
        line-height: 1.4;
      }
      .measurably-badge-footer {
        display: flex;
        justify-content: flex-end;
        margin-top: 2px;
      }
      .measurably-badge-link {
        font-size: 11px;
        color: #0d9488;
        text-decoration: none;
        font-weight: 600;
        transition: color 0.15s ease;
        cursor: pointer;
      }
      .measurably-badge-link:hover {
        color: #5eead4;
        text-decoration: underline;
      }
      .measurably-badge-close:focus-visible {
        outline: 2px solid #5eead4;
        outline-offset: 2px;
      }
    `;
    document.head.appendChild(style);
  }

  function getScoreColor(score) {
    if (score >= 75) return "#34d399";
    if (score >= 50) return "#fbbf24";
    return "#f87171";
  }

  function getTopDimension(scoreResult) {
    if (!scoreResult.dimensions) return null;
    let best = null;
    let bestScore = -1;
    for (const [key, val] of Object.entries(scoreResult.dimensions)) {
      const score = typeof val === "object" ? val.score : val;
      if (score > bestScore) {
        bestScore = score;
        best = key;
      }
    }
    return best;
  }

  function formatDimensionName(key) {
    const names = {
      specificity: "Specificity",
      contextEngineering: "Context Engineering",
      taskDecomposition: "Task Decomposition",
      iterationQuality: "Iteration Quality",
      tokenEfficiency: "Token Efficiency",
      outputSpecification: "Output Specification",
    };
    return names[key] || key;
  }

  function dismissBadge() {
    if (badgeEl) {
      badgeEl.classList.remove("visible");
    }
    clearTimeout(fadeTimer);
  }

  function showBadge(scoreResult) {
    try {
      ensureBadgeStyles();

      const container = Selectors.inputContainer();
      if (!container) {
        console.warn(TAG, "Could not find input container for badge.");
        return;
      }

      // Ensure container is positioned
      const pos = getComputedStyle(container).position;
      if (pos === "static") {
        container.style.position = "relative";
      }

      if (!badgeEl) {
        badgeEl = document.createElement("div");
        badgeEl.className = "measurably-badge";
        container.appendChild(badgeEl);
      }

      const tip = self.PromptScorer
        ? self.PromptScorer.getQuickTip(scoreResult)
        : "";

      const topDim = getTopDimension(scoreResult);
      const topDimName = topDim ? formatDimensionName(topDim) : "";
      const topDimScore = topDim && scoreResult.dimensions[topDim]
        ? (typeof scoreResult.dimensions[topDim] === "object"
            ? scoreResult.dimensions[topDim].score
            : scoreResult.dimensions[topDim])
        : "";

      badgeEl.innerHTML = `
        <div class="measurably-badge-header">
          <div>
            <span class="measurably-badge-label">Prompt Score</span>
            <span class="measurably-badge-score" style="color:${getScoreColor(scoreResult.overall)}">${scoreResult.overall}</span>
          </div>
          <button class="measurably-badge-close" title="Dismiss" aria-label="Dismiss score badge">&times;</button>
        </div>
        ${topDim ? `<div class="measurably-badge-top-dim">Top: <strong>${topDimName}</strong> (${topDimScore})</div>` : ""}
        ${tip ? `<div class="measurably-badge-tip">${tip}</div>` : ""}
        <div class="measurably-badge-footer">
          <span class="measurably-badge-link" data-action="dashboard">View Dashboard</span>
        </div>
      `;

      // Close button handler
      const closeBtn = badgeEl.querySelector(".measurably-badge-close");
      if (closeBtn) {
        closeBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          dismissBadge();
        });
      }

      // Dashboard link handler
      const dashLink = badgeEl.querySelector('[data-action="dashboard"]');
      if (dashLink) {
        dashLink.addEventListener("click", (e) => {
          e.stopPropagation();
          chrome.runtime.sendMessage({ type: "OPEN_DASHBOARD" });
        });
      }

      // Show with animation
      requestAnimationFrame(() => {
        badgeEl.classList.add("visible");

        // Check if badge is above viewport, flip to below input if needed
        requestAnimationFrame(() => {
          if (badgeEl) {
            var rect = badgeEl.getBoundingClientRect();
            if (rect.top < 0) {
              badgeEl.style.top = 'auto';
              badgeEl.style.bottom = '-110px';
            }
          }
        });
      });

      // Auto-hide after 8 seconds
      clearTimeout(fadeTimer);
      fadeTimer = setTimeout(() => {
        if (badgeEl) badgeEl.classList.remove("visible");
      }, 8000);
    } catch (err) {
      console.error(TAG, "Error showing badge:", err);
    }
  }

  // ---------------------------------------------------------------------------
  // Prompt Extraction & Scoring
  // ---------------------------------------------------------------------------

  function extractPromptText(inputEl) {
    try {
      if (!inputEl) return "";
      // Gemini rich-textarea / Quill editor uses contenteditable divs
      if (inputEl.getAttribute("contenteditable") === "true") {
        // Quill stores content in <p> tags
        const paragraphs = inputEl.querySelectorAll("p");
        if (paragraphs.length > 0) {
          return Array.from(paragraphs)
            .map((p) => p.textContent)
            .join("\n")
            .trim();
        }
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

    if (DEBUG) console.log(TAG, `Prompt captured (${text.length} chars). Scoring locally...`);

    try {
      if (!self.PromptScorer) {
        console.warn(TAG, "Scoring engine not loaded.");
        return;
      }

      const scoreResult = self.PromptScorer.scorePrompt(text);
      if (DEBUG) console.log(TAG, "Score:", scoreResult.overall, scoreResult);

      showBadge(scoreResult);

      // Send scored data (NOT the raw prompt) to the background service worker
      chrome.runtime.sendMessage({
        type: "PROMPT_SCORED",
        payload: {
          tool: "gemini",
          score: scoreResult.overall,
          dimensions: Object.fromEntries(
            Object.entries(scoreResult.dimensions).map(([k, v]) => [k, v.score])
          ),
          promptLength: scoreResult.promptLength,
          estimatedTokens: scoreResult.estimatedTokens,
          timestamp: scoreResult.timestamp,
        },
      });
    } catch (err) {
      console.error(TAG, "Error scoring prompt:", err);
    }
  }

  // ---------------------------------------------------------------------------
  // Event Listeners
  // ---------------------------------------------------------------------------

  let lastCapturedText = "";

  function onSubmit() {
    try {
      const input = Selectors.promptInput();
      const text = extractPromptText(input);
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
      // Watch the form for submit events
      const form = Selectors.form();
      if (form && !form.dataset.measurablyBound) {
        form.addEventListener("submit", () => {
          setTimeout(onSubmit, 0);
        });
        form.dataset.measurablyBound = "true";
        if (DEBUG) console.log(TAG, "Attached form submit listener.");
      }

      // Watch for Enter key on the input
      const input = Selectors.promptInput();
      if (input && !input.dataset.measurablyBound) {
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            const text = extractPromptText(input);
            if (text && text.length >= 2) {
              lastCapturedText = text;
              setTimeout(() => handlePromptSubmission(text), 50);
            }
          }
        });
        input.dataset.measurablyBound = "true";
        if (DEBUG) console.log(TAG, "Attached keydown listener to input.");
      }

      // Live suggestion panel: debounced input listener
      if (input && !input.dataset.measurablySuggestBound) {
        let _suggestTimer = null;
        const onInputChange = () => {
          clearTimeout(_suggestTimer);
          _suggestTimer = setTimeout(() => {
            const text = extractPromptText(input);
            if (text && text.length >= 10 && self.PromptScorer && self.SuggestionPanel) {
              const liveScore = self.PromptScorer.scorePrompt(text);
              const container = Selectors.inputContainer();
              if (container) {
                self.SuggestionPanel.init(container, input);
                self.SuggestionPanel.update(liveScore, text);
              }
            } else if (self.SuggestionPanel) {
              self.SuggestionPanel.hide();
            }
          }, 400);
        };
        input.addEventListener("input", onInputChange);
        input.addEventListener("keyup", onInputChange);
        input.dataset.measurablySuggestBound = "true";
      }

      // Set up suggestion accept callback (once)
      if (self.SuggestionPanel && !self._measurablySuggestCallbackSet) {
        self.SuggestionPanel.onAccept((suggestion, inputEl) => {
          chrome.runtime.sendMessage({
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

      // Watch the send button for clicks
      const sendBtn = Selectors.sendButton();
      if (sendBtn && !sendBtn.dataset.measurablyBound) {
        sendBtn.addEventListener("click", () => {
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
  // MutationObserver — re-attach if DOM changes (Gemini re-renders often)
  // ---------------------------------------------------------------------------

  let _observerTimer = null;

  function startObserver() {
    const observer = new MutationObserver(() => {
      clearTimeout(_observerTimer);
      _observerTimer = setTimeout(() => {
        attachListeners();
      }, 200);
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    if (DEBUG) console.log(TAG, "MutationObserver started.");
  }

  // ---------------------------------------------------------------------------
  // Init
  // ---------------------------------------------------------------------------

  function init() {
    if (DEBUG) console.log(TAG, "Initializing...");
    attachListeners();
    startObserver();
    if (DEBUG) console.log(TAG, "Ready.");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
