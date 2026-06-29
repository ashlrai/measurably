-- Migration 026: Leaderboard Ranked Division System
-- Adds leaderboard_divisions (boundary snapshots) and user_division_history
-- (per-user promotion/demotion log).

-- ---------------------------------------------------------------------------
-- leaderboard_divisions
-- Stores periodic snapshots of division boundary computations.
-- Each row represents one "computation run" with the score bands for that run.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS leaderboard_divisions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id    uuid REFERENCES leaderboard_seasons(id) ON DELETE SET NULL,
  computed_at  timestamptz NOT NULL DEFAULT now(),
  total_users  integer NOT NULL DEFAULT 0,
  -- JSONB blob: { bronze: { min_score, max_score, user_count }, silver: ..., ... }
  boundaries   jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Index for fetching the most recent snapshot quickly
CREATE INDEX IF NOT EXISTS idx_leaderboard_divisions_computed_at
  ON leaderboard_divisions (computed_at DESC);

CREATE INDEX IF NOT EXISTS idx_leaderboard_divisions_season_id
  ON leaderboard_divisions (season_id)
  WHERE season_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- user_division_history
-- Per-user division assignment log. One row per daily cron run per user.
-- promoted_at / demoted_at are non-null only when the user actually changed
-- divisions on that run.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_division_history (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  season_id    uuid REFERENCES leaderboard_seasons(id) ON DELETE SET NULL,
  division     text NOT NULL CHECK (division IN ('bronze','silver','gold','platinum','diamond')),
  promoted_at  timestamptz,
  demoted_at   timestamptz,
  reason       text,
  recorded_at  timestamptz NOT NULL DEFAULT now(),
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Fetch full history for a user ordered newest first
CREATE INDEX IF NOT EXISTS idx_user_division_history_user_id
  ON user_division_history (user_id, recorded_at DESC);

-- Fast lookup of today's entries (idempotence guard in cron)
CREATE INDEX IF NOT EXISTS idx_user_division_history_recorded_at
  ON user_division_history (recorded_at DESC);

-- Fast filtering for promotions / demotions only
CREATE INDEX IF NOT EXISTS idx_user_division_history_promoted
  ON user_division_history (user_id, promoted_at)
  WHERE promoted_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_user_division_history_demoted
  ON user_division_history (user_id, demoted_at)
  WHERE demoted_at IS NOT NULL;

-- ---------------------------------------------------------------------------
-- RLS: users can read their own history; service role can write everything
-- ---------------------------------------------------------------------------
ALTER TABLE leaderboard_divisions   ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_division_history   ENABLE ROW LEVEL SECURITY;

-- Anyone authenticated can read boundary snapshots (public leaderboard data)
CREATE POLICY "leaderboard_divisions_read"
  ON leaderboard_divisions FOR SELECT
  USING (auth.role() = 'authenticated');

-- Service role write (cron inserts)
CREATE POLICY "leaderboard_divisions_service_write"
  ON leaderboard_divisions FOR INSERT
  WITH CHECK (auth.role() = 'service_role');

-- Users read their own history
CREATE POLICY "user_division_history_self_read"
  ON user_division_history FOR SELECT
  USING (auth.uid() = user_id);

-- Service role write (cron inserts)
CREATE POLICY "user_division_history_service_write"
  ON user_division_history FOR INSERT
  WITH CHECK (auth.role() = 'service_role');
