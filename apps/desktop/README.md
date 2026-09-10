# Measurably desktop foundation

This is a cross-platform source candidate, not a released desktop product. It provides a responsive local prompt coach plus Overview, System, Privacy, and History surfaces through a closed, non-sensitive `desktop_snapshot` command. The owned editor derives a six-dimension readiness score and two improvement recommendations entirely in-process; the derived assessment has no prompt content, fingerprint, timestamp, or persistent identifier.

The desktop shell also runs as an explicit companion while the process is open.
`Command+Shift+M` on macOS or `Control+Shift+M` on Windows and Linux shows the
window and focuses the owned prompt editor. A tray menu can open, hide, or quit
the app. The Hide item states that it keeps the volatile editor draft in memory;
closing or quitting the app uses the normal process lifecycle instead of
silently converting close into background retention.
The shortcut/owned-editor path does not read the focused app, clipboard,
accessibility tree, keystrokes, or chat history; users paste into Measurably and
explicitly copy a result back. If the shortcut is already owned by another
application, the Device setup surface reports it as unavailable while the normal
app remains usable. Registration is covered by source tests and the frontend and
Rust components build on macOS, but those checks do not exercise the
operating-system shortcut or tray. Physical shortcut/tray acceptance on macOS,
Windows, and Linux remains a release gate.

The Device setup surface uses a read-only `desktop_setup_status` command to
distinguish what works in the owned editor from the installation and release
gates that remain. That status command does not scan other applications,
processes, browser profiles, or user files. A separate explicit control manages
the macOS composer-overlay permission and session state. The surface reports
automatic capture and automatic send as off, the trusted installer as
unavailable, and physical acceptance as not run. Platform-specific Tauri
configuration declares candidate package recipes for macOS (`app`, `dmg`),
Windows (`nsis`, `msi`), and Linux (`deb`, `rpm`, `appimage`); those recipes are
not signed packages and do not establish installability, publisher trust, or
device acceptance.

## Native composer overlay candidate

The macOS source contains an opt-in overlay candidate for prompt fields in
signed Claude Desktop and Codex Desktop processes. It is off at every process
start. Enabling it requires macOS Accessibility permission plus explicit
session enablement in **Device setup**. While enabled, it observes eligible
focused-element metadata and geometry so it can place a compact, branded
**Improve** control. It does not read the current draft until **Improve** is
clicked.

After that explicit read, the control expands into an adaptive review card with
the Measurably M, a local readiness score, score-specific guidance, the leading
recommendation, and a read-only preview. The user can choose Enhance, Polish,
Formalize, Shorten, or Structure; the selected deterministic Rules rewrite and
updated score are calculated locally. The overlay does not call a model or use
chat history, assistant output, or next-prompt context.
**Apply** remains disabled until a selected rewrite changes the draft, and
**Keep original** restores the initial preview.
The expanded overlay also exposes **Save / Recall**, which moves the reviewed
draft transiently into the owned desktop Library after an explicit click. That
handoff does not persist or search the draft; the user must still confirm Save
or click Recall in the main app.

Drafts are capped at 10,000 UTF-8 bytes. **Apply** uses a short-lived one-use
capability and refuses to replace the field if the original draft changed. It
writes the composer text only and never presses Enter, clicks Send, synthesizes
keystrokes, uses the clipboard, or submits. The overlay does not read
screenshots, files, clipboard contents, or keystrokes, and raw draft text is not
added to analytics or derived history.

The macOS window always requests join-all-Spaces and full-screen-auxiliary
behavior. On macOS 13 and later, a runtime OS-version guard also removes the
original primary/auxiliary app-group bits and requests cross-application Space
membership. On macOS 11 and 12, the cross-application bit remains unset and the
original app-group bits remain intact. This retains the macOS 11/12 runtime code
path without attempting to activate the macOS 13 behavior; it does not by
itself establish a pinned minimum-system version or packaged compatibility.
Automated source tests cover both flag branches, while full-screen, Spaces,
Stage Manager, multi-display, and packaged-device behavior remain physical
acceptance gates.

Accessibility permission itself is broader than this self-imposed product
boundary and can persist after Measurably exits. Prompt text is transient but is
copied through native, IPC, webview, and target-app memory that cannot be
synchronously erased. Development checks and automated tests do not establish
full app-version, permission, display, accessibility, package-signing, or
notarization acceptance.

Windows and Linux report the native overlay as unavailable. Their current path
is the `Control+Shift+M` owned-editor fallback, which requires explicit
paste/copy and does not inspect another application. See the canonical
[overlay privacy, setup, failure, and acceptance contract](../../docs/native-composer-overlay.md).

