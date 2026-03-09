/**
 * Measurably Popup — Auth Handling
 */

(function () {
  "use strict";

  const TAG = "[Measurably][Auth]";
  const DEBUG = false;

  // Hardcoded Supabase config — always available even before storage is set
  const SUPABASE_URL = "https://tspsdaswrxhcdgwykblc.supabase.co";
  const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRzcHNkYXN3cnhoY2Rnd3lrYmxjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzMwMDM2OTEsImV4cCI6MjA4ODU3OTY5MX0.QD1AnNQfkyteqRH_0BnfJUuTIqz-SCw6-X7VybkSxqs";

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
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(msg, (response) => {
        resolve(response);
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

  async function refreshAuthPanel() {
    try {
      const response = await sendMessage({ type: "GET_AUTH_STATUS" });

      if (response && response.authenticated) {
        loginForm.classList.add("hidden");
        loggedInState.classList.remove("hidden");
        authEmailDisplay.textContent = `Signed in as ${response.email}`;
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
    hideError();

    const email = loginEmail.value.trim();
    const password = loginPassword.value;

    if (!email || !password) {
      showError("Email and password are required.");
      return;
    }

    try {
      // Get Supabase config from storage, falling back to hardcoded defaults
      const config = await new Promise((resolve) => {
        chrome.storage.local.get(["supabase_url", "supabase_anon_key"], resolve);
      });

      const supabaseUrl = config.supabase_url || SUPABASE_URL;
      const supabaseAnonKey = config.supabase_anon_key || SUPABASE_ANON_KEY;

      // Call Supabase Auth
      const response = await fetch(
        `${supabaseUrl}/auth/v1/token?grant_type=password`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: supabaseAnonKey,
          },
          body: JSON.stringify({ email, password }),
        }
      );

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        showError(errData.error_description || errData.msg || "Login failed.");
        return;
      }

      const data = await response.json();
      const token = data.access_token;
      const refreshToken = data.refresh_token;
      const userEmail = data.user && data.user.email ? data.user.email : email;

      // Store auth in background (including refresh token for auto-renewal)
      await sendMessage({
        type: "SET_AUTH",
        token,
        refreshToken,
        email: userEmail,
      });

      if (DEBUG) console.log(TAG, "Login successful:", userEmail);

      // Refresh UI
      loginPassword.value = "";
      await refreshAuthPanel();
    } catch (err) {
      console.error(TAG, "Login error:", err);
      showError("Network error. Please try again.");
    }
  });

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
