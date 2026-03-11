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
    var autoNav = opts && opts.autoNav;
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
      var controller = new AbortController();
      var timeoutId = setTimeout(function() { controller.abort(); }, 10000);

      const response = await fetch(
        `${supabaseUrl}/auth/v1/token?grant_type=password`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: supabaseAnonKey,
          },
          body: JSON.stringify({ email, password }),
          signal: controller.signal,
        }
      );
      clearTimeout(timeoutId);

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

      // Refresh UI and navigate back to main
      loginPassword.value = "";
      await refreshAuthPanel({ autoNav: true });
    } catch (err) {
      console.error(TAG, "Login error:", err);
      if (err.name === "AbortError") {
        showError("Request timed out. Please try again.");
      } else {
        showError("Network error. Please try again.");
      }
    }
  });

  // ---------------------------------------------------------------------------
  // Google OAuth — Direct flow (bypasses Supabase OAuth relay)
  // ---------------------------------------------------------------------------

  const GOOGLE_CLIENT_ID = "627601106257-fjkdv01jns9jj1b6jtq54ekk0pru37iu.apps.googleusercontent.com";
  var GOOGLE_SVG = '<svg width="16" height="16" viewBox="0 0 24 24"><path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4"/><path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/><path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/><path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/></svg>';

  function generateNonce() {
    var arr = new Uint8Array(16);
    crypto.getRandomValues(arr);
    return Array.from(arr, function(b) { return b.toString(16).padStart(2, "0"); }).join("");
  }

  async function sha256hash(str) {
    var encoder = new TextEncoder();
    var data = encoder.encode(str);
    var hashBuffer = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(hashBuffer), function(b) { return b.toString(16).padStart(2, "0"); }).join("");
  }

  var googleLoginBtn = document.getElementById("google-login-btn");

  if (googleLoginBtn) {
    googleLoginBtn.addEventListener("click", async () => {
      hideError();
      googleLoginBtn.disabled = true;
      googleLoginBtn.textContent = "Signing in...";

      try {
        var redirectUri = chrome.identity.getRedirectURL();
        if (DEBUG) console.log(TAG, "OAuth redirect URI:", redirectUri);

        // Generate raw nonce and SHA-256 hash it for Google.
        // Google embeds the hashed nonce in the JWT. Supabase receives the raw
        // nonce, hashes it itself, and compares — so both sides match.
        var rawNonce = generateNonce();
        var hashedNonce = await sha256hash(rawNonce);

        var authUrl = "https://accounts.google.com/o/oauth2/v2/auth?" +
          "client_id=" + encodeURIComponent(GOOGLE_CLIENT_ID) +
          "&redirect_uri=" + encodeURIComponent(redirectUri) +
          "&response_type=id_token" +
          "&scope=openid%20email%20profile" +
          "&nonce=" + hashedNonce +
          "&prompt=select_account";

        var responseUrl = await new Promise(function(resolve, reject) {
          chrome.identity.launchWebAuthFlow(
            { url: authUrl, interactive: true },
            function(callbackUrl) {
              if (chrome.runtime.lastError) {
                reject(new Error(chrome.runtime.lastError.message));
              } else {
                resolve(callbackUrl);
              }
            }
          );
        });

        // Parse id_token from the hash fragment
        var hashStr = responseUrl.includes("#") ? responseUrl.split("#")[1] : responseUrl.split("?")[1];
        var hashParams = new URLSearchParams(hashStr);

        // Check for OAuth errors in the response
        var oauthError = hashParams.get("error");
        if (oauthError) {
          var errorDesc = hashParams.get("error_description") || oauthError;
          console.error(TAG, "Google OAuth returned error:", oauthError, errorDesc);
          showError("Google error: " + errorDesc.replace(/\+/g, " "));
          return;
        }

        var idToken = hashParams.get("id_token");

        if (!idToken) {
          console.error(TAG, "No id_token in response. Full URL:", responseUrl);
          showError("OAuth failed — no token received.");
          return;
        }

        // Exchange Google ID token for a Supabase session
        var oauthController = new AbortController();
        var oauthTimeoutId = setTimeout(function() { oauthController.abort(); }, 10000);

        var tokenResponse = await fetch(
          SUPABASE_URL + "/auth/v1/token?grant_type=id_token",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              apikey: SUPABASE_ANON_KEY,
            },
            body: JSON.stringify({
              provider: "google",
              id_token: idToken,
              nonce: rawNonce,
            }),
            signal: oauthController.signal,
          }
        );
        clearTimeout(oauthTimeoutId);

        if (!tokenResponse.ok) {
          var errData = await tokenResponse.json().catch(function() { return {}; });
          console.error(TAG, "Supabase token exchange failed:", tokenResponse.status, errData);
          showError(errData.error_description || errData.msg || errData.message || "Google sign-in failed.");
          return;
        }

        var data = await tokenResponse.json();
        var userEmail = (data.user && data.user.email) ? data.user.email : "unknown";

        // Store auth in background
        await sendMessage({
          type: "SET_AUTH",
          token: data.access_token,
          refreshToken: data.refresh_token || "",
          email: userEmail,
        });

        if (DEBUG) console.log(TAG, "Google OAuth successful:", userEmail);

        await refreshAuthPanel({ autoNav: true });
      } catch (err) {
        console.error(TAG, "Google OAuth error:", err, "Redirect URI:", redirectUri);
        if (err.name === "AbortError") {
          showError("Request timed out. Please try again.");
        } else if (err.message && err.message.includes("User interaction required")) {
          showError("Sign-in was cancelled.");
        } else if (err.message && err.message.includes("OAuth2 not granted")) {
          showError("Permission was denied. Please try again.");
        } else {
          showError(err.message || "Google sign-in failed.");
        }
      } finally {
        googleLoginBtn.disabled = false;
        googleLoginBtn.innerHTML = GOOGLE_SVG + " Sign in with Google";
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