The owned editor exposes Enhance, Polish, Formalize, Shorten, and Structure
actions, plus a next-prompt recommendation from user-pasted current context.
Deterministic Rules is the default and always-available fallback. A user may
explicitly opt in, for the current app session only, to Ollama or an
OpenAI-compatible local runtime such as LM Studio. The native client accepts
only numeric loopback HTTP endpoints, disables environment proxies and
redirects, sends no credentials, bounds input and response bytes, and enforces
connect and request timeouts plus explicit cancellation. Model output remains
editor text that must be reviewed; it is never auto-sent or executed.

Measurably does not discover, download, start, authenticate to, or configure a
model runtime. The owned-editor/local-model path does not read other apps or the
clipboard, save editor content or runtime settings, emit analytics, or fall
back to a remote provider.
The selected local runtime is a separate process and may have its own logging
or history behavior. Its user-entered model ID is not verified provenance or a
model hash. Undo and Copy are explicit. Copy places prompt text on the
operating-system clipboard, which clipboard managers or device sync may retain.
JavaScript, serde, reqwest, operating-system networking, and model runtimes may
create prompt copies the app cannot comprehensively locate or erase.

The optional local-model settings include a **Check runtime** action. It sends
only the fixed phrase `Return only the word ready.` through the same bounded
rewrite route and discards the generated text, allowing endpoint and model-ID
verification before any editor content is sent. Model settings remain
session-only. **Clear** drops the prompt, pasted response, suggestion, and undo
history from application state; JavaScript cannot guarantee immediate memory
erasure.

## Private prompt library

The owned editor includes a separate explicitly saved prompt library backed by
its own SQLCipher database and OS-keystore key. A title and consent checkbox are
required for every save. Typing, scoring, rewriting, voice, focus, hook capture,
and the native overlay never save or index a prompt automatically.

Keyword recall is always available after a save. If a local runtime is enabled,
the separately configured embedding model uses Ollama `/api/embed` or an
OpenAI-compatible `/v1/embeddings` endpoint on the same numeric-loopback-only,
no-proxy, no-redirect transport boundary. Indexing failure leaves the saved
prompt available through keyword recall. Semantic Recall happens only on click,
and returned prompts require **Replace draft** or **Add as context** before they
change the editor. Nothing is submitted automatically.

The library is not part of derived history, agent IPC, browser or terminal hook
capture, Supabase sync, or analytics. Its danger zone can revoke the dedicated
credential and remove active encrypted vault files. Export/import, cross-device
transfer, and grounded generation remain future separately gated contracts. See
[`../../docs/local-prompt-library.md`](../../docs/local-prompt-library.md).

The owned editor also has explicit local voice input. Measurably checks a
configured transcription runtime before it asks for microphone permission, so
a missing or invalid runtime leaves the microphone closed. A recording starts
only when the user selects **Start local voice**, stops on a second press or at
60 seconds, and can be cancelled with the visible Cancel control or Escape.
The webview keeps compressed audio only in volatile memory, caps it at 4 MiB,
and clears its controllable buffers after a result or failure. The returned
transcript is capped at 10,000 UTF-8 bytes, rejected if it contains unsafe
control or bidirectional-override characters, and added only to the owned
editor for review. It is never auto-sent or executed.

Voice has no browser speech-recognition or cloud fallback. It uses a custom
local HTTP protocol over a literal IPv4 or IPv6 loopback address. The runtime
is disabled unless all four volatile process settings are present:

```bash
MEASURABLY_LOCAL_VOICE_ENABLED=1
MEASURABLY_LOCAL_VOICE_ENDPOINT=http://127.0.0.1:PORT
MEASURABLY_LOCAL_VOICE_MODEL=tiny.en
MEASURABLY_LOCAL_VOICE_TOKEN=at-least-32-url-safe-characters
```

The token is never sent on the wire. Each request carries a fresh 32-byte nonce
and an HMAC-SHA-256 proof bound to the method, path, ordered metadata, and audio
digest; each response must carry a proof bound to that nonce and response body.
The desktop rejects a runtime that cannot prove possession of the token before
accepting status or transcript data. Redirects, proxies, hostnames,
non-loopback addresses, HTTPS, chunked responses, unknown response fields, and
unbounded bodies are rejected. Responses must have exactly one
`Content-Length`, exactly one `Content-Type: application/json`, and no
`Transfer-Encoding`. The runtime must implement:

- `GET /v1/measurably/voice/status`, returning
  `local-voice.runtime.1` with capability `transcribe`, positive audio/time
  caps, and at least one supported MIME type.
