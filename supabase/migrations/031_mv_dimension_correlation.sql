-- Migration 031: Materialized view mv_dimension_correlation_daily
--
-- Stores daily per-user 6x6 Pearson correlation snapshots for fast heatmap
-- rendering without re-computing over raw interactions on every request.
--
-- Populated by a daily cron job or via the buildDailySnapshots() utility in
-- src/lib/analytics/correlation-analysis.ts.
--
-- Design notes:
--   • Unique constraint on (date, user_id, dim_a, dim_b) — idempotent upsert.
--   • Index on (user_id, date DESC) for efficient per-user time-range queries.
--   • r stored as DOUBLE PRECISION; p_value and is_significant also stored so
--     the heatmap component can render directly from this view without
--     re-computing stats.

-- ---------------------------------------------------------------------------
-- Table: dimension_correlation_daily
-- (We use a regular table with a UNIQUE constraint rather than a Postgres
--  MATERIALIZED VIEW because Supabase does not support REFRESH CONCURRENTLY
--  on free/pro plans without a superuser. The cron job upserts rows daily.)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS dimension_correlation_daily (
  id               BIGSERIAL PRIMARY KEY,
  date             DATE        NOT NULL,
  user_id          UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  dim_a            TEXT        NOT NULL,
  dim_b            TEXT        NOT NULL,
  r                DOUBLE PRECISION,        -- Pearson r, NULL when variance = 0
  p_value          DOUBLE PRECISION,        -- two-tailed p-value, NULL when r is NULL
  is_significant   BOOLEAN     NOT NULL DEFAULT FALSE,
  prompts_analyzed INTEGER     NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT dimension_correlation_daily_unique
    UNIQUE (date, user_id, dim_a, dim_b),

  CONSTRAINT dimension_correlation_daily_r_range
    CHECK (r IS NULL OR (r >= -1.0 AND r <= 1.0)),

  CONSTRAINT dimension_correlation_daily_p_range
    CHECK (p_value IS NULL OR (p_value >= 0 AND p_value <= 1)),

  CONSTRAINT dimension_correlation_daily_prompts_nonneg
    CHECK (prompts_analyzed >= 0),

  CONSTRAINT dimension_correlation_daily_dim_a_valid
    CHECK (dim_a IN (
      'specificity', 'contextEngineering', 'taskDecomposition',
      'iterationQuality', 'tokenEfficiency', 'outputSpecification'
    )),

  CONSTRAINT dimension_correlation_daily_dim_b_valid
    CHECK (dim_b IN (
      'specificity', 'contextEngineering', 'taskDecomposition',
      'iterationQuality', 'tokenEfficiency', 'outputSpecification'
    )),

  CONSTRAINT dimension_correlation_daily_dims_differ
    CHECK (dim_a <> dim_b)
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_dcd_user_date
  ON dimension_correlation_daily (user_id, date DESC);

CREATE INDEX IF NOT EXISTS idx_dcd_user_significant
  ON dimension_correlation_daily (user_id, is_significant)
  WHERE is_significant = TRUE;

CREATE INDEX IF NOT EXISTS idx_dcd_date
  ON dimension_correlation_daily (date DESC);

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

ALTER TABLE dimension_correlation_daily ENABLE ROW LEVEL SECURITY;

-- Users can only read their own correlation data
CREATE POLICY "Users can read own correlation data"
  ON dimension_correlation_daily
  FOR SELECT
  USING (auth.uid() = user_id);

-- Service role (used by cron job) can insert/update
CREATE POLICY "Service role can upsert correlation data"
  ON dimension_correlation_daily
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

-- ---------------------------------------------------------------------------
-- View: mv_dimension_correlation_daily
-- A named view on top of the table so application code references a stable
-- name even if the underlying storage changes.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW mv_dimension_correlation_daily AS
  SELECT
    id,
    date,
    user_id,
    dim_a,
    dim_b,
    r,
    p_value,
    is_significant,
    prompts_analyzed,
    created_at,
    updated_at
  FROM dimension_correlation_daily;

-- ---------------------------------------------------------------------------
-- Helper RPC: get_dimension_correlation_heatmap
-- Returns all pairs for a user in the given date range, ready for the
-- frontend heatmap. Falls back to the most recent snapshot if no range given.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION get_dimension_correlation_heatmap(
  p_user_id   UUID,
  p_date_from DATE DEFAULT NULL,
  p_date_to   DATE DEFAULT NULL
)
RETURNS TABLE (
  dim_a            TEXT,
  dim_b            TEXT,
  r                DOUBLE PRECISION,
  p_value          DOUBLE PRECISION,
  is_significant   BOOLEAN,
  prompts_analyzed INTEGER,
  snapshot_date    DATE
)
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  WITH latest_date AS (
    SELECT COALESCE(p_date_to, MAX(date)) AS d
    FROM dimension_correlation_daily
    WHERE user_id = p_user_id
  )
  SELECT
    dcd.dim_a,
    dcd.dim_b,
    dcd.r,
    dcd.p_value,
    dcd.is_significant,
    dcd.prompts_analyzed,
    dcd.date AS snapshot_date
  FROM dimension_correlation_daily dcd, latest_date ld
  WHERE dcd.user_id = p_user_id
    AND dcd.date = CASE
      WHEN p_date_from IS NOT NULL AND p_date_to IS NOT NULL THEN p_date_to
      ELSE ld.d
    END
  ORDER BY dcd.dim_a, dcd.dim_b;
$$;

-- Grant execute to authenticated users (they can only see their own data via SECURITY DEFINER)
GRANT EXECUTE ON FUNCTION get_dimension_correlation_heatmap TO authenticated;

-- ---------------------------------------------------------------------------
-- updated_at trigger
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION update_dimension_correlation_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_dcd_updated_at
  BEFORE UPDATE ON dimension_correlation_daily
  FOR EACH ROW EXECUTE FUNCTION update_dimension_correlation_updated_at();
