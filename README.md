# Measurably

Measurably is a local-first prompt coach for understanding and improving how
people instruct AI systems. Its deterministic baseline evaluates prompt
structure across six dimensions without sending the prompt to a model provider.

[Try the web scorer](https://measurably.dev/#try-it) ·
[Read the methodology](https://measurably.dev/methodology) ·
[Review the privacy boundary](https://measurably.dev/privacy)

## Current product status

| Surface | Status | What that means |
| --- | --- | --- |
| Web prompt coach | Available | Local scoring, action-based enhancement, recommendations, current-prompt follow-ups, and on-device voice on supported browsers. |
| Web dashboard | Available | Account features are live; browser-device pairing and sync are paused. |
| Browser extension | Developer preview | A reproducible, checksummed Chromium ZIP is available at [measurably.dev/download](https://measurably.dev/download). It adds local scoring, five rewrite actions, and an explicit transient next-prompt preview with safe Tab acceptance. It is loaded unpacked; account pairing and cloud sync remain paused. |
| Terminal and agent hooks | Source preview | Official Codex and Claude Code `UserPromptSubmit` hooks can feed the local agent on macOS and Linux after explicit source setup. Windows setup, signed installers, and broad desktop-app capture are not available. |
| Local MCP bridge | Downloadable source preview | A checksummed CLI archive exposes deterministic scoring, rewriting, and next-prompt suggestions to local MCP hosts. macOS is the only host targeted for local acceptance in this release; Windows and Linux remain packaged-source designs pending host and device acceptance. Host configuration remains separate from successful tool invocation. |
| Native desktop | Source candidate | The owned prompt editor now includes an explicitly saved SQLCipher prompt library, keyword recall, optional local vector recall through Ollama or an OpenAI-compatible loopback runtime, tray access, and a global shortcut on macOS, Windows, and Linux. macOS source also contains an opt-in Accessibility overlay candidate for signed Claude and Codex apps; its full physical acceptance matrix is incomplete and it is not released. Windows and Linux use the owned-editor fallback because no native focused-composer adapter is available there. No trusted publisher-signed, notarized, or device-accepted package has shipped. |
| Community source release | MIT licensed | Source is licensed under the [MIT License](LICENSE); see [Contributing](CONTRIBUTING.md). |
| Enterprise and public sector | Exploration | Possible deployment, identity, support, and evidence needs would be scoped per engagement; this is not a current offering or certification claim. |

Source code, passing tests, a built artifact, a deployed web application, and a
verified native package are different evidence layers. The table above keeps
those boundaries explicit.

## What Measurably measures

The AI Effectiveness Score (AES) is a deterministic, inspectable heuristic over
six prompt-structure dimensions:

1. Specificity
2. Context engineering
3. Task decomposition
4. Iteration quality
5. Token efficiency
6. Output specification

AES is coaching feedback, not a claim that a prompt will produce a better model
output or make a person more productive. See the
[methodology](https://measurably.dev/methodology) for limitations and scoring
details.

## Privacy invariants

- New automatic measurement events exclude raw prompt text.
- Baseline scoring does not call an external model provider.
- Web prompt actions and current-prompt follow-ups use deterministic local rules.
- Web voice fails closed unless the browser can guarantee on-device recognition;
  it never silently falls back to cloud speech recognition.
- Prompt text is not written to analytics logs or measurement history.
- The macOS composer-overlay candidate is off at process start and reads the
  current draft only after the user enables Accessibility for the session and
  clicks **Improve**. Local deterministic scoring and rewrites use no chat
  history or next-prompt context. **Apply** writes the composer but never
  submits it.
- Windows and Linux do not have a native focused-composer overlay; their
  desktop fallback opens Measurably's owned editor.
- Explicitly saved prompts are a separate user-invoked content class in a
  physically separate encrypted local vault. They never enter measurement
  history, analytics, hosted dashboards, or sync. See
  [`docs/local-prompt-library.md`](docs/local-prompt-library.md).
- Explicit AI features may process prompt text through the application and the
  named provider for that request; this boundary is disclosed before use.
- Legacy browser authentication fails closed while secure, device-bound pairing
  is rebuilt.
- Browser, CLI, import, sync, and AI routes are privacy-sensitive review
  surfaces.

The canonical policy is the [Privacy Policy](https://measurably.dev/privacy).

## Repository map

| Path | Purpose |
| --- | --- |
| `src/app/` | Next.js pages, dashboard, and API routes |
| `src/components/` | Shared product UI and local scorer experience |
| `src/lib/scoring/` | Deterministic AES engine and tests |
| `src/lib/prompt-intelligence/` | Local prompt actions, recommendations, and follow-up logic |
| `src/lib/voice/` | Fail-closed on-device voice capability boundary |
| `src/lib/ai/` | Explicit AI feature gates and provider prompts |
| `src/lib/supabase/` | Database clients, queries, middleware, and types |
| `extension/` | Browser developer-preview source and package inputs |
| `cli/` | Terminal workflow source and contracts |
| `sdk/` | Integration SDK work |
| `supabase/migrations/` | Database schema history and pending migrations |

## Run the web application locally

Prerequisites:

- Node.js 22 or newer; the hosted project currently builds on Node.js 24
- npm

The public landing page and local scorer can run without provider credentials:

```bash
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Install the browser developer preview

Download the current Manifest V3 archive and its SHA-256 receipt from
[measurably.dev/download](https://measurably.dev/download), unzip it, then use
**Load unpacked** in `chrome://extensions` for Chrome or Brave, or
`edge://extensions` for Edge. The package supports local scoring
and deterministic prompt actions without an account. It is not a Chrome Web
Store or Edge Add-ons release, and secure account pairing remains paused.

Release builds generate the deterministic archive before Next.js copies public
assets:

```bash
npm run package:extension
node --test scripts/__tests__/package-browser-extension.test.mjs
```

Version 0.8.0 also offers an explicit **Suggest next** action. It transiently
uses the current draft and latest visible assistant response, or—when the
composer is empty—the latest visible preceding user/assistant pair, and shows a preview,
and accepts Tab only while that preview owns the focused prompt field at a safe
end caret. It never auto-submits, and raw context is never sent to the
background worker, analytics, storage, or a network service.

Authenticated, billing, email, sync, cron, and explicit AI features require
their corresponding services. Copy `.env.local.example` to `.env.local`, add
only the services you intend to exercise, and never commit that file or real
credentials.

## Verify a change

The required local gate is:

```bash
npm run typecheck
npm test
```

For release-sensitive changes, also run:

```bash
npm run lint
npm run build
npm audit --omit=dev
git diff --check
```

Some authenticated and infrastructure behaviors require separately authorized
provider, migration, package, or device acceptance. A local green gate does not
prove those external states.

Native release candidates must follow the installer, OS credential-store,
browser-host, privacy, and physical-device gates in
[`docs/release/native-acceptance.md`](docs/release/native-acceptance.md).

## Use the local next-prompt CLI preview

The direct-download source-preview CLI can recommend a deterministic next prompt
from an explicit conversation envelope. It does not read chat history
automatically, connect to a model, write the context to disk, or emit analytics.

Before configuring integrations, inspect the current machine's content-free
readiness report:

```bash
node cli/bin/measurably.js doctor
node cli/bin/measurably.js doctor --json
```

`doctor` inspects only Measurably-owned Codex and Claude hook configuration. It
does not read prompts, clipboard contents, chat history, credentials, or process
lists; it does not probe the network, start a service, or change configuration.
The report keeps configuration separate from execution: local-agent health and
local model or voice runtimes remain `not_checked`, Codex trust remains an
explicit project decision, cmux is reported only as provider-hook coexistence,
and desktop/store package status remains a separate release gate.
The browser developer archive is reported as available without network-checking
the live download; it remains distinct from a browser-store publication.

```bash
npm --prefix cli run build
measurably_context='{"schema_version":"next-context.1","turns":[{"role":"user","content":"Build the endpoint."},{"role":"assistant","content":"I implemented the endpoint."}]}'
printf '%s' "$measurably_context" | node cli/bin/measurably.js next --stdin
```

Use `--json` for the closed `next-suggestion.1` response schema. Input must be
UTF-8 JSON with two to eight alternating user/assistant turns, no extra fields,
and no more than 65,536 bytes. Prompt content is accepted only over stdin, never
as a command-line argument where it could enter shell history or process lists.

This is an engineering preview, not a published npm package. The separate Rust
`measurably-next` executable remains an internal native validation client and is
not the distribution owner for the public CLI name.

## Preview the local MCP bridge

After installing the exactly pinned CLI dependencies, a compatible local MCP host can
launch the same source command over stdio:

```bash
npm --prefix cli ci
node cli/bin/measurably.js mcp
```

A deterministic npm-compatible archive, checksum, and machine-readable receipt
are generated for the direct download page. Before installation, verify the
archive from the directory containing both downloaded files:

```bash
npm run package:cli
(cd public/downloads && shasum -a 256 -c measurably-cli-0.3.0.tgz.sha256) # macOS
# (cd public/downloads && sha256sum -c measurably-cli-0.3.0.tgz.sha256)   # Linux
npm install --global ./public/downloads/measurably-cli-0.3.0.tgz
command -v measurably
measurably status
measurably integrations plan
measurably integrations status
```

On Windows PowerShell, compare `(Get-FileHash
.\measurably-cli-0.3.0.tgz -Algorithm SHA256).Hash` with the first value in
`.\measurably-cli-0.3.0.tgz.sha256` before running `npm install --global`.
Installation uses npm's configured global prefix and may require user-level
permission. It also resolves the current Node and CLI files to absolute paths;
moving or replacing either path requires removing and reinstalling the host
entry.

Configuration changes require both one exact host and `--apply`:

```bash
measurably integrations install --provider codex --apply
measurably integrations install --provider claude-code --apply
```

These commands use the host CLIs with fixed arguments, bounded execution, and
closed content-free results. They do not overwrite an existing `measurably`
entry. If an existing entry is stale, remove only that entry, install it again,
then start a new Codex or Claude Code session and invoke one Measurably tool:

```bash
measurably integrations uninstall --provider codex --apply
measurably integrations install --provider codex --apply
measurably integrations uninstall --provider claude-code --apply
measurably integrations install --provider claude-code --apply
```

The guided manager configures Codex and Claude Code only. Codex Desktop may use
the same user MCP configuration as its Codex CLI on a compatible installed
version, but configuration plus an in-app tool call must be checked separately.
The manager does not configure Claude Desktop. This repository ships no Claude
Desktop `.mcpb` package and no Claude web or Cowork integration. cmux support is
indirect: a newly started Codex or Claude Code session inside cmux uses its own
host configuration; Measurably does not inspect panes or terminal processes.

To remove the CLI after removing any host entries you no longer want:

```bash
npm uninstall --global measurably-cli
```

The server exposes only `score_prompt`, `rewrite_prompt`, and
`suggest_next_prompt`. All three use deterministic rules, accept bounded input,
and make no network request. The bridge does not read chats, prompts, files,
clipboard contents, credentials, or history on its own; the MCP host sends only
the arguments for a tool call. Rewritten or suggested prompt text is returned
to that host and may therefore be processed under the host or model provider's
own privacy terms. Measurably does not persist or log it.

Codex CLI can add the source bridge with absolute executable and script paths.
Compatible Codex Desktop versions may read the same user configuration, but
that must be accepted with an in-app tool call after restarting the app:

```bash
codex mcp add measurably -- /absolute/path/to/node /absolute/path/to/measurably/cli/bin/measurably.js mcp
```

Claude Code can add the same source bridge:

```bash
claude mcp add --transport stdio --scope user measurably -- /absolute/path/to/node /absolute/path/to/measurably/cli/bin/measurably.js mcp
```

On Windows, use the absolute path returned by `where.exe node` plus the absolute
Windows path to `cli\\bin\\measurably.js`. The guided manager requires native
Codex or Claude executables and deliberately refuses npm `.cmd` shims; the
manual absolute-path commands remain the source-level fallback. Windows and
Linux host and device acceptance has not been completed. Claude Desktop local
developer configuration is not managed here, and a one-click `.mcpb` package
has not shipped. This server is not available in Claude web or Cowork. No host
configuration or end-to-end OS acceptance is asserted here. See
[`docs/everywhere/local-mcp.md`](docs/everywhere/local-mcp.md) for the exact
boundary and verification commands.

PowerShell 7 uses UTF-8 for native pipelines. The equivalent Windows command is:

```powershell
Get-Content -Raw -Encoding utf8 .\context.json | node .\cli\bin\measurably.js next --stdin
```

The score, metadata-sync, and login paths use the same private-input rule:

```bash
node cli/bin/measurably.js score --stdin < prompt.txt
node cli/bin/measurably.js track codex --stdin < prompt.txt
pbpaste | node cli/bin/measurably.js login --token-stdin # macOS clipboard
# Linux Wayland: wl-paste -n | node cli/bin/measurably.js login --token-stdin
# PowerShell: Get-Clipboard | node cli/bin/measurably.js login --token-stdin
```

Prompt text and CLI tokens are rejected in positional arguments so they do not
enter shell history or process listings. `track` sends derived score metadata,
not the prompt. The optional account token is stored in a private per-user
configuration file; it is separate from the local agent credentials held by
Keychain or Secret Service.

## Preview local prompt rewriting

The same deterministic Rules-tier transformations used by the web coach and
desktop owned editor are available from the direct-download source preview:

```bash
printf '%s' 'could you please tighten this project brief' |
  node cli/bin/measurably.js rewrite --action polish --stdin
```

Choose `enhance`, `polish`, `formalize`, `shorten`, or `structure`; add `--json`
for the closed `prompt-transformation.1` envelope. Rewrite input is accepted
only as UTF-8 on stdin and is limited to 10,000 bytes. Unsafe terminal control
and bidirectional-override characters fail with content-free errors. The Rules
runtime makes no provider or network call and writes no prompt content to
configuration, analytics, logs, or history. It cannot guarantee immediate
erasure of JavaScript strings from process memory.

The desktop owned editor likewise never reads from the system clipboard or
other applications, auto-sends, or executes a prompt. Copy is explicit and
places content on the operating-system clipboard, where clipboard managers or
device sync may retain it.

### Native composer overlay candidate

The macOS desktop source contains a separate, opt-in composer overlay candidate
for signed Claude Desktop and Codex Desktop processes. macOS Accessibility
permission is broad; Measurably's source self-limits its use to detecting an
eligible focused prompt field while the feature is enabled. It observes field
geometry to place the control, but does not read draft text until the user
clicks **Improve**. The branded control then expands into an adaptive card with
a local score, score-specific guidance, a leading recommendation, five
deterministic Rules rewrites, and a read-only preview. It uses only the current
draft—not chat history, assistant output, or next-prompt context. **Apply**
replaces an unchanged draft after native revalidation; it writes the composer
but does not press Enter, invoke a Send control, synthesize keystrokes, use the
clipboard, or submit.

On macOS 13 and later, a runtime guard requests cross-application Space
membership alongside join-all-Spaces and full-screen-auxiliary behavior. macOS
11 and 12 omit that newer flag and retain their original app-group bits. This
retains the older runtime code path without proving a packaged minimum-system
version. Automated coverage of those flag branches is not physical full-screen,
Spaces, packaging, or notarization acceptance.

The feature is disabled again on each process start. Granting Accessibility at
the operating-system level may persist until the user revokes it in System
Settings, and framework-managed memory copies cannot be synchronously erased.
Development checks do not establish full physical or notarization acceptance,
so this is not a released or supported native integration. Windows and Linux
report the native overlay as unavailable and retain the `Control+Shift+M`
owned-editor fallback. See the
[native composer overlay contract and acceptance matrix](docs/native-composer-overlay.md).

The desktop source candidate also includes an optional session-only adapter for
a separately installed Ollama or LM Studio/OpenAI-compatible local runtime. It
is disabled by default, accepts only numeric loopback HTTP endpoints, follows
no redirects, ignores environment proxies, sends no credentials, and falls
back only to Rules. See [the local runtime boundary](docs/local-model-runtime.md).
This is not a bundled model or a released, cross-platform package; physical
macOS, Windows, and Linux acceptance remains required.

The CLI can invoke the same class of already-running local runtime explicitly,
without saving its endpoint or sending the prompt in process arguments:

```bash
printf '%s' 'help me write some code' |
  measurably rewrite --action enhance --stdin \
    --local-runtime ollama \
    --endpoint http://127.0.0.1:11434 \
    --model qwen2.5:7b
```

Use `openai-compatible` with a numeric loopback base such as
`http://127.0.0.1:1234/v1` for LM Studio and compatible runtimes. Local-model
selection is explicit per invocation and fails closed; deterministic Rules
remain the default and are never silently substituted for a failed model call.

Desktop local voice is also source-only. It checks an explicitly enabled,
HMAC-authenticated loopback adapter before requesting microphone permission,
then bounds transient compressed audio to 4 MiB or 60 seconds and the returned
transcript to 10,000 UTF-8 bytes. It has no browser speech-recognition or cloud
fallback and does not auto-send. No model or compatible adapter is bundled or
downloaded, and no physical macOS, Windows, or Linux microphone/package path
has been accepted. The exact custom protocol and best-effort memory-erasure
limitations are documented in `apps/desktop/README.md`.

## Preview local Codex and Claude Code measurement

The repository includes a per-user source setup path for macOS and Linux. It
builds on the official `UserPromptSubmit` hook surfaces exposed by Codex and
Claude Code; it does not scrape terminal output, inspect processes, record
keystrokes, watch the clipboard, inject text, or send a prompt. When Codex or
Claude Code is launched inside cmux and uses the same user hook configuration,
the hook manager preserves unrelated handlers, including existing cmux hooks.
This is coexistence through the upstream hook files, not a direct cmux or PTY
integration.

On macOS, first review the required two-stage source-build plan:

```bash
node scripts/local-setup/measurably-prepare-source-build.mjs \
  --repository-root "$PWD" \
  --output "$PWD/target/release/measurably-prepared-source.json"
```

Then apply the same build plan. It builds the three fixed clients first,
derives their SHA-256 values and macOS CDHashes, and embeds all six identities
when it builds the agent last. A normal Cargo build intentionally cannot enroll
source clients because those identities are absent.

```bash
node scripts/local-setup/measurably-prepare-source-build.mjs --apply \
  --repository-root "$PWD" \
  --output "$PWD/target/release/measurably-prepared-source.json"
```

Print and review the macOS install plan using only that prepared set:

```bash
node scripts/local-setup/measurably-local-setup.mjs \
  --prepared-set "$PWD/target/release/measurably-prepared-source.json" \
  --hook-bridge "$PWD/cli/lib/hook-bridge.js" \
  --hook-manager "$PWD/cli/lib/hook-config.js"
```

Apply only after reviewing that JSON plan:

```bash
node scripts/local-setup/measurably-local-setup.mjs install --apply \
  --prepared-set "$PWD/target/release/measurably-prepared-source.json" \
  --hook-bridge "$PWD/cli/lib/hook-bridge.js" \
  --hook-manager "$PWD/cli/lib/hook-config.js"
```

Linux uses explicit absolute paths to already-built binaries rather than the
macOS prepared set. See [the local source setup runbook](scripts/local-setup/README.md)
for the Linux command and exact platform boundaries.

The installer copies the runtime to a private per-user source-install directory,
provisions core state and the dedicated Desktop credential through macOS
Keychain or Linux Secret Service before enrolling the fixed source clients,
adds a LaunchAgent or `systemd --user` service, and adds only its own hook
handlers. Existing settings are backed up before a hook or owned service-file
change. Linux requires a working user systemd manager, `XDG_RUNTIME_DIR`, and
Secret Service session; macOS requires a GUI LaunchAgent domain and an absolute
`TMPDIR`. The exact Node executable used during installation must remain at the
recorded path for the hook bridge to run.

Inspect configuration and service state, preview removal, then explicitly apply
removal when intended:

```bash
node scripts/local-setup/measurably-local-setup.mjs status
node scripts/local-setup/measurably-local-setup.mjs uninstall
node scripts/local-setup/measurably-local-setup.mjs uninstall --apply
```

`status` reports installed files, service lifecycle, a content-free Desktop
credential state, hook configuration, and an authenticated agent-health round
trip when the service is running. Desktop credential presence does not prove an
ad-hoc macOS Tauri artifact can pass Keychain ACL checks; physical acceptance of
the exact desktop artifact remains required. It does not
submit a prompt through either provider hook, so hook status remains a separate
configuration result. Setup always reports a valid Codex hook as
`trust-required` because it cannot observe Codex's per-project trust decision.
The user must accept Codex's normal trust prompt in each project; only an
observed content-free hook event proves execution. Installation never bypasses
that boundary. Claude Code's `configured` state likewise proves configuration
only. Codex events require the documented provider-issued `turn_id`. Claude
Code's documented event does not include a per-prompt ID, so the bridge assigns
a fresh random, non-content-derived ID to that invocation.

Prompt text passes transiently over bounded stdin through the bridge and native
client for local scoring, then is excluded from stored history and hook
responses. Raw provider session IDs are not stored; when present, they are
converted to keyed local pseudonyms. Derived scores, coaching metadata, source
labels, timestamps, an opaque event identity, the pseudonymous session
reference, and an opaque keyed input identity for idempotency may be retained.
Process memory and operating-system internals cannot guarantee immediate
erasure of every transient copy. Codex supplies a replay-stable event identity;
Claude's fallback identity is fresh per hook invocation and therefore does not
deduplicate a provider retry that arrives as a separate invocation.

Uninstall removes only manifest-owned runtime and hook entries. It retains the
encrypted event database, hook-setting backups, and OS credentials by default.
No supported credential-removal or rotation command exists. Manual removal from
the OS credential store can make the retained encrypted database unreadable.
The source setup fails closed on Windows without mutating files or services.

A partial macOS enrollment can leave an exact-artifact Keychain grant after the
installer has rolled back runtime, service, manifest, and hook state. That grant
does not authorize a rebuilt or substituted client. The source preview avoids a
broad cleanup command because it could revoke a pre-existing valid grant;
transaction-scoped cleanup remains packaged-installer work.

On macOS the source installer intentionally refuses any installed runtime
artifact drift and any prospective rebuilt agent, health-client, Codex-client,
or Claude Code-client executable with `source_rebuild_handoff_required`. The
old-agent credential handoff needed for rebuilt ad-hoc executables is not
implemented. Uninstalling and reinstalling is not an upgrade workaround because
OS credentials are retained. Linux source replacement is still source-only and
does not establish packaged upgrade or repair acceptance.

This preview does **not** establish capture from Claude Desktop or CoWork GUI,
arbitrary desktop applications, browser prompt fields, or terminal programs
without a supported official hook. It is not a signed installer, an updater, a
notarized macOS package, or evidence of physical-device acceptance. Follow the
[native acceptance runbook](docs/release/native-acceptance.md) before making any
broader availability claim.

## Ecosystem

Measurably is part of the [AshlrAI open-source ecosystem](https://github.com/ashlrai).
It complements the other projects by focusing on the quality of the prompts that
people and agents send to AI systems:

- [Phantom](https://github.com/ashlrai/phantom) coordinates coding agents and a
  fleet. Measurably's local scoring, prompt actions, and next-prompt suggestions
  can help check and improve the instructions those agents receive before they run.
- [Phantom Secrets](https://github.com/ashlrai/phantom-secrets) manages secrets.
  Measurably follows the same local-first posture: baseline scoring never sends
  prompt text to a model provider, so prompts that contain sensitive material
  stay on the device.
- [Ashlr Plugin](https://github.com/ashlrai/ashlr-plugin), [Locus](https://github.com/ashlrai/locus),
  and [Lexicon](https://github.com/ashlrai/lexicon) extend agent workflows.
  Measurably exposes deterministic scoring and rewriting to local tools through
  its CLI, its local [MCP bridge](docs/everywhere/local-mcp.md), and the
  official Codex and Claude Code `UserPromptSubmit` hooks.

## Quickstart

```bash
git clone https://github.com/ashlrai/measurably.git
cd measurably
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) and try the local scorer.
No provider credentials are needed for the landing page and local scorer.

Score a prompt from the terminal with the source-preview CLI:

```bash
node cli/bin/measurably.js doctor
```

See [Run the web application locally](#run-the-web-application-locally) and
[Verify a change](#verify-a-change) for more.

## Contributing and license

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and the
[Code of Conduct](CODE_OF_CONDUCT.md) before opening an issue or pull request.
Security reports go through the private process in [SECURITY.md](SECURITY.md).

Measurably is released under the [MIT License](LICENSE).

For a launch notice, security report, or design-partner discussion, email
`support@ashlr.ai` with a descriptive subject. Do not include secrets, private
prompt content, or production credentials.

## Commercial and government offerings

The intended open-core boundary keeps local capture, deterministic scoring,
portable event contracts, and developer integrations reviewable. Commercial
offerings may add managed deployment, organization policy, identity and access
controls, fleet administration, audit and retention controls, support, and
evidence packages.

These capabilities may be scoped with future design partners. Measurably does not claim
FedRAMP authorization, FIPS validation, SOC 2 certification, Section 508
conformance, or suitability for controlled government data unless a specific
offering has separately completed that evidence and approval process.
