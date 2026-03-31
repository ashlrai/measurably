/**
 * Measurably Background Service Worker (Manifest V3)
 *
 * Receives scored interaction data from content scripts, stores it locally,
 * manages sessions, aggregates daily metrics, and syncs to the Supabase backend
 * when authenticated.
 */

const TAG = "[Measurably][BG]";
const DEBUG = false;

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const SESSION_GAP_MS = 30 * 60 * 1000; // 30 minutes gap = new session
const SYNC_BATCH_SIZE = 25; // Max interactions to sync per batch
const SYNC_MIN_INTERVAL = 5; // minutes
const SYNC_MAX_INTERVAL = 30; // minutes (max backoff)
var _syncBackoffMinutes = SYNC_MIN_INTERVAL; // current sync interval (dynamic)
var _llmScoringSuspended = false; // set true when free limit hit; resets on new day/login
var _llmSuspendedDate = ""; // date key when suspension was set; auto-resets on new day

// Extension OAuth bridge state
var _extensionAuthPollInterval = null;
var _extensionAuthTabId = null;

// API base URL for sync (Vercel deployment)
const API_BASE_URL = "https://measurably.dev";

// Hardcoded Supabase config — used as defaults and for auth
const SUPABASE_URL = "https://tspsdaswrxhcdgwykblc.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRzcHNkYXN3cnhoY2Rnd3lrYmxjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzMwMDM2OTEsImV4cCI6MjA4ODU3OTY5MX0.QD1AnNQfkyteqRH_0BnfJUuTIqz-SCw6-X7VybkSxqs";

const SUPABASE_URL_KEY = "supabase_url";
const SUPABASE_ANON_KEY_KEY = "supabase_anon_key";
const AUTH_TOKEN_KEY = "auth_token";
const AUTH_REFRESH_TOKEN_KEY = "auth_refresh_token";
const AUTH_EMAIL_KEY = "auth_email";
const SUBSCRIPTION_TIER_KEY = "subscription_tier";
const API_BASE_URL_KEY = "api_base_url";

// ---------------------------------------------------------------------------
// Storage Helpers
// ---------------------------------------------------------------------------

async function getFromStorage(keys) {
  return new Promise((resolve) => {
    chrome.storage.local.get(keys, (result) => resolve(result));
  });
}

async function setToStorage(data) {
  return new Promise((resolve) => {
    chrome.storage.local.set(data, () => resolve());
  });
}

// ---------------------------------------------------------------------------
// Subscription Tier
// ---------------------------------------------------------------------------

/**
 * Fetch the user's subscription_tier from Supabase users table.
 * Requires a valid auth token. Returns the tier string or "free" on failure.
 */
async function fetchSubscriptionTier(authToken) {
  try {
    const stored = await getFromStorage([SUPABASE_URL_KEY, SUPABASE_ANON_KEY_KEY]);
    const supabaseUrl = stored[SUPABASE_URL_KEY] || SUPABASE_URL;
    const supabaseAnonKey = stored[SUPABASE_ANON_KEY_KEY] || SUPABASE_ANON_KEY;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);

    const response = await fetch(
      `${supabaseUrl}/rest/v1/users?select=subscription_tier&limit=1`,
      {
        method: "GET",
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${authToken}`,
          Accept: "application/json",
        },
        signal: controller.signal,
      }
    );
    clearTimeout(timer);

    if (response.ok) {
      const data = await response.json();
      if (data && data.length > 0 && data[0].subscription_tier) {
        const tier = data[0].subscription_tier;
        await setToStorage({ [SUBSCRIPTION_TIER_KEY]: tier });
        if (DEBUG) console.log(TAG, "Subscription tier cached:", tier);
        return tier;
      }
    }
  } catch (err) {
    if (DEBUG) console.error(TAG, "Error fetching subscription tier:", err);
  }
  // Default to free
  await setToStorage({ [SUBSCRIPTION_TIER_KEY]: "free" });
  return "free";
}

// ---------------------------------------------------------------------------
// Interaction Storage
// ---------------------------------------------------------------------------

async function storeInteraction(payload) {
  try {
    const { interactions = [] } = await getFromStorage(["interactions"]);

    const interaction = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      tool: payload.tool,
      score: payload.score,
      dimensions: payload.dimensions,
      promptLength: payload.promptLength,
      estimatedTokens: payload.estimatedTokens,
      timestamp: payload.timestamp,
      synced: false,
      rawPrompt: payload.rawPrompt || undefined,
      scoringMethod: payload.scoringMethod || "heuristic",
    };

    interactions.push(interaction);

    // Keep last 1000 interactions to avoid storage bloat
    const trimmed = interactions.slice(-1000);
    await setToStorage({ interactions: trimmed });

    if (DEBUG) console.log(TAG, "Stored interaction:", interaction.id, "Score:", interaction.score);
    return interaction;
  } catch (err) {
    console.error(TAG, "Error storing interaction:", err);
  }
}

// ---------------------------------------------------------------------------
// Session Management
// ---------------------------------------------------------------------------

async function updateSession(interaction) {
  try {
    const { sessions = [], currentSessionId = null } = await getFromStorage([
      "sessions",
      "currentSessionId",
    ]);

    const now = interaction.timestamp;
    let session = null;

    // Find or create a session
    if (currentSessionId) {
      session = sessions.find((s) => s.id === currentSessionId);
    }

    // Check if we need a new session (different tool or time gap)
    const needsNew =
      !session ||
      session.tool !== interaction.tool ||
      now - session.lastActivity > SESSION_GAP_MS;

    if (needsNew) {
      session = {
        id: `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        tool: interaction.tool,
        startTime: now,
        lastActivity: now,
        promptCount: 0,
        totalScore: 0,
        avgScore: 0,
        scores: [],
      };
      sessions.push(session);
    }

    // Update session
    session.lastActivity = now;
    session.promptCount += 1;
    session.totalScore += interaction.score;
    session.scores.push(interaction.score);
    session.avgScore = Math.round(session.totalScore / session.promptCount);

    // Keep last 50 sessions
    const trimmed = sessions.slice(-50);
    await setToStorage({ sessions: trimmed, currentSessionId: session.id });

    if (DEBUG) console.log(TAG, "Session updated:", session.id, "Prompts:", session.promptCount);
    return session;
  } catch (err) {
    console.error(TAG, "Error updating session:", err);
  }
}

