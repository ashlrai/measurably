# Local stdio MCP bridge

Measurably's source CLI can be launched by a local MCP host on macOS, Windows,
or Linux. This is a source preview, not a signed desktop installer, a published
npm package, a Claude Desktop extension package, or evidence of physical-device
acceptance.

## Install and verify

From a trusted checkout:

```bash
npm --prefix cli ci
npm --prefix cli test
npm pack ./cli --dry-run --json
node cli/bin/measurably.js doctor --json
```

Use absolute paths when configuring a host. This avoids dependence on the
host's working directory or shell `PATH`.

For Codex CLI and the Codex Desktop configuration it shares:

```bash
codex mcp add measurably -- /absolute/path/to/node /absolute/path/to/measurably/cli/bin/measurably.js mcp
codex mcp list
```

For Claude Code:

```bash
claude mcp add --transport stdio --scope user measurably -- /absolute/path/to/node /absolute/path/to/measurably/cli/bin/measurably.js mcp
claude mcp list
```

On Windows, run `where.exe node` and `Resolve-Path
.\\cli\\bin\\measurably.js` in PowerShell to obtain the two absolute paths.
Host configuration is an explicit user action and is not performed by the MCP
server. Enterprise policy may disallow local MCP servers.

Claude Desktop can launch local developer MCP servers, but this repository does
not yet ship a one-click `.mcpb` desktop extension. This unbundled developer-
config server is not available in Claude web or Cowork; a future MCPB/plugin
would be a separate integration. In cmux, support is indirect: Codex CLI or
Claude Code launches the configured server normally; Measurably does not inspect
cmux panes or terminal processes.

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

An MCP host must send prompt or conversation text to invoke a tool. The server
returns rewritten and suggested prompt text to that host. The host and the model
provider may retain or process those arguments and results under their own
policies; this bridge cannot enforce another application's retention behavior.

`measurably doctor` reports only static source availability. It does not read
host configuration, start the server, probe the network, or claim that Codex,
Claude Desktop, Claude Code, cmux, Windows, macOS, or Linux acceptance has run.

## Protocol compatibility

The CLI pins the stable split TypeScript SDK v2 packages at `2.0.0`, which
implement the 2026-07-28 MCP specification. The stdio entry explicitly keeps
the SDK's legacy serving path enabled so current 2025-era hosts remain
compatible while v2 clients can negotiate the modern protocol. The legacy
monolithic `@modelcontextprotocol/sdk` v1 package is not used.
