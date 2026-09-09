# Local stdio MCP bridge

Measurably's direct-download source-preview CLI can be launched by a local MCP
host. The archive contains OS-neutral Node.js source intended for macOS,
Windows, and Linux. macOS is the only host targeted for local acceptance in
this release; Windows and Linux host and device acceptance remain release
gates. This is not a signed desktop installer, an
npm-registry publication, a Claude Desktop extension package, or evidence of
physical-device acceptance on every target.

## Install the direct-download archive

Prerequisites are Node.js 22 or newer, npm, and the downloaded `.tgz` plus its
`.sha256` sidecar from [measurably.dev/download](https://measurably.dev/download).
Verify before the mutating install step.

On macOS:

```bash
shasum -a 256 -c measurably-cli-0.3.0.tgz.sha256
npm install --global ./measurably-cli-0.3.0.tgz
command -v measurably
measurably status
```

On Linux:

```bash
sha256sum -c measurably-cli-0.3.0.tgz.sha256
npm install --global ./measurably-cli-0.3.0.tgz
command -v measurably
measurably status
```

On Windows PowerShell:

```powershell
$expected = (Get-Content .\measurably-cli-0.3.0.tgz.sha256).Split()[0].ToLowerInvariant()
$actual = (Get-FileHash .\measurably-cli-0.3.0.tgz -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actual -ne $expected) { throw "checksum_mismatch" }
npm install --global .\measurably-cli-0.3.0.tgz
(Get-Command measurably).Source
measurably status
```

`npm install --global` writes to npm's configured global prefix and may require
user-level permission. The CLI archive does not include its dependency cache,
so npm must obtain the pinned MCP SDK packages unless they are already cached.
Do not continue after a checksum mismatch, install error, missing executable, or
unexpected version from `measurably status`.

## Build and verify from a trusted checkout

From a trusted checkout:

```bash
npm --prefix cli ci
npm --prefix cli test
npm pack ./cli --dry-run --json
node scripts/package-local-cli.mjs --output-dir /absolute/path/to/output
node cli/bin/measurably.js doctor --json
```

The packaging command creates the same deterministic npm-compatible `.tgz`, a
SHA-256 checksum, and a content-free JSON receipt. The artifact remains an
unsigned source preview.

## Guided host configuration

Preview the exact commands and absolute Node/CLI paths without reading host
configuration or changing anything:

```bash
node cli/bin/measurably.js integrations plan
```

Check whether the named Measurably entry exists. Child output is bounded and
discarded; the report contains only a closed state or error code:

```bash
node cli/bin/measurably.js integrations status
```

Installation and removal are limited to one named host and refuse to run
without explicit mutation consent:

```bash
node cli/bin/measurably.js integrations install --provider codex --apply
node cli/bin/measurably.js integrations install --provider claude-code --apply
node cli/bin/measurably.js integrations uninstall --provider codex --apply
node cli/bin/measurably.js integrations uninstall --provider claude-code --apply
```

Install does not overwrite an existing `measurably` entry. Uninstall removes
only that entry and verifies the result. The host commands run directly with no
shell, fixed arguments, timeouts, and output limits. Guided Windows setup
therefore requires a native Codex or Claude executable rather than an npm
`.cmd` shim. This is implemented source behavior, not Windows device
acceptance.

The stored host entry contains the resolved absolute Node executable and CLI
script paths. An npm-prefix change, Node replacement, or moved CLI can make a
previous entry stale. Recover by removing only the named entry, reinstalling it,
starting a new host session, and invoking one tool:

```bash
measurably integrations uninstall --provider codex --apply
measurably integrations install --provider codex --apply
measurably integrations uninstall --provider claude-code --apply
measurably integrations install --provider claude-code --apply
```

Run `measurably integrations status` after each change. `configured` proves the
named host entry exists; it does not prove server startup or a completed tool
call. Restart Codex Desktop, Codex CLI, Claude Code, or the cmux-hosted session
after changing configuration, then explicitly invoke `score_prompt` with a
non-sensitive test prompt. A content-free successful result is the acceptance
boundary.

The following commands are the manual equivalent.

Use absolute paths when configuring a host. This avoids dependence on the
host's working directory or shell `PATH`.

For Codex CLI:

```bash
codex mcp add measurably -- /absolute/path/to/node /absolute/path/to/measurably/cli/bin/measurably.js mcp
codex mcp list
```

Compatible Codex Desktop versions may read the same user MCP configuration as
Codex CLI. Restart the desktop app after a configuration change and invoke a
Measurably tool in-app; the CLI list alone is not Codex Desktop acceptance.

For Claude Code:

```bash
claude mcp add --transport stdio --scope user measurably -- /absolute/path/to/node /absolute/path/to/measurably/cli/bin/measurably.js mcp
claude mcp list
```

On Windows, run `where.exe node` and `Resolve-Path
.\\cli\\bin\\measurably.js` in PowerShell to obtain the two absolute paths.
Host configuration remains an explicit user action: only the separate
`integrations ... --apply` command performs it; the MCP server never does.
Enterprise policy may disallow local MCP servers.

The guided manager configures Codex and Claude Code only. It does not edit
Claude Desktop configuration, and this repository does not ship a one-click
`.mcpb` desktop extension or an accepted manual Claude Desktop procedure. The
server is not available in Claude web or Cowork; either path would require a
separate integration. In cmux, support is indirect: a newly started Codex CLI or
Claude Code session launches its configured server normally; Measurably does
not inspect cmux panes or terminal processes.

## Tool contract

| Tool | Explicit input | Local result |
| --- | --- | --- |
| `score_prompt` | One UTF-8 prompt, at most 10,000 bytes | AES score and six dimensions; no prompt or timestamp |
| `rewrite_prompt` | One UTF-8 prompt plus `enhance`, `polish`, `formalize`, `shorten`, or `structure` | Deterministic Rules-tier rewrite |
| `suggest_next_prompt` | Two to eight alternating user and assistant turns, at most 65,536 bytes as an envelope | One prompt selected from a closed local registry |

The server rejects extra fields, malformed role order, unsafe control and bidi
characters, and oversized input. Error text contains only a stable error code;
it does not echo input.

## Privacy and capability boundary

The bridge imports no network client, configuration store, filesystem adapter,
history reader, voice runtime, or local-model runtime. It does not capture
anything automatically, persist tool arguments, emit analytics, or mutate host
configuration. Standard output is reserved exclusively for MCP JSON-RPC.

The separate integration manager invokes the installed Codex or Claude CLI to
check or update only the `measurably` MCP entry. The manager does not directly
read prompts, clipboard data, chat history, credentials, cmux panes, or
processes, and it does not return or log host CLI output. The host CLI remains
responsible for its own configuration, startup, and credential behavior.

An MCP host must send prompt or conversation text to invoke a tool. The server
returns rewritten and suggested prompt text to that host. The host and the model
provider may retain or process those arguments and results under their own
policies; this bridge cannot enforce another application's retention behavior.
“Local” means the Measurably server makes no network request and does not persist
or log tool arguments. It does not mean the invoking host or its selected model
provider will keep those arguments on-device.

`measurably doctor` reports only static source availability. It does not read
host configuration, start the server, probe the network, or claim that Codex,
Claude Desktop, Claude Code, cmux, Windows, macOS, or Linux acceptance has run.

## Remove the preview

First remove only the Measurably entry from each configured host, verify its
absence, and then uninstall the global package:

```bash
measurably integrations uninstall --provider codex --apply
measurably integrations uninstall --provider claude-code --apply
measurably integrations status
npm uninstall --global measurably-cli
```

This does not delete Codex, Claude, cmux, model-provider data, or unrelated MCP
entries. npm prefix contents outside the `measurably-cli` package are retained.

## Protocol compatibility

The CLI pins the stable split TypeScript SDK v2 packages at `2.0.0`, which
implement the 2026-07-28 MCP specification. The stdio entry explicitly keeps
the SDK's legacy serving path enabled so current 2025-era hosts remain
compatible while v2 clients can negotiate the modern protocol. The legacy
monolithic `@modelcontextprotocol/sdk` v1 package is not used.
