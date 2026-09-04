# Local prompt rewrite contract

Status: provider-neutral source and test boundary. The separate opt-in desktop
loopback adapter described below does not yet instantiate this contract's
trusted registry, pinned provenance, or closed response envelope.

## Product actions

The contract exposes exactly five versioned actions: `enhance`, `polish`,
`formalize`, `shorten`, and `structure`. Every invocation uses only the current
prompt. Conversation history, files, screenshots, clipboard contents, and
derived event history are outside this contract.

## Privacy boundary

- Prompt input, raw model response bytes, and rewritten output are transient.
- Application-owned request, bounded response-sink, decoded-field, invocation-ID,
  selection-token, and result buffers are zeroized on drop. Prompt-bearing
  public types do not implement `Debug`, `Clone`, or serialization.
- Error values contain only stable categories and byte counts, never input,
  output, or provider diagnostic text.
- This contract does not emit analytics, logs, database records, crash
  annotations, sync payloads, or network requests.
- A future backend must not retain prompt text and must poll the supplied
  cancellation token and monotonic deadline while generating.

The closed response decoder writes JSON escapes directly into preallocated
zeroizing strings instead of using a general JSON decoder's scratch buffer.
This source boundary still cannot prove that the compiler, operating-system
allocator, or a future third-party runtime erases every internal copy. Those
properties require separate runtime-specific threat analysis and acceptance.

## Runtime requirements

A host-owned allowlisted registry—not the backend—declares expected identity,
model/hash provenance, enablement, trust, health, input support, and locality.
A backend is eligible only when that registry entry is enabled, trusted, healthy, supports
structured `PromptRewrite` output and `CurrentPromptOnly` input, fits the input
byte limit, and declares a local network boundary. Embedded and OS-native
backends must be offline; an external local backend may use loopback only.
Rules-only scoring is not presented as model-backed rewriting.

Selection is explicit. `PinnedOnly` fails closed if that exact backend is not
eligible; it never silently falls back. `AutoLocal` ranks only eligible local
registry entries using the existing stable local-priority ordering. Selection
returns an opaque capability with no public constructor. Each registry entry
owns the concrete backend handle, selection binds that exact entry, and
execution invokes only the selected handle. There is no separate backend
argument or backend-authored identifier that a same-ID impostor can substitute.

Inputs and validated rewritten text are capped at 10,000 UTF-8 bytes. The raw
JSON envelope is capped at 11,024 bytes. Deadlines must be greater than zero and
no more than 120 seconds. Cancellation and deadline expiry fail closed before
and after backend execution; backend implementations are responsible for
cooperative interruption during execution. The host creates the only response
sink and the backend trait must write through it. In-process providers use
bounded fragment writes; transport-backed providers use its fixed-buffer
reader, which consumes at most one overflow byte. There is no public
owned-response constructor or trait return value through which an arbitrary
response allocation can bypass the cap.

Successful output must match this closed JSON shape (unknown fields fail):

```json
{
  "schema_version": "prompt-rewrite.1",
  "invocation_id": "host-created opaque ID",
  "action": "enhance",
  "rewritten_prompt": "transient rewritten text"
}
```

The host creates a fresh opaque invocation ID; the response must echo that ID
and the requested action. Stale, replayed, or cross-action output fails closed.
Every success carries bounded, validated, non-content provenance copied from
the host registry: exact backend and tier, network boundary, runtime, model ID
and revision, lowercase SHA-256, prompt-template version, and output-schema
version. The backend cannot submit or override provenance.

NUL, ESC, disallowed C0/C1 controls, and Unicode bidi controls are rejected on
input and output; tabs and line breaks remain available for structured prompts.
Validated output is editor/display content only. Callers must never
automatically execute it as a shell command, code, or privileged action.

## Desktop loopback adapter

The desktop source candidate is a distinct, user-managed transport. It supports
the five rewrite actions and next-prompt suggestions, but it accepts
provider-native Ollama/OpenAI-compatible JSON rather than the closed
`prompt-rewrite.1` envelope. Its user-entered model ID is not a verified model
hash or registry identity. Therefore, loopback enforcement proves where the
HTTP connection terminates; it does not establish the runtime binary, model,
revision, or prompt-template provenance required by this contract.

The desktop adapter accepts only `http://127.0.0.0/8:<port>` or
`http://[::1]:<port>` base URLs. Hostnames (including `localhost`) are rejected
to avoid DNS ambiguity. URL credentials, queries, fragments, custom paths,
HTTPS, redirects, environment proxies, and authorization headers are rejected
or disabled. Ollama is called at `/api/chat`; OpenAI-compatible runtimes are
called at `/v1/chat/completions`. Responses must be non-streaming JSON and are
read through a 65,536-byte cap. Raw prompts, responses, runtime settings, and
errors are excluded from Measurably persistence and analytics.

The UI defaults to Rules and stores opt-in configuration only in volatile React
state. Each action visibly reports Rules, Local model, or Rules fallback.
Editing or unmounting cancels active work, stale results are discarded, and a
hard 30-second timeout remains. A failed local runtime falls back only to the
deterministic Rules implementation—never to a remote provider.

The adapter zeroizes the application-owned request on drop and bounds the raw
response with a zeroizing buffer. Serde, reqwest, the webview, operating-system
network stack, and third-party runtime may create additional copies that the
app cannot comprehensively locate or erase. This is a weaker memory guarantee
than the closed decoder and owned response sink specified by this contract.

## What remains before release

- Adapt a release-grade provider through the trusted registry, pinned
  provenance, and closed response sink above before claiming that the desktop
  adapter satisfies this contract. Alternatively, release the user-managed
  adapter only with its weaker trust and memory guarantees clearly disclosed.
- Prove behavior, cancellation, memory handling, packaging, firewall behavior,
  and physical-device acceptance on supported macOS, Windows, and Linux targets.
- Define explicit user consent and model lifecycle UX before any model download.

The shared synthetic fixture at
`fixtures/everywhere/local-rewrite-contract-v1.json` pins the five actions and
synthetic examples without containing user data. Rust tests separately pin the
closed response shape, binding, escaped-string decoder, and failure behavior.
