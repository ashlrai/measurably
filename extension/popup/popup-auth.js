/**
 * Measurably Popup — Auth Handling
 */

(function () {
  "use strict";

  const TAG = "[Measurably][Auth]";
  const DEBUG = false;

  // ---------------------------------------------------------------------------
  // Element Refs
  // ---------------------------------------------------------------------------

  const loginForm = document.getElementById("login-form");
  const loginEmail = document.getElementById("login-email");
  const loginPassword = document.getElementById("login-password");
  const loginError = document.getElementById("login-error");
  const loggedInState = document.getElementById("logged-in-state");
  const authEmailDisplay = document.getElementById("auth-email-display");
  const logoutBtn = document.getElementById("logout-btn");

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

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

  function showError(text) {
    loginError.textContent = text;
    loginError.classList.remove("hidden");
  }

  function hideError() {
    loginError.classList.add("hidden");
  }

  // ---------------------------------------------------------------------------
  // Refresh Auth Panel State
  // ---------------------------------------------------------------------------

  async function refreshAuthPanel(opts) {
    void opts;
    loginEmail.disabled = true;
    loginPassword.disabled = true;
    loginPassword.value = "";
    showError("Account pairing is temporarily unavailable while secure device pairing is rebuilt.");
    return;

    try {
      const response = await sendMessage({ type: "GET_AUTH_STATUS" });

      if (response && response.authenticated) {
        loginForm.classList.add("hidden");
        loggedInState.classList.remove("hidden");
        authEmailDisplay.textContent = `Signed in as ${response.email}`;

        // After a fresh login, navigate back to main content automatically
        if (autoNav) {
          var authPanel = document.getElementById("auth-panel");
          var mainContent = document.getElementById("main-content");
          var skeletonContent = document.getElementById("skeleton-content");
          var motivation = document.getElementById("motivation");
          if (authPanel) authPanel.classList.add("hidden");
          if (skeletonContent) skeletonContent.classList.add("hidden");
          if (mainContent) mainContent.classList.remove("hidden");
          if (motivation) motivation.classList.remove("hidden");
        }
      } else {
        loginForm.classList.remove("hidden");
        loggedInState.classList.add("hidden");
      }
      hideError();
    } catch (err) {
      console.error(TAG, "Error refreshing auth panel:", err);
    }
  }

  // Expose for popup.js navigation
  window.refreshAuthPanel = refreshAuthPanel;

  // ---------------------------------------------------------------------------
  // Login
  // ---------------------------------------------------------------------------

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    loginPassword.value = "";
    showError("Account pairing is temporarily unavailable while secure device pairing is rebuilt.");
  });

  // ---------------------------------------------------------------------------
  // Google OAuth — Tab-based bridge flow (works with any extension ID)
  // ---------------------------------------------------------------------------

  var GOOGLE_SVG = '<svg width="16" height="16" viewBox="0 0 24 24"><path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4"/><path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/><path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/><path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/></svg>';
  var GOOGLE_LABEL = GOOGLE_SVG + " Sign in with Google";
  var GOOGLE_AUTH_WAIT_MS = 120000;

  var googleLoginBtn = document.getElementById("google-login-btn");

  if (googleLoginBtn) {
    googleLoginBtn.addEventListener("click", async () => {
      hideError();
      googleLoginBtn.disabled = true;
      googleLoginBtn.innerHTML = GOOGLE_SVG + " Opening sign-in...";

      try {
        var startResponse = await sendMessage({ type: "INIT_EXTENSION_AUTH" });
        if (!startResponse || startResponse.started !== true) {
          showError(
            startResponse && startResponse.error === "secure_pairing_required"
              ? "Account pairing is temporarily unavailable while secure device pairing is rebuilt."
              : "Could not start Google sign-in. Please try again."
          );
          googleLoginBtn.disabled = false;
          googleLoginBtn.innerHTML = GOOGLE_LABEL;
          return;
        }

        // Show waiting state
        googleLoginBtn.innerHTML = GOOGLE_SVG + " Complete sign-in in the new tab&hellip;";

        var waitTimeoutId;
        function finishGoogleAuthWait() {
          chrome.runtime.onMessage.removeListener(handleAuthMessage);
          clearTimeout(waitTimeoutId);
          googleLoginBtn.disabled = false;
          googleLoginBtn.innerHTML = GOOGLE_LABEL;
        }

        // Listen for completion or timeout from background.
        function handleAuthMessage(msg) {
          if (msg.type === "EXTENSION_AUTH_COMPLETE") {
            finishGoogleAuthWait();
            refreshAuthPanel({ autoNav: true });
          } else if (msg.type === "EXTENSION_AUTH_TIMEOUT") {
            finishGoogleAuthWait();
            showError("Sign-in timed out. Please try again.");
          }
        }
        chrome.runtime.onMessage.addListener(handleAuthMessage);
        waitTimeoutId = setTimeout(function () {
          finishGoogleAuthWait();
          showError("Sign-in timed out. Please try again.");
        }, GOOGLE_AUTH_WAIT_MS);

      } catch (err) {
        console.error(TAG, "Google OAuth error:", err);
        showError("Could not start Google sign-in. Please try again.");
        googleLoginBtn.disabled = false;
        googleLoginBtn.innerHTML = GOOGLE_LABEL;
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Logout
  // ---------------------------------------------------------------------------

  logoutBtn.addEventListener("click", async () => {
    try {
      await sendMessage({ type: "LOGOUT" });
      if (DEBUG) console.log(TAG, "Logged out.");
      await refreshAuthPanel();
    } catch (err) {
      console.error(TAG, "Logout error:", err);
    }
  });

  // ---------------------------------------------------------------------------
  // Init
  // ---------------------------------------------------------------------------

  refreshAuthPanel();
})();