// ---------------------------------------------------------------------------
// Timezone Helper
// ---------------------------------------------------------------------------

function getUserTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch (e) {
    return "UTC";
  }
}

// ---------------------------------------------------------------------------
// Daily Metric Aggregation
// ---------------------------------------------------------------------------

function getDateKey(timestamp) {
  const d = new Date(timestamp);
  try {
    return new Intl.DateTimeFormat('en-CA', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      timeZone: getUserTimezone()
    }).format(d);
  } catch (e) {
    // Fallback to local time if Intl fails
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
}

async function updateDailyMetrics(interaction) {
  try {
    const { dailyMetrics = {} } = await getFromStorage(["dailyMetrics"]);
    const dateKey = getDateKey(interaction.timestamp);

    if (!dailyMetrics[dateKey]) {
      dailyMetrics[dateKey] = {
        date: dateKey,
        promptCount: 0,
        totalScore: 0,
        avgScore: 0,
        bestScore: 0,
        dimensionTotals: {
          specificity: 0,
          contextEngineering: 0,
          taskDecomposition: 0,
          iterationQuality: 0,
          tokenEfficiency: 0,
          outputSpecification: 0,
        },
      };
    }

    const day = dailyMetrics[dateKey];
    day.promptCount += 1;
    day.totalScore += interaction.score;
    day.avgScore = Math.round(day.totalScore / day.promptCount);
    day.bestScore = Math.max(day.bestScore, interaction.score);

    // Accumulate dimension scores
    if (interaction.dimensions) {
      for (const [key, value] of Object.entries(interaction.dimensions)) {
        if (day.dimensionTotals[key] !== undefined) {
          day.dimensionTotals[key] += value;
        }
      }
    }

    // Track per-tool prompt counts for local display
    var toolCounts = day.toolCounts || {};
    if (interaction.tool) {
      toolCounts[interaction.tool] = (toolCounts[interaction.tool] || 0) + 1;
    }
    day.toolCounts = toolCounts;

    // Prune metrics older than 90 days
    const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
    for (const key of Object.keys(dailyMetrics)) {
      if (new Date(key).getTime() < cutoff) {
        delete dailyMetrics[key];
      }
    }

    await setToStorage({ dailyMetrics });
    if (DEBUG) console.log(TAG, "Daily metrics updated for", dateKey);
  } catch (err) {
    console.error(TAG, "Error updating daily metrics:", err);
  }
}

// ---------------------------------------------------------------------------
// Supabase Sync
// ---------------------------------------------------------------------------

async function ensureBackendSession(tool, authToken, apiBaseUrl) {
  // Check if we have a backend session for this tool, create one if not
  const { backendSessions = {} } = await getFromStorage(["backendSessions"]);
  const sessionKey = `${tool}-${getDateKey(Date.now())}`;

  if (backendSessions[sessionKey]) {
    return backendSessions[sessionKey];
  }

  // Create session in Supabase via API
  try {
    const response = await fetch(`${apiBaseUrl}/api/sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ tool }),
    });

    if (response.ok) {
      const data = await response.json();
      backendSessions[sessionKey] = data.sessionId;
      await setToStorage({ backendSessions });
      if (DEBUG) console.log(TAG, "Created backend session:", data.sessionId);
      return data.sessionId;
    } else {
      console.error(TAG, "Failed to create session:", response.status);
      return null;
    }
  } catch (err) {
    console.error(TAG, "Error creating session:", err);
    return null;
  }
}

async function refreshAuthToken() {
  try {
    const { auth_refresh_token } = await getFromStorage([AUTH_REFRESH_TOKEN_KEY]);
    if (!auth_refresh_token) return null;

    const stored = await getFromStorage([SUPABASE_URL_KEY, SUPABASE_ANON_KEY_KEY]);
    const supabaseUrl = stored[SUPABASE_URL_KEY] || SUPABASE_URL;
    const supabaseAnonKey = stored[SUPABASE_ANON_KEY_KEY] || SUPABASE_ANON_KEY;

    const response = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: supabaseAnonKey,
      },
      body: JSON.stringify({ refresh_token: auth_refresh_token }),
    });

    if (response.ok) {
      const data = await response.json();
      await setToStorage({
        [AUTH_TOKEN_KEY]: data.access_token,
        [AUTH_REFRESH_TOKEN_KEY]: data.refresh_token,
      });
      if (DEBUG) console.log(TAG, "Token refreshed successfully.");
      return data.access_token;
    } else {
      console.warn(TAG, "Token refresh failed:", response.status);
      await chrome.storage.local.remove([AUTH_TOKEN_KEY, AUTH_REFRESH_TOKEN_KEY, AUTH_EMAIL_KEY]);
      return null;
    }
  } catch (err) {
    console.error(TAG, "Error refreshing token:", err);
    return null;
  }
}

async function syncToBackend() {
  try {
    const { auth_token, interactions = [] } = await getFromStorage([
      AUTH_TOKEN_KEY,
      "interactions",
    ]);

    if (!auth_token) {
      if (DEBUG) console.log(TAG, "Not authenticated, skipping sync.");
      return;
    }

    const unsynced = interactions.filter((i) => !i.synced);
    if (unsynced.length === 0) {
      if (DEBUG) console.log(TAG, "No unsynced interactions.");
      return;
    }

    // Get API base URL — fall back to hardcoded default
    const stored = await getFromStorage([API_BASE_URL_KEY]);
    const apiBaseUrl = stored[API_BASE_URL_KEY] || API_BASE_URL;

    // Batch: take up to SYNC_BATCH_SIZE at a time
    const batch = unsynced.slice(0, SYNC_BATCH_SIZE);
    if (DEBUG) console.log(TAG, `Syncing batch of ${batch.length}/${unsynced.length} interactions via /api/sync...`);

    let syncedCount = 0;
    let hadFailure = false;
    const syncedIds = new Set();

    // Group by tool to minimize ensureBackendSession calls
    const byTool = {};
    for (const interaction of batch) {
      if (!byTool[interaction.tool]) byTool[interaction.tool] = [];
      byTool[interaction.tool].push(interaction);
    }

    for (const [tool, toolInteractions] of Object.entries(byTool)) {
      // Ensure we have a backend session for this tool
      const sessionId = await ensureBackendSession(tool, auth_token, apiBaseUrl);
      if (!sessionId) {
        console.warn(TAG, "No session ID for tool:", tool, "— skipping batch.");
        hadFailure = true;
        continue;
      }

      for (const interaction of toolInteractions) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 10000);

          const syncBody = {
            sessionId,
            tool: interaction.tool,
            promptScore: interaction.score,
            tokenCount: interaction.estimatedTokens || 0,
            dimensionsJson: interaction.dimensions,
            scoringMethod: interaction.scoringMethod || "heuristic",
            userTimezone: getUserTimezone(),
          };

          // Include rawPrompt for server-side LLM scoring (tier-based rate limiting)
          if (interaction.rawPrompt) {
            syncBody.rawPrompt = interaction.rawPrompt;
          }

          const response = await fetch(`${apiBaseUrl}/api/sync`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${auth_token}`,
            },
            body: JSON.stringify(syncBody),
            signal: controller.signal,
          });

          clearTimeout(timer);

          if (response.ok) {
            syncedIds.add(interaction.id);
            syncedCount++;
          } else if (response.status === 401) {
            console.warn(TAG, "Auth token expired. Attempting refresh...");
            const newToken = await refreshAuthToken();
            if (!newToken) {
              console.warn(TAG, "Token refresh failed. User must re-login.");
              hadFailure = true;
              break;
            }
            // Token refreshed — abort this cycle, pick up next time
            hadFailure = true;
            break;
          } else {
            const errText = await response.text();
            console.error(TAG, `Sync failed for ${interaction.id}:`, response.status, errText);
            hadFailure = true;
          }
        } catch (err) {
          console.error(TAG, `Error syncing interaction ${interaction.id}:`, err);
          hadFailure = true;
        }
      }
    }

    // Mark synced interactions
    if (syncedIds.size > 0) {
      const updated = interactions.map((i) =>
        syncedIds.has(i.id) ? { ...i, synced: true } : i
      );
      await setToStorage({ interactions: updated, lastSyncTime: Date.now() });
      if (DEBUG) console.log(TAG, `Synced ${syncedCount}/${batch.length} interactions successfully.`);

      // Refresh subscription tier on each successful sync
      await fetchSubscriptionTier(auth_token);
    }

    // Exponential backoff: on failure double interval (up to max), on success reset
    if (hadFailure && syncedCount === 0) {
      _syncBackoffMinutes = Math.min(_syncBackoffMinutes * 2, SYNC_MAX_INTERVAL);
      if (DEBUG) console.log(TAG, "Sync failed. Backoff increased to", _syncBackoffMinutes, "minutes.");
    } else {
      _syncBackoffMinutes = SYNC_MIN_INTERVAL;
    }
    updateSyncAlarm();

  } catch (err) {
    console.error(TAG, "Error syncing to backend:", err);
    _syncBackoffMinutes = Math.min(_syncBackoffMinutes * 2, SYNC_MAX_INTERVAL);
    updateSyncAlarm();
  }
}

