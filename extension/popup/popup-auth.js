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
  // Google OAuth
  // ---------------------------------------------------------------------------

  const GOOGLE_CLIENT_ID = "627601106257-fjkdv01jns9jj1b6jtq54ekk0pru37iu.apps.googleusercontent.com";

  const googleLoginBtn = document.getElementById("google-login-btn");

  if (googleLoginBtn) {
    googleLoginBtn.addEventListener("click", async () => {
      hideError();
      googleLoginBtn.disabled = true;
      googleLoginBtn.textContent = "Signing in...";

      try {
        const redirectUri = chrome.identity.getRedirectURL();
        const supabaseUrl = SUPABASE_URL;

        // Build Supabase OAuth URL that redirects back to the extension
        const authUrl = `${supabaseUrl}/auth/v1/authorize?` +
          `provider=google` +
          `&redirect_to=${encodeURIComponent(redirectUri)}` +
          `&scopes=email%20profile`;

        // Launch the OAuth flow in a popup window
        const responseUrl = await new Promise((resolve, reject) => {
          chrome.identity.launchWebAuthFlow(
            { url: authUrl, interactive: true },
            (callbackUrl) => {
              if (chrome.runtime.lastError) {
                reject(new Error(chrome.runtime.lastError.message));
              } else {
                resolve(callbackUrl);
              }
            }
          );
        });

        // Parse tokens from the callback URL hash fragment
        // Supabase returns: #access_token=...&refresh_token=...&token_type=bearer
        const hashParams = new URLSearchParams(
          responseUrl.includes("#") ? responseUrl.split("#")[1] : responseUrl.split("?")[1]
        );

        const accessToken = hashParams.get("access_token");
        const refreshToken = hashParams.get("refresh_token");

        if (!accessToken) {
          showError("OAuth failed — no token received.");
          return;
        }

        // Fetch user info from Supabase using the access token
        const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            apikey: SUPABASE_ANON_KEY,
          },
        });

        var userEmail = "unknown";
        if (userResponse.ok) {
          const userData = await userResponse.json();
          userEmail = userData.email || "unknown";
        }

        // Store auth in background
        await sendMessage({
          type: "SET_AUTH",
          token: accessToken,
          refreshToken: refreshToken || "",
          email: userEmail,
        });

        if (DEBUG) console.log(TAG, "Google OAuth successful:", userEmail);

        await refreshAuthPanel();
      } catch (err) {
        console.error(TAG, "Google OAuth error:", err);
        showError(err.message || "Google sign-in failed.");
      } finally {
        googleLoginBtn.disabled = false;
        googleLoginBtn.innerHTML =
          '<svg width="16" height="16" viewBox="0 0 24 24"><path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4"/><path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/><path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/><path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/></svg>' +
          " Sign in with Google";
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
