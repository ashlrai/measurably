# Local prompt library and semantic recall

This source candidate adds a user-controlled prompt library to the Measurably
desktop app. It is a different data class and database from Measurably's
content-free measurement history.

## Product contract

- Nothing is saved, embedded, or searched on typing, focus, scoring, rewriting,
  voice transcription, hook capture, or overlay **Improve**.
- **Save** requires a user-entered title and a confirmation that names the
  encrypted on-device persistence boundary.
- **Recall** runs only after an explicit click. It uses the entered query or the
  current owned-editor draft transiently.
- A recalled item changes the owned editor only after **Replace draft** or **Add
  as context**. It is never submitted, copied, or sent automatically.
- The macOS composer overlay can explicitly hand its reviewed draft to the main
  Library surface. That handoff does not save or search it.
- Browser, terminal, Codex, and Claude hooks never auto-index submitted prompts.

## Storage boundary

The vault is implemented by the separate `measurably-vault` crate and stored in
a separate `prompt-vault.db` SQLCipher database. It does not extend
`measurably-store`, `events.db`, `desktop.snapshot.1`, or `agent-ipc.2`.

The database is created only on the first confirmed save. Its dedicated
`prompt-vault-sqlcipher-v1` key is created in the operating-system credential
store for that explicit action. SQLCipher extension loading is disabled;
defensive mode, foreign keys, full synchronization, in-memory temporary data,
secure deletion, WAL journaling, cipher memory security, and SQLite's no-follow
open flag are required.

Saved titles, prompt bodies, source tags, embeddings, and prompt relationships
are sensitive content. None enter measurement analytics, hosted dashboards,
Supabase sync, logs, or telemetry in this source slice.

## Local embeddings

Semantic indexing is optional. Saved prompts remain usable through local
keyword recall if no embedding runtime is enabled or indexing fails.

The desktop accepts two local embedding protocols:

| Runtime | Numeric loopback base | Fixed path |
| --- | --- | --- |
| Ollama | `http://127.0.0.1:11434` | `/api/embed` |
| OpenAI-compatible, including LM Studio | `http://127.0.0.1:1234` | `/v1/embeddings` |

The adapter accepts literal loopback HTTP addresses with explicit ports only.
It sends no credentials, uses no system proxy, follows no redirect, and has
bounded input, response, dimension, timeout, and cancellation behavior. It
requires exactly one finite, non-zero vector and normalizes that vector before
storage.

Loopback identifies only the immediate process. A local runtime can keep logs,
relay traffic, or load a cloud-backed model. Measurably does not verify a model
ID as provenance, start a runtime, download weights, or fall back to a remote
provider. Users must choose and configure a runtime they trust.

## Retrieval behavior

Vectors are compared in reviewed Rust code; no SQLite vector extension is
loaded. Semantic search matches only embeddings with the same runtime, model,
vector contract version, and dimension. It scans at most 5,000 local items and
returns at most eight results with deterministic tie-breaking. Stored vectors
are never returned to the webview.

Recall is hybrid when an embedding is available: bounded exact/term matches are
kept first, then same-model semantic matches fill the remaining result slots.
That keeps unindexed saves useful without silently calling another model.
Keyword matching is bounded and in-memory. Search queries are transient and
are not saved as history.

Retrieved text is untrusted content, even when the user originally wrote it.
This slice renders it as escaped, read-only text and gives it no tool, network,
file, model-selection, clipboard, replacement, or submission authority.
Grounded generation is intentionally deferred until a separate bounded context
contract and injection corpus are accepted.

## Deletion and portability boundary

Per-item deletion removes the prompt row and cascades to its embeddings inside
SQLCipher. Secure deletion cannot guarantee immediate physical erasure from
flash media, operating-system paging, crash dumps, backups, or copies retained
by a separate local model runtime.

The danger-zone erase flow requires the exact confirmation phrase, revokes the
dedicated OS credential first, then removes the active database and SQLite
sidecars under the same cross-process lease. If file removal is interrupted,
the remaining active pages are no longer decryptable by Measurably. Physical
blocks, system backups, or a separate runtime's copies remain OS-dependent.

Plaintext export/import, encrypted cross-device transfer, and account sync are
not included in this slice. They require owner-only export paths, explicit
plaintext risk disclosure, and a versioned client-side encryption contract.
Cloud account deletion and local-vault deletion remain separate actions.

## Platform status

The owned desktop editor and its library source are designed to compile for
macOS, Windows, and Linux. Native Windows and Linux builders have not yet
accepted this slice; a macOS-hosted cross-check is blocked in vendored OpenSSL
before the target source is reached. This does not establish packaged behavior.
macOS Keychain, Windows Credential Manager and ACLs, Linux Secret Service,
filesystem paths, installers, screen readers, high contrast, and physical
package behavior remain acceptance gates.

Native focused-composer access remains macOS-only source. Windows and Linux use
the owned-editor shortcut and explicit paste/copy flow; they do not inspect
another application's text field.

## Verification

```bash
cargo clippy -p measurably-vault -p measurably-keystore -p measurably-desktop \
  --all-targets --locked -- -D warnings
cargo test -p measurably-vault -p measurably-keystore -p measurably-desktop --locked
npm --prefix apps/desktop run build
npm run typecheck
npm test
```

Automated coverage includes SQLCipher canary absence from the database and
sidecars, wrong keys, newer schemas, vector validation, exact embedding-space
matching, deterministic cosine ranking, body-change invalidation, delete
cascade, keyword ranking, loopback endpoint restrictions, redirects, response
caps, timeouts, cancellation, and content-free error codes. Physical acceptance
still requires the matrix in `docs/release/native-acceptance.md`.
