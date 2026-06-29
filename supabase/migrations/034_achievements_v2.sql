-- Migration 034: Comprehensive Achievement System (v2)
-- Adds user_achievements table for the full 30-achievement badge/milestone system.

-- ---------------------------------------------------------------------------
-- user_achievements
-- One row per (user_id, achievement_id) unlock.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_achievements (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  achievement_id   text NOT NULL,
  unlocked_at      timestamptz NOT NULL DEFAULT now(),
  visibility       text NOT NULL DEFAULT 'public'
                     CHECK (visibility IN ('public', 'private')),
  progress_percent integer NOT NULL DEFAULT 100
                     CHECK (progress_percent BETWEEN 0 AND 100),
  created_at       timestamptz NOT NULL DEFAULT now(),

  -- Each achievement can be unlocked once per user
  UNIQUE (user_id, achievement_id)
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------

-- Fast lookup by user (dashboard / API)
CREATE INDEX IF NOT EXISTS idx_user_achievements_user_id
  ON user_achievements (user_id, unlocked_at DESC);

-- Feed of recent unlocks across all users (leaderboard / activity feed)
CREATE INDEX IF NOT EXISTS idx_user_achievements_unlocked_at
  ON user_achievements (unlocked_at DESC);

-- Filter by achievement_id (analytics: who has earned a specific badge)
CREATE INDEX IF NOT EXISTS idx_user_achievements_achievement_id
  ON user_achievements (achievement_id);

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
ALTER TABLE user_achievements ENABLE ROW LEVEL SECURITY;

-- Users can read their own achievements
CREATE POLICY "user_achievements_self_read"
  ON user_achievements FOR SELECT
  USING (auth.uid() = user_id);

-- Public achievements are readable by all authenticated users
CREATE POLICY "user_achievements_public_read"
  ON user_achievements FOR SELECT
  USING (visibility = 'public');

-- Users can insert their own unlocks (API route inserts on their behalf)
CREATE POLICY "user_achievements_self_insert"
  ON user_achievements FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- Users can update visibility of their own achievements
CREATE POLICY "user_achievements_self_update"
  ON user_achievements FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Service role has full access (cron / admin operations)
CREATE POLICY "user_achievements_service_write"
  ON user_achievements FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

-- ---------------------------------------------------------------------------
-- Helper view: achievement counts per user
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW user_achievement_summary AS
SELECT
  user_id,
  COUNT(*) AS total_unlocked,
  MAX(unlocked_at) AS last_unlocked_at
FROM user_achievements
GROUP BY user_id;

GRANT SELECT ON user_achievement_summary TO authenticated;
