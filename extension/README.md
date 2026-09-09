# Measurably browser extension

This directory builds the Chrome Manifest V3 developer preview distributed at
[measurably.dev/download](https://measurably.dev/download). It scores prompts in
supported AI web applications and offers five deterministic prompt actions:
Enhance, Polish, Formalize, Shorten, and Structure. A separate **Suggest next**
control can inspect the current draft and visible assistant response, or the
latest visible preceding user/assistant pair when the composer is empty,
only after the user invokes it, then select a follow-up from Measurably's closed
local prompt registry.

All baseline scoring and prompt actions run in the extension content script.
Prompt text is used transiently in the active tab and is not sent to the
background worker, saved in extension history, or sent over the network. The
extension stores only derived scores, dimension metadata, timestamps, tool
names, counts, and content-free action events.

Next-prompt context is transient content-script state. It is never messaged to
the background worker, written to browser storage, logged, or interpolated into
the suggested text. The preview never submits. Plain Tab accepts it only while
the preview is visible, the prompt field owns focus, the caret is at a safe end
position, and no IME composition or indentation context is active.

Owned prompt references are cleared when the input becomes short or empty, on
submission, apply/discard, forced hide, SPA reset, and page cleanup. JavaScript
engines and the host page may retain internal string copies that an extension
cannot synchronously or comprehensively erase.

## Try the developer preview

1. Download and verify the checksummed archive, or build it with
   `npm run package:extension`, then unzip it.
2. Review `manifest.json`, especially the built-in site access and the optional
   HTTPS access used only for sites a user adds explicitly.
3. Open `chrome://extensions` in Chrome or a Chromium browser.
4. Enable Developer mode, choose **Load unpacked**, and select the extracted
   `measurably-extension/` directory (or this source `extension/` directory).
5. Open a supported AI website and type at least ten characters in its prompt
   field. Expand the Measurably badge to inspect the local score and actions.
6. Select an action, choose **Apply locally**, review the result, then explicitly
   apply, copy, or discard it. Measurably never submits the result.
7. With a previous assistant response visible, type your intended next request
   and press **Suggest next**. Review the preview, return focus to the prompt,
   then press Tab or choose **Use prompt**. Sending remains a separate action.

Built-in source adapters currently target ChatGPT, Claude, Gemini, Grok,
DeepSeek, Perplexity, GitHub Copilot, Microsoft Copilot, and OpenAI Codex web.
These third-party DOMs change without notice, so each adapter still requires
browser/version acceptance before a packaged release.

## Development checks

The browser runtime is generated from the same canonical Rules implementation
used by the web and CLI surfaces:

```bash
node extension/build-prompt-actions.mjs
node extension/build-prompt-actions.mjs --check
node extension/build-next-prompt.mjs
node extension/build-next-prompt.mjs --check
npx vitest run extension/__tests__
npx eslint extension
```

The parity tests cover all cross-surface golden transformations and next-prompt
recommendations, input limits, unsafe control characters, content-script order,
Tab/focus/IME/indentation behavior, lifecycle cleanup, and the
no-network/no-storage boundary.

## Deliberate release boundaries

- Account pairing and cloud sync are paused. Retired password and OAuth paths
  fail closed; local scoring and local prompt actions do not require an account.
- There is no browser native-messaging host, host manifest, browser allowlist,
  authenticated pairing protocol, installer registration, or accepted
  uninstall/upgrade path in this developer preview.
- The direct developer-preview ZIP is reproducible and checksummed, but no
  Chrome Web Store or Microsoft Edge Add-ons listing has been published or
  acceptance-tested from this repository state.
- Firefox and Safari packages are not implemented or claimed.
- Custom sites require an explicit per-origin HTTPS permission grant. The
  universal adapter attempts selector detection but cannot guarantee support.
- Copy is user-invoked and writes to the system clipboard, where browser,
  operating-system, or clipboard-manager retention policies apply.

Before store or broader distribution, complete the browser/native-host and
physical-browser gates in `../docs/release/native-acceptance.md`, create reproducible packaged
artifacts, publish an accurate store privacy disclosure, and verify clean
install, update, rollback, and removal behavior.
