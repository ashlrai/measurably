# Measurably desktop foundation

This is a cross-platform source candidate, not a released desktop product. It provides a responsive local prompt coach plus Overview, System, Privacy, and History surfaces through a closed, non-sensitive `desktop_snapshot` command.

The owned editor exposes deterministic Enhance, Polish, Formalize, Shorten,
and Structure actions, plus a next-prompt recommendation from user-pasted
current context. These actions share the canonical Rules runtime with the web
and source-only CLI previews. They do not call a provider, read other apps,
read the clipboard, save editor content, emit analytics, auto-send, or execute.
Undo and Copy are explicit. Copy places prompt text on the operating-system
clipboard, which clipboard managers or device sync may retain. JavaScript does
not provide a guarantee that prompt bytes are erased from memory immediately.

The snapshot loads the dedicated `adapter-auth-v2-desktop` key, connects to the local agent, authenticates over `agent-ipc.2`, and requests health plus bounded derived-only history. Missing credentials, a stopped service, or a protocol failure produce closed unavailable states without exposing underlying details. The desktop app never provisions fallback keys, opens the store directly, or substitutes sample activity.

The persistent capture service is the separate `measurably-agent` workspace binary. It must not become a child of the dashboard process. On macOS/Linux, that binary exposes explicit `serve --database <absolute-path>` for authenticated evaluation and history over a verified Unix socket with load-only OS credentials; it is not automatically launched or provisioned here. Windows named-pipe client/server transport source exists and compiles on its native target, but Windows `serve` returns `unsupported_platform` until service composition and native acceptance are complete. Secure credential provisioning, per-user startup, installed adapters, accessibility, trusted publisher signing, macOS notarization, packaging, and physical macOS/Windows/Linux acceptance remain implementation gates.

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
```

Dependency installation changes only this directory's lockfile. Do not describe a successful macOS build as Windows or Linux runtime acceptance.
