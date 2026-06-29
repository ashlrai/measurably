-- Migration 030: Templates Marketplace Materialized View + Rating Columns
-- Creates:
--   1. Additional columns on template_ratings (use_case, improvements)
--   2. Materialized view templates_marketplace aggregating key metrics with
--      trending_score, avg_rating, use_count, and view_count
--   3. Unique index + refresh function for the materialized view

-- ---------------------------------------------------------------------------
-- 1. Extend template_ratings with contextual feedback columns
-- ---------------------------------------------------------------------------

ALTER TABLE public.template_ratings
  ADD COLUMN IF NOT EXISTS use_case     text,
  ADD COLUMN IF NOT EXISTS improvements text;

COMMENT ON COLUMN public.template_ratings.use_case IS
  'Short description of the use-case context provided when rating.';
COMMENT ON COLUMN public.template_ratings.improvements IS
  'Optional free-text suggestions for improving the template.';

-- ---------------------------------------------------------------------------
-- 2. Extend template_marketplace_metadata with view_count
-- ---------------------------------------------------------------------------

ALTER TABLE public.template_marketplace_metadata
  ADD COLUMN IF NOT EXISTS view_count integer NOT NULL DEFAULT 0 CHECK (view_count >= 0);

COMMENT ON COLUMN public.template_marketplace_metadata.view_count IS
  'Number of times this marketplace listing has been viewed.';

-- ---------------------------------------------------------------------------
-- 3. Materialized view: templates_marketplace
--
-- Aggregates all columns needed by the marketplace endpoint in one place:
--   - template core fields (id, name, category, tags, avg_aes, user_id)
--   - marketplace metadata (avg_rating, use_count, view_count, published_at)
--   - computed trending_score:
--       (use_count * 2 + rating_count * 3 + avg_rating * 10)
--       / (1 + EXTRACT(EPOCH FROM (now() - published_at)) / 2592000)
--     where 2592000 = 30 days in seconds → 30-day half-life decay
-- ---------------------------------------------------------------------------

CREATE MATERIALIZED VIEW IF NOT EXISTS public.templates_marketplace AS
SELECT
  pt.id,
  pt.user_id                                    AS author_user_id,
  pt.name,
  pt.title,
  pt.category,
  pt.tags,
  pt.avg_aes,
  pt.created_at,

  -- Marketplace metadata
  tmm.community_rating                          AS avg_rating,
  tmm.rating_count,
  tmm.use_count,
  tmm.view_count,
  tmm.published_at,
  tmm.description,

  -- Computed trending score with 30-day exponential decay
  ROUND(
    (
      COALESCE(tmm.use_count, 0) * 2
      + COALESCE(tmm.rating_count, 0) * 3
      + COALESCE(tmm.community_rating, 0) * 10
    )::numeric
    / NULLIF(
        1 + EXTRACT(EPOCH FROM (now() - COALESCE(tmm.published_at, pt.created_at))) / 2592000,
        0
      ),
    2
  )                                             AS trending_score

FROM public.prompt_templates pt
INNER JOIN public.template_marketplace_metadata tmm
  ON tmm.template_id = pt.id
WHERE pt.is_public = true
WITH DATA;

-- ---------------------------------------------------------------------------
-- 4. Unique index required for REFRESH CONCURRENTLY
-- ---------------------------------------------------------------------------

CREATE UNIQUE INDEX IF NOT EXISTS idx_templates_marketplace_id
  ON public.templates_marketplace (id);

-- ---------------------------------------------------------------------------
-- 5. Supporting indexes for common sort operations
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_templates_marketplace_trending
  ON public.templates_marketplace (trending_score DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_templates_marketplace_avg_rating
  ON public.templates_marketplace (avg_rating DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_templates_marketplace_use_count
  ON public.templates_marketplace (use_count DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_templates_marketplace_category
  ON public.templates_marketplace (category);

-- ---------------------------------------------------------------------------
-- 6. Refresh helper function (call from a cron job or after writes)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.refresh_templates_marketplace()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
AS $$
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.templates_marketplace;
$$;

COMMENT ON FUNCTION public.refresh_templates_marketplace() IS
  'Refreshes the templates_marketplace materialized view concurrently. '
  'Safe to call without locking reads. Schedule via pg_cron or Supabase cron.';

COMMENT ON MATERIALIZED VIEW public.templates_marketplace IS
  'Denormalized marketplace view: template core fields + community metrics + '
  'computed trending_score with 30-day time-decay. Refresh via '
  'refresh_templates_marketplace().';
