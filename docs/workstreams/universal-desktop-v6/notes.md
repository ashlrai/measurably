# Notes: Universal desktop completion

## Baseline
- Repository: `/private/tmp/measurably-universal-v6.edn9oO`
- Branch: `codex/universal-desktop-v6`
- Base: `4884c84fc507948a08deb35e07485248f51217af`
- Production baseline inherited from the prior verified release: Vercel deployment `dpl_6fHv7JHLKGLit1aU3iKqz4XYgdyB` promoted to `measurably.dev`.

## Product invariants
- Raw prompts, completions, screenshots, keystrokes, secrets, and file contents are not analytics data.
- Enhancement and suggestion flows may process prompt context transiently, but local-first execution is the default and network use must be explicit.
- Source support, automated cross-platform tests, packaged artifacts, code signing/notarization, installation on hardware, provider activation, and production acceptance are separate evidence layers.

## Findings

### Verified working source surfaces
- The web and Chromium extension score locally and expose five deterministic rewrite actions.
- The Tauri owned editor already supports scoring, rewrite actions, manually pasted next-turn context, explicit copy, opt-in loopback local models, and a protected local voice adapter contract.
- The CLI exposes bounded stdin score/rewrite/next flows and a three-tool stdio MCP server.
- macOS/Linux source setup can run authenticated Codex and Claude Code hooks into derived-only encrypted local history.

### Highest-impact gaps
- The installed local CLI was a symlink into a deleted temporary worktree. Codex still listed the MCP entry as configured, while Claude reported `CONNECTION_CLOSED`; the configured command itself failed with `MODULE_NOT_FOUND`.
- The download page distributes only the Chromium ZIP. CLI/MCP, native desktop, and Claude Desktop remain source/manual flows.
- The desktop app lacked an always-reachable tray/global-shortcut companion mode even though its owned editor is already useful across workflows through explicit paste/copy.
- The browser extension lacked assistant-context next-prompt suggestions and safe Tab acceptance.
- Windows authenticated named-pipe serving is implemented in source, while the
  installer-managed service lifecycle, source setup, and native acceptance remain unavailable.
- Onboarding stored `preferred_tools` but labeled them “Connected Tools” and promised dashboard results despite paused pairing/capture.

### Scope and release truth
- A safe universal workflow is user-invoked companion access to an owned editor; arbitrary focused-field capture requires separate explicit accessibility/UI Automation/AT-SPI permissions and physical acceptance.
- cmux support remains indirect through Codex/Claude host configuration; cmux itself is currently macOS-only, while Measurably’s CLI/MCP remains cross-platform.
- Trusted native installers still require signing identities, notarization/publisher trust, updater/rollback work, and physical macOS/Windows/Linux acceptance.

## Implemented in this tranche

- Browser preview 0.8.0 adds an explicit next-prompt preview using only the
  current draft and latest visible assistant response, or the latest visible
  preceding user/assistant pair when the composer is empty. Safe Tab acceptance is
  focus-, caret-, IME-, modifier-, indentation-, and code-fence-aware and never
  submits the prompt.
- CLI 0.3.0 packages the three deterministic local MCP tools and explicit,
  bounded `integrations plan/status/install/uninstall` flows for Codex and
  Claude Code. The installed package now exposes a content-free `--version`.
- Desktop source adds tray controls and a global companion shortcut that only
  opens and focuses Measurably's owned editor; no active-app or clipboard read
  path was added.
- Windows persistent-agent source now composes OS-keystore capabilities,
  authenticated named-pipe service startup, a fixed LocalAppData database path,
  ConsoleCtrl shutdown, and file/reparse checks. Native execution, installer
  lifecycle, and physical acceptance remain separate gates.
- Public onboarding, landing, download, privacy, and release documentation now
  distinguish preference/configuration, execution, packaging, signing, and
  physical acceptance.

## Current acceptance evidence

- Root: 89 test files and 3,031 tests passed; typecheck, lint (zero errors),
  production build, and dependency audit passed.
- CLI: 71 tests passed; deterministic build and package checks passed.
- Browser: 23 extension tests passed; versioned package test passed.
- Desktop: 48 frontend tests and 26 Rust desktop tests passed; a macOS `.app`
  bundle built, was installed at `/Users/masonwyatt/Applications/Measurably.app`,
  locally ad-hoc signed, verified, launched, and relaunched. Shortcut/tray UI
  behavior was not physically exercised.
- Rust: release workspace tests and all-feature Clippy passed; Windows platform
  and keystore cross-checks passed. Full Windows agent cross-compilation remains
  blocked by the vendored OpenSSL Darwin/MSVC build environment.
- Installed MCP: durable CLI package replaced a dead temporary symlink; Codex
  lists the configured server, Claude reports it connected, and a direct MCP
  handshake listed all three tools and returned a `prompt-score.1` result.
- Rendered web: landing and download pages returned HTTP 200 and passed visual
  inspection at desktop, 768px tablet, and 390px mobile widths.

## Operational notes

- Vercel CLI was upgraded from 59.13.1 through 59.14.0 to 59.15.0 before release work.
- The first raw Tauri bundle had only a linker-generated ad-hoc signature and
  failed strict resource verification. The installed local copy was explicitly
  ad-hoc signed with sealed resources and then passed strict verification.
- Desktop accessibility inspection timed out for the Tauri webview, so source
  tests, process launch, and signature verification must not be represented as
  physical shortcut/tray acceptance.
