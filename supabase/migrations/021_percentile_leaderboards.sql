-- 021_percentile_leaderboards.sql
-- Peer Percentile Ranking + Dimension Leaderboards
--
-- Changes:
--   1. Add percentile_rank column to leaderboard_weeks (overall percentile, 0-100)
--   2. Add dimension_percentiles JSONB column (per-dimension percentile 0-100)
--   3. Indexes to support efficient per-dimension percentile queries
--   4. SQL helper function compute_dimension_percentiles() — called by the cron
--      so that PERCENT_RANK() window function logic lives close to the data.

-- ---------------------------------------------------------------------------
-- 1. New columns on leaderboard_weeks
-- ---------------------------------------------------------------------------

ALTER TABLE public.leaderboard_weeks
  ADD COLUMN IF NOT EXISTS percentile_rank     smallint  NULL
    CHECK (percentile_rank BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS dimension_percentiles jsonb    NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.leaderboard_weeks.percentile_rank IS
  'Overall percentile rank (0-100). Computed by aggregate-leaderboard cron each week. '
  '100 = top scorer, 0 = bottom scorer in the cohort.';

COMMENT ON COLUMN public.leaderboard_weeks.dimension_percentiles IS
  'Per-dimension percentile ranks as JSON. Keys: specificity, contextEngineering, '
  'taskDecomposition, iterationQuality, tokenEfficiency, outputSpecification. '
  'Values: 0-100 percentile for that dimension within the same period cohort.';

-- ---------------------------------------------------------------------------
-- 2. Indexes
-- ---------------------------------------------------------------------------

-- Fast lookup of a user's percentile history across weeks
CREATE INDEX IF NOT EXISTS idx_leaderboard_weeks_user_period
  ON public.leaderboard_weeks (user_id, period_start DESC);

-- Support leaderboard queries filtered by percentile_rank (e.g., top 10%)
CREATE INDEX IF NOT EXISTS idx_leaderboard_weeks_percentile
  ON public.leaderboard_weeks (period_start, percentile_rank DESC);

-- ---------------------------------------------------------------------------
-- 3. SQL function: compute_dimension_percentiles
--
-- Called by the weekly cron to stamp dimension_percentiles on every row of
-- a given period. Uses PERCENT_RANK() window function per dimension.
--
-- Each dimension value is extracted from dimension_snapshot JSONB. The
-- result is rounded to the nearest integer (0-100).
--
-- Usage:
--   SELECT compute_dimension_percentiles('2025-06-23');
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.compute_dimension_percentiles(p_period_start date)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_dim text;
  v_dims text[] := ARRAY[
    'specificity',
    'contextEngineering',
    'taskDecomposition',
    'iterationQuality',
    'tokenEfficiency',
    'outputSpecification'
  ];
BEGIN
  -- For each dimension, compute PERCENT_RANK over all rows in the period
  -- and accumulate into dimension_percentiles JSONB.
  FOREACH v_dim IN ARRAY v_dims
  LOOP
    -- Update dimension_percentiles for the given dimension using a CTE
    WITH ranked AS (
      SELECT
        id,
        ROUND(
          PERCENT_RANK() OVER (
            ORDER BY COALESCE((dimension_snapshot ->> v_dim)::numeric, 0) ASC
          ) * 100
        )::smallint AS dim_pct
      FROM public.leaderboard_weeks
      WHERE period_start = p_period_start
        AND dimension_snapshot IS NOT NULL
        AND dimension_snapshot ? v_dim
    )
    UPDATE public.leaderboard_weeks lw
    SET dimension_percentiles = COALESCE(lw.dimension_percentiles, '{}'::jsonb)
      || jsonb_build_object(v_dim, r.dim_pct)
    FROM ranked r
    WHERE lw.id = r.id;
  END LOOP;

  -- Also recompute overall percentile_rank using PERCENT_RANK on weighted_score
  WITH overall_ranked AS (
    SELECT
      id,
      ROUND(
        PERCENT_RANK() OVER (
          ORDER BY weighted_score ASC
        ) * 100
      )::smallint AS overall_pct
    FROM public.leaderboard_weeks
    WHERE period_start = p_period_start
  )
  UPDATE public.leaderboard_weeks lw
  SET percentile_rank = r.overall_pct
  FROM overall_ranked r
  WHERE lw.id = r.id;
END;
$$;

COMMENT ON FUNCTION public.compute_dimension_percentiles IS
  'Computes PERCENT_RANK()-based percentile (0-100) for each scoring dimension '
  'and overall weighted_score for all rows in the given period_start. '
  'Called by the aggregate-leaderboard cron after upserting rank rows. '
  'Idempotent — safe to run multiple times on the same period.';

-- ---------------------------------------------------------------------------
-- 4. Historical percentile view: leaderboard_percentile_history
--
-- Exposes per-user weekly percentile history for sparkline rendering.
-- Each row is one week's snapshot for one user.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.leaderboard_percentile_history AS
SELECT
  user_id,
  period_start,
  period_end,
  rank,
  percentile_rank                                      AS overall_percentile,
  COALESCE(dimension_percentiles ->> 'specificity',          '0')::smallint AS pct_specificity,
  COALESCE(dimension_percentiles ->> 'contextEngineering',   '0')::smallint AS pct_context_engineering,
  COALESCE(dimension_percentiles ->> 'taskDecomposition',    '0')::smallint AS pct_task_decomposition,
  COALESCE(dimension_percentiles ->> 'iterationQuality',     '0')::smallint AS pct_iteration_quality,
  COALESCE(dimension_percentiles ->> 'tokenEfficiency',      '0')::smallint AS pct_token_efficiency,
  COALESCE(dimension_percentiles ->> 'outputSpecification',  '0')::smallint AS pct_output_specification,
  avg_aes,
  weighted_score
FROM public.leaderboard_weeks
WHERE percentile_rank IS NOT NULL
ORDER BY user_id, period_start ASC;

COMMENT ON VIEW public.leaderboard_percentile_history IS
  'Per-user, per-week percentile history. Used by /api/leaderboard/percentiles '
  'to return sparkline data for the dashboard UI.';
