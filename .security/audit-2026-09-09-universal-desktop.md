# Universal Desktop Security Audit

**Date:** 2026-09-09 | **Auditor:** Codex | **Repository:** `ashlrai/measurably`

## Executive summary

This change-scope audit covers the universal-desktop release delta: CLI-managed
Codex and Claude Code MCP configuration, browser next-prompt suggestions, the
Tauri companion shortcut and tray, deterministic CLI packaging, onboarding
truth fixes, and the new Windows persistent-agent composition. No critical or
high- or medium-severity vulnerability was confirmed. The Windows follow-up now
verifies current-user ownership and a non-null, fail-closed DACL for every
product-owned directory, database, and existing SQLite sidecar. Native installer
and physical-device acceptance remain release prerequisites, not open code
vulnerabilities.

**Risk rating:** Low for the reviewed source-preview surfaces. Native package
production readiness remains unverified.

**Findings:** 0 critical, 0 high, 0 medium, 4 informational.

## Findings

### Critical

None confirmed.

### High

None confirmed.

### Medium

None confirmed. The initial DACL finding was resolved during review: the current
implementation requires current-user ownership; rejects null DACLs, reparse
points, nonstandard ACEs, and every non-owner allow ACE with mutating rights;
caps ACL traversal at 4,096 ACEs; validates database sidecars; and revalidates
the path after SQLCipher opens it.

### Informational

#### I-01: Windows path validation does not anchor handles for the SQLite lifetime

The Windows validator performs strict checks before creation/open and repeats
them after SQLCipher opens, but SQLite still opens by pathname and the process
does not retain handle-relative anchors for every directory and sidecar. A
malicious process running as the same Windows user could race or replace these
paths after validation. This is low impact in the documented local threat model:
the same principal can already read the relevant Credential Manager accounts
and impersonate an adapter. Keep the limitation explicit and include hostile
same-user replacement in physical Windows acceptance; do not describe the
boundary as protection from a compromised same-user session.

#### I-02: Rust advisory baseline remains in the pre-existing Tauri dependency graph

`cargo audit --json` found zero vulnerabilities, six unmaintained advisories,
and `RUSTSEC-2024-0429` for `glib` 0.18.5. All seven warned packages were already
present in `origin/main`; the `glib` issue is reachable only through the Linux
Tauri/GTK graph. It requires the coordinated native dependency upgrade and
physical Linux acceptance already tracked by the release process.

#### I-03: Windows runtime verification is incomplete on this macOS host

`measurably-platform` and `measurably-keystore` check successfully for
`x86_64-pc-windows-msvc`. The full `measurably-agent` cross-check is blocked
before project compilation because vendored OpenSSL requires a Windows-path
Perl/toolchain environment that is unavailable on macOS. This is an
environmental verification gap, not evidence of a code vulnerability. Native
Windows build, tests, installer lifecycle, and physical acceptance remain
mandatory.

#### I-04: Windows source is single-interactive-session per user

The service and provisioning leases use session-local kernel objects, while the
endpoint capability, named-pipe name, and encrypted database are user-scoped.
A simultaneous second RDP or Fast User Switching session for the same user
cannot safely share the first session's pipe and cannot start an independent
agent. The path fails closed, but multi-session lifecycle and database ownership
must be explicitly designed and accepted before enterprise Windows release.

## Verified controls