/**
 * Update the sync alarm interval based on current backoff state.
 */
function updateSyncAlarm() {
  chrome.alarms.create("sync-to-backend", { periodInMinutes: _syncBackoffMinutes });
  if (DEBUG) console.log(TAG, "Sync alarm set to", _syncBackoffMinutes, "minutes.");
}

/**
 * Show Chrome notifications for new personal records and store them for popup.
 */
async function showPRNotifications(newRecords) {
  if (!newRecords || newRecords.length === 0) return;

  try {
    // Store PR notification data so popup can reference it
    const { recentPRNotifications = [] } = await getFromStorage(["recentPRNotifications"]);
    const now = Date.now();
    for (const record of newRecords) {
      recentPRNotifications.push({
        dimension: record.dimension,
        score: record.score,
        previousRecord: record.previousRecord || null,
        timestamp: now,
      });
    }
    // Keep last 50 PR notifications
    await setToStorage({ recentPRNotifications: recentPRNotifications.slice(-50) });

    // Show a single batched notification or individual ones
    if (newRecords.length === 1) {
      const rec = newRecords[0];
      const dimLabel = formatDimensionName(rec.dimension);
      chrome.notifications.create(`pr-${now}-${rec.dimension}`, {
        type: "basic",
        iconUrl: "icons/icon128.png",
        title: "New Personal Record!",
        message: `You set a new ${dimLabel} record: ${rec.score}!`,
        priority: 2,
      });
    } else {
      chrome.notifications.create(`pr-${now}-batch`, {
        type: "basic",
        iconUrl: "icons/icon128.png",
        title: "New Personal Records!",
        message: `${newRecords.length} new personal records! Keep up the great work.`,
        priority: 2,
      });
    }
  } catch (err) {
    if (DEBUG) console.error(TAG, "Error showing PR notifications:", err);
  }
}

/**
 * Format a camelCase dimension key into a human-readable label.
 */
function formatDimensionName(key) {
  const map = {
    specificity: "Specificity",
    contextEngineering: "Context Engineering",
    taskDecomposition: "Task Decomposition",
    iterationQuality: "Iteration Quality",
    tokenEfficiency: "Token Efficiency",
    outputSpecification: "Output Specification",
  };
  return map[key] || key;
}

// ---------------------------------------------------------------------------
// Custom Tool Injection
// ---------------------------------------------------------------------------

/**
 * Register a persistent content script injection for a custom tool.
 * Uses chrome.scripting.registerContentScripts so it auto-injects on navigation.
 */
async function registerCustomToolInjection(tool) {
  if (!tool.enabled) return;

  const matchPattern = tool.urlPattern || `https://${tool.domain}/*`;

  try {
    // Unregister first in case it already exists
    try {
      await chrome.scripting.unregisterContentScripts({ ids: [tool.id] });
    } catch (e) { /* ignore */ }

    await chrome.scripting.registerContentScripts([{
      id: tool.id,
      matches: [matchPattern],
      js: [
        "scoring-engine.js",
        "suggestion-engine.js",
        "suggestion-ui.js",
        "content-scripts/_base.js",
        "content-scripts/universal.js",
      ],
      runAt: "document_idle",
    }]);

    if (DEBUG) console.log(TAG, "Registered content script for custom tool:", tool.name, matchPattern);
  } catch (err) {
    console.error(TAG, "Error registering content script for", tool.name, ":", err);
  }
}

