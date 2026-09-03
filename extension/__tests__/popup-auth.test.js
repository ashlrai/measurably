import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

function element() {
  const listeners = new Map();
  const classes = new Set(["hidden"]);
  return {
    value: "",
    textContent: "",
    innerHTML: "",
    disabled: false,
    addEventListener(type, listener) { listeners.set(type, listener); },
    classList: {
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); },
    },
    dispatch(type, event = {}) {
      return listeners.get(type)?.({ preventDefault() {}, ...event });
    },
  };
}

function loadPopupAuth(initResponse, timers = { setTimeout, clearTimeout }, fetchImpl = fetch) {
  const ids = [
    "login-form", "login-email", "login-password", "login-error",
    "logged-in-state", "auth-email-display", "logout-btn",
    "google-login-btn", "auth-panel", "main-content", "skeleton-content",
    "motivation",
  ];
  const elements = Object.fromEntries(ids.map((id) => [id, element()]));
  const runtimeListeners = new Set();
  const messages = [];
  const chrome = {
    runtime: {
      lastError: null,
      sendMessage(message, callback) {
        messages.push(message);
        if (message.type === "GET_AUTH_STATUS") callback({ authenticated: false });
        else if (message.type === "INIT_EXTENSION_AUTH") callback(initResponse);
        else callback({ success: true });
      },
      onMessage: {
        addListener(listener) { runtimeListeners.add(listener); },
        removeListener(listener) { runtimeListeners.delete(listener); },
      },
    },
    storage: { local: { get(_keys, callback) { callback({}); } } },
  };
  const source = fs.readFileSync(
    path.join(process.cwd(), "extension/popup/popup-auth.js"),
    "utf8"
  );
  vm.runInNewContext(source, {
    AbortController,
    chrome,
    console,
    document: { getElementById(id) { return elements[id] ?? null; } },
    fetch: fetchImpl,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    window: {},
  });
  return { elements, messages, runtimeListeners };
}

describe("extension popup authentication", () => {
  it("never transmits email or password while secure pairing is unavailable", async () => {
    const fetchSpy = vi.fn();
    const harness = loadPopupAuth(
      { started: false, error: "secure_pairing_required" },
      { setTimeout, clearTimeout },
      fetchSpy
    );
    harness.elements["login-email"].value = "smoke@example.com";
    harness.elements["login-password"].value = "not-a-real-password";

    await harness.elements["login-form"].dispatch("submit");

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(harness.messages).not.toContainEqual(expect.objectContaining({ type: "SET_AUTH" }));
    expect(harness.elements["login-password"].value).toBe("");
    expect(harness.elements["login-error"].textContent).toContain("temporarily unavailable");
  });

  it("recovers immediately when the retired bridge requires secure pairing", async () => {
    const harness = loadPopupAuth({
      started: false,
      error: "secure_pairing_required",
    });

    await harness.elements["google-login-btn"].dispatch("click");

    expect(harness.messages).toContainEqual({ type: "INIT_EXTENSION_AUTH" });
    expect(harness.runtimeListeners).toHaveLength(0);
    expect(harness.elements["google-login-btn"].disabled).toBe(false);
    expect(harness.elements["google-login-btn"].innerHTML).toContain("Sign in with Google");
    expect(harness.elements["login-error"].textContent).toContain("temporarily unavailable");
  });

  it("fails closed on an invalid start response", async () => {
    const harness = loadPopupAuth(undefined);

    await harness.elements["google-login-btn"].dispatch("click");

    expect(harness.runtimeListeners).toHaveLength(0);
    expect(harness.elements["google-login-btn"].disabled).toBe(false);
    expect(harness.elements["login-error"].textContent).toBe(
      "Could not start Google sign-in. Please try again."
    );
  });

  it("owns a bounded deadline for a future pairing flow", async () => {
    let deadline;
    let deadlineMs;
    const harness = loadPopupAuth(
      { started: true },
      {
        setTimeout(callback, milliseconds) {
          deadline = callback;
          deadlineMs = milliseconds;
          return 1;
        },
        clearTimeout() {},
      }
    );

    await harness.elements["google-login-btn"].dispatch("click");
    expect(harness.runtimeListeners).toHaveLength(1);
    expect(deadlineMs).toBe(120_000);

    deadline();
    expect(harness.runtimeListeners).toHaveLength(0);
    expect(harness.elements["google-login-btn"].disabled).toBe(false);
    expect(harness.elements["login-error"].textContent).toBe(
      "Sign-in timed out. Please try again."
    );
  });
});
