/**
 * Measurably Content Script — Microsoft Copilot
 *
 * Watches for prompt submissions on copilot.microsoft.com,
 * scores them locally via the scoring engine, and injects a small
 * tooltip badge near the input area.
 *
 * Privacy: raw prompt text never leaves the page context.
 */

(function () {
  "use strict";

  const TAG = "[Measurably][MicrosoftCopilot]";
  const DEBUG = false;

  const Selectors = {
    promptInput: () => {
      // Try Shadow DOM traversal for older Bing Chat / Copilot layout
      const cibSerp = document.querySelector('cib-serp');
      if (cibSerp && cibSerp.shadowRoot) {
        const actionBar = cibSerp.shadowRoot.querySelector('cib-action-bar');
        if (actionBar && actionBar.shadowRoot) {
          const ta = actionBar.shadowRoot.querySelector('textarea');
          if (ta) return ta;
        }
      }
      // Modern Copilot layout
      return document.querySelector('textarea[placeholder*="message"]') ||
        document.querySelector('textarea[aria-label*="message"]') ||
        document.querySelector('textarea[aria-label*="copilot" i]') ||
        document.querySelector('#searchbox') ||
        document.querySelector('textarea');
    },

    form: () =>
      (Selectors.promptInput() && Selectors.promptInput().closest("form")),

    sendButton: () =>
      document.querySelector('button[aria-label="Submit"]') ||
      document.querySelector('button[aria-label="Send"]') ||
      document.querySelector('button[type="submit"]'),

    inputContainer: () =>
      Selectors.promptInput() &&
      (Selectors.promptInput().closest("div.relative") ||
        Selectors.promptInput().closest("[class*='input']") ||
        Selectors.promptInput().parentElement),
  };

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
      .measurably-badge.visible { opacity: 1; transform: translateY(0) scale(1); pointer-events: auto; }
      .measurably-badge-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .measurably-badge-score { font-weight: 800; font-size: 22px; min-width: 36px; text-align: center; line-height: 1; }
      .measurably-badge-label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; color: #94a3b8; font-weight: 600; }
      .measurably-badge-close { font-size: 14px; color: #64748b; cursor: pointer; padding: 2px 4px; border-radius: 4px; line-height: 1; transition: color 0.15s ease, background 0.15s ease; border: none; background: none; font-family: inherit; }
      .measurably-badge-close:hover { color: #e2e8f0; background: rgba(255,255,255,0.1); }
      .measurably-badge-top-dim { font-size: 11px; color: #94a3b8; padding: 4px 8px; background: rgba(255,255,255,0.05); border-radius: 6px; }
      .measurably-badge-top-dim strong { color: #5eead4; }
      .measurably-badge-tip { color: #cbd5e1; font-size: 12px; line-height: 1.4; }
      .measurably-badge-footer { display: flex; justify-content: flex-end; margin-top: 2px; }
      .measurably-badge-link { font-size: 11px; color: #0d9488; text-decoration: none; font-weight: 600; transition: color 0.15s ease; cursor: pointer; }
      .measurably-badge-link:hover { color: #5eead4; text-decoration: underline; }
      .measurably-badge-close:focus-visible { outline: 2px solid #5eead4; outline-offset: 2px; }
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
      if (score > bestScore) { bestScore = score; best = key; }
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
    if (badgeEl) badgeEl.classList.remove("visible");
    clearTimeout(fadeTimer);
  }

  function showBadge(scoreResult) {
    try {
      ensureBadgeStyles();
      const container = Selectors.inputContainer();
      if (!container) return;

      const pos = getComputedStyle(container).position;
      if (pos === "static") container.style.position = "relative";

      if (!badgeEl) {
        badgeEl = document.createElement("div");
        badgeEl.className = "measurably-badge";
        container.appendChild(badgeEl);
      }

      const tip = self.PromptScorer ? self.PromptScorer.getQuickTip(scoreResult) : "";
      const topDim = getTopDimension(scoreResult);
      const topDimName = topDim ? formatDimensionName(topDim) : "";
      const topDimScore = topDim && scoreResult.dimensions[topDim]
        ? (typeof scoreResult.dimensions[topDim] === "object" ? scoreResult.dimensions[topDim].score : scoreResult.dimensions[topDim])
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

      badgeEl.querySelector(".measurably-badge-close")?.addEventListener("click", (e) => { e.stopPropagation(); dismissBadge(); });
      badgeEl.querySelector('[data-action="dashboard"]')?.addEventListener("click", (e) => { e.stopPropagation(); chrome.runtime.sendMessage({ type: "OPEN_DASHBOARD" }); });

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
      clearTimeout(fadeTimer);
      fadeTimer = setTimeout(() => { if (badgeEl) badgeEl.classList.remove("visible"); }, 8000);
    } catch (err) {
      console.error(TAG, "Error showing badge:", err);
    }
  }

  function extractPromptText(inputEl) {
    try {
      if (!inputEl) return "";
      if (inputEl.getAttribute("contenteditable") === "true") return inputEl.innerText.trim();
      if (inputEl.tagName === "TEXTAREA" || inputEl.tagName === "INPUT") return inputEl.value.trim();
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
      if (!self.PromptScorer) { console.warn(TAG, "Scoring engine not loaded."); return; }
      const scoreResult = self.PromptScorer.scorePrompt(text);
      if (DEBUG) console.log(TAG, "Score:", scoreResult.overall, scoreResult);
      showBadge(scoreResult);

      chrome.runtime.sendMessage({
        type: "PROMPT_SCORED",
        payload: {
          tool: "microsoft-copilot",
          score: scoreResult.overall,
          dimensions: Object.fromEntries(Object.entries(scoreResult.dimensions).map(([k, v]) => [k, v.score])),
          promptLength: scoreResult.promptLength,
          estimatedTokens: scoreResult.estimatedTokens,
          timestamp: scoreResult.timestamp,
        },
      });
    } catch (err) {
      console.error(TAG, "Error scoring prompt:", err);
    }
  }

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
      const form = Selectors.form();
      if (form && !form.dataset.measurablyBound) {
        form.addEventListener("submit", () => setTimeout(onSubmit, 0));
        form.dataset.measurablyBound = "true";
        if (DEBUG) console.log(TAG, "Attached form submit listener.");
      }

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

      const sendBtn = Selectors.sendButton();
      if (sendBtn && !sendBtn.dataset.measurablyBound) {
        sendBtn.addEventListener("click", () => setTimeout(onSubmit, 0));
        sendBtn.dataset.measurablyBound = "true";
        if (DEBUG) console.log(TAG, "Attached click listener to send button.");
      }
    } catch (err) {
      console.error(TAG, "Error attaching listeners:", err);
    }
  }

  let _observerTimer = null;

  function startObserver() {
    const observer = new MutationObserver(() => {
      clearTimeout(_observerTimer);
      _observerTimer = setTimeout(() => attachListeners(), 200);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    if (DEBUG) console.log(TAG, "MutationObserver started.");
  }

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
