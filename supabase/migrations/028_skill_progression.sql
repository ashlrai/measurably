-- Migration 028: Dimension Skill Progression System
-- Adds progression_achievements table to track per-dimension level unlocks,
-- and indexes to support efficient queries in the skill-levels API.

-- ---------------------------------------------------------------------------
-- progression_achievements
-- Records each time a user crosses a skill level threshold in a dimension.
-- One row per (user, dimension, level) — an upsert guard prevents duplicates.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS progression_achievements (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dimension        text NOT NULL CHECK (dimension IN (
                     'specificity',
                     'contextEngineering',
                     'taskDecomposition',
                     'iterationQuality',
                     'tokenEfficiency',
                     'outputSpecification'
                   )),
  level            integer NOT NULL CHECK (level BETWEEN 1 AND 5),
  score_at_unlock  numeric(5,2) NOT NULL DEFAULT 0,
  badge_name       text NOT NULL DEFAULT '',
  badge_icon       text NOT NULL DEFAULT '',
  badge_rarity     text NOT NULL DEFAULT 'common' CHECK (badge_rarity IN (
                     'common', 'uncommon', 'rare', 'epic', 'legendary'
                   )),
  unlocked_at      timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now(),

  -- Each (user, dimension, level) is unique — idempotent upserts safe
  UNIQUE (user_id, dimension, level)
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------

-- Fast lookup of all unlocks for a user (dashboard / API)
CREATE INDEX IF NOT EXISTS idx_progression_achievements_user_id
  ON progression_achievements (user_id, dimension, level);

-- Ordered fetch for the most recently unlocked achievements globally (leaderboard events)
CREATE INDEX IF NOT EXISTS idx_progression_achievements_unlocked_at
  ON progression_achievements (unlocked_at DESC);

-- Support queries filtering by badge rarity
CREATE INDEX IF NOT EXISTS idx_progression_achievements_rarity
  ON progression_achievements (badge_rarity)
  WHERE badge_rarity IN ('rare', 'epic', 'legendary');

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
ALTER TABLE progression_achievements ENABLE ROW LEVEL SECURITY;

-- Users can read their own progression records
CREATE POLICY "progression_achievements_self_read"
  ON progression_achievements FOR SELECT
  USING (auth.uid() = user_id);

-- Users can insert their own achievement unlocks (API route inserts on their behalf)
CREATE POLICY "progression_achievements_self_insert"
  ON progression_achievements FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- Service role can write everything (cron / admin operations)
CREATE POLICY "progression_achievements_service_write"
  ON progression_achievements FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

-- ---------------------------------------------------------------------------
-- Helper view: latest level per user per dimension
-- Makes it cheap to fetch "current level" without a full aggregate
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW user_skill_levels AS
SELECT DISTINCT ON (user_id, dimension)
  user_id,
  dimension,
  level                AS current_level,
  score_at_unlock      AS score_at_current_level,
  badge_name,
  badge_icon,
  badge_rarity,
  unlocked_at          AS level_unlocked_at
FROM progression_achievements
ORDER BY user_id, dimension, level DESC;

-- Grant read to authenticated users (view inherits RLS from base table
-- but explicit grant is needed for the view itself)
GRANT SELECT ON user_skill_levels TO authenticated;
