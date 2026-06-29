-- 024_leaderboard_seasons.sql
-- Leaderboard Era Seasons + Ranked Rewards System
--
-- Tables:
--   leaderboard_seasons  — one row per season (active or archived)
--   season_ranks         — final rank snapshot per user per season
--   tier_rewards         — rewards catalogue per season tier
--
-- Seasons reset competitive leaderboard rankings on a configurable cadence
-- (weekly or monthly). At season end a cron locks the season, snapshots
-- final ranks, awards badges/XP, and creates the next season.

-- ---------------------------------------------------------------------------
-- 1. leaderboard_seasons
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.leaderboard_seasons (
  id            uuid          PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Human-friendly name, e.g. "Season 1 — June 2026"
  name          text          NOT NULL,

  -- ISO dates (inclusive)
  start_date    date          NOT NULL,
  end_date      date          NOT NULL,

  -- "active" while competition is ongoing; "locked" once complete() is called
  status        text          NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active', 'locked')),

  -- How many users participated (filled in at lock time)
  participant_count integer   NULL,

  -- Aggregate stats stamped at lock time
  meta          jsonb         NOT NULL DEFAULT '{}'::jsonb,

  created_at    timestamptz   NOT NULL DEFAULT now(),
  updated_at    timestamptz   NOT NULL DEFAULT now()
);

-- Only one active season at a time
CREATE UNIQUE INDEX IF NOT EXISTS idx_leaderboard_seasons_active
  ON public.leaderboard_seasons (status)
  WHERE status = 'active';

-- Fast lookup by date range
CREATE INDEX IF NOT EXISTS idx_leaderboard_seasons_dates
  ON public.leaderboard_seasons (start_date DESC, end_date DESC);

ALTER TABLE public.leaderboard_seasons ENABLE ROW LEVEL SECURITY;

CREATE POLICY "seasons_service_all"
  ON public.leaderboard_seasons
  FOR ALL
  USING (true)
  WITH CHECK (true);

COMMENT ON TABLE public.leaderboard_seasons IS
  'One row per leaderboard season. A season is "active" during competition and '
  '"locked" once the cron has snapshotted final ranks and awarded rewards.';

COMMENT ON COLUMN public.leaderboard_seasons.status IS
  '"active" — accepting new scores; "locked" — season complete, ranks immutable.';

-- ---------------------------------------------------------------------------
-- 2. season_ranks
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.season_ranks (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id       uuid        NOT NULL REFERENCES public.leaderboard_seasons (id) ON DELETE CASCADE,
  user_id         uuid        NOT NULL,

  -- Final rank (1 = best) and percentile (100 = top)
  rank            integer     NOT NULL CHECK (rank >= 1),
  percentile      smallint    NOT NULL CHECK (percentile BETWEEN 0 AND 100),

  -- Tier awarded: bronze / silver / gold / platinum
  tier            text        NOT NULL CHECK (tier IN ('bronze', 'silver', 'gold', 'platinum')),

  -- Snapshot of the user's competitive score at season end
  avg_aes         numeric(5,2) NOT NULL DEFAULT 0,
  prompt_count    integer     NOT NULL DEFAULT 0,
  weighted_score  numeric(10,4) NOT NULL DEFAULT 0,

  -- Dimension snapshot at season end
  dimension_snapshot jsonb    NOT NULL DEFAULT '{}'::jsonb,

  -- Whether rewards have been distributed
  rewards_distributed boolean NOT NULL DEFAULT false,

  snapshotted_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_season_ranks_season_user
  ON public.season_ranks (season_id, user_id);

CREATE INDEX IF NOT EXISTS idx_season_ranks_season_rank
  ON public.season_ranks (season_id, rank ASC);

CREATE INDEX IF NOT EXISTS idx_season_ranks_user
  ON public.season_ranks (user_id, snapshotted_at DESC);

ALTER TABLE public.season_ranks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "season_ranks_service_all"
  ON public.season_ranks
  FOR ALL
  USING (true)
  WITH CHECK (true);

COMMENT ON TABLE public.season_ranks IS
  'Final rank snapshot for each user at the end of a season. '
  'Immutable once written — the source of truth for seasonal rewards.';

-- ---------------------------------------------------------------------------
-- 3. tier_rewards
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.tier_rewards (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id       uuid        NOT NULL REFERENCES public.leaderboard_seasons (id) ON DELETE CASCADE,

  -- Which tier this reward applies to
  tier            text        NOT NULL CHECK (tier IN ('bronze', 'silver', 'gold', 'platinum')),

  -- Reward details
  xp_bonus        integer     NOT NULL DEFAULT 0 CHECK (xp_bonus >= 0),
  badge_id        text        NOT NULL,
  badge_name      text        NOT NULL,
  badge_icon      text        NOT NULL DEFAULT 'Trophy',
  description     text        NOT NULL DEFAULT '',

  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tier_rewards_season_tier
  ON public.tier_rewards (season_id, tier);

ALTER TABLE public.tier_rewards ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tier_rewards_service_all"
  ON public.tier_rewards
  FOR ALL
  USING (true)
  WITH CHECK (true);

COMMENT ON TABLE public.tier_rewards IS
  'Reward catalogue per tier per season. One row per (season, tier) pair. '
  'XP bonus is added to the user''s total_xp at reward distribution time.';

-- ---------------------------------------------------------------------------
-- 4. user_season_rewards — tracks which users received which rewards
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.user_season_rewards (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id       uuid        NOT NULL REFERENCES public.leaderboard_seasons (id) ON DELETE CASCADE,
  user_id         uuid        NOT NULL,
  tier_reward_id  uuid        NOT NULL REFERENCES public.tier_rewards (id) ON DELETE CASCADE,
  xp_awarded      integer     NOT NULL DEFAULT 0,
  badge_id        text        NOT NULL,
  awarded_at      timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_season_rewards_user_season
  ON public.user_season_rewards (user_id, season_id);

CREATE INDEX IF NOT EXISTS idx_user_season_rewards_user
  ON public.user_season_rewards (user_id, awarded_at DESC);

ALTER TABLE public.user_season_rewards ENABLE ROW LEVEL SECURITY;

CREATE POLICY "user_season_rewards_service_all"
  ON public.user_season_rewards
  FOR ALL
  USING (true)
  WITH CHECK (true);

COMMENT ON TABLE public.user_season_rewards IS
  'Records which users received rewards for which seasons. '
  'Prevents double-awarding and provides reward history.';
