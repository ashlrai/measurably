# Measurably

Measurably is Ashlr's "Strava for AI usage": a privacy-first prompt effectiveness product that scores AI interactions, tracks improvement over time, and helps users build better prompting habits across browser and terminal workflows.

The repo is still named `prompt-trackr`, but the shipped product is **Measurably** at `https://measurably.dev`.

## What It Does

- Scores prompts with an AI Effectiveness Score (AES) across 6 dimensions: specificity, context, structure, iteration, efficiency, and output specification.
- Tracks usage from supported browser AI tools through the Chrome extension.
- Syncs terminal/desktop AI sessions through the CLI integration surface.
- Provides dashboards for sessions, trends, streaks, achievements, leaderboards, goals, duels, templates, and exports.
- Offers AI-assisted scoring, prompt rewrites, coaching, and weekly digests for paid tiers.
- Keeps the privacy floor clear: raw prompts are not stored as product analytics data.

## Stack

- **App**: Next.js 16 App Router, React 19, Tailwind CSS v4
- **Data/auth**: Supabase Postgres + Supabase Auth
- **Billing**: Stripe
- **Email**: SendGrid through fetch-based helpers
- **Tests**: Vitest, React Testing Library
- **Deployment**: Vercel
- **Extension**: Chrome Extension Manifest V3 in `extension/`
- **CLI**: Node/ESM helper in `cli/`
- **Demo video**: standalone Remotion project in `remotion/`

## Repo Map

| Path | Purpose |
|---|---|
| `src/app/` | App Router pages and API routes |
| `src/components/` | Product UI, workflow animation, dashboard components |
| `src/hooks/` | Dashboard, auth-adjacent, subscription, and UI hooks |
| `src/lib/scoring/` | AES scoring engine, analyzers, calibration, explainability |
| `src/lib/ai/` | AI feature gates, prompts, usage, and model client |
| `src/lib/supabase/` | Supabase clients, queries, generated types, middleware |
| `src/lib/gamification/` | Goals, streaks, achievements, challenges, skill progression |
| `src/lib/leaderboard/` | Seasons, divisions, handles, rankings, duels |
| `src/lib/import/` | Import parsers for prompt/session data |
| `extension/` | Browser capture surface |
| `cli/` | Terminal integration surface |
| `supabase/` | Migrations and edge functions |
| `docs/` | Supplemental product/engineering docs |

## Quick Start

```bash
npm install
cp .env.local.example .env.local
npm run dev
```

Then open `http://localhost:3000`.

The app expects Supabase, Stripe, SendGrid, and cron values for full production behavior. Most dashboard surfaces can still render with mock/fallback data while local services are incomplete.

## Required Environment

Copy `.env.local.example` and fill in:

```bash
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
STRIPE_SECRET_KEY=
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=
STRIPE_WEBHOOK_SECRET=
STRIPE_PRICE_PRO=
STRIPE_PRICE_TEAM=
SENDGRID_API_KEY=
SENDGRID_FROM_EMAIL=
CRON_SECRET=
NEXT_PUBLIC_APP_URL=
```

Never commit real `.env.local` values. Prefer a secret manager for shared environments.

## Verification

CI runs the same two commands:

```bash
npm run typecheck
npm test
```

Use these before opening or merging product changes. `npm run build` is useful for release confidence, but the CI workflow intentionally keeps build separate because production builds may require configured service credentials.

## Privacy Floor

Measurably should remain useful without becoming surveillance.

- Browser and CLI capture surfaces must not persist raw prompts as analytics records.
- Server routes should store scores, dimensions, tool/source metadata, timestamps, and aggregates rather than prompt text.
- Free-tier scoring should stay local/on-device where possible.
- Pro AI features may process prompt text transiently for scoring or rewrites, but should not store raw prompt text unless a future feature explicitly changes the privacy model and docs.
- Logs must not include prompt bodies, completions, API keys, auth tokens, Stripe secrets, or Supabase service keys.

## Autonomous Agent Notes

Agents working here should read [AGENTS.md](AGENTS.md) first. The short version:

- Keep changes scoped and verified with `npm run typecheck` and `npm test`.
- Prefer existing product patterns in `CLAUDE.md`, `src/lib/scoring/`, `src/lib/supabase/`, and the dashboard components.
- Do not add dependencies or mutate generated/lock files unless the task requires it.
- Treat extension, CLI, scoring, sync, billing, and privacy behavior as user-facing surfaces with regression risk.

## Related Docs

- [AGENTS.md](AGENTS.md) - AI-agent operating contract for this repo.
- [CLAUDE.md](CLAUDE.md) - product context, conventions, and external documentation vault pointers.
- [`.github/workflows/ci.yml`](.github/workflows/ci.yml) - current green gate.
- [`src/lib/scoring/SCORING_AUDIT.md`](src/lib/scoring/SCORING_AUDIT.md) - scoring engine audit context.
