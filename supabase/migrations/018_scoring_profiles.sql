-- 018_scoring_profiles.sql
-- Adds prompt_scoring_profiles and profile_usage_log tables for the
-- Dimension Weighting Engine with Custom Scoring Profiles feature.

-- ---------------------------------------------------------------------------
-- prompt_scoring_profiles
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.prompt_scoring_profiles (
  id                uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid         NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name              text         NOT NULL CHECK (char_length(name) >= 1 AND char_length(name) <= 100),
  description       text         NOT NULL DEFAULT '' CHECK (char_length(description) <= 500),
  dimension_weights jsonb        NOT NULL DEFAULT '{}',
  preset_templates  text[]       NOT NULL DEFAULT '{}',
  created_at        timestamptz  NOT NULL DEFAULT now(),
  updated_at        timestamptz  NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);

-- Enforce JSONB structure: must contain all 6 dimension keys with numeric values
ALTER TABLE public.prompt_scoring_profiles
  ADD CONSTRAINT dimension_weights_has_required_keys
  CHECK (
    (dimension_weights ? 'specificity') AND
    (dimension_weights ? 'contextEngineering') AND
    (dimension_weights ? 'taskDecomposition') AND
    (dimension_weights ? 'iterationQuality') AND
    (dimension_weights ? 'tokenEfficiency') AND
    (dimension_weights ? 'outputSpecification')
  );

-- RLS
ALTER TABLE public.prompt_scoring_profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "scoring_profiles_select_own"
  ON public.prompt_scoring_profiles
  FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "scoring_profiles_insert_own"
  ON public.prompt_scoring_profiles
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "scoring_profiles_update_own"
  ON public.prompt_scoring_profiles
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "scoring_profiles_delete_own"
  ON public.prompt_scoring_profiles
  FOR DELETE
  USING (auth.uid() = user_id);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_scoring_profiles_user
  ON public.prompt_scoring_profiles (user_id, created_at DESC);

COMMENT ON TABLE public.prompt_scoring_profiles IS
  'User-defined scoring profiles with custom dimension weights for the AES engine.';
COMMENT ON COLUMN public.prompt_scoring_profiles.dimension_weights IS
  'JSONB map of DimensionKey -> weight (raw, not required to sum to 1; engine normalizes).';
COMMENT ON COLUMN public.prompt_scoring_profiles.preset_templates IS
  'Array of template category slugs this profile pairs with (UI hint only).';

-- ---------------------------------------------------------------------------
-- profile_usage_log
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.profile_usage_log (
  id           uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id   uuid         NOT NULL REFERENCES public.prompt_scoring_profiles(id) ON DELETE CASCADE,
  user_id      uuid         NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  prompt_count integer      NOT NULL CHECK (prompt_count >= 1),
  avg_score    numeric(5,2) NOT NULL CHECK (avg_score >= 0 AND avg_score <= 100),
  used_at      timestamptz  NOT NULL DEFAULT now()
);

-- RLS
ALTER TABLE public.profile_usage_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "profile_usage_log_select_own"
  ON public.profile_usage_log
  FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "profile_usage_log_insert_own"
  ON public.profile_usage_log
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_profile_usage_log_profile
  ON public.profile_usage_log (profile_id, used_at DESC);

CREATE INDEX IF NOT EXISTS idx_profile_usage_log_user
  ON public.profile_usage_log (user_id, used_at DESC);

COMMENT ON TABLE public.profile_usage_log IS
  'Tracks each time a scoring profile is applied, with aggregate stats per use.';
