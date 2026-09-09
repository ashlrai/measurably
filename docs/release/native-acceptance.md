# Native release acceptance

This runbook defines the evidence required before Measurably may claim native
support. The current GitHub workflow produces **non-release validation** raw
binaries only. It does not create an installer, trusted signature, notarization,
service registration, browser registration, or user-facing release.

## Evidence classes

Keep these states separate in every review and announcement:

1. `source_passed` — source checks passed on one checkout.
2. `hosted_validation_passed` — the exact commit passed all six hosted matrix
   cells and independently verified downloaded archives.
3. `package_candidate_passed` — a future release-authorized workflow produced
   and inspected an installable package.
4. `device_accepted` — that exact package passed this checklist on clean,
   physical devices.
5. `release_approved` — a human approved an immutable digest for publication.
6. `published` — the approved digest is available through its intended channel.

No state implies the next one. Validation archives must continue to report
`releaseAuthorized: false` and `installable: false`.

## Local source-install preview

The macOS/Linux helper at
`scripts/local-setup/measurably-local-setup.mjs` is a source-development tool,
not a seventh evidence class and not a package candidate. Running it can support
only a `source_passed` claim for the exact checkout and host on which it was
tested. It copies already-built binaries into a private per-user directory,
provisions credentials through the OS credential store, composes official
Codex and Claude Code hooks, and registers a LaunchAgent or `systemd --user`
service. Windows returns `unsupported_platform` before changing files or
services. This statement applies to the macOS/Linux source helper, not the
Windows agent binary: Windows agent source now composes authenticated named-pipe
serving but has no helper, installer-created data directory and ACL, per-user
startup registration, or accepted lifecycle.

The Windows source agent requires the fixed database path
`%LOCALAPPDATA%\Measurably\data\events.db` and explicit missing-only service
credentials through `credentials prepare-service --apply`. Those commands are
not an installation procedure. Do not attempt a Windows native-support claim
until an authorized installer creates and verifies the current-user directory
ACL, registers startup, provisions the intended credentials, and the exact
package completes the Windows gates below.

The source helper provisions core credentials, then the dedicated Desktop role,
then the fixed source-client roles, all through bounded native commands before
service activation. Rollback and uninstall deliberately retain those
missing-only OS-store credentials and report that retention. Source `status`
exposes only the Desktop role's content-free readiness state. On macOS, presence is not
proof that an ad-hoc Tauri executable can satisfy Keychain ACLs; acceptance must
exercise the exact desktop artifact on the physical target.

On macOS, first review and then explicitly apply the two-stage source build from
the exact revision. The clients are built and identified before the agent is
built with their embedded SHA-256 and CDHash values:

```bash
node scripts/local-setup/measurably-prepare-source-build.mjs \
  --repository-root "$PWD" \
  --output "$PWD/target/release/measurably-prepared-source.json"

node scripts/local-setup/measurably-prepare-source-build.mjs --apply \
  --repository-root "$PWD" \
  --output "$PWD/target/release/measurably-prepared-source.json"
```

Then review the macOS install plan:

```bash
node scripts/local-setup/measurably-local-setup.mjs \
  --prepared-set "$PWD/target/release/measurably-prepared-source.json" \
  --hook-bridge "$PWD/cli/lib/hook-bridge.js" \
  --hook-manager "$PWD/cli/lib/hook-config.js"
```

Applying the plan is a real per-user mutation and requires explicit intent:

```bash
node scripts/local-setup/measurably-local-setup.mjs install --apply \
  --prepared-set "$PWD/target/release/measurably-prepared-source.json" \
  --hook-bridge "$PWD/cli/lib/hook-bridge.js" \
  --hook-manager "$PWD/cli/lib/hook-config.js"

node scripts/local-setup/measurably-local-setup.mjs status
node scripts/local-setup/measurably-local-setup.mjs uninstall
node scripts/local-setup/measurably-local-setup.mjs uninstall --apply
```

Linux uses explicit paths to its already-built binaries; follow the exact Linux
command in `scripts/local-setup/README.md`. A standard macOS Cargo build is not
a substitute for the prepared set and fails closed during source-client
enrollment.

For a source-install test, additionally record whether unrelated hook handlers
were preserved, whether a byte-exact settings backup was created when needed,
the service lifecycle state, authenticated agent-health result, and the
content-free hook result. Setup always reports a valid Codex hook as
`trust-required` because it cannot observe Codex's per-project trust decision.
Approve the normal trust prompt in each Codex project; only an observed
content-free hook event proves execution. Neither that status nor Claude Code's
`configured` state is an end-to-end hook result. cmux coexistence means only
that existing handlers in the same Codex and Claude Code configuration are
preserved. It does not prove direct cmux integration or terminal capture.