/**
 * Inject into any currently open tabs that match a custom tool's URL.
 */
async function injectIntoMatchingTabs(tool) {
  const domain = tool.domain;
  if (!domain) return;

  try {
    const tabs = await chrome.tabs.query({ url: `https://${domain}/*` });
    for (const tab of tabs) {
      try {
        // Set the tool name before injecting the universal script
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (name) => { self._measurablyToolName = name; },
          args: [tool.name.toLowerCase().replace(/\s+/g, "-")],
        });

        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: [
            "scoring-engine.js",
            "suggestion-engine.js",
            "suggestion-ui.js",
            "content-scripts/_base.js",
            "content-scripts/universal.js",
          ],
        });

        if (DEBUG) console.log(TAG, "Injected into tab:", tab.id, tab.url);
      } catch (err) {
        // Tab may not be accessible (chrome:// pages, etc.)
        if (DEBUG) console.warn(TAG, "Could not inject into tab:", tab.id, err.message);
      }
    }
  } catch (err) {
    console.error(TAG, "Error injecting into matching tabs:", err);
  }
}

/**
 * Re-register all enabled custom tools on service worker startup.
 */
async function restoreCustomToolRegistrations() {
  try {
    const { customTools = [] } = await getFromStorage(["customTools"]);
    for (const tool of customTools) {
      if (tool.enabled) {
        await registerCustomToolInjection(tool);
      }
    }
    if (customTools.length > 0 && DEBUG) {
      console.log(TAG, "Restored", customTools.length, "custom tool registrations.");
    }
  } catch (err) {
    console.error(TAG, "Error restoring custom tool registrations:", err);
  }
}

/**
 * Set tool name before universal.js runs on custom tool tabs.
 * Listens for tab navigation and sets the global before content scripts execute.
 */
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== "complete" || !tab.url) return;

  try {
    const { customTools = [] } = await getFromStorage(["customTools"]);
    for (const tool of customTools) {
      if (!tool.enabled) continue;
      const domain = tool.domain;
      try {
        const tabHostname = new URL(tab.url).hostname;
        if (domain && (tabHostname === domain || tabHostname.endsWith('.' + domain))) {
          try {
            await chrome.scripting.executeScript({
              target: { tabId },
              func: (name) => { self._measurablyToolName = name; },
              args: [tool.name.toLowerCase().replace(/\s+/g, "-")],
            });
          } catch (e) { /* tab not accessible */ }
          break;
        }
      } catch (e) { /* invalid URL */ }
    }
  } catch (err) {
    // Ignore errors from restricted tabs
  }
});

// ---------------------------------------------------------------------------
// Authenticated API Helper
// ---------------------------------------------------------------------------

/**
 * Make an authenticated POST request to the Measurably API with timeout handling.
 * Returns { data } on success, or { error } with a descriptive error code on failure.
 */
async function authenticatedApiFetch(endpoint, body, timeoutMs) {
  try {
    const { auth_token } = await getFromStorage([AUTH_TOKEN_KEY]);
    if (!auth_token) return { error: "not_authenticated" };

    const stored = await getFromStorage([API_BASE_URL_KEY]);
    const apiBaseUrl = stored[API_BASE_URL_KEY] || API_BASE_URL;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs || 8000);

    try {
      const response = await fetch(`${apiBaseUrl}/${endpoint}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${auth_token}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      clearTimeout(timer);

      if (response.ok) {
        const data = await response.json();
        return { data };
      }

      const STATUS_ERRORS = { 401: "session_expired", 403: "upgrade_required", 429: "rate_limited", 503: "service_unavailable" };
      const errorCode = STATUS_ERRORS[response.status] || "api_error";

      // On 401, attempt token refresh. If refresh succeeds, retry the
      // original request once with the new token before giving up.
      if (response.status === 401) {
        const newToken = await refreshAuthToken();
        if (newToken) {
          // Retry with fresh token
          const retryController = new AbortController();
          const retryTimer = setTimeout(() => retryController.abort(), timeoutMs || 8000);
          try {
            const retryResp = await fetch(`${apiBaseUrl}/${endpoint}`, {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${newToken}` },
              body: JSON.stringify(body),
              signal: retryController.signal,
            });
            clearTimeout(retryTimer);
            if (retryResp.ok) return { data: await retryResp.json() };
            // Map retry error to correct code (not the original 401's "session_expired")
            const RETRY_ERRORS = { 403: "upgrade_required", 429: "rate_limited", 503: "service_unavailable" };
            return { error: RETRY_ERRORS[retryResp.status] || "api_error" };
          } catch (_) { clearTimeout(retryTimer); return { error: "api_error" }; }
        } else {
          // Check if tokens were actually cleared (genuine expiry vs network error)
          const { auth_token: remaining } = await getFromStorage([AUTH_TOKEN_KEY]);
          if (!remaining) {
            try {
              chrome.action.setBadgeText({ text: "!" });
              chrome.action.setBadgeBackgroundColor({ color: "#EF4444" });
            } catch (_) { /* badge API may not be available */ }
            if (DEBUG) console.log(TAG, "Auth expired — badge set.");
          }
        }
      }

      return { error: errorCode };
    } catch (fetchErr) {
      clearTimeout(timer);
      return { error: fetchErr.name === "AbortError" ? "timeout" : "api_error" };
    }
  } catch (err) {
    console.error(TAG, `${endpoint} error:`, err);
    return { error: "api_error" };
  }
}

