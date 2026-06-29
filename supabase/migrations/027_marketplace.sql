-- Migration 027: Prompt Template Marketplace
-- Adds community ratings, dimension insights, scoring correlation (efficacy),
-- and leaderboard momentum multiplier for curated-template usage.

-- ---------------------------------------------------------------------------
-- template_ratings — one row per (user, template), star 1-5
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.template_ratings (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid        NOT NULL REFERENCES public.prompt_templates(id) ON DELETE CASCADE,
  user_id     uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  rating      smallint    NOT NULL CHECK (rating >= 1 AND rating <= 5),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_id, user_id)
);

ALTER TABLE public.template_ratings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "template_ratings_select_all"
  ON public.template_ratings FOR SELECT USING (true);

CREATE POLICY "template_ratings_insert_own"
  ON public.template_ratings FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY "template_ratings_update_own"
  ON public.template_ratings FOR UPDATE USING (auth.uid() = user_id);

CREATE POLICY "template_ratings_delete_own"
  ON public.template_ratings FOR DELETE USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_template_ratings_template
  ON public.template_ratings (template_id);

CREATE INDEX IF NOT EXISTS idx_template_ratings_user
  ON public.template_ratings (user_id);

COMMENT ON TABLE public.template_ratings IS
  'Community star ratings (1-5) for public prompt templates.';

-- ---------------------------------------------------------------------------
-- template_marketplace_metadata — extra fields for published marketplace entries
-- One row per published template (1-to-1 with prompt_templates).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.template_marketplace_metadata (
  template_id       uuid        PRIMARY KEY REFERENCES public.prompt_templates(id) ON DELETE CASCADE,
  description       text,
  example_output    text,
  author_profile_id uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  published_at      timestamptz NOT NULL DEFAULT now(),
  community_rating  numeric(3,2) NOT NULL DEFAULT 0   CHECK (community_rating >= 0 AND community_rating <= 5),
  rating_count      integer      NOT NULL DEFAULT 0   CHECK (rating_count >= 0),
  use_count         integer      NOT NULL DEFAULT 0   CHECK (use_count >= 0),
  avg_score_when_used numeric(5,2) NOT NULL DEFAULT 0 CHECK (avg_score_when_used >= 0),
  -- per-dimension averages when this template was used as prefix
  avg_specificity          numeric(5,2) NOT NULL DEFAULT 0,
  avg_context_engineering  numeric(5,2) NOT NULL DEFAULT 0,
  avg_task_decomposition   numeric(5,2) NOT NULL DEFAULT 0,
  avg_iteration_quality    numeric(5,2) NOT NULL DEFAULT 0,
  avg_token_efficiency     numeric(5,2) NOT NULL DEFAULT 0,
  avg_output_specification numeric(5,2) NOT NULL DEFAULT 0,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.template_marketplace_metadata ENABLE ROW LEVEL SECURITY;

CREATE POLICY "marketplace_meta_select_all"
  ON public.template_marketplace_metadata FOR SELECT USING (true);

CREATE POLICY "marketplace_meta_insert_own"
  ON public.template_marketplace_metadata FOR INSERT
  WITH CHECK (
    auth.uid() = author_profile_id
    OR auth.uid() = (SELECT user_id FROM public.prompt_templates WHERE id = template_id)
  );

CREATE POLICY "marketplace_meta_update_own"
  ON public.template_marketplace_metadata FOR UPDATE
  USING (
    auth.uid() = author_profile_id
    OR auth.uid() = (SELECT user_id FROM public.prompt_templates WHERE id = template_id)
  );

CREATE INDEX IF NOT EXISTS idx_marketplace_meta_rating
  ON public.template_marketplace_metadata (community_rating DESC);

CREATE INDEX IF NOT EXISTS idx_marketplace_meta_use_count
  ON public.template_marketplace_metadata (use_count DESC);

CREATE INDEX IF NOT EXISTS idx_marketplace_meta_published_at
  ON public.template_marketplace_metadata (published_at DESC);

COMMENT ON TABLE public.template_marketplace_metadata IS
  'Community marketplace metadata for published templates: ratings, use counts, dimension insights.';

-- ---------------------------------------------------------------------------
-- template_efficacy — Pearson correlation analysis per template
-- Computed from the 5 prompts after a template was used as prefix.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.template_efficacy (
  id                          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id                 uuid        NOT NULL REFERENCES public.prompt_templates(id) ON DELETE CASCADE,
  computed_at                 timestamptz NOT NULL DEFAULT now(),
  sample_size                 integer     NOT NULL DEFAULT 0,
  -- Pearson r between using this template and subsequent 5 prompts' scores
  -- null when sample_size < 10 (low-sample guard)
  correlation_overall         numeric(6,4),
  correlation_specificity     numeric(6,4),
  correlation_context_engineering numeric(6,4),
  correlation_task_decomposition  numeric(6,4),
  correlation_iteration_quality   numeric(6,4),
  correlation_token_efficiency    numeric(6,4),
  correlation_output_specification numeric(6,4),
  -- Average delta vs. user baseline (points), null when low-sample
  delta_overall               numeric(5,2),
  delta_specificity           numeric(5,2),
  delta_context_engineering   numeric(5,2),
  delta_task_decomposition    numeric(5,2),
  delta_iteration_quality     numeric(5,2),
  delta_token_efficiency      numeric(5,2),
  delta_output_specification  numeric(5,2),
  is_low_sample               boolean     NOT NULL DEFAULT true
);

ALTER TABLE public.template_efficacy ENABLE ROW LEVEL SECURITY;

CREATE POLICY "template_efficacy_select_all"
  ON public.template_efficacy FOR SELECT USING (true);

CREATE POLICY "template_efficacy_insert_service"
  ON public.template_efficacy FOR INSERT WITH CHECK (true);

CREATE POLICY "template_efficacy_update_service"
  ON public.template_efficacy FOR UPDATE USING (true);

CREATE UNIQUE INDEX IF NOT EXISTS idx_template_efficacy_template
  ON public.template_efficacy (template_id);

COMMENT ON TABLE public.template_efficacy IS
  'Pearson correlation + delta analysis: how much does using this template improve subsequent prompt scores?';
