# Repository Security Audit Report

**Date:** 2026-09-04 | **Auditor:** Codex | **Repository:** `ashlrai/measurably`

## Executive summary

This audit covers the repository-wide release candidate that adds the local
stdio MCP bridge, source-setup Desktop credential provisioning, dependency
monitoring, and the leaderboard streak compatibility repair. No critical or
high-severity vulnerability was identified in the changed files. The release
candidate keeps prompt content out of persistence and logs, validates bounded
MCP inputs, reserves stdout for JSON-RPC, and uses metadata-only streak recovery
during the deploy-before-migration window.

The repository is not scanner-clean. Semgrep reports a known baseline of 31
context-dependent results outside the new MCP and streak code, and GitHub
Dependabot reports one medium Rust advisory inherited through Tauri/GTK. Those
items are recorded below instead of being silently waived.

**Release-candidate risk:** Moderate, with no confirmed critical or high issue.

## Findings

### Critical

None confirmed.

### High

None confirmed.

### Medium

#### M-01: Native GTK dependency inherits an open `glib` advisory

- **Evidence:** GitHub Dependabot alert 151, `GHSA-wrw7-89jp-8q8g`, in
  `Cargo.lock`.
- **Boundary:** The locked `glib` 0.18 line is inherited through the current
  Tauri/GTK stack. The patched `glib` line requires a broader native dependency
  migration and is not a safe lockfile-only change.
- **Disposition:** Open. Complete and physically accept the coordinated native
  upgrade before describing native packages as production accepted.

### Low and informational

#### I-01: Repository-wide Semgrep baseline remains context-dependent

- **Evidence:** `semgrep --config p/default` returned 31 results and no fatal
  scanner error. The 33 reported parser warnings are partial-parsing warnings
  for embedded PowerShell/GitHub expressions and several pre-existing TSX/test
  constructs.
- **Triage:** Results comprise the intentionally public Supabase anonymous JWT,
  informational XML escaping calls, build/test and legacy parser path-join
  warnings, and variable-format logging warnings. The two previously reported
  missing Dependabot cooldown findings are resolved by this release candidate.
- **Disposition:** A changed-file scan returned six informational results with
  no scanner errors: five pre-existing XML-escaping matches and one
  pre-existing variable-format log line in the aggregate route (confirmed by
  blame). No result was introduced by the MCP or streak changes. Keep
  file-by-file baseline triage open; do not call the repository scanner-clean.

#### I-02: Full-worktree secret scan includes ignored and generated files

- **Evidence:** A redacted `gitleaks --no-git` scan found three items:
  `.env.local`, the documented placeholder in `.env.local.example`, and
  generated Rust metadata under `target/`.
- **Triage:** `.env.local` and `target/` are ignored and are not release files;
  the example value is a placeholder. A redacted scan of the complete Git diff
  returned zero findings.
- **Disposition:** Pass for the release delta. Never stage the ignored local
  environment file or generated build metadata.

#### I-03: Database migration is not yet proven on the live project

- **Evidence:** Migration `20260905023029` executed successfully against clean
  PostgreSQL 17, including historical snapshot, constraint, trigger, RLS, and
  privilege checks. The available Supabase account cannot access the live
  project, and the existing local migration chain stops earlier at migration
  019 with PostgreSQL `42P17`.
- **Disposition:** Deploy the compatibility code first. Treat live migration
  application and its SQL receipts as a separate gated production action.

## Verified controls

| Area | Result | Evidence |
| --- | --- | --- |
| MCP privacy | Pass | Three deterministic local tools; no network, history, credential, filesystem, voice, or model adapter import; prompt text is not logged or persisted. |
| MCP protocol | Pass | Official v2 client exercised legacy 2025-11-25 and modern 2026-07-28 stdio negotiation. |
| MCP validation | Pass | Exact schemas, byte bounds, role ordering, extra-field rejection, control/bidi rejection, and content-free errors. |
| Setup credential boundary | Pass with acceptance caveat | Desktop role is provisioned before source clients and service activation; commands are bounded; status exposes only a closed readiness enum. |
| Streak compatibility | Pass | Exact missing-column and missing-RPC failures recover from aggregate-only `daily_metrics`; unrelated database failures stay closed. |
| Streak authorization | Pass in clean PostgreSQL validation | RLS owner read, no authenticated writes, service-only cross-user RPC, constrained non-negative data. |
| JavaScript dependencies | Pass | Production `npm audit` reports zero vulnerabilities in root, Desktop, CLI, SDK, Remotion, and release-toolchain packages. |
| Release-delta secrets | Pass | Redacted Gitleaks scan of the Git diff reports zero findings. |
| Dependency monitoring | Pass | Eight package ecosystems/directories have weekly monitoring and a seven-day version-update cooldown; security updates remain unaffected. |

## Release boundaries

- The local MCP server is source-preview software until host configuration and
  physical macOS, Windows, and Linux acceptance are recorded.
- Source setup is supported only on macOS and Linux; Windows remains fail-closed.
- A successful Vercel deployment does not apply the Supabase migration.
- The repository remains private and has no approved root license, so it must
  not be presented as an open-source release yet.

## Prioritized follow-up

1. Apply and receipt the streak migration with authorized live-project access.
2. Upgrade the native Tauri/GTK dependency line to clear the `glib` advisory,
   then repeat native package and physical-device acceptance.
3. Repair pre-existing migration 019 so the complete Supabase chain can run in
   a fresh local environment.
4. Continue contextual triage of the Semgrep baseline without globally
   suppressing rules.