The hook path may handle prompt text transiently over bounded stdin, but stored
history and hook responses must contain only derived measurement data and must
exclude prompt text and raw provider session IDs. A keyed local pseudonym of a
session ID and an opaque keyed input identity for idempotency may be retained;
those derived identifiers must not be described as raw prompt or session
storage. Uninstall must remove only manifest-owned files and hook entries; the
event database, settings backups, and OS credentials are retained by default
and must be recorded as retained. No supported credential-removal or rotation
command exists. Manual OS-store deletion can make retained encrypted history
unreadable and is not an upgrade procedure.

Record the known source-preview residual separately: if a later fixed client
fails after an earlier macOS client commits, an exact-artifact Keychain grant
can remain after runtime, service, manifest, and hook rollback. It cannot
authorize a rebuilt or substituted client. Broad revocation is intentionally
absent because it could delete a pre-existing valid grant.

The macOS source installer intentionally refuses any installed runtime-artifact
drift and any prospective rebuilt agent, health-client, Codex-client, or Claude
Code-client executable with `source_rebuild_handoff_required`. The required
old-agent Keychain handoff is not implemented. Because uninstall retains
creator-owned credentials, uninstalling and reinstalling rebuilt ad-hoc
executables is not an upgrade workaround. Record this refusal as a source-tool
boundary, not as upgrade or repair acceptance.

A successful source install does not prove a signed/notarized installer,
upgrade or repair behavior, uninstallation through an OS package manager,
browser integration, Claude Desktop or CoWork GUI capture, arbitrary desktop
application coverage, accessibility, or physical-device acceptance. Those
claims still require the package and per-device gates below.

## Verify a hosted validation archive

Download the archive, `.sha256` sidecar, and validation receipt from the same
Actions artifact. Verify the archive checksum, extract it, then run the verifier
from the same source revision:

```bash
# macOS
shasum -a 256 -c measurably-non-release-validation-<target>.tar.gz.sha256
tar -xzf measurably-non-release-validation-<target>.tar.gz
node scripts/verify-native-validation.mjs \
  --artifact-dir <target> \
  --target <target> \
  --source-sha <source-sha>
```

```bash
# Linux
sha256sum -c measurably-non-release-validation-<target>.tar.gz.sha256
tar -xzf measurably-non-release-validation-<target>.tar.gz
node scripts/verify-native-validation.mjs \
  --artifact-dir <target> \
  --target <target> \
  --source-sha <source-sha>
```

```powershell
# Windows PowerShell
$archive = 'measurably-non-release-validation-<target>.zip'
$expected = (Get-Content "$archive.sha256").Split(' ')[0]
$actual = (Get-FileHash -Algorithm SHA256 $archive).Hash.ToLowerInvariant()
if ($actual -ne $expected) { throw 'archive checksum mismatch' }
Expand-Archive $archive -DestinationPath validation
node scripts/verify-native-validation.mjs `
  --artifact-dir validation `
  --target <target> `
  --source-sha <source-sha>
