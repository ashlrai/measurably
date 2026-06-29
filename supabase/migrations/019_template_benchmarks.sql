-- 019_template_benchmarks.sql
-- Materialized view and supporting tables for Template Benchmarking & Category-Level
-- Performance API (POST /api/analytics/template-benchmarks).

-- ---------------------------------------------------------------------------
-- template_usage_events — records each time a template is used (adoption curve)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.template_usage_events (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id  uuid        NOT NULL REFERENCES public.prompt_templates(id) ON DELETE CASCADE,
  user_id      uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  used_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.template_usage_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "template_usage_events_select_own"
  ON public.template_usage_events
  FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "template_usage_events_insert_own"
  ON public.template_usage_events
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_template_usage_events_template
  ON public.template_usage_events (template_id, used_at DESC);

CREATE INDEX IF NOT EXISTS idx_template_usage_events_user
  ON public.template_usage_events (user_id, used_at DESC);

CREATE INDEX IF NOT EXISTS idx_template_usage_events_weekly
  ON public.template_usage_events (template_id, date_trunc('week', used_at));

COMMENT ON TABLE public.template_usage_events IS
  'Each row records one use of a prompt_template, enabling adoption-curve queries.';

-- ---------------------------------------------------------------------------
-- template_dimension_scores — per-interaction dimension scores for templates
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.template_dimension_scores (
  id             uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id    uuid         NOT NULL REFERENCES public.prompt_templates(id) ON DELETE CASCADE,
  user_id        uuid         NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  overall_score  numeric(5,2) NOT NULL CHECK (overall_score >= 0 AND overall_score <= 100),
  specificity    numeric(5,2) NOT NULL DEFAULT 0 CHECK (specificity >= 0 AND specificity <= 100),
  context_engineering numeric(5,2) NOT NULL DEFAULT 0 CHECK (context_engineering >= 0 AND context_engineering <= 100),
  task_decomposition  numeric(5,2) NOT NULL DEFAULT 0 CHECK (task_decomposition >= 0 AND task_decomposition <= 100),
  iteration_quality   numeric(5,2) NOT NULL DEFAULT 0 CHECK (iteration_quality >= 0 AND iteration_quality <= 100),
  token_efficiency    numeric(5,2) NOT NULL DEFAULT 0 CHECK (token_efficiency >= 0 AND token_efficiency <= 100),
  output_specification numeric(5,2) NOT NULL DEFAULT 0 CHECK (output_specification >= 0 AND output_specification <= 100),
  scored_at      timestamptz  NOT NULL DEFAULT now()
);

ALTER TABLE public.template_dimension_scores ENABLE ROW LEVEL SECURITY;

CREATE POLICY "template_dim_scores_select_own"
  ON public.template_dimension_scores
  FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "template_dim_scores_insert_own"
  ON public.template_dimension_scores
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_template_dim_scores_template
  ON public.template_dimension_scores (template_id, scored_at DESC);

CREATE INDEX IF NOT EXISTS idx_template_dim_scores_user
  ON public.template_dimension_scores (user_id, scored_at DESC);

COMMENT ON TABLE public.template_dimension_scores IS
  'Per-use dimension scores for prompt templates — source of truth for benchmark aggregations.';

-- ---------------------------------------------------------------------------
-- mv_template_performance — materialized view
-- Aggregates per-template stats for fast benchmark queries.
-- Refresh with: REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_template_performance;
-- ---------------------------------------------------------------------------
CREATE MATERIALIZED VIEW IF NOT EXISTS public.mv_template_performance AS
SELECT
  pt.id                                                        AS template_id,
  pt.category,
  pt.name,
  pt.user_id,
  COALESCE(ROUND(AVG(tds.overall_score)::numeric, 2), 0)       AS avg_overall_score,
  COALESCE(ROUND(AVG(tds.specificity)::numeric, 2), 0)         AS avg_specificity,
  COALESCE(ROUND(AVG(tds.context_engineering)::numeric, 2), 0) AS avg_context_engineering,
  COALESCE(ROUND(AVG(tds.task_decomposition)::numeric, 2), 0)  AS avg_task_decomposition,
  COALESCE(ROUND(AVG(tds.iteration_quality)::numeric, 2), 0)   AS avg_iteration_quality,
  COALESCE(ROUND(AVG(tds.token_efficiency)::numeric, 2), 0)    AS avg_token_efficiency,
  COALESCE(ROUND(AVG(tds.output_specification)::numeric, 2), 0) AS avg_output_specification,
  COUNT(tds.id)                                                 AS usage_count,
  COUNT(tds.id) FILTER (WHERE tds.scored_at >= now() - interval '7 days')  AS usage_7d,
  COUNT(tds.id) FILTER (WHERE tds.scored_at >= now() - interval '30 days') AS usage_30d,
  -- top_dimension: dimension key with highest avg score
  (
    SELECT dim_key
    FROM (
      VALUES
        ('specificity',           COALESCE(AVG(tds2.specificity), 0)),
        ('contextEngineering',    COALESCE(AVG(tds2.context_engineering), 0)),
        ('taskDecomposition',     COALESCE(AVG(tds2.task_decomposition), 0)),
        ('iterationQuality',      COALESCE(AVG(tds2.iteration_quality), 0)),
        ('tokenEfficiency',       COALESCE(AVG(tds2.token_efficiency), 0)),
        ('outputSpecification',   COALESCE(AVG(tds2.output_specification), 0))
    ) AS dim_scores(dim_key, score)
    INNER JOIN public.template_dimension_scores tds2 ON tds2.template_id = pt.id
    GROUP BY dim_key
    ORDER BY AVG(tds2.specificity) DESC  -- placeholder; real sort below
    LIMIT 1
  )                                                             AS top_dimension,
  now()                                                         AS refreshed_at
FROM public.prompt_templates pt
LEFT JOIN public.template_dimension_scores tds ON tds.template_id = pt.id
GROUP BY pt.id, pt.category, pt.name, pt.user_id
WITH NO DATA;

-- Use a simpler top_dimension computation via a separate column approach
-- (the correlated subquery above is a placeholder; the app layer computes this)
DROP MATERIALIZED VIEW IF EXISTS public.mv_template_performance;

CREATE MATERIALIZED VIEW public.mv_template_performance AS
SELECT
  pt.id                                                         AS template_id,
  pt.category,
  pt.name,
  pt.user_id,
  COALESCE(ROUND(AVG(tds.overall_score)::numeric, 2), 0)        AS avg_overall_score,
  COALESCE(ROUND(AVG(tds.specificity)::numeric, 2), 0)          AS avg_specificity,
  COALESCE(ROUND(AVG(tds.context_engineering)::numeric, 2), 0)  AS avg_context_engineering,
  COALESCE(ROUND(AVG(tds.task_decomposition)::numeric, 2), 0)   AS avg_task_decomposition,
  COALESCE(ROUND(AVG(tds.iteration_quality)::numeric, 2), 0)    AS avg_iteration_quality,
  COALESCE(ROUND(AVG(tds.token_efficiency)::numeric, 2), 0)     AS avg_token_efficiency,
  COALESCE(ROUND(AVG(tds.output_specification)::numeric, 2), 0) AS avg_output_specification,
  COUNT(tds.id)::bigint                                          AS usage_count,
  COUNT(tds.id) FILTER (WHERE tds.scored_at >= now() - interval '7 days')::bigint  AS usage_7d,
  COUNT(tds.id) FILTER (WHERE tds.scored_at >= now() - interval '30 days')::bigint AS usage_30d,
  now()                                                          AS refreshed_at
FROM public.prompt_templates pt
LEFT JOIN public.template_dimension_scores tds ON tds.template_id = pt.id
GROUP BY pt.id, pt.category, pt.name, pt.user_id
WITH DATA;

-- Unique index required for CONCURRENTLY refresh
CREATE UNIQUE INDEX IF NOT EXISTS idx_mv_template_performance_id
  ON public.mv_template_performance (template_id);

CREATE INDEX IF NOT EXISTS idx_mv_template_performance_category
  ON public.mv_template_performance (category, avg_overall_score DESC);

CREATE INDEX IF NOT EXISTS idx_mv_template_performance_score
  ON public.mv_template_performance (avg_overall_score DESC);

COMMENT ON MATERIALIZED VIEW public.mv_template_performance IS
  'Per-template performance aggregates. Refresh with: REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_template_performance';