// ---------------------------------------------------------------------------
// Message Handlers
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return;

  // Restrict sensitive messages to popup/extension pages only
  const POPUP_ONLY = new Set(["SET_SUPABASE_CONFIG", "LOGOUT", "ADD_CUSTOM_TOOL", "REMOVE_CUSTOM_TOOL", "TOGGLE_CUSTOM_TOOL"]);
  if (POPUP_ONLY.has(message.type) && sender.tab) {
    sendResponse({ error: "unauthorized" });
    return true;
  }

  switch (message.type) {
    case "PROMPT_SCORED": {
      const payload = message.payload;
      (async () => {
        const interaction = await storeInteraction(payload);
        if (interaction) {
          await updateSession(interaction);
          await updateDailyMetrics(interaction);
        }
        sendResponse({ success: true });

        // Auto-trigger LLM scoring in the background for authenticated users.
        // The server-side /api/ai/score handles tier-based rate limiting
        // (10/day free, unlimited Pro). Result is sent back via AI_SCORE_RESULT.
        // Once the limit is hit, we suspend further attempts to avoid noisy 403s.
        if (payload.rawPrompt && payload.scoringMethod !== "ai" && sender && sender.tab && sender.tab.id) {
          try {
            const { auth_token } = await getFromStorage([AUTH_TOKEN_KEY]);
            // Reset suspension on new day (free limits reset daily)
            const todayKey = getDateKey(Date.now());
            if (_llmScoringSuspended && _llmSuspendedDate !== todayKey) {
              _llmScoringSuspended = false;
              _llmSuspendedDate = "";
            }
            if (auth_token && !_llmScoringSuspended) {
              const result = await authenticatedApiFetch("api/ai/score", {
                prompt: payload.rawPrompt,
              });
              if (result.data && !result.error) {
                chrome.tabs.sendMessage(sender.tab.id, {
                  type: "AI_SCORE_RESULT",
                  aiScore: result.data,
                  timestamp: payload.timestamp,
                  scoringMethod: "llm",
                });
              } else if (result.error === "upgrade_required" || result.error === "rate_limited") {
                // Free-tier limit reached — stop attempting LLM scoring until next day
                _llmScoringSuspended = true;
                _llmSuspendedDate = todayKey;
                if (DEBUG) console.log(TAG, "LLM scoring limit reached, suspended for session.");
                // Notify the content script so it can show upgrade CTA
                chrome.tabs.sendMessage(sender.tab.id, {
                  type: "AI_SCORE_LIMIT",
                  reason: result.error,
                });
              }
            }
          } catch (e) {
            // LLM scoring failed silently — heuristic score remains
            if (DEBUG) console.log(TAG, "Auto LLM score failed:", e.message);
          }
        }
      })();
      return true; // async response
    }

    case "GET_TODAY_STATS": {
      (async () => {
        const { dailyMetrics = {} } = await getFromStorage(["dailyMetrics"]);
        const today = getDateKey(Date.now());
        sendResponse({ stats: dailyMetrics[today] || null });
      })();
      return true;
    }

    case "GET_CURRENT_SESSION": {
      (async () => {
        const { sessions = [], currentSessionId } = await getFromStorage([
          "sessions",
          "currentSessionId",
        ]);
        const session = sessions.find((s) => s.id === currentSessionId) || null;
        sendResponse({ session });
      })();
      return true;
    }

    case "GET_WEEKLY_TREND": {
      (async () => {
        const { dailyMetrics = {} } = await getFromStorage(["dailyMetrics"]);
        const days = [];
        for (let i = 6; i >= 0; i--) {
          const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
          const key = getDateKey(d.getTime());
          days.push({
            date: key,
            avgScore: dailyMetrics[key] ? dailyMetrics[key].avgScore : 0,
            promptCount: dailyMetrics[key] ? dailyMetrics[key].promptCount : 0,
          });
        }
        sendResponse({ trend: days });
      })();
      return true;
    }

    case "GET_AUTH_STATUS": {
      (async () => {
        const { auth_token, auth_email } = await getFromStorage([
          AUTH_TOKEN_KEY,
          AUTH_EMAIL_KEY,
        ]);
        sendResponse({
          authenticated: !!auth_token,
          email: auth_email || null,
        });
      })();
      return true;
    }

    case "GET_SUBSCRIPTION_TIER": {
      (async () => {
        const { subscription_tier } = await getFromStorage([SUBSCRIPTION_TIER_KEY]);
        sendResponse({ tier: subscription_tier || "free" });
      })();
      return true;
    }

    case "SET_AUTH": {
      (async () => {
        const data = {
          [AUTH_TOKEN_KEY]: message.token,
          [AUTH_EMAIL_KEY]: message.email,
        };
        if (message.refreshToken) {
          data[AUTH_REFRESH_TOKEN_KEY] = message.refreshToken;
        }
        await setToStorage(data);
        // Clear any auth-expired badge and reset LLM scoring suspension
        try { chrome.action.setBadgeText({ text: "" }); } catch (_) {}
        _llmScoringSuspended = false;
        _llmSuspendedDate = "";
        // Fetch and cache subscription tier on login
        await fetchSubscriptionTier(message.token);
        sendResponse({ success: true });
      })();
      return true;
    }

    case "LOGOUT": {
      (async () => {
        await chrome.storage.local.remove([AUTH_TOKEN_KEY, AUTH_REFRESH_TOKEN_KEY, AUTH_EMAIL_KEY, SUBSCRIPTION_TIER_KEY]);
        _llmScoringSuspended = false;
        _llmSuspendedDate = "";
        sendResponse({ success: true });
      })();
      return true;
    }

    case "SET_SUPABASE_CONFIG": {
      const allowedPattern = /^https:\/\/[a-z]+\.supabase\.co$/;
      if (!message.url || !allowedPattern.test(message.url)) {
        sendResponse({ error: "Invalid Supabase URL" });
        return true;
      }
      (async () => {
        await setToStorage({
          [SUPABASE_URL_KEY]: message.url,
          [SUPABASE_ANON_KEY_KEY]: message.anonKey,
        });
        if (message.apiBaseUrl) {
          await setToStorage({ [API_BASE_URL_KEY]: message.apiBaseUrl });
        }
        sendResponse({ success: true });
      })();
      return true;
    }

    case "SUGGESTION_EVENT": {
      const VALID_ACTIONS = new Set(["shown", "accept", "dismiss", "ai_enhance_used"]);
      if (!VALID_ACTIONS.has(message.payload?.action)) { sendResponse({ error: "Invalid action" }); return true; }
      (async () => {
        try {
          const { suggestionEvents = [], suggestionStats = { shown: 0, accepted: 0, dismissed: 0, avgScoreLift: 0 } } =
            await getFromStorage(["suggestionEvents", "suggestionStats"]);

          const event = {
            action: message.payload.action,
            dimension: message.payload.dimension,
            scoreBefore: message.payload.scoreBefore,
            timestamp: Date.now(),
          };

          // Ring buffer: keep last 500 events
          suggestionEvents.push(event);
          const trimmedEvents = suggestionEvents.slice(-500);

          // Update aggregate stats
          if (event.action === "accept") {
            suggestionStats.accepted += 1;
          } else if (event.action === "dismiss") {
            suggestionStats.dismissed += 1;
          } else if (event.action === "shown") {
            suggestionStats.shown += 1;
          }

          await setToStorage({ suggestionEvents: trimmedEvents, suggestionStats });
          if (DEBUG) console.log(TAG, "Suggestion event stored:", event.action);
          sendResponse({ success: true });
        } catch (err) {
          console.error(TAG, "Error storing suggestion event:", err);
          sendResponse({ success: false });
        }
      })();
      return true;
    }

    case "GET_SUGGESTION_STATS": {
      (async () => {
        const { suggestionStats = { shown: 0, accepted: 0, dismissed: 0, avgScoreLift: 0 } } =
          await getFromStorage(["suggestionStats"]);
        sendResponse({ stats: suggestionStats });
      })();
      return true;
    }

    case "GET_GAMIFICATION": {
      (async () => {
        try {
          const { dailyMetrics = {} } = await getFromStorage(["dailyMetrics"]);

          // --- Streak: count consecutive days with prompts walking backward from today ---
          let streak = 0;
          const today = new Date();
          for (let i = 0; i < 365; i++) {
            const d = new Date(today.getTime() - i * 24 * 60 * 60 * 1000);
            const key = getDateKey(d.getTime());
            if (dailyMetrics[key] && dailyMetrics[key].promptCount > 0) {
              streak++;
            } else {
              // Allow skipping today if no prompts yet (check from yesterday)
              if (i === 0) continue;
              break;
            }
          }

          // --- Level: XP-based from all dailyMetrics ---
          const LEVEL_THRESHOLDS = [0, 50, 150, 350, 700, 1200, 2000, 3500, 6000, 10000];
          let totalXP = 0;
          for (const key of Object.keys(dailyMetrics)) {
            const day = dailyMetrics[key];
            if (day.promptCount > 0) {
              const xpPerPrompt = 5 + Math.floor((day.avgScore || 0) / 10);
              totalXP += day.promptCount * xpPerPrompt;
            }
          }
          let level = 1;
          for (let i = LEVEL_THRESHOLDS.length - 1; i >= 0; i--) {
            if (totalXP >= LEVEL_THRESHOLDS[i]) {
              level = i + 1;
              break;
            }
          }

          // --- Daily Challenge: deterministic pick based on date ---
          const CHALLENGES = [
            { name: "Specificity Star", dimension: "specificity", target: 75, description: "Score 75+ specificity" },
            { name: "Context Master", dimension: "contextEngineering", target: 70, description: "Score 70+ context" },
            { name: "Decomposition Pro", dimension: "taskDecomposition", target: 70, description: "Score 70+ decomposition" },
            { name: "Iteration Ace", dimension: "iterationQuality", target: 75, description: "Score 75+ iteration" },
            { name: "Efficiency Expert", dimension: "tokenEfficiency", target: 70, description: "Score 70+ efficiency" },
            { name: "Output Architect", dimension: "outputSpecification", target: 70, description: "Score 70+ output spec" },
            { name: "5 Prompt Push", dimension: null, target: 5, description: "Send 5 prompts today" },
            { name: "Score 80+", dimension: null, target: 80, description: "Hit 80+ avg AES today" },
          ];

          const todayKey = getDateKey(Date.now());
          // Simple date-based deterministic index
          const dateNum = parseInt(todayKey.replace(/-/g, ""), 10);
          const challengeIndex = dateNum % CHALLENGES.length;
          const challenge = CHALLENGES[challengeIndex];

          const todayData = dailyMetrics[todayKey];
          let challengeProgress = 0;

          if (challenge.dimension === null) {
            if (challenge.name === "5 Prompt Push") {
              challengeProgress = todayData ? todayData.promptCount : 0;
            } else if (challenge.name === "Score 80+") {
              challengeProgress = todayData ? todayData.avgScore : 0;
            }
          } else {
            // Dimension-based challenge: avg score for that dimension today
            if (todayData && todayData.promptCount > 0 && todayData.dimensionTotals && todayData.dimensionTotals[challenge.dimension] !== undefined) {
              challengeProgress = Math.round(todayData.dimensionTotals[challenge.dimension] / todayData.promptCount);
            }
          }

          sendResponse({
            streak,
            level,
            totalXP,
            nextLevelXP: level < LEVEL_THRESHOLDS.length ? LEVEL_THRESHOLDS[level] : null,
            challenge: {
              name: challenge.name,
              description: challenge.description,
              progress: challengeProgress,
              target: challenge.target,
            },
          });
        } catch (err) {
          console.error(TAG, "Error computing gamification:", err);
          sendResponse({ streak: 0, level: 1, totalXP: 0, challenge: null });
        }
      })();
      return true;
    }

    case "FORCE_SYNC": {
      syncToBackend().then(() => sendResponse({ success: true })).catch((err) => {
        console.error(TAG, "FORCE_SYNC error:", err);
        sendResponse({ success: false, error: err.message });
      });
      return true;
    }

    case "GET_SYNC_STATUS": {
      (async () => {
        const { lastSyncTime = null, interactions = [], auth_token } = await getFromStorage([
          "lastSyncTime",
          "interactions",
          AUTH_TOKEN_KEY,
        ]);
        const pendingSyncCount = interactions.filter((i) => !i.synced).length;
        sendResponse({
          lastSyncTime,
          pendingSyncCount,
          authenticated: !!auth_token,
        });
      })();
      return true;
    }

    // -----------------------------------------------------------------------
    // Custom Tool Management
    // -----------------------------------------------------------------------

    case "GET_CUSTOM_TOOLS": {
      (async () => {
        const { customTools = [] } = await getFromStorage(["customTools"]);
        sendResponse({ tools: customTools });
      })();
      return true;
    }

    case "ADD_CUSTOM_TOOL": {
      (async () => {
        try {
          const { customTools = [] } = await getFromStorage(["customTools"]);
          const tool = {
            id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: message.name,
            urlPattern: message.urlPattern,
            domain: message.domain,
            enabled: true,
            addedAt: Date.now(),
          };
          customTools.push(tool);
          await setToStorage({ customTools });

          // Register to inject on matching tabs
          await registerCustomToolInjection(tool);

          // Inject into any currently open matching tabs
          await injectIntoMatchingTabs(tool);

          sendResponse({ success: true, tool });
        } catch (err) {
          console.error(TAG, "Error adding custom tool:", err);
          sendResponse({ success: false, error: err.message });
        }
      })();
      return true;
    }

    case "REMOVE_CUSTOM_TOOL": {
      (async () => {
        try {
          const { customTools = [] } = await getFromStorage(["customTools"]);
          const updated = customTools.filter((t) => t.id !== message.toolId);
          await setToStorage({ customTools: updated });

          // Unregister content script
          try {
            await chrome.scripting.unregisterContentScripts({ ids: [message.toolId] });
          } catch (e) {
            // May not exist if never registered
          }

          sendResponse({ success: true });
        } catch (err) {
          console.error(TAG, "Error removing custom tool:", err);
          sendResponse({ success: false, error: err.message });
        }
      })();
      return true;
    }

    case "TOGGLE_CUSTOM_TOOL": {
      (async () => {
        try {
          const { customTools = [] } = await getFromStorage(["customTools"]);
          const tool = customTools.find((t) => t.id === message.toolId);
          if (tool) {
            tool.enabled = !tool.enabled;
            await setToStorage({ customTools });
            if (tool.enabled) {
              await registerCustomToolInjection(tool);
            } else {
              try {
                await chrome.scripting.unregisterContentScripts({ ids: [tool.id] });
              } catch (e) { /* ignore */ }
            }
          }
          sendResponse({ success: true, enabled: tool ? tool.enabled : false });
        } catch (err) {
          sendResponse({ success: false, error: err.message });
        }
      })();
      return true;
    }

    // -----------------------------------------------------------------------
    // AI-Powered Rewrite & Score (Pro users)
    // -----------------------------------------------------------------------

    case "AI_REWRITE": {
      (async () => {
        // Rewrite makes 2 sequential LLM calls (rewrite + score), so needs a longer timeout
        const result = await authenticatedApiFetch("api/ai/rewrite", {
          prompt: message.prompt,
          tool: message.tool || undefined,
          scoreBefore: typeof message.scoreBefore === "number" ? message.scoreBefore : undefined,
        }, 25000);
        if (result.error) {
          sendResponse({ error: result.error });
          return;
        }
        const data = result.data;

        // Store rewrite event in ring buffer
        const { rewriteHistory = [] } = await getFromStorage(["rewriteHistory"]);
        rewriteHistory.push({
          timestamp: Date.now(),
          tool: message.tool || null,
          scoreBefore: message.scoreBefore != null ? message.scoreBefore : null,
          scoreAfter: data.aiScore?.overall || null,
          method: "ai",
          rewritten: data.rewritten,
        });
        await setToStorage({
          rewriteHistory: rewriteHistory.slice(-200),
          lastRewrite: data.rewritten,
        });

        sendResponse({ success: true, rewritten: data.rewritten, aiScore: data.aiScore });
      })();
      return true;
    }

    case "AI_SCORE": {
      (async () => {
        const result = await authenticatedApiFetch("api/ai/score", {
          prompt: message.prompt,
        });
        if (result.error) {
          sendResponse({ error: result.error });
          return;
        }
        sendResponse({ success: true, aiScore: result.data });
      })();
      return true;
    }

    // LLM scoring toggle removed — auto-enabled for all authenticated users
    // Legacy message handlers kept for backward compatibility with older popup versions
    case "SET_LLM_SCORING": {
      sendResponse({ success: true });
      return false;
    }

    case "GET_LLM_SCORING": {
      sendResponse({ enabled: true });
      return false;
    }

    case "OPEN_DASHBOARD": {
      chrome.tabs.create({ url: "https://measurably.dev/dashboard" });
      sendResponse({ success: true });
      return false;
    }

    case "SELECTOR_BROKEN": {
      // Log selector failures for monitoring — content script couldn't find input
      console.warn(TAG, "Selector broken:", message.payload?.tool);
      sendResponse({ ok: true });
      return false;
    }

    // Update stored interaction when LLM score replaces heuristic
    case "UPDATE_INTERACTION_SCORE": {
      (async () => {
        try {
          const { timestamp, score, dimensions, scoringMethod } = message.payload || {};
          if (!timestamp) { sendResponse({ ok: false }); return; }
          const { interactions = [], dailyMetrics = {} } = await getFromStorage(["interactions", "dailyMetrics"]);
          // Find the interaction by timestamp (most recent match)
          let oldScore = null;
          let oldDimensions = null;
          for (let i = interactions.length - 1; i >= 0; i--) {
            if (interactions[i].timestamp === timestamp) {
              oldScore = interactions[i].score;
              oldDimensions = interactions[i].dimensions;
              interactions[i].score = score;
              interactions[i].dimensions = dimensions;
              interactions[i].scoringMethod = scoringMethod || "llm";
              break;
            }
          }
          await setToStorage({ interactions });

          // Update daily metrics with the score delta
          if (oldScore !== null) {
            const dateKey = getDateKey(timestamp);
            const day = dailyMetrics[dateKey];
            if (day) {
              day.totalScore += (score - oldScore);
              day.avgScore = Math.round(day.totalScore / day.promptCount);
              day.bestScore = Math.max(day.bestScore, score);
              if (dimensions && oldDimensions) {
                for (const [key, value] of Object.entries(dimensions)) {
                  if (day.dimensionTotals[key] !== undefined) {
                    const oldVal = typeof oldDimensions[key] === "number" ? oldDimensions[key] : 0;
                    day.dimensionTotals[key] += (value - oldVal);
                  }
                }
              }
              await setToStorage({ dailyMetrics });
            }
          }
          sendResponse({ ok: true });
        } catch (err) {
          if (DEBUG) console.error(TAG, "UPDATE_INTERACTION_SCORE error:", err);
          sendResponse({ ok: false });
        }
      })();
      return true;
    }

    // -----------------------------------------------------------------------
    // Free AI Uses (for suggestion panel)
    // -----------------------------------------------------------------------

    case "GET_FREE_AI_USES": {
      (async () => {
        try {
          const { auth_token, subscription_tier } = await getFromStorage([AUTH_TOKEN_KEY, SUBSCRIPTION_TIER_KEY]);
          if (!auth_token) {
            sendResponse({ error: "not_authenticated" });
            return;
          }
          // Pro users have unlimited — no need to fetch
          if (subscription_tier && subscription_tier !== "free") {
            sendResponse({ used: 0, remaining: Infinity, total: Infinity, tier: subscription_tier });
            return;
          }
          const stored = await getFromStorage([API_BASE_URL_KEY]);
          const apiBaseUrl = stored[API_BASE_URL_KEY] || API_BASE_URL;
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 8000);
          try {
            const response = await fetch(`${apiBaseUrl}/api/ai/usage`, {
              method: "GET",
              headers: { Authorization: `Bearer ${auth_token}` },
              signal: controller.signal,
            });
            clearTimeout(timer);
            if (!response.ok) {
              sendResponse({ error: "fetch_failed", status: response.status });
              return;
            }
            const data = await response.json();
            sendResponse(data);
          } catch (fetchErr) {
            clearTimeout(timer);
            sendResponse({ error: fetchErr.name === "AbortError" ? "timeout" : fetchErr.message });
          }
        } catch (err) {
          console.error(TAG, "GET_FREE_AI_USES error:", err);
          sendResponse({ error: err.message });
        }
      })();
      return true;
    }

    case "GET_LAST_REWRITE": {
      (async () => {
        const { lastRewrite } = await getFromStorage(["lastRewrite"]);
        if (lastRewrite) {
          sendResponse({ rewritten: lastRewrite });
        } else {
          // Fallback to ring buffer
          const { rewriteHistory = [] } = await getFromStorage(["rewriteHistory"]);
          const last = rewriteHistory.length > 0 ? rewriteHistory[rewriteHistory.length - 1] : null;
          sendResponse({ rewritten: last ? last.rewritten : null });
        }
      })();
      return true;
    }

    case "INIT_EXTENSION_AUTH": {
      // Cancel any in-progress auth
      if (_extensionAuthPollInterval) {
        clearInterval(_extensionAuthPollInterval);
        _extensionAuthPollInterval = null;
      }

      const linkingToken = crypto.randomUUID();

      // Open auth tab
      chrome.tabs.create(
        { url: `https://measurably.dev/auth/extension?token=${linkingToken}` },
        (tab) => { _extensionAuthTabId = tab.id; }
      );

      // Poll /api/extension-auth every 2 seconds, timeout after 5 minutes
      const startTime = Date.now();
      const TIMEOUT_MS = 5 * 60 * 1000;
      const POLL_URL = `https://measurably.dev/api/extension-auth?token=${linkingToken}`;

      _extensionAuthPollInterval = setInterval(async () => {
        if (Date.now() - startTime > TIMEOUT_MS) {
          clearInterval(_extensionAuthPollInterval);
          _extensionAuthPollInterval = null;
          chrome.runtime.sendMessage({ type: "EXTENSION_AUTH_TIMEOUT" }).catch(() => {});
          return;
        }
        try {
          const resp = await fetch(POLL_URL);
          if (resp.status === 202) return; // still pending
          if (!resp.ok) return;
          const data = await resp.json();
          if (!data.access_token) return;

          clearInterval(_extensionAuthPollInterval);
          _extensionAuthPollInterval = null;

          // Store tokens
          await setToStorage({
            [AUTH_TOKEN_KEY]: data.access_token,
            [AUTH_REFRESH_TOKEN_KEY]: data.refresh_token || "",
            [AUTH_EMAIL_KEY]: data.email || "",
          });
          // Clear any auth-expired badge and reset LLM scoring suspension
          try { chrome.action.setBadgeText({ text: "" }); } catch (_) {}
          _llmScoringSuspended = false;
          _llmSuspendedDate = "";
          await fetchSubscriptionTier(data.access_token);

          // Close auth tab
          if (_extensionAuthTabId) {
            chrome.tabs.remove(_extensionAuthTabId).catch(() => {});
            _extensionAuthTabId = null;
          }

          // Notify popup
          chrome.runtime.sendMessage({ type: "EXTENSION_AUTH_COMPLETE", email: data.email }).catch(() => {});
        } catch (_) { /* network error, retry next tick */ }
      }, 2000);

      sendResponse({ started: true, token: linkingToken });
      return true;
    }

    default:
      if (DEBUG) console.log(TAG, "Unknown message type:", message.type);
  }
});

