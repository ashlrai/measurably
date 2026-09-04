# Measurably

## Project Overview
"Strava for AI Usage" — personal AI effectiveness tracking with an AI Effectiveness Score (AES).
Built by AshlrAI. Live at https://measurably.dev

## Tech Stack
- **Frontend**: Next.js 16 (App Router, Turbopack) + Tailwind CSS v4
- **Backend**: Supabase (Postgres + Auth + Edge Functions)
- **Email**: SendGrid (fetch-based, no npm dependency) — from: support@ashlr.ai
- **Extension**: Chrome Extension (Manifest V3, vanilla JS)
- **Deployment**: Vercel
- **Domain**: measurably.dev (Squarespace DNS → Vercel)

## Project Structure
```
src/
  app/              # Next.js pages (landing, auth, dashboard 11+ pages, demo, onboarding, blog)
  app/api/          # API routes (sync, sessions, ai/score, ai/rewrite, leaderboard, stripe, cron)
  components/       # Reusable UI components (notifications, share-card, goal-card, streak, challenge)
    workflow/       # Scroll-driven workflow animation phases (typing, scoring, improvement)
    tool-icons.tsx  # AI tool brand SVG icons (Simple Icons, BoxIcons, Remix Icon sources)
  hooks/            # Custom React hooks (dashboard data, leaderboard, personal records, subscription tier)
  lib/
    ai/             # LLM scoring client, auth/tier gate, atomic free-uses, prompts
    scoring/        # Prompt scoring engine (6 dimensions, heuristic)
    supabase/       # Supabase clients, types, queries
    email/          # SendGrid email service + HTML templates
    coaching/       # 120 coaching tips across 6 dimensions × 5 tiers
    gamification/   # Goals, challenges, streaks, achievements, personal records
    leaderboard/    # Anonymous handle generator, weighted score computation
    stripe/         # Stripe client, config, tier gates
    mock-data.ts    # Demo data fallback
    rate-limit.ts   # In-memory API rate limiter
    rate-limit-db.ts # DB-backed rate limiter (sliding window)
extension/          # Chrome Extension v0.5.0 (9 content scripts + custom tools, popup, background)
cli/                # CLI tool (measurably-cli v0.1.0, ESM)
remotion/           # Standalone Remotion project for 30s demo video (separate tsconfig/package.json)
supabase/
  functions/        # Edge Functions (weekly-digest, aggregate-daily)
  migrations/       # Database migrations (001-007)
```

## Key Conventions
- CSS uses custom properties (--primary, --card, --foreground, etc.) for theming with light/dark mode support
- Theme toggle: ThemeProvider context + useTheme() hook, persisted in localStorage as `measurably-theme`
- Primary color: #0d9488 (teal) with #06b6d4 (cyan) gradient accent
- All dashboard pages fall back to mock data when no real data exists
- Privacy-first: baseline scoring and automatic measurement keep raw prompts on-device; explicitly invoked AI features have a separate, disclosed provider boundary
- Supabase client created fresh per component/function (not singleton)
- Supabase types: use `as any` cast + `Record<string, unknown>` for tables not in generated types
- Auth state managed via AuthProvider context + useAuth() hook
- Email: fetch-based SendGrid (same pattern as koala/probe), logs to email_logs table
- Extension syncs via /api/sync and /api/sessions endpoints every 5 min
- Extension CSS prefix: `.measurably-*`
- Use `overflow-x: clip` (not `overflow-x: hidden`) on containers that need sticky children
- Landing page animations use `motion/react` (v12.35.1) — extract useTransform into separate components when used in .map() loops
- Remotion project is excluded from Next.js TypeScript compilation via tsconfig `exclude: ["remotion"]` and scoped `include: ["src/**/*.ts"]`
- Free AI uses: atomic claim-then-rollback pattern (claimFreeAiUse with optimistic locking)
- All cron routes must guard CRON_SECRET against undefined before comparing
- rawPrompt inputs capped at 10k chars to prevent unbounded LLM costs

## Development
```bash
npm run dev          # Start Next.js dev server
npm run build        # Production build
npm test             # Run tests
```

## Remotion Video
Standalone project in `remotion/` with its own `package.json` and `tsconfig.json`. Renders to `public/video/`.
```bash
cd remotion && npm install
npx remotion preview                              # Preview in browser
npx remotion render MeasurablyDemo out/demo.mp4   # Render MP4
npx remotion render MeasurablyDemo out/demo.webm --codec=vp8  # Render WebM
```

## Extension Development
Load unpacked from `extension/` directory in chrome://extensions with Developer Mode enabled.
Supports: ChatGPT, Claude, Gemini, Grok, DeepSeek, Perplexity, GitHub Copilot, Microsoft Copilot, OpenAI Codex
Note: Desktop/CLI tools (Cursor, Claude Code, Claude Cowork) cannot be tracked via Chrome extension.

## Database
Supabase project: measurably (tspsdaswrxhcdgwykblc)
Region: us-east-2
Tables: users, sessions, interactions, daily_metrics, improvement_trends, email_logs, notification_preferences, achievements, leaderboard_weeks, leaderboard_boosts, personal_records, duels

## GitHub
Repo: https://github.com/ashlrai/measurably
Org: ashlrai (AshlrAI)

---

## Central Documentation Vault

Ashlr AI maintains a central documentation vault at `~/Desktop/documentation project/`.

- **This product's vault path**: `01-products/measurably/`
- **Agent briefing**: `~/Desktop/documentation project/01-products/measurably/agent-briefing.md`
- **Sales context**: `~/Desktop/documentation project/01-products/measurably/sales-context.md`
- **Full vault navigation**: `~/Desktop/documentation project/CLAUDE.md`

### Update Triggers

When working in this repo, update the vault when:
- **Feature shipped** → update `changelog.md` + `agent-briefing.md` (Current Priorities, Current State)
- **Architecture change** → update `architecture.md` + `agent-briefing.md` (Architecture section)
- **Pricing change** → update `sales-context.md` + `agent-briefing.md` (Business Context)
- **Priority shift** → update `roadmap.md` + `agent-briefing.md` (Current Priorities)

Commit convention: `vault: update measurably/{file} — {reason}`

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
