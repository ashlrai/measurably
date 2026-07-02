# AGENTS.md

Canonical instructions for AI coding agents working in the Measurably / `prompt-trackr` repo.

Measurably is a user-facing Ashlr product for tracking AI effectiveness across browser and terminal workflows. The core promise is useful measurement without leaking the user's prompt content into analytics, logs, or dashboards.

## Start Here

Before non-trivial work:

```bash
git status --short --branch
git log --oneline -5
```

Then read the relevant local context:

- `README.md` for the product and verification overview.
- `CLAUDE.md` for current architecture, product conventions, and vault-update triggers.
- Existing code in the affected area before adding new helpers or patterns.

If you are resuming a branch, run:

```bash
entire resume "$(git rev-parse --abbrev-ref HEAD)"
```

No checkpoint may exist; that is fine.

## Safety Rules

- Never delete, reset, or overwrite uncommitted work that you did not create.
- Do not run `git add -A`; stage only the files intentionally changed.
- Do not commit `.env.local`, Supabase secrets, Stripe secrets, SendGrid keys, browser profile data, build artifacts, or local caches.
- Do not bypass hooks or checks unless the user explicitly asks.
- Avoid new dependencies unless the value is clear and the existing stack cannot reasonably cover the task.
- Keep generated docs, lockfile changes, and formatting churn out of unrelated tasks.

## Privacy Rules

The privacy floor is a product invariant:

- Do not store raw prompts, completions, screenshots, keystrokes, API keys, auth tokens, or file contents as analytics data.
- Do not log raw prompt text from browser, CLI, import, scoring, sync, or AI rewrite flows.
- Prefer score/dimension metadata, timestamps, tool/source names, aggregate metrics, and user-controlled exports.
- If a feature truly needs prompt text, process it transiently and document the boundary in code and docs.
- Treat `src/app/api/sync`, `src/app/api/sessions`, `src/app/api/ai/*`, `extension/`, and `cli/` as privacy-sensitive surfaces.

## Project Shape

- `src/app/` - Next.js App Router pages and API routes.
- `src/components/` - Product UI. Match existing component style and CSS variable usage.
- `src/lib/scoring/` - AES scoring engine and tests.
- `src/lib/ai/` - AI feature gates, prompts, and usage checks.
- `src/lib/supabase/` - Supabase clients, queries, middleware, and types.
- `src/lib/gamification/` and `src/lib/leaderboard/` - retention and competition surfaces.
- `extension/` - Chrome extension capture surface.
- `cli/` - terminal workflow capture/sync surface.
- `remotion/` - separate demo-video project; do not include it in app typecheck changes unless the task is about video.

## Implementation Conventions

- TypeScript should stay strict and explicit.
- Reuse existing helpers for Supabase, scoring, auth, rate limiting, email, and Stripe flows.
- Use CSS custom properties from `src/app/globals.css`; avoid hard-coded palette drift unless the design task calls for it.
- Dashboard pages should degrade gracefully with mock or empty states when real data is missing.
- Keep cron routes guarded against missing `CRON_SECRET` before comparing secrets.
- Cap untrusted prompt/body inputs before passing them to expensive scoring or AI paths.
- When using `motion/react`, keep hooks out of `.map()` callbacks by extracting child components.
- Use `overflow-x: clip` on layouts that need sticky children.

## Verification

Run the green gate before reporting success:

```bash
npm run typecheck
npm test
```

Optional checks when relevant:

```bash
npm run lint
npm run build
```

Builds may require complete environment configuration. If a check cannot run, state the exact command and failure reason.

## Common Task Routing

- Scoring behavior: inspect `src/lib/scoring/` and existing tests first.
- Browser capture: inspect `extension/` and ensure no raw prompt persistence regression.
- CLI/sync: inspect `cli/`, `src/app/api/cli-sync`, `src/app/api/sync`, and `src/app/api/sessions`.
- Billing or gates: inspect `src/lib/stripe/`, `src/components/upgrade-gate.tsx`, and AI usage helpers.
- Dashboard UX: inspect the target page plus shared components/hooks before adding new UI.
- Email: use existing SendGrid helpers in `src/lib/email/`.

## External Documentation Vault

Ashlr maintains a documentation vault at `~/Desktop/documentation project/01-products/measurably/`.

Update it only when the change actually affects product state, architecture, pricing, or roadmap. For a normal code fix, docs-only repo cleanup, or test hardening, mention whether no vault update was needed.
