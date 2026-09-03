# Measurably desktop foundation

This is a Phase 0 cross-platform shell, not a released desktop product. It provides responsive Overview, System, Privacy, and History surfaces through a closed, non-sensitive `desktop_snapshot` command.

The snapshot currently reports the persistent agent, encrypted history, and capture adapters as unavailable, network as disabled, and derived-only history as empty. This is intentional: a cross-platform stateful mutual-authentication client exists as library source, and the health-only agent service exists on macOS/Linux, but the desktop does not connect that client to a transport or provision its dedicated `adapter-auth-v2-desktop` key. Windows named-pipe client/server transport source exists and compiles on its native target, but the Windows agent service remains disabled and has not passed native runtime acceptance. The desktop app never provisions fallback keys, opens the store directly, or substitutes sample activity.

The persistent capture service is the separate `measurably-agent` workspace binary. It must not become a child of the dashboard process. On macOS/Linux, that binary now exposes explicit `serve --database <absolute-path>` for the authenticated Unix service and load-only OS credentials; it is not automatically launched, provisioned, or connected here. Windows `serve` returns `unsupported_platform` until service composition and native acceptance are complete. The authenticated `agent-ipc.2` source supports bounded evaluation and derived-only history; its presence is not evidence of installed adapters or a running service. Desktop-to-service client wiring, secure-key provisioning, startup, accessibility, signing, packaging, and physical macOS/Windows/Linux acceptance remain implementation gates.

## Local verification

From the repository root:

```bash
cargo test --workspace --locked
```

From this directory, after installing its isolated Node dependencies:

```bash
npm ci
npm run build
npm run tauri -- build --no-bundle
```

Dependency installation changes only this directory's lockfile. Do not describe a successful macOS build as Windows or Linux runtime acceptance.
