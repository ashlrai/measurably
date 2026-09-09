# Universal desktop completion report

## Released outcome

PR #160 merged the universal local-coaching tranche into `main`. The exact merge
revision `097ec935c105dd09df455a0178de1ac6c5b20f16` was built as immutable Vercel
deployment `dpl_CAJsiHMKbpoPfYN3QHmy4JPHwvoi` at
`prompt-trackr-odl1hw9hz-evero.vercel.app` and promoted to `measurably.dev`,
`www.measurably.dev`, and `prompt-trackr.vercel.app`.

The release adds:

- CLI 0.3.0 with deterministic local score, rewrite, and next-prompt MCP tools,
  plus bounded guided setup for Codex and Claude Code.
- Browser preview 0.8.0 with explicit next-prompt suggestions from a draft or
  the latest visible user/assistant pair, safe Tab acceptance, and no auto-send.
- Tauri tray/global-shortcut access to Measurably's owned editor without active
  application, accessibility-tree, clipboard, or broad keystroke capture.
- Windows persistent-agent source using separate OS-keystore service
  capabilities, authenticated named pipes, SQLCipher, a fixed LocalAppData path,
  current-owner ACL validation, and fail-closed lifecycle behavior.
- Updated landing, download, onboarding, privacy, architecture, acceptance, and
  release documentation with source/package/installation/acceptance boundaries.

## Verification receipts

- Web: typecheck passed; 89 Vitest files and 3,034 tests passed; lint completed
  with zero errors; Next.js production build passed; root npm production audit
  found zero vulnerabilities.
- CLI: 71 tests, generated-file freshness, npm audit, deterministic package, and
  checksum verification passed.
- Local source setup: 49 tests passed, including malformed or incompatible
  credential-status schemas.
- Rust: 205 unit/integration tests plus 13 doc tests passed in release mode;
  all-workspace/all-target/all-feature Clippy passed with warnings denied;
  rustfmt passed.
- Desktop frontend: TypeScript/Vite production build and the source privacy
  boundary tests passed. The macOS app and DMG built successfully.
- Packages: browser SHA-256
  `d9e6e01f96136886fd0469e552247287bfd771377fdc747b9187033c24f3f2fb`;
  CLI SHA-256
  `1422fd30d91c40d44b41909cd827a58c237181ac4bb656f1e6566c66e39e8830`.
- Production: every required page and artifact route passed on the staged
  deployment and then on all three public aliases. Downloaded staged artifacts
  matched the local hashes byte-for-byte.
- Rollback: the immediately preceding public deployment was
  `dpl_FjqwFdki2ooKkzYsk9su1d6XwYt5` at
  `prompt-trackr-lk422rd5u-evero.vercel.app`. It was not needed.

Vercel CLI 59.15.0 performed the controlled release. Legacy GitHub Actions jobs
failed at startup and were not used or represented as release evidence, per the
local-operator release policy.

## Local commissioning on this Mac

- `/Users/masonwyatt/.local/bin/measurably` reports 0.3.0; guided status reports
  Codex and Claude Code configured.
- `codex mcp list` shows Measurably enabled, `claude mcp list` reports it
  connected, and a direct installed-package MCP acceptance negotiated protocol
  `2026-07-28`, listed `score_prompt`, `rewrite_prompt`, and
  `suggest_next_prompt`, and returned `prompt-score.1`.
- `/Users/masonwyatt/Applications/Measurably.app` was rebuilt from the released
  source tree, explicitly ad-hoc signed, passed strict deep verification, and
  launched. Command-Shift-M changed the running app from hidden to visible and
  frontmost. The tray menu itself was not physically exercised.

This is a local source-candidate installation, not a Developer ID signed or
notarized public macOS release.

## Deliberately incomplete release layers

- Windows and Linux native builds, trusted installers, publisher signing,
  upgrade/uninstall lifecycle, and physical-device acceptance remain required.
- Windows currently supports one interactive logon session per user. A
  deliberate broker/session/database design and native RDP/Fast User Switching
  acceptance are required before enterprise Windows release.
- The same-user Windows pathname replacement race documented in the security
  audit remains proportional to the local threat model and needs native testing.
- Browser 0.8.0 is a checksummed unpacked Chromium preview, not a store release.
- cmux support is indirect through Codex or Claude Code sessions it hosts.
- Claude Desktop and CoWork have no supported integration in this release.
- The repository remains private and `UNLICENSED`; open-source and
  enterprise/government licensing terms require an explicit owner decision.
