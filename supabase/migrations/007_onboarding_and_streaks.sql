-- Migration 007: Onboarding persistence and streak freezes
-- Adds columns to track user onboarding selections and streak freeze usage

ALTER TABLE users ADD COLUMN IF NOT EXISTS preferred_tools jsonb DEFAULT '[]'::jsonb;
ALTER TABLE users ADD COLUMN IF NOT EXISTS selected_goals jsonb DEFAULT '[]'::jsonb;
ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_completed boolean DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_completed_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS streak_freezes_used integer DEFAULT 0;
