/**
 * Measurably Popup — Custom Tools Management
 */

(function () {
  "use strict";

  var TAG = "[Measurably][CustomTools]";

  // Element refs
  var panel = document.getElementById("custom-tools-panel");
  var toolNameInput = document.getElementById("custom-tool-name");
  var toolUrlInput = document.getElementById("custom-tool-url");
  var addBtn = document.getElementById("add-custom-tool-btn");
  var errorEl = document.getElementById("custom-tool-error");
  var listEl = document.getElementById("custom-tools-list");
  var customToolsLink = document.getElementById("custom-tools-link");
  var backBtn = document.getElementById("back-from-tools");

  // Navigation
  customToolsLink.addEventListener("click", function (e) {
    e.preventDefault();
    document.getElementById("main-content").classList.add("hidden");
    document.getElementById("skeleton-content").classList.add("hidden");
    var demoBanner = document.getElementById("demo-banner");
    if (demoBanner) demoBanner.classList.add("hidden");
    var motivation = document.getElementById("motivation");
    if (motivation) motivation.classList.add("hidden");
    panel.classList.remove("hidden");
    loadToolsList();
  });

  backBtn.addEventListener("click", function (e) {
    e.preventDefault();
    panel.classList.add("hidden");
    document.getElementById("main-content").classList.remove("hidden");
    var motivation = document.getElementById("motivation");
    if (motivation) motivation.classList.remove("hidden");
  });

  // Add tool
  addBtn.addEventListener("click", function () {
    addCustomTool();
  });

  // Enter key in URL field
  toolUrlInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter") addCustomTool();
  });

  function showError(msg) {
    errorEl.textContent = msg;
    errorEl.classList.remove("hidden");
    setTimeout(function () { errorEl.classList.add("hidden"); }, 4000);
  }

  function extractDomain(url) {
    try {
      var u = new URL(url);
      return u.hostname;
    } catch (e) {
      return null;
    }
  }

  async function addCustomTool() {
    var name = toolNameInput.value.trim();
    var url = toolUrlInput.value.trim();

    if (!name) {
      showError("Enter a tool name.");
      toolNameInput.focus();
      return;
    }
    if (!url) {
      showError("Enter the tool URL.");
      toolUrlInput.focus();
      return;
    }

    // Ensure URL has protocol
    if (!/^https?:\/\//.test(url)) {
      url = "https://" + url;
    }

    var domain = extractDomain(url);
    if (!domain) {
      showError("Invalid URL. Try: https://example.com");
      return;
    }

    // Check not a built-in tool domain
    var builtins = [
      "chatgpt.com", "chat.openai.com", "claude.ai", "gemini.google.com",
      "grok.com", "grok.x.ai", "chat.deepseek.com", "perplexity.ai",
      "www.perplexity.ai", "github.com", "copilot.microsoft.com", "codex.openai.com"
    ];
    if (builtins.some(function (b) { return domain === b || domain.endsWith("." + b); })) {
      showError("This tool is already built-in.");
      return;
    }

    addBtn.disabled = true;
    try {
      // Request host permission
      var granted = false;
      try {
        granted = await chrome.permissions.request({
          origins: ["https://" + domain + "/*"],
        });
      } catch (err) {
        showError("Permission denied. Try again.");
        return;
      }

      if (!granted) {
        showError("Permission needed to track prompts on this site.");
        return;
      }

      // Add via background
      var urlPattern = "https://" + domain + "/*";
      var response = await sendMsg({
        type: "ADD_CUSTOM_TOOL",
        name: name,
        urlPattern: urlPattern,
        domain: domain,
      });

      if (response && response.success) {
        toolNameInput.value = "";
        toolUrlInput.value = "";
        loadToolsList();
      } else {
        showError(response && response.error ? response.error : "Failed to add tool.");
      }
    } finally {
      addBtn.disabled = false;
    }
  }

  async function loadToolsList() {
    var response = await sendMsg({ type: "GET_CUSTOM_TOOLS" });
    var tools = (response && response.tools) || [];

    if (tools.length === 0) {
      listEl.innerHTML = '<div class="custom-tools-empty">No custom tools added yet.</div>';
      return;
    }

    listEl.innerHTML = "";
    tools.forEach(function (tool, i) {
      var item = document.createElement("div");
      item.className = "custom-tool-item" + (tool.enabled ? "" : " disabled");
      item.style.animationDelay = (i * 0.05) + "s";

      var initial = escapeHtml((tool.name || "?").charAt(0).toUpperCase());
      var safeId = escapeHtml(tool.id);
      item.innerHTML =
        '<div class="tool-icon">' + initial + '</div>' +
        '<div class="tool-info">' +
          '<span class="tool-name">' + escapeHtml(tool.name) + '</span>' +
          '<span class="tool-domain">' + escapeHtml(tool.domain) + '</span>' +
        '</div>' +
        '<div class="tool-actions">' +
          '<button class="tool-toggle" title="' + (tool.enabled ? 'Disable' : 'Enable') + '" data-id="' + safeId + '">' +
            (tool.enabled ? pauseIcon() : playIcon()) +
          '</button>' +
          '<button class="tool-remove" title="Remove" data-id="' + safeId + '">' +
            removeIcon() +
          '</button>' +
        '</div>';

      listEl.appendChild(item);
    });

    // Attach event listeners
    listEl.querySelectorAll(".tool-toggle").forEach(function (btn) {
      btn.addEventListener("click", async function () {
        await sendMsg({ type: "TOGGLE_CUSTOM_TOOL", toolId: btn.dataset.id });
        loadToolsList();
      });
    });

    listEl.querySelectorAll(".tool-remove").forEach(function (btn) {
      btn.addEventListener("click", async function () {
        await sendMsg({ type: "REMOVE_CUSTOM_TOOL", toolId: btn.dataset.id });
        loadToolsList();
      });
    });
  }

  // SVG icons
  function pauseIcon() {
    return '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><rect x="4" y="3" width="3" height="10" rx="0.5"/><rect x="9" y="3" width="3" height="10" rx="0.5"/></svg>';
  }
  function playIcon() {
    return '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><polygon points="4,3 13,8 4,13"/></svg>';
  }
  function removeIcon() {
    return '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 4l8 8M12 4l-8 8" stroke-linecap="round"/></svg>';
  }

  function escapeHtml(str) {
    var div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }

  function sendMsg(msg) {
    return new Promise(function (resolve, reject) {
      chrome.runtime.sendMessage(msg, function (response) {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else {
          resolve(response);
        }
      });
    });
  }
})();
