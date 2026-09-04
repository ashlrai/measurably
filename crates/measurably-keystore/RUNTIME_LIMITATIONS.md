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
creates only the selected missing adapter-role value. Both operations never
print or return key material, re-read each authoritative platform value after
writing, and emit only created/retained/required counts. On macOS/Linux they
hold the service's singleton per-user lease for the whole operation, so a
running agent and credential mutation cannot overlap. Retrying after a partial
failure preserves existing values and fills only missing purposes.

Rotation and revocation remain intentionally unavailable: no command will
replace or delete a credential until a crash-safe, rollback-safe protocol and
adapter cutover are implemented and accepted.

The `measurably-agent serve` executable constructs `OsKeyStore` and remains
load-only. The desktop, Rust CLI, and native host load only their own adapter
credential in source. Verification invokes only `MemoryKeyStore`; tests
exercise status, missing-only core provisioning, explicit per-role enablement,
concurrent convergence, retry behavior, and closed error classes without
starting a valid installed service or touching the live OS credential store.
Credential possession proves a role secret, not executable code identity. A
same-user process that the OS backend permits to read the same service/account
may impersonate that role; current verification does not prove restrictive
Keychain access groups, Windows credential ACL/policy, Linux Secret Service
collection ACLs, installer identity continuity, upgrade behavior, headless
Linux behavior, or physical-machine acceptance.
