# Task Plan: Universal desktop completion tranche

## Goal
Deliver the highest-value production-ready tranche toward a private, local-first Measurably experience across Codex, Claude, cmux, browsers, and macOS, Windows, and Linux, with exact acceptance evidence and no raw-prompt telemetry regression.

## Phases
- [x] Phase 1: Protect in-flight work and establish an isolated branch
- [x] Phase 2: Map current architecture, platform coverage, and release gaps
- [x] Phase 3: Choose and implement the highest-impact bounded product tranche
- [x] Phase 4: Verify privacy, security, cross-platform behavior, and documentation
- [x] Phase 5: Review, simplify, commit, push, release, and verify production where authorized and feasible

## Key Questions
1. Which workflows are already genuinely usable in Codex Desktop/CLI, Claude Desktop/Code, cmux, and the browser?
2. What missing implementation most directly converts current setup scripts into a reliable cross-platform product?
3. Which claims require signed binaries, external credentials, provider access, or physical Windows/Linux acceptance and therefore cannot be represented as complete from source tests alone?

## Decisions Made
- Preserve the dirty original checkout; work from exact `origin/main` SHA `4884c84fc507948a08deb35e07485248f51217af` in an isolated worktree.
- Keep raw prompts local and transient; only derived measurement metadata may cross the analytics boundary.
- Keep the repository private and unlicensed until the owner explicitly approves an open-source/commercial licensing model.
- Do not use GitHub Actions as the release gate; use local verification plus immutable deployment and runtime evidence.
- Implement four mutually reinforcing slices: durable CLI/MCP distribution and host setup, tray/global-shortcut desktop companion access, explicit browser next-prompt/Tab acceptance, and the Windows persistent-agent foundation.
- Correct onboarding claims now: preferred tool selection is a work-surface preference, not a live connection.

## Errors Encountered
- `entire resume` in the original checkout was blocked by uncommitted changes. Resolved by creating an isolated worktree; the new branch has no prior checkpoint.
- Official OpenAI documentation search returned no page content through the available web route. Continue with repository-established MCP behavior and label any product-specific claim that lacks current official documentation evidence.
- Running the desktop Vitest suite from `apps/desktop` failed because one test resolves a repository-root fixture from `process.cwd()`. Resolved by running the same suite from the repository root; 48 tests passed.
- Running the Vitest-authored extension suites through Node's built-in test runner failed before test execution because Vitest had no runner context. Resolved by invoking those files through the repository Vitest configuration; this was a command-selection error, not a product failure.
- The initial Tauri `.app` bundle had only a linker-generated ad-hoc signature and failed strict resource verification. Resolved for the installed local copy by applying an explicit ad-hoc signature and re-verifying the bundle; this is still not Developer ID signing or notarization.
- Desktop accessibility inspection timed out for the Tauri webview. Process launch, source tests, and strict bundle verification remain valid evidence, but physical shortcut/tray behavior remains unaccepted.
- The first local browser render failed because the isolated worktree intentionally had no ignored environment file. Resolved with a local ignored link to the existing checkout's environment file; no credential contents were read or printed.

## Status
**Complete for this tranche** - PR #160 is merged and exact merged `main` SHA
`097ec935c105dd09df455a0178de1ac6c5b20f16` is deployed and verified on all
three public aliases. Native Windows/Linux distribution and acceptance, trusted
macOS signing/notarization, browser-store distribution, Claude Desktop/CoWork,
and a Windows multi-session design remain explicit follow-up gates rather than
being represented as completed.
