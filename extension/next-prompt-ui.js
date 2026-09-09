/**
 * Explicit, content-local next-prompt preview for supported web chat editors.
 *
 * Privacy boundary: the current prompt, or the latest visible user/assistant
 * pair when the composer is empty, is read only after the user presses "Suggest
 * next". Context is passed synchronously to the deterministic registry and
 * never sent to extension messaging, storage, logs, or a network.
 */
(function () {
  "use strict";

  var UNSAFE_CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/u;
  var ASSISTANT_SELECTORS = [
    '[data-message-author-role="assistant"]',
    '[data-author="assistant"]',
    '[data-role="assistant"]',
    '[data-testid*="assistant" i]',
    '[data-testid*="model-response" i]',
    '[class*="assistant-message" i]',
    '[class*="assistantMessage"]',
    '[class*="model-response" i]',
    '.model-response',
    'model-response',
    '.ds-markdown',
    '[data-content="ai-message"]',
    '[data-testid="copilot-chat-assistant-message"]',
    '[class*="response-content" i]',
  ];
  var USER_SELECTORS = [
    '[data-message-author-role="user"]',
    '[data-author="user"]',
    '[data-role="user"]',
    '[data-testid*="user-message" i]',
    '[class*="user-message" i]',
    '[class*="userMessage"]',
    '[data-content="user-message"]',
    '[data-testid="copilot-chat-user-message"]',
    '.user-query-bubble-with-background',
    'user-query',
  ];

  function fail(code) {
    throw new Error(code);
  }

  function assertSafeContext(prompt, assistant) {
    if (typeof prompt !== "string" || !prompt.trim() || typeof assistant !== "string" || !assistant.trim()) {
      fail("context_unavailable");
    }
    if (UNSAFE_CONTROL_RE.test(prompt) || UNSAFE_CONTROL_RE.test(assistant)) {
      fail("unsafe_control_character");
    }
  }

  function suggestFromVisibleContext(prompt, assistant) {
    assertSafeContext(prompt, assistant);
    if (!self.MeasurablyNextPromptEngine) fail("runtime_unavailable");
    return self.MeasurablyNextPromptEngine.suggestNextPrompt({
      schema_version: self.MeasurablyNextPromptEngine.NEXT_CONTEXT_SCHEMA,
      turns: [
        { role: "user", content: prompt },
        { role: "assistant", content: assistant },
      ],
    });
  }

  function isElementVisible(element) {
    if (!element || !element.isConnected || element.hidden || element.getAttribute("aria-hidden") === "true") return false;
    try {
      var style = window.getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
      var rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 &&
        rect.top < window.innerHeight && rect.left < window.innerWidth;
    } catch {
      return false;
    }
  }

  function collectVisibleMessageCandidates(selectors, inputElement) {
    var candidates = [];
    for (var selectorIndex = 0; selectorIndex < selectors.length; selectorIndex++) {
      var matches;
      try {
        matches = document.querySelectorAll(selectors[selectorIndex]);
      } catch {
        matches = [];
      }
      for (var matchIndex = 0; matchIndex < matches.length; matchIndex++) {
        var candidate = matches[matchIndex];
        if (candidates.indexOf(candidate) !== -1) continue;
        if (candidate === inputElement || candidate.contains(inputElement) || candidate.closest(".measurably-next-prompt")) continue;
        if (candidate.matches && candidate.matches("button,input,textarea,select,option,script,style")) continue;
        if (!isElementVisible(candidate)) continue;
        var text = (candidate.innerText || candidate.textContent || "").trim();
        if (!text) continue;
        candidates.push(candidate);
      }
    }
    candidates.sort(function (left, right) {
      if (left === right || !left.compareDocumentPosition) return 0;
      return left.compareDocumentPosition(right) & 4 ? -1 : 1;
    });
    return candidates;
  }

  function messageText(element) {
    return element ? (element.innerText || element.textContent || "").trim() : "";
  }

  function findLatestVisibleAssistantResponse(inputElement) {
    var candidates = collectVisibleMessageCandidates(ASSISTANT_SELECTORS, inputElement);
    if (!candidates.length) return "";
    var latest = candidates[candidates.length - 1];
    return messageText(latest);
  }

  function findLatestVisibleConversationContext(inputElement) {
    var assistants = collectVisibleMessageCandidates(ASSISTANT_SELECTORS, inputElement);
    if (!assistants.length) return null;
    var assistant = assistants[assistants.length - 1];
    var users = collectVisibleMessageCandidates(USER_SELECTORS, inputElement).filter(function (candidate) {
      if (candidate === assistant || candidate.contains(assistant) || assistant.contains(candidate)) return false;
      return !!(candidate.compareDocumentPosition && (candidate.compareDocumentPosition(assistant) & 4));
    });
    if (!users.length) return null;
    return {
      user: messageText(users[users.length - 1]),
      assistant: messageText(assistant),
    };
  }

  function ownsFocus(inputElement) {
    return !!inputElement && document.activeElement === inputElement;
  }

  function isCaretAtSafeAcceptancePoint(inputElement) {
    if (!inputElement) return false;
    if (inputElement.tagName === "TEXTAREA" || inputElement.tagName === "INPUT") {
      var value = inputElement.value || "";
      if (typeof inputElement.selectionStart !== "number" || typeof inputElement.selectionEnd !== "number") return false;
      if (inputElement.selectionStart !== value.length || inputElement.selectionEnd !== value.length) return false;
      var lineStart = value.lastIndexOf("\n") + 1;
      var currentLine = value.slice(lineStart);
      if (lineStart > 0 && /^[\t ]*$/u.test(currentLine)) return false;
      var fenceCount = (value.match(/```/gu) || []).length;
      return fenceCount % 2 === 0;
    }

    if (inputElement.getAttribute && inputElement.getAttribute("contenteditable") === "true") {
      var selection = window.getSelection && window.getSelection();
      if (!selection || !selection.rangeCount || !selection.isCollapsed) return false;
      var range = selection.getRangeAt(0);
      if (!inputElement.contains(range.endContainer) && range.endContainer !== inputElement) return false;
      var tail = range.cloneRange();
      tail.selectNodeContents(inputElement);
      tail.setStart(range.endContainer, range.endOffset);
      if (tail.toString().length !== 0) return false;
      var prefix = range.cloneRange();
      prefix.selectNodeContents(inputElement);
      prefix.setEnd(range.endContainer, range.endOffset);
      var beforeCaret = prefix.toString();
      var contentLineStart = beforeCaret.lastIndexOf("\n") + 1;
      if (contentLineStart > 0 && /^[\t ]*$/u.test(beforeCaret.slice(contentLineStart))) return false;
      return (beforeCaret.match(/```/gu) || []).length % 2 === 0;
    }
    return false;
  }

  function shouldAcceptTab(event, state) {
    return !!(
      event && event.key === "Tab" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey &&
      !event.isComposing && !state.composing && state.hasSuggestion && state.previewVisible &&
      state.focusOwned && state.targetOwned && state.safeCaret
    );
  }

  function dispatchInputEvent(inputElement) {
    var event;
    try {
      event = new InputEvent("input", { bubbles: true, inputType: "insertReplacementText" });
    } catch {
      event = new Event("input", { bubbles: true });
    }
    inputElement.dispatchEvent(event);
  }

  function replacePromptText(inputElement, text) {
    if (!inputElement || typeof text !== "string") return false;
    if (inputElement.tagName === "TEXTAREA" || inputElement.tagName === "INPUT") {
      var prototype = inputElement.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      var descriptor = Object.getOwnPropertyDescriptor(prototype, "value");
      if (descriptor && descriptor.set) descriptor.set.call(inputElement, text);
      else inputElement.value = text;
      if (typeof inputElement.setSelectionRange === "function") inputElement.setSelectionRange(text.length, text.length);
    } else if (inputElement.getAttribute && inputElement.getAttribute("contenteditable") === "true") {
      inputElement.textContent = text;
    } else {
      return false;
    }
    dispatchInputEvent(inputElement);
    if (typeof inputElement.focus === "function") inputElement.focus();
    return true;
  }

  function createDomView() {
    var root = null;
    var preview = null;
    var handlers = null;
    var scrollHandler = null;

    function injectStyles() {
      if (document.getElementById("measurably-next-prompt-style")) return;
      var style = document.createElement("style");
      style.id = "measurably-next-prompt-style";
      style.textContent =
        ".measurably-next-prompt{position:fixed;z-index:2147483646;display:flex;flex-direction:column;align-items:flex-end;gap:7px;font-family:Inter,-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;pointer-events:none}" +
        ".measurably-next-trigger,.measurably-next-card{pointer-events:auto;border:1px solid rgba(20,184,166,.35);background:rgba(12,20,28,.96);color:#f8fafc;box-shadow:0 10px 32px rgba(0,0,0,.28);backdrop-filter:blur(14px)}" +
        ".measurably-next-trigger{border-radius:999px;padding:7px 11px;font:600 12px/1 system-ui;cursor:pointer}" +
        ".measurably-next-trigger:hover{border-color:#2dd4bf;color:#99f6e4}" +
        ".measurably-next-card{width:min(430px,calc(100vw - 24px));border-radius:13px;padding:12px;text-align:left}" +
        ".measurably-next-label{display:flex;justify-content:space-between;gap:12px;color:#99f6e4;font:700 11px/1.2 system-ui;letter-spacing:.04em;text-transform:uppercase}" +
        ".measurably-next-copy{margin-top:8px;color:#f8fafc;font:500 13px/1.45 system-ui;white-space:pre-wrap}" +
        ".measurably-next-help{margin-top:8px;color:#94a3b8;font:500 11px/1.3 system-ui}" +
        ".measurably-next-actions{display:flex;gap:7px;margin-top:10px}" +
        ".measurably-next-actions button{border:1px solid rgba(148,163,184,.3);border-radius:8px;background:rgba(255,255,255,.06);color:#e2e8f0;padding:6px 9px;font:600 11px/1 system-ui;cursor:pointer}" +
        ".measurably-next-actions button:first-child{background:#0f766e;border-color:#14b8a6;color:white}" +
        ".measurably-next-error{color:#fecaca}" +
        "@media (prefers-reduced-motion:no-preference){.measurably-next-card{animation:measurably-next-in .16s ease-out}@keyframes measurably-next-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}}";
      document.head.appendChild(style);
    }

    function position() {
      if (!root || !handlers || !handlers.input || !handlers.input.isConnected) return;
      var rect = handlers.input.getBoundingClientRect();
      var width = Math.min(430, Math.max(240, window.innerWidth - 24));
      root.style.width = width + "px";
      root.style.left = Math.max(12, Math.min(window.innerWidth - width - 12, rect.right - width)) + "px";
      if (rect.top < 260) {
        root.style.bottom = "auto";
        root.style.top = Math.max(12, rect.bottom + 8) + "px";
      } else {
        root.style.top = "auto";
        root.style.bottom = Math.max(12, window.innerHeight - rect.top + 8) + "px";
      }
    }

    function clearCard() {
      if (preview && preview.parentNode) preview.parentNode.removeChild(preview);
      preview = null;
    }

    function mount(_container, input, nextHandlers) {
      handlers = Object.assign({ input: input }, nextHandlers);
      injectStyles();
      if (!root) {
        root = document.createElement("div");
        root.className = "measurably-next-prompt";
        root.setAttribute("data-measurably-ui", "true");
        var trigger = document.createElement("button");
        trigger.type = "button";
        trigger.className = "measurably-next-trigger";
        trigger.textContent = "Suggest next";
        trigger.setAttribute("aria-label", "Suggest my next prompt from the visible response");
        trigger.addEventListener("click", function () { handlers.request(); });
        root.appendChild(trigger);
        document.body.appendChild(root);
        scrollHandler = position;
        window.addEventListener("scroll", scrollHandler, true);
        window.addEventListener("resize", scrollHandler);
      }
      position();
    }

    function renderCard(copy, error) {
      clearCard();
      preview = document.createElement("div");
      preview.className = "measurably-next-card";
      preview.setAttribute("role", error ? "alert" : "status");
      preview.setAttribute("aria-live", "polite");

      var label = document.createElement("div");
      label.className = "measurably-next-label";
      label.textContent = error ? "Unable to suggest" : "Suggested next prompt";
      preview.appendChild(label);

      var text = document.createElement("div");
      text.className = "measurably-next-copy" + (error ? " measurably-next-error" : "");
      text.textContent = copy;
      preview.appendChild(text);

      if (!error) {
        var help = document.createElement("div");
        help.className = "measurably-next-help";
        help.textContent = "Return focus to the prompt and press Tab to use it. Measurably never sends it.";
        preview.appendChild(help);

        var actions = document.createElement("div");
        actions.className = "measurably-next-actions";
        var use = document.createElement("button");
        use.type = "button";
        use.textContent = "Use prompt";
        use.addEventListener("click", function () { handlers.accept(); });
        actions.appendChild(use);
        var dismiss = document.createElement("button");
        dismiss.type = "button";
        dismiss.textContent = "Dismiss";
        dismiss.addEventListener("click", function () { handlers.dismiss(); });
        actions.appendChild(dismiss);
        preview.appendChild(actions);
      }
      root.insertBefore(preview, root.firstChild);
      position();
    }

    return {
      mount: mount,
      showSuggestion: function (prompt) { renderCard(prompt, false); },
      showError: function (message) { renderCard(message, true); },
      clear: clearCard,
      isSuggestionVisible: function () { return !!preview && preview.isConnected && preview.getAttribute("role") === "status"; },
      position: position,
      destroy: function () {
        clearCard();
        if (scrollHandler) {
          window.removeEventListener("scroll", scrollHandler, true);
          window.removeEventListener("resize", scrollHandler);
        }
        if (root && root.parentNode) root.parentNode.removeChild(root);
        root = null;
        handlers = null;
        scrollHandler = null;
      },
    };
  }

  function friendlyError(code) {
    if (code === "context_unavailable") return "Type a prompt, or keep the latest user and assistant turns visible.";
    if (code === "payload_too_large") return "The visible context is too large for the local 64 KB safety limit.";
    if (code === "unsafe_control_character") return "The visible context contains unsafe invisible control characters.";
    if (code === "runtime_unavailable") return "The local next-prompt engine is unavailable. Reload the page.";
    return "A safe local suggestion could not be created from the visible context.";
  }

  function createController(options) {
    var input = null;
    var composing = false;
    var suggestion = null;
    var view = options.view || createDomView();
    var getAssistantResponse = options.getAssistantResponse || findLatestVisibleAssistantResponse;
    var getConversationContext = options.getConversationContext || findLatestVisibleConversationContext;
    var focusOwned = options.ownsFocus || ownsFocus;
    var applyText = options.replacePromptText || replacePromptText;

    function clearSuggestion() {
      suggestion = null;
      view.clear();
    }

    function requestSuggestion() {
      clearSuggestion();
      var prompt = "";
      var assistant = "";
      try {
        prompt = options.getPromptText(input);
        if (typeof prompt === "string" && prompt.trim()) {
          assistant = getAssistantResponse(input);
        } else {
          var conversationContext = getConversationContext(input);
          if (!conversationContext) fail("context_unavailable");
          prompt = conversationContext.user;
          assistant = conversationContext.assistant;
        }
        var result = suggestFromVisibleContext(prompt, assistant);
        suggestion = result.prompt;
        view.showSuggestion(result.prompt);
      } catch (error) {
        suggestion = null;
        view.showError(friendlyError(error && error.message));
      } finally {
        prompt = "";
        assistant = "";
      }
    }

    function acceptSuggestion() {
      if (!suggestion || !input || !view.isSuggestionVisible()) return false;
      var accepted = suggestion;
      suggestion = null;
      view.clear();
      return applyText(input, accepted);
    }

    function onKeyDown(event) {
      if (event.key === "Escape") {
        clearSuggestion();
        return;
      }
      var targetOwned = event.target === input || !!(input && input.contains && input.contains(event.target));
      if (!shouldAcceptTab(event, {
        composing: composing,
        hasSuggestion: !!suggestion,
        previewVisible: view.isSuggestionVisible(),
        focusOwned: focusOwned(input),
        targetOwned: targetOwned,
        safeCaret: isCaretAtSafeAcceptancePoint(input),
      })) return;
      event.preventDefault();
      event.stopPropagation();
      acceptSuggestion();
    }

    function onInput() {
      clearSuggestion();
    }

    function onCompositionStart() { composing = true; }
    function onCompositionEnd() { composing = false; }

    function detachInput() {
      if (!input) return;
      input.removeEventListener("keydown", onKeyDown, true);
      input.removeEventListener("input", onInput);
      input.removeEventListener("compositionstart", onCompositionStart);
      input.removeEventListener("compositionend", onCompositionEnd);
    }

    function attach(nextInput, container) {
      if (!nextInput) return;
      if (input !== nextInput) {
        detachInput();
        clearSuggestion();
        input = nextInput;
        input.addEventListener("keydown", onKeyDown, true);
        input.addEventListener("input", onInput);
        input.addEventListener("compositionstart", onCompositionStart);
        input.addEventListener("compositionend", onCompositionEnd);
      }
      view.mount(container, input, {
        request: requestSuggestion,
        accept: acceptSuggestion,
        dismiss: clearSuggestion,
      });
      view.position();
    }

    function reset() {
      composing = false;
      clearSuggestion();
    }

    function cleanup() {
      reset();
      detachInput();
      input = null;
      view.destroy();
    }

    return {
      attach: attach,
      requestSuggestion: requestSuggestion,
      acceptSuggestion: acceptSuggestion,
      reset: reset,
      cleanup: cleanup,
    };
  }

  var api = Object.freeze({
    assertSafeContext: assertSafeContext,
    suggestFromVisibleContext: suggestFromVisibleContext,
    findLatestVisibleAssistantResponse: findLatestVisibleAssistantResponse,
    findLatestVisibleConversationContext: findLatestVisibleConversationContext,
    isCaretAtSafeAcceptancePoint: isCaretAtSafeAcceptancePoint,
    shouldAcceptTab: shouldAcceptTab,
    replacePromptText: replacePromptText,
    createController: createController,
  });
  if (typeof globalThis !== "undefined") globalThis.MeasurablyNextPrompt = api;
  if (typeof self !== "undefined") self.MeasurablyNextPrompt = api;
})();
