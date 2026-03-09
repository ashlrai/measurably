# Measurably

## Project Overview
"Strava for AI Usage" — personal AI effectiveness tracking with an AI Effectiveness Score (AES).
Built by AshlrAI. Live at https://measurably.dev

## Tech Stack
- **Frontend**: Next.js 16 (App Router, Turbopack) + Tailwind CSS v4
- **Backend**: Supabase (Postgres + Auth + Edge Functions)
- **Email**: SendGrid (fetch-based, no npm dependency) — from: support@ashlr.ai
- **Extension**: Chrome Extension (Manifest V3, vanilla TypeScript)
- **Deployment**: Vercel
- **Domain**: measurably.dev (Squarespace DNS → Vercel)

## Project Structure
```
src/
  app/              # Next.js pages (landing, auth, dashboard, demo, onboarding)
  components/       # Reusable UI components (notifications, share-card, goal-card, streak, challenge)
  hooks/            # Custom React hooks for data fetching
  lib/
    scoring/        # Prompt scoring engine (6 dimensions)
    supabase/       # Supabase clients, types, queries
    email/          # SendGrid email service + HTML templates
    coaching/       # 120 coaching tips across 6 dimensions × 5 tiers
    gamification/   # Goals, challenges, streaks, achievements
    mock-data.ts    # Demo data fallback
    rate-limit.ts   # In-memory API rate limiter
    stripe/         # Stripe client, config, tier gates
extension/          # Chrome Extension (content scripts for 9 AI tools, popup, background)
supabase/
  functions/        # Edge Functions (weekly-digest, aggregate-daily)
  migrations/       # Database migrations
```

## Key Conventions
- CSS uses custom properties (--primary, --card, --foreground, etc.) for theming with light/dark mode support
- Theme toggle: ThemeProvider context + useTheme() hook, persisted in localStorage as `measurably-theme`
- Primary color: #0d9488 (teal) with #06b6d4 (cyan) gradient accent
- All dashboard pages fall back to mock data when no real data exists
- Privacy-first: raw prompts never leave the user's device
- Supabase client created fresh per component/function (not singleton)
- Auth state managed via AuthProvider context + useAuth() hook
- Email: fetch-based SendGrid (same pattern as koala/probe), logs to email_logs table
- Extension syncs via /api/sync and /api/sessions endpoints

## Development
```bash
npm run dev          # Start Next.js dev server
npm run build        # Production build
npm test             # Run tests
```

## Extension Development
Load unpacked from `extension/` directory in chrome://extensions with Developer Mode enabled.
Supports: ChatGPT, Claude, Gemini, Grok, DeepSeek, Perplexity, GitHub Copilot, Microsoft Copilot, OpenAI Codex
Note: Desktop/CLI tools (Cursor, Claude Code, Claude Cowork) cannot be tracked via Chrome extension.

## Database
Supabase project: measurably (tspsdaswrxhcdgwykblc)
Region: us-east-2
Tables: users, sessions, interactions, daily_metrics, improvement_trends, email_logs, notification_preferences

## GitHub
Repo: https://github.com/Ashlar-inc/prompt-trackr
Org: Ashlar-inc (AshlrAI)