- `POST /v1/measurably/voice/transcriptions`, accepting the compressed audio
  body plus `X-Measurably-Locale` and `X-Measurably-Model`, and returning
  `{ "schema_version": "local-voice.transcript.1", "text": "..." }`.

See `docs/everywhere/local-voice-runtime-v1.md` for the exact HMAC field
encoding, header order, schemas, validation rules, and failure behavior.

This is a Measurably-specific adapter contract, not native Ollama, LM Studio,
Whisper, or operating-system speech integration. The repository does not
bundle, download, install, or endorse a speech model or runtime, and the
contract has only deterministic loopback test coverage. The current source is
therefore usable only with a separately installed compatible adapter.
Loopback processes share the user's local trust boundary; users must configure
a runtime they trust. These settings are read from the desktop process
environment and are not persisted by Measurably, but environment variables can
be visible to same-user process inspection, launch tools, or crash reporters;
the token is therefore a local capability, not a substitute for OS isolation.
MediaRecorder, WebView, JavaScript, OS audio services,
and the runtime may retain internal copies that Measurably cannot synchronously
erase. Cancelling while microphone permission UI is open cannot dismiss
OS-owned permission UI, and cancelling during a runtime call discards its late
result but cannot reclaim bytes already copied into the backend until that
bounded call returns.

The macOS source includes the required microphone usage description. Windows
and Linux use their webview and desktop permission facilities. No macOS,
Windows, or Linux package, microphone, permission, or speech-model path has
been physically accepted in this source slice.

The snapshot loads the dedicated `adapter-auth-v2-desktop` key, connects to the local agent, authenticates over `agent-ipc.2`, and requests health plus bounded derived-only history. Missing credentials, a stopped service, or a protocol failure produce closed unavailable states without exposing underlying details. The desktop app never provisions fallback keys, opens the store directly, or substitutes sample activity.

The persistent capture service is the separate `measurably-agent` workspace
binary. It must not become a child of the dashboard process. On macOS and Linux,
that binary exposes explicit `serve --database <absolute-path>` for
authenticated evaluation and history over a verified Unix socket with load-only
OS credentials. The separate source helper provisions the dedicated Desktop
credential before source-client enrollment and service activation; the
dashboard itself remains read-only and never provisions credentials. The helper
does not install or sign the Tauri executable, and a `ready` credential status
does not prove that an ad-hoc macOS desktop artifact can pass Keychain ACL
checks.

Windows source now composes the same authenticated service contract over a
same-logon named pipe. It requires explicit missing-only service credential
provisioning with `measurably-agent credentials prepare-service --apply`, the
Desktop adapter credential, and the fixed database path
`%LOCALAPPDATA%\Measurably\data\events.db`. The product-owned directory must
already exist with installer-created current-user ACL provenance and no reparse
points. The repository does not yet create that directory securely, register or
start a per-user service, install the desktop artifact, or provide an accepted
upgrade/uninstall lifecycle on Windows. Therefore the Windows service is an
implemented source design, not an end-user setup path or device-accepted
feature.

The current Windows source supports one interactive logon session per user at a
time. Its singleton leases are session-scoped while the endpoint capability,
pipe name, and encrypted database are user-scoped. A simultaneous second RDP or
Fast User Switching session therefore fails closed instead of sharing or
starting another agent. Multi-session ownership and database lifecycle require
an explicit design and native acceptance before enterprise Windows release.

Per-user packaged startup, installed desktop artifacts, accessibility, trusted
publisher signing, macOS notarization, packaging, and physical
macOS/Windows/Linux acceptance remain implementation gates.

## Local verification

From the repository root:

```bash
cargo test --workspace --release --locked
```

From this directory, after installing its isolated Node dependencies:

```bash
npm ci
npm run build
npm run tauri -- build --no-bundle
# Or run both desktop source gates:
npm run check
```

For an interactive source session on the current development machine, run:

```bash
npm run tauri -- dev
```

Keep the terminal process open. Verify that the shortcut opens and focuses the
owned editor, tray Open/Hide/Quit behave as labeled, a hidden draft remains only
while the process is alive, and quitting then restarting begins without that
draft. Record the exact OS, architecture, desktop artifact, and results; one
development-machine check is not package acceptance.

For the macOS overlay candidate, also run the consent, identity, stale-draft,
no-auto-send, privacy, focus/geometry, VoiceOver, and resilience cases in the
[native composer overlay acceptance matrix](../../docs/native-composer-overlay.md#acceptance-matrix).
Windows and Linux verification must confirm that the native overlay stays
unavailable and that the owned-editor shortcut remains the fallback.

Dependency installation changes only this directory's lockfile. Do not describe
a successful macOS build as Windows or Linux runtime acceptance.