// ---------------------------------------------------------------------------
// Periodic Sync via Alarm
// ---------------------------------------------------------------------------

chrome.alarms.get("sync-to-backend", (existing) => {
  if (!existing) {
    chrome.alarms.create("sync-to-backend", { periodInMinutes: _syncBackoffMinutes });
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "sync-to-backend") {
    syncToBackend();
  }
});

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

if (DEBUG) console.log(TAG, "Service worker started.");

// Set default config on startup so auth and sync always work
(async () => {
  const stored = await getFromStorage([SUPABASE_URL_KEY, SUPABASE_ANON_KEY_KEY, API_BASE_URL_KEY]);
  if (!stored.supabase_url || !stored.supabase_anon_key) {
    await setToStorage({
      [SUPABASE_URL_KEY]: SUPABASE_URL,
      [SUPABASE_ANON_KEY_KEY]: SUPABASE_ANON_KEY,
    });
    if (DEBUG) console.log(TAG, "Default Supabase config applied.");
  }
  if (!stored[API_BASE_URL_KEY]) {
    await setToStorage({ [API_BASE_URL_KEY]: API_BASE_URL });
    if (DEBUG) console.log(TAG, "Default API base URL applied.");
  }
})();

syncToBackend(); // attempt initial sync on load
restoreCustomToolRegistrations(); // re-register custom tool content scripts