| Area | Result | Evidence |
| --- | --- | --- |
| Changed-source SAST | Pass with triage | Semgrep completed with zero parser errors. Its sole hit was the pre-existing, intentionally public Supabase anon JWT in `extension/background.js`; it is not a service-role secret. |
| Changed-source secrets | Pass | Redacted, repo-configured Gitleaks scan of 53 modified/untracked files returned zero findings. The full `--no-git` scan's 132 matches were generated `target/` metadata plus the documented `.env.local.example` placeholder, not release-delta secrets. |
| JavaScript dependencies | Pass | Root, CLI, and Desktop `npm audit --json` each reported zero vulnerabilities across all dependency classes. |
| Rust dependencies | Pass with baseline caveat | `cargo audit` reported zero vulnerabilities; the seven warnings are pre-existing and described in I-02. |
| Rust compilation | Pass on host | `cargo check --workspace --all-targets --locked` and `cargo fmt --all -- --check` passed. Windows platform/keystore cross-check and an isolated MSVC-target check of the exact ACL source passed; full Windows agent check is blocked as described in I-03. |
| CLI host execution | Pass | Exact fixed argv through absolute executables, `shell: false`, bounded time/output, no returned child output, explicit `--apply`, one-provider mutations, and post-mutation verification. |
| Browser next prompt | Pass | Context is read only after explicit user action, bounded, processed by a closed deterministic registry, rendered with `textContent`, and never messaged, stored, logged, fetched, or auto-submitted. |
| Desktop companion | Pass | Shortcut/tray handlers only show, focus, hide, or quit the owned window and emit a data-free event; they do not inspect the active app, clipboard, accessibility tree, or keystrokes. |
| Windows local IPC | Pass at source level | Same-logon DACL, remote-client rejection, client process/session verification, one-instance service lease, separate endpoint/lease capabilities, bounded authenticated protocol, and content-free errors are preserved. |
| Windows database path | Pass with documented same-user limit | Fixed LocalAppData path; current-owner and non-null DACL required; non-owner mutation ACEs, unknown ACE types, reparse points, and unsafe sidecars fail closed; pre/post-open validation is enforced. I-01 remains. |
| Focused regression tests | Pass | CLI suite: 71/71; browser next-prompt: 26/26; local setup: 49/49; deterministic CLI package: 1/1. |

## Manual OWASP coverage

| Category | Scope result |
| --- | --- |
| A01 Broken Access Control | MCP mutations require explicit scope/apply; Windows IPC checks logon/session; database ownership and DACLs reject non-owner mutation. I-01 records the proportional same-user limit. |
| A02 Cryptographic Failures | New service capabilities are distinct 32-byte OS-keystore values and are not returned; SQLCipher and adapter-authentication boundaries are unchanged. |
| A03 Injection | CLI subprocess execution is shell-free with closed commands; browser output uses DOM `textContent`; no SQL construction was added. |
| A04 Insecure Design | Automatic capture/send remains disabled; source-preview and installer boundaries are explicit. |
| A05 Security Misconfiguration | Tauri retains a restrictive CSP; Windows storage fails closed on unsafe ownership, DACLs, or reparse points. Installer creation and physical acceptance are still unverified. |
| A06 Vulnerable Components | npm audits clean; pre-existing Rust warnings recorded in I-02. |
| A07 Authentication Failures | MCP status/mutation state fails closed; local IPC retains role-key mutual authentication. Physical credential-store policy remains an acceptance gate. |
| A08 Software/Data Integrity | CLI archive is deterministic and checksummed. It is unsigned and correctly labelled source preview. |
| A09 Logging Failures | New errors/status are bounded and content-free; prompt/chat/credential text is not logged. |
| A10 SSRF | No new cloud request path; browser suggestion has no network API, and local-model networking is unchanged and loopback-only. |

## Release decision

- **Pass:** CLI v0.3 source preview, browser v0.8 next-prompt feature, Tauri
  companion source candidate, and web truth updates may proceed after the normal
  full test/build review.
- **Blocked:** Any claim that the Windows desktop installer or persistent-agent
  lifecycle is production-ready; this is an acceptance and distribution gap,
  not an open medium-severity finding in the reviewed source.
- **Required before native production:** Complete native Windows and Linux
  builds, create the private Windows directory in the installer, exercise the
  DACL and same-user race cases, sign/notarize as applicable, verify
  rollback/upgrade/uninstall, and record physical-device privacy and
  credential-store acceptance.
