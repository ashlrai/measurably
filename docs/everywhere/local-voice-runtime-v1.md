# Local voice runtime protocol v1

This is the source contract for Measurably desktop voice input. It is a custom
adapter protocol, not an Ollama, LM Studio, Whisper, browser-speech, or cloud
API. The desktop refuses to request microphone permission until the status
exchange below is authenticated and compatible.

## Transport and configuration

The runtime is disabled by default. It activates only when the desktop process
has all four values documented in `apps/desktop/README.md`. The endpoint must
be plain HTTP at a literal IPv4 address in `127.0.0.0/8` or the literal IPv6
loopback address `::1`, with an explicit port. Hostnames, DNS resolution,
redirects, proxies, TLS, user info, query strings, fragments, percent escapes,
and path traversal are rejected.

The shared token is 32–256 ASCII characters from `[A-Za-z0-9._-]`. It is never
sent over the connection. It is the HMAC-SHA-256 key for the request and
response proofs described below. The token is a same-user local capability,
not server isolation: environment variables can be visible to process
inspection, launch tools, and crash reporters.

## Canonical HMAC fields

Every HMAC field is encoded as an unsigned 64-bit big-endian byte length
followed by the raw field bytes. HMAC outputs and nonces use unpadded base64url.
Strings use their validated ASCII/UTF-8 bytes exactly as shown; header names
are case-sensitive inputs to the proof even though HTTP header lookup is not.

Each request uses a fresh cryptographically random 32-byte nonce and sends:

```text
X-Measurably-Nonce: BASE64URL_NONCE
X-Measurably-Authentication: BASE64URL_REQUEST_HMAC
```

The request HMAC field sequence is:

```text
"measurably-local-voice-request.1"
nonce bytes
HTTP method
request path
each endpoint metadata header name, then value, in the order below
SHA-256(request body)
```

The status request has no endpoint metadata fields. The transcription request
uses this exact order:

1. `Content-Type`, then its value.
2. `X-Measurably-Locale`, then its value.
3. `X-Measurably-Model`, then its value.

The response must include:

```text
X-Measurably-Authentication: BASE64URL_RESPONSE_HMAC
```

The response HMAC field sequence is:

```text
"measurably-local-voice-response.1"
the request nonce bytes
SHA-256(exact response body)
```

Implementations can verify canonicalization against the checked-in Rust known
vectors. Proof comparison must be constant time.

## Status

`GET {prefix}/v1/measurably/voice/status` has an empty body. A compatible
runtime returns HTTP 200, exact `Content-Type: application/json`, one
`Content-Length`, no `Transfer-Encoding`, an authenticated body, and no unknown
JSON fields:

```json
{
  "schema_version": "local-voice.runtime.1",
  "capability": "transcribe",
  "max_audio_bytes": 4194304,
  "max_duration_ms": 60000,
  "supported_mime_types": ["audio/webm;codecs=opus", "audio/mp4"]
}
```

The desktop clamps audio to 4 MiB and duration to 60 seconds. Supported MIME
types are intersected with its closed allowlist before the microphone opens.

## Transcription

`POST {prefix}/v1/measurably/voice/transcriptions` sends the compressed audio
as the request body. The allowed MIME types are `audio/webm`,
`audio/webm;codecs=opus`, `audio/ogg`, `audio/ogg;codecs=opus`, and `audio/mp4`.
Locale is a non-empty, 35-byte maximum ASCII language tag containing only
letters, digits, and hyphens. Model is a non-empty, 128-byte maximum ASCII
identifier containing only letters, digits, `.`, `_`, `-`, and `/`.

A successful runtime returns the same strict HTTP framing and an authenticated,
unknown-field-free body:

```json
{
  "schema_version": "local-voice.transcript.1",
  "text": "Draft a release checklist."
}
```

Transcript text must be non-empty, no more than 10,000 UTF-8 bytes, and free of
unsafe C0/C1 controls and bidirectional override/isolate characters. The
desktop adds it to the unsaved owned editor for review; it never auto-sends or
executes it.

## Failure and privacy behavior

Connect timeout is 750 ms. A status call has one five-second total deadline and
a transcription call has one 20-second total deadline; each deadline covers
connect, write, and read and is not reset when the peer makes progress.
Responses are capped at 64 KiB. Non-200 status, missing or duplicate required
headers, chunking, mismatched lengths, invalid proofs, invalid JSON, unknown
fields, unsupported values, and oversized data fail closed with stable,
content-free errors. No request body, transcript, endpoint, model, token, or
underlying error is logged or returned in an error.

Measurably clears the audio request, HTTP response, source transcript, token
copies it controls, and frontend audio byte arrays on terminal paths. This is
best effort: MediaRecorder blobs, WebView/JavaScript strings, OS audio services,
Tauri IPC serialization, kernel socket buffers, allocators, and runtime-owned
copies cannot be guaranteed synchronously erased. Cancelling while permission
UI is open cannot dismiss OS-owned UI. Cancelling during transcription ignores
the late result but cannot stop the already-bounded backend call.
