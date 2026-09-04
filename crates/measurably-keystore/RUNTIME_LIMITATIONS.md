# OS credential-store boundary

This crate pins `keyring` 4.2.0 behind Measurably's `KeyStore` trait. Its closed
purpose set contains one 32-byte SQLCipher key, a separate 32-byte
`measurement-identity-v1` key for keyed transient-input identity/session
pseudonyms, and a distinct 32-byte v2 key for each of five first-party adapter
identities. The measurement key is never reused for database encryption. The
persistent agent requires the database key and at least one allowlisted adapter
key; it never falls back to the obsolete shared `adapter-auth-v1` account.

Runtime backends are Keychain Services on macOS, Credential Manager on Windows,
and Secret Service over the desktop session bus on Linux. Linux systems without
an available and unlocked Secret Service fail closed. There is no file,
environment-variable, plaintext, or in-memory production fallback.

The portable keyring API reports inaccessible storage as one category, so this
boundary maps it to `Locked`; invalid or oversized credential attributes map to
`Denied`. Platform failures and missing default stores map to `Unavailable`.
Malformed or ambiguous stored values map to `Corrupt`. A later native layer may
refine locked-versus-denied classification using reviewed platform error codes.

`measurably-agent credentials status` is read-only and emits only per-purpose
presence booleans. Credential creation is intentionally split. Exact
`measurably-agent credentials provision --apply` creates only missing
SQLCipher and measurement-identity core values; exact `measurably-agent
credentials enable <browser-host|claude-hook|cli|codex-hook|desktop> --apply`
creates only the selected missing agent-owned adapter-role value. Both
operations never print or return key material, re-read each authoritative
platform value after writing, and emit only created/retained/required counts.
On macOS/Linux they hold the service's singleton per-user lease for the whole
operation, so a running agent and credential mutation cannot overlap. Retrying
after a partial failure preserves existing values and fills only missing
purposes.

The source installer instead invokes exact `measurably-agent credentials
enroll-source-clients --apply` for the fixed CLI, Codex-hook, and Claude-hook
roles. On macOS, the agent owns the primary role item and launches each exact
sibling client. The existing role value is handled transiently in process
memory and over a private inherited descriptor; the client then stores the same
bytes in its own creator-owned account scoped by role and executable SHA-256.
Node receives neither the value nor a client-selected path. On Linux the same
command provisions and verifies the three fixed role credentials in Secret
Service, but there is no artifact-scoped per-executable copy. Its content-free
receipt therefore reports roles ready, not clients newly enrolled.

Rotation and revocation remain intentionally unavailable: no command will
replace or delete a credential until a crash-safe, rollback-safe protocol and
adapter cutover are implemented and accepted.

The `measurably-agent serve` executable constructs `OsKeyStore` and remains
load-only. The desktop, Rust CLI, hook clients, and native host load only their
own adapter credential in source. On macOS, enrolled source CLI/hook clients use
their artifact-scoped client-owned copy; desktop and native-host enrollment are
not part of this source installer. Tests exercise credential logic and the
closed enrollment protocol without mutating the live OS credential store.
Credential possession still proves a role secret, not accepted publisher or
package identity. A same-user process that the OS backend permits to read the
same service/account may impersonate that role; current verification does not
prove creator ACL behavior on physical Keychain, Windows credential ACL/policy,
Linux Secret Service collection ACLs, installer identity continuity, upgrade
behavior, headless Linux behavior, or physical-machine acceptance.