```

The verifier checks the closed file set, every SHA-256 digest, CycloneDX
documents, executable format and architecture, exact toolchain receipt,
signature inspection, and non-release provenance flags. Successful verification
does not make a validation archive safe to distribute.

## Candidate matrix

Run acceptance on clean, supported OS installations. Record the exact OS build,
CPU, package digest, source commit, browser versions, locale, display scale, and
device-management state. Virtual-machine results may supplement but do not
replace at least one physical device per supported CPU family.

| Platform | Architectures | Minimum package evidence before device testing |
|---|---|---|
| macOS | arm64, x64 | Developer ID signature, hardened runtime, successful notarization log, stapled ticket, Gatekeeper assessment |
| Windows | arm64, x64 | Approved publisher signature, timestamp, trust-chain verification, clean install and uninstall |
| Linux | arm64, x64 | Distribution-specific package, dependency inventory, package signature where its format or channel supports it |

Apple requires Developer ID signing and hardened runtime for the standard
outside-the-App-Store notarization flow, and recommends testing the distributed
container on a different Mac from the build machine. Windows requires a valid,
device-trusted certificate for installable MSIX packages. Tauri supports several
Linux formats; a raw runner-linked ELF is not a portable Linux release.

## Per-device acceptance

Record each item as `pass`, `fail`, or `not_run`. `not_run` never counts as a
pass.

### Install, update, repair, and removal

- Install the exact candidate package as a standard user.
- Confirm the operating-system trust UI shows the approved publisher identity.
- Launch from the normal OS surface rather than the build directory.
- Reboot and confirm the per-user agent lifecycle starts exactly once.
- On Windows, start a simultaneous second RDP or Fast User Switching session
  for the same user and confirm the candidate fails closed. Do not approve the
  native release until a deliberate single-session policy or multi-session
  ownership/database design is documented and accepted.
- Exercise same-version repair, supported upgrade, interrupted-upgrade recovery,
  and downgrade rejection.
- Uninstall and confirm removal of binaries, startup registration, native-host
  registration, and non-user-data caches.
- Confirm user-data retention or deletion exactly matches UI and policy.

### OS credential store

- Provision a new adapter credential through an explicit authorized flow.
- Confirm no credential appears in logs, command lines, environment variables,
  crash reports, receipts, or analytics.
- Confirm storage in the current user's macOS Keychain, Windows Credential
  Manager, or an available Linux Secret Service collection.
- Lock the store and verify fail-closed behavior without plaintext fallback.
- Rotate and revoke the credential; confirm old adapters cannot authenticate.
- On Linux without Secret Service or a D-Bus session, confirm setup reports an
  unsupported state and writes no fallback secret.

### Browser native host

- Install the native-host manifest only through the candidate installer.
- Confirm `allowed_origins` contains the exact production extension ID and no
  wildcard.
- Confirm the path is absolute on macOS/Linux and the expected Windows per-user
  or system registry key points to the manifest.
- Connect from the approved extension and exercise a bounded health request.
- Attempt an unapproved extension ID and verify denial.
- Send malformed, oversized, truncated, replayed, and unauthenticated frames;
  verify fail-closed behavior and content-free logs.
- On Windows, confirm binary standard-I/O mode prevents newline translation from
  corrupting the length-prefixed protocol.
- Remove extension and product independently; ensure stale registration cannot
  launch an orphaned or attacker-replaced executable.

Chrome requires exact `allowed_origins`; Unix host paths are absolute, while
Windows registration points to the manifest through the registry. Chrome also
limits host messages to 1 MiB and documents binary standard-I/O on Windows.

### Product behavior and privacy

- Score and apply every prompt-coach action without network access.
- Exercise contextual next-prompt suggestions and explicit copy/undo.
- Confirm no automatic send or keystroke injection occurs.
- Confirm prompts, completions, clipboard contents, screenshots, tokens, and
  files do not appear in analytics, logs, receipts, crashes, or derived history.
- Reopen the encrypted database after reboot and reject the wrong key.
- Confirm adapters cannot exceed roles or impersonate one another.
- Deny, grant, and revoke microphone permission; confirm denied input fails
  closed and no unexpected audio is retained.

### Accessibility and resilience

- Complete the primary flow using keyboard only and the platform screen reader.
- Test 200% scale, high contrast, reduced motion, and a non-English locale.
- Kill UI, host, and agent separately; confirm bounded recovery without duplicate
  agents or database corruption.
- Exhaust disk space and revoke file permissions; confirm content-free errors and
  no partial plaintext material.

## Required acceptance record

Never store prompt or credential content in a receipt. At minimum record:

```json
{
  "schemaVersion": 1,
  "packageSha256": "<64 lowercase hex>",
  "sourceSha": "<40 lowercase hex>",
  "platform": "macos|windows|linux",
  "architecture": "arm64|x64",
  "osBuild": "<exact build>",
  "physicalDevice": true,
  "installer": "pass|fail|not_run",
  "publisherTrust": "pass|fail|not_run",
  "credentialStore": "pass|fail|not_run",
  "nativeMessaging": "pass|fail|not_run",
  "privacy": "pass|fail|not_run",
  "accessibility": "pass|fail|not_run",
  "acceptedBy": "<reviewer identifier>",
  "acceptedAt": "<RFC 3339 timestamp>"
}
```

Release approval requires all required gates to pass, two-person review of the
immutable digest, a tested rollback package, and separate explicit authorization
for signing, notarization, publication, or updater activation.

## Primary references

- [Apple notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)
- [Apple distribution-package testing](https://developer.apple.com/documentation/xcode/packaging-mac-software-for-distribution)
- [Microsoft MSIX signing](https://learn.microsoft.com/windows/msix/package/signing-package-overview)
- [Microsoft Credential Manager](https://learn.microsoft.com/windows/win32/api/wincred/nf-wincred-credwritew)
- [Chrome native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)
- [freedesktop.org Secret Service](https://specifications.freedesktop.org/secret-service/latest/)
- [Tauri distribution formats and signing](https://v2.tauri.app/distribute/)
