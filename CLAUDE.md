# PromptTrackr

## Project Overview
"Strava for AI Usage" — personal AI effectiveness tracking with a Prompt Effectiveness Score (PES).

## Tech Stack
- **Frontend**: Next.js 16 (App Router, Turbopack) + Tailwind CSS v4
- **Backend**: Supabase (Postgres + Auth + Edge Functions)
- **Extension**: Chrome Extension (Manifest V3, vanilla TypeScript)
- **Deployment**: Vercel

## Project Structure
```
src/
  app/              # Next.js pages (landing, auth, dashboard, demo)
  components/       # Reusable UI components
  hooks/            # Custom React hooks for data fetching
  lib/
    scoring/        # Prompt scoring engine (6 dimensions)
    supabase/       # Supabase clients, types, queries
    mock-data.ts    # Demo data fallback
extension/          # Chrome Extension (content scripts, popup, background)
supabase/
  functions/        # Edge Functions (weekly-digest, aggregate-daily)
  migrations/       # Database migrations
```

## Key Conventions
- CSS uses custom properties (--primary, --card, --foreground, etc.) for theming
- Primary color: #6366f1 (indigo)
- All dashboard pages fall back to mock data when no real data exists
- Privacy-first: raw prompts never leave the user's device
- Supabase client created fresh per component/function (not singleton)
- Auth state managed via AuthProvider context + useAuth() hook

## Development
```bash
npm run dev          # Start Next.js dev server
npm run build        # Production build
npm test             # Run tests
```

## Extension Development
Load unpacked from `extension/` directory in chrome://extensions with Developer Mode enabled.

## Database
Supabase project: prompt-trackr (tspsdaswrxhcdgwykblc)
Region: us-east-2
Migration: supabase/migrations/001_initial_schema.sql
