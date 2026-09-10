# Desktop local-model runtime

This source candidate adds an optional local-model path to the owned desktop
prompt coach. It is deliberately narrower than a general OpenAI client.

## Supported runtime shapes

| UI choice | Base URL example | Fixed request path |
| --- | --- | --- |
| Ollama | `http://127.0.0.1:11434` | `/api/chat` |
| LM Studio / OpenAI-compatible desktop | `http://127.0.0.1:1234` | `/v1/chat/completions` |

The desktop's explicit Save and Recall actions can separately use an embedding
model. Ollama uses `/api/embed`; OpenAI-compatible runtimes use
`/v1/embeddings`. Generation and embedding model IDs are separate session-only
settings. See [`local-prompt-library.md`](local-prompt-library.md).

The runtime and model must already be installed and started by the user.
Measurably does not download models, inspect the machine for runtimes, or add
credentials. `localhost` is intentionally unsupported; use its explicit
numeric loopback address so the security boundary does not depend on DNS.

## Request lifecycle

1. Rules is enabled and the local model is disabled on every app start.
2. The user opens Optional local model, enables it for the current session, and
   supplies a runtime, numeric loopback base URL, and installed model ID.
3. Only clicking a rewrite or Suggest action sends the owned editor content to
   that loopback process.
4. The native client blocks redirects and proxies, applies byte caps and
   timeouts, and returns only stable content-free failure codes.
5. A valid result is shown as editable text. Failures use deterministic Rules;
   cancellation or a stale editor revision applies nothing. A bounded native
   cancellation tombstone closes the race where Cancel arrives just before
   request registration, so network work does not start for that request.

No model output is executed or automatically sent to another application.
Config, prompt input, assistant context, and output are not persisted or added
to analytics by Measurably. A separately managed runtime can have its own logs,
history, memory behavior, or model-specific policy; users must configure those
properties in that runtime.

## Terminal use

The Node CLI offers the same opt-in boundary for rewrite actions:

```bash
measurably rewrite --action enhance --stdin \
  --local-runtime ollama \
  --endpoint http://127.0.0.1:11434 \
  --model qwen2.5:7b < prompt.txt
```

All three local-model flags are required together. The prompt remains on
bounded stdin. The endpoint and model identifier are command options because
they are non-secret routing configuration; endpoints containing credentials,
queries, fragments, DNS names, non-loopback addresses, or HTTPS are rejected.
The CLI uses Node's direct HTTP client, never follows redirects, reads no proxy
environment variables, sends no authorization header, applies a 30-second
total deadline, and caps the response before parsing. A model failure returns a
stable content-free error and does not silently fall back. Omitting the three
model flags keeps the deterministic Rules path with no network module loaded.

This adapter intentionally does not claim the stronger trusted-registry and
closed-envelope guarantees in `local-model-rewrite-contract.md`. The model ID
is user-entered and is not verified against a revision or hash. Serde, reqwest,
the webview, the operating-system network stack, and the local runtime may make
prompt-bearing memory copies that Measurably cannot comprehensively erase.

## Release boundary

Source tests cover IPv4/IPv6 loopback validation, DNS ambiguity, credentials,
redirects, proxy exclusion, response caps, malformed JSON/streaming, timeout,
cancellation, unavailable runtimes, stale results, and Rules fallback. This
does not prove behavior or packaging on physical Windows and Linux devices, nor
does it certify any third-party runtime or model. No runtime or model is bundled.
