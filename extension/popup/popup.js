/**
 * Measurably Popup — Main UI Logic
 */

(function () {
  "use strict";

  const TAG = "[Measurably][Popup]";
  const DEBUG = false;

  // ---------------------------------------------------------------------------
  // Element Refs
  // ---------------------------------------------------------------------------

  const el = {
    todayCount: document.getElementById("today-count"),
    todayAvg: document.getElementById("today-avg"),
    todayBest: document.getElementById("today-best"),
    todayCard: document.getElementById("today-card"),
    todayStatsContent: document.getElementById("today-stats-content"),
    todayEmpty: document.getElementById("today-empty"),
    sessionTool: document.getElementById("session-tool"),
    sessionDetail: document.getElementById("session-detail"),
    sparkline: document.getElementById("sparkline"),
    openDashboard: document.getElementById("open-dashboard"),
    authIndicator: document.getElementById("auth-indicator"),
    authLink: document.getElementById("auth-link"),
    mainContent: document.getElementById("main-content"),
    skeletonContent: document.getElementById("skeleton-content"),
    authPanel: document.getElementById("auth-panel"),
    demoBanner: document.getElementById("demo-banner"),
    demoLoginLink: document.getElementById("demo-login-link"),
    motivation: document.getElementById("motivation"),
    syncStatus: document.getElementById("sync-status"),
    headerLogoutBtn: document.getElementById("header-logout-btn"),
    tierBadge: document.getElementById("tier-badge"),
    upgradeBanner: document.getElementById("upgrade-banner"),
    upgradeText: document.getElementById("upgrade-text"),
    aiUsesBanner: document.getElementById("ai-uses-banner"),
    aiUsesText: document.getElementById("ai-uses-text"),
    streakCount: document.getElementById("streak-count"),
    levelDisplay: document.getElementById("level-display"),
    challengeProgress: document.getElementById("challenge-progress"),
    challengeName: document.getElementById("challenge-name"),
  };

  const dimKeys = [
    "specificity",
    "contextEngineering",
    "taskDecomposition",
    "iterationQuality",
    "tokenEfficiency",
    "outputSpecification",
  ];

  // Track previous values for pulse animation
  let prevTodayCount = null;

  // ---------------------------------------------------------------------------
  // Data Loading
  // ---------------------------------------------------------------------------

  async function loadTodayStats() {
    try {
      const response = await sendMessage({ type: "GET_TODAY_STATS" });
      const stats = response && response.stats;

      if (stats && stats.promptCount > 0) {
        // Show stats, hide empty state
        el.todayStatsContent.classList.remove("hidden");
        el.todayEmpty.classList.add("hidden");

        el.todayCount.textContent = stats.promptCount || 0;
        el.todayAvg.textContent = stats.avgScore || 0;
        el.todayBest.textContent = stats.bestScore || 0;

        // Color the avg score with smooth transition
        el.todayAvg.style.color = getScoreColor(stats.avgScore || 0);
        el.todayBest.style.color = getScoreColor(stats.bestScore || 0);

        // Pulse the Today card if count changed (new data)
        if (prevTodayCount !== null && prevTodayCount !== stats.promptCount) {
          el.todayCard.classList.remove("card-pulse");
          // Force reflow to restart animation
          void el.todayCard.offsetWidth;
          el.todayCard.classList.add("card-pulse");
        }
        prevTodayCount = stats.promptCount;

        // Show motivational message based on avg score
        showMotivation(stats.avgScore || 0);

        // Update dimension chips
        if (stats.dimensionTotals) {
          for (const key of dimKeys) {
            const chip = document.getElementById(`dim-${key}`);
            if (chip && stats.dimensionTotals[key] !== undefined) {
              const avg = Math.round(stats.dimensionTotals[key] / stats.promptCount);
              const scoreEl = chip.querySelector(".dim-chip-score");
              if (scoreEl) scoreEl.textContent = avg;
            }
          }
        }
      } else {
        // No prompts today — show empty state
        el.todayStatsContent.classList.add("hidden");
        el.todayEmpty.classList.remove("hidden");
        showMotivation(0);
      }
    } catch (err) {
      console.error(TAG, "Error loading today stats:", err);
    }
  }

  async function loadSession() {
    try {
      const response = await sendMessage({ type: "GET_CURRENT_SESSION" });
      const session = response && response.session;

      if (session) {
        el.sessionTool.textContent = session.tool || "--";
        el.sessionDetail.textContent = `${session.promptCount} prompts | Avg: ${session.avgScore}`;
      } else {
        el.sessionTool.textContent = "--";
        el.sessionDetail.textContent = "No active session";
      }
    } catch (err) {
      console.error(TAG, "Error loading session:", err);
    }
  }

  async function loadWeeklyTrend() {
    try {
      const response = await sendMessage({ type: "GET_WEEKLY_TREND" });
      const trend = response && response.trend;

      if (trend && trend.length > 0) {
        drawSparkline(trend);
      }
    } catch (err) {
      console.error(TAG, "Error loading weekly trend:", err);
    }
  }

  // ---------------------------------------------------------------------------
  // Sync Status
  // ---------------------------------------------------------------------------

  function formatTimeAgo(timestamp) {
    const seconds = Math.floor((Date.now() - timestamp) / 1000);
    if (seconds < 60) return "just now";
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
  }

  async function loadSyncStatus() {
    try {
      const response = await sendMessage({ type: "GET_SYNC_STATUS" });
      if (!response || !el.syncStatus) return;

      // Build DOM nodes instead of innerHTML to avoid injection risks
      el.syncStatus.textContent = "";

      function addSpan(className, text) {
        const span = document.createElement("span");
        span.className = className;
        span.textContent = text;
        el.syncStatus.appendChild(span);
      }

      function addDot() {
        const dot = document.createElement("span");
        dot.className = "sync-dot";
        dot.textContent = "\u00b7";
        el.syncStatus.appendChild(dot);
      }

      if (!response.authenticated) {
        addSpan("sync-local", "Local only \u2014 sign in to sync");
      } else if (response.lastSyncTime) {
        addSpan("sync-time", "Synced " + formatTimeAgo(response.lastSyncTime));
      } else {
        addSpan("sync-time", "Not yet synced");
      }

      if (response.pendingSyncCount > 0) {
        addDot();
        const label = response.pendingSyncCount === 1 ? "prompt" : "prompts";
        addSpan("sync-pending", response.pendingSyncCount + " " + label + " pending sync");
      }
    } catch (err) {
      console.error(TAG, "Error loading sync status:", err);
    }
  }

  // ---------------------------------------------------------------------------
  // Sparkline Renderer
  // ---------------------------------------------------------------------------

  function drawSparkline(data) {
    const canvas = el.sparkline;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;

    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);

    ctx.clearRect(0, 0, w, h);

    const scores = data.map((d) => d.avgScore);
    if (scores.length < 2) return;

    const max = Math.max(...scores, 100);
    const min = 0;
    const range = max - min || 1;

    const padding = 4;
    const plotW = w - padding * 2;
    const plotH = h - padding * 2;

    const points = scores.map((s, i) => ({
      x: padding + (i / (scores.length - 1)) * plotW,
      y: padding + plotH - ((s - min) / range) * plotH,
    }));

    // Helper to trace the sparkline path
    function traceLine() {
      points.forEach((p, i) => {
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
    }

    // Draw filled area under the line
    ctx.beginPath();
    ctx.moveTo(padding, h - padding);
    points.forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.lineTo(padding + plotW, h - padding);
    ctx.closePath();

    const gradient = ctx.createLinearGradient(0, 0, 0, h);
    gradient.addColorStop(0, "rgba(13, 148, 136, 0.3)");
    gradient.addColorStop(1, "rgba(13, 148, 136, 0.02)");
    ctx.fillStyle = gradient;
    ctx.fill();

    // Draw the line stroke
    ctx.beginPath();
    traceLine();
    ctx.strokeStyle = "#0d9488";
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.stroke();

    // Dots
    points.forEach((p) => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      ctx.fillStyle = "#0d9488";
      ctx.fill();
      ctx.strokeStyle = window.matchMedia('(prefers-color-scheme: light)').matches ? '#f8fafc' : '#1e1e2e';
      ctx.lineWidth = 1;
      ctx.stroke();
    });
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function getScoreColor(score) {
    if (score >= 75) return "#34d399";
    if (score >= 50) return "#fbbf24";
    return "#f87171";
  }

  function sendMessage(msg) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(msg, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else {
          resolve(response);
        }
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Skeleton → Content Transition
  // ---------------------------------------------------------------------------

  function showRealContent() {
    // Hide skeleton, show real content
    el.skeletonContent.classList.add("hidden");
    el.mainContent.classList.remove("hidden", "loading");
    el.mainContent.classList.add("loaded");
  }

  // ---------------------------------------------------------------------------
  // Auth Status
  // ---------------------------------------------------------------------------

  async function checkAuthStatus() {
    try {
      const response = await sendMessage({ type: "GET_AUTH_STATUS" });
      const isAuth = response && response.authenticated;
      if (isAuth) {
        el.authIndicator.classList.remove("offline");
        el.authIndicator.classList.add("online");
        el.authIndicator.title = `Logged in as ${response.email}`;
        el.authLink.textContent = response.email;
        el.headerLogoutBtn.classList.remove("hidden");
        // Hide demo banner when logged in
        el.demoBanner.classList.add("hidden");
      } else {
        el.authIndicator.classList.remove("online");
        el.authIndicator.classList.add("offline");
        el.authIndicator.title = "Not logged in";
        el.authLink.textContent = "Login";
        el.headerLogoutBtn.classList.add("hidden");
        // Show demo banner when not logged in
        el.demoBanner.classList.remove("hidden");
      }
      // Load tier badge / upgrade banner
      await loadTierStatus(isAuth);
    } catch (err) {
      console.error(TAG, "Error checking auth:", err);
    }
  }

  // ---------------------------------------------------------------------------
  // Subscription Tier
  // ---------------------------------------------------------------------------

  async function loadTierStatus(isAuthenticated) {
    // Reset tier UI
    el.tierBadge.classList.add("hidden");
    el.tierBadge.classList.remove("tier-pro", "tier-team");
    el.upgradeBanner.classList.add("hidden");
    el.aiUsesBanner.classList.add("hidden");

    if (!isAuthenticated) return;

    try {
      const response = await sendMessage({ type: "GET_SUBSCRIPTION_TIER" });
      const tier = response && response.tier ? response.tier : "free";

      if (tier === "pro") {
        el.tierBadge.textContent = "Pro";
        el.tierBadge.classList.remove("hidden");
        el.tierBadge.classList.add("tier-pro");
      } else if (tier === "team") {
        el.tierBadge.textContent = "Team";
        el.tierBadge.classList.remove("hidden");
        el.tierBadge.classList.add("tier-team");
      } else {
        // Free tier — load AI uses and show appropriate banner
        await loadFreeAiUses();
      }
    } catch (err) {
      console.error(TAG, "Error loading tier status:", err);
    }
  }

  async function loadFreeAiUses() {
    try {
      const response = await sendMessage({ type: "GET_FREE_AI_USES" });
      if (!response || response.error) {
        // Can't fetch — show generic upgrade
        el.upgradeBanner.classList.remove("hidden");
        return;
      }

      // Use new enhance-specific fields if available, fall back to legacy
      const enhance = response.enhance || response;
      const score = response.score || {};
      const enhanceRemaining = enhance.remaining ?? 0;
      const enhanceTotal = enhance.total ?? 5;
      const scoreRemaining = score.remaining ?? 0;
      const scoreTotal = score.total ?? 10;

      const allExhausted = enhanceRemaining <= 0 && scoreRemaining <= 0;

      if (allExhausted) {
        // Both budgets exhausted — show compelling upgrade banner
        el.upgradeBanner.classList.remove("hidden");
        const link = document.createElement("a");
        link.href = "https://measurably.dev/dashboard/settings?upgrade=pro";
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = "Upgrade to Pro";
        el.upgradeText.textContent = "Daily AI uses reached \u2014 ";
        el.upgradeText.appendChild(link);
        el.upgradeText.append(" for unlimited AI scoring & enhances");
      } else if (enhanceRemaining <= 0 && scoreRemaining <= 0) {
        // Both individual budgets exhausted (shouldn't reach here after allExhausted, but guard)
        el.upgradeBanner.classList.remove("hidden");
        const link = document.createElement("a");
        link.href = "https://measurably.dev/dashboard/settings?upgrade=pro";
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = "Upgrade to Pro";
        el.upgradeText.textContent = "Daily AI uses reached \u2014 ";
        el.upgradeText.appendChild(link);
        el.upgradeText.append(" for unlimited AI scoring & enhances");
      } else if (enhanceRemaining <= 0) {
        // Enhances exhausted but scoring still available
        el.upgradeBanner.classList.remove("hidden");
        const link = document.createElement("a");
        link.href = "https://measurably.dev/dashboard/settings?upgrade=pro";
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = "Upgrade to Pro";
        el.upgradeText.textContent = "Free enhances used up \u2014 ";
        el.upgradeText.appendChild(link);
        el.upgradeText.append(` for unlimited (${scoreRemaining} AI scores left today)`);
      } else if (scoreRemaining <= 0) {
        // Scoring exhausted but enhances still available
        el.upgradeBanner.classList.remove("hidden");
        const link = document.createElement("a");
        link.href = "https://measurably.dev/dashboard/settings?upgrade=pro";
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = "Upgrade to Pro";
        el.upgradeText.textContent = "Free AI scores used up \u2014 ";
        el.upgradeText.appendChild(link);
        el.upgradeText.append(` for unlimited (${enhanceRemaining} enhances left today)`);
      } else {
        // Show remaining uses (DOM construction to avoid innerHTML)
        el.aiUsesBanner.classList.remove("hidden");
        el.aiUsesText.textContent = "";
        const enhanceLabel = document.createTextNode("Enhances: ");
        const enhanceStrong = document.createElement("strong");
        enhanceStrong.textContent = `${enhanceRemaining}/${enhanceTotal}`;
        el.aiUsesText.appendChild(enhanceLabel);
        el.aiUsesText.appendChild(enhanceStrong);
        if (scoreRemaining < scoreTotal) {
          el.aiUsesText.append(" \u00B7 AI Scores: ");
          const scoreStrong = document.createElement("strong");
          scoreStrong.textContent = `${scoreRemaining}/${scoreTotal}`;
          el.aiUsesText.appendChild(scoreStrong);
        }
        el.aiUsesText.append(" free today");
      }
    } catch (err) {
      // Fallback to generic upgrade banner
      el.upgradeBanner.classList.remove("hidden");
      if (DEBUG) console.error(TAG, "Error loading free AI uses:", err);
    }
  }

  // ---------------------------------------------------------------------------
  // Motivational Message
  // ---------------------------------------------------------------------------

  function showMotivation(avgScore) {
    let message = "";
    if (avgScore >= 80) {
      message = "Outstanding prompting today! You are in the top tier.";
    } else if (avgScore >= 65) {
      message = "Solid work! Your prompts are well-crafted. Keep pushing for 80+.";
    } else if (avgScore >= 45) {
      message = "Good start! Try adding more context and specificity to level up.";
    } else if (avgScore > 0) {
      message = "Room to grow -- focus on one dimension at a time for quick wins.";
    } else {
      message = "Start prompting to see your score and track your progress!";
    }
    el.motivation.textContent = message;
    el.motivation.classList.remove("hidden");
  }

  // ---------------------------------------------------------------------------
  // Gamification
  // ---------------------------------------------------------------------------

  async function loadGamification() {
    try {
      const response = await sendMessage({ type: "GET_GAMIFICATION" });
      if (!response) return;

      // Streak
      if (el.streakCount) {
        el.streakCount.textContent = response.streak || 0;
        // Highlight active streak
        if (response.streak > 0) {
          el.streakCount.style.color = "var(--accent-light)";
        } else {
          el.streakCount.style.color = "var(--text-muted)";
        }
      }

      // Level
      if (el.levelDisplay) {
        el.levelDisplay.textContent = response.level || 1;
      }

      // Daily Challenge
      if (response.challenge && el.challengeProgress && el.challengeName) {
        const c = response.challenge;
        const done = c.progress >= c.target;
        el.challengeProgress.textContent = done ? "Done!" : `${c.progress}/${c.target}`;
        el.challengeProgress.style.color = done ? "var(--green)" : "var(--accent-light)";
        el.challengeName.textContent = c.name || "Challenge";
      }
    } catch (err) {
      console.error(TAG, "Error loading gamification:", err);
    }
  }

  // ---------------------------------------------------------------------------
  // Navigation
  // ---------------------------------------------------------------------------

  function openAuthPanel() {
    el.mainContent.classList.add("hidden");
    el.skeletonContent.classList.add("hidden");
    el.demoBanner.classList.add("hidden");
    el.motivation.classList.add("hidden");
    el.authPanel.classList.remove("hidden");
    // Let popup-auth.js handle the auth panel state
    if (typeof window.refreshAuthPanel === "function") {
      window.refreshAuthPanel();
    }
  }

  el.authLink.addEventListener("click", (e) => {
    e.preventDefault();
    openAuthPanel();
  });

  // Header logout button
  el.headerLogoutBtn.addEventListener("click", async () => {
    await sendMessage({ type: "LOGOUT" });
    await checkAuthStatus();
    await loadSyncStatus();
    // Refresh auth panel state so it doesn't flash stale logged-in UI
    if (typeof window.refreshAuthPanel === "function") {
      window.refreshAuthPanel();
    }
  });

  // Demo banner login link
  if (el.demoLoginLink) {
    el.demoLoginLink.addEventListener("click", (e) => {
      e.preventDefault();
      openAuthPanel();
    });
  }

  document.getElementById("back-to-main").addEventListener("click", (e) => {
    e.preventDefault();
    el.authPanel.classList.add("hidden");
    el.mainContent.classList.remove("hidden", "loading");
    el.motivation.classList.remove("hidden");
    checkAuthStatus();
    loadSyncStatus();
  });

  el.openDashboard.addEventListener("click", (e) => {
    e.preventDefault();
    // Open the full web dashboard - update URL as needed
    chrome.tabs.create({ url: "https://measurably.dev/dashboard" });
  });

  // ---------------------------------------------------------------------------
  // Init
  // ---------------------------------------------------------------------------

  async function init() {
    if (DEBUG) console.log(TAG, "Popup opened.");

    // Skeleton is visible by default — load data in parallel
    await Promise.all([
      loadTodayStats(),
      loadSession(),
      loadWeeklyTrend(),
      checkAuthStatus(),
      loadSyncStatus(),
      loadGamification(),
    ]);

    // Swap skeleton for real content
    showRealContent();

    if (DEBUG) console.log(TAG, "Data loaded.");
  }

  init();
})();
