-- 029_team_scoring_profiles.sql
-- Team-scoped scoring profiles with per-role defaults.
-- Extends the dimension weighting engine to support team workspaces where
-- different roles (engineer, pm, designer, analyst) can have distinct default
-- profiles auto-applied at score time.

-- ---------------------------------------------------------------------------
-- team_scoring_profiles
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.team_scoring_profiles (
  id                uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id           uuid         NOT NULL,
  role              text         NOT NULL CHECK (role IN ('engineer', 'pm', 'designer', 'analyst')),
  label             text         NOT NULL CHECK (char_length(label) >= 1 AND char_length(label) <= 100),
  description       text         NOT NULL DEFAULT '' CHECK (char_length(description) <= 500),
  dimension_weights jsonb        NOT NULL DEFAULT '{}',
  is_default        boolean      NOT NULL DEFAULT false,
  created_by        uuid         NOT NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at        timestamptz  NOT NULL DEFAULT now(),
  updated_at        timestamptz  NOT NULL DEFAULT now()
);

-- Enforce JSONB structure: must contain all 6 dimension keys
ALTER TABLE public.team_scoring_profiles
  ADD CONSTRAINT team_dimension_weights_has_required_keys
  CHECK (
    (dimension_weights ? 'specificity') AND
    (dimension_weights ? 'contextEngineering') AND
    (dimension_weights ? 'taskDecomposition') AND
    (dimension_weights ? 'iterationQuality') AND
    (dimension_weights ? 'tokenEfficiency') AND
    (dimension_weights ? 'outputSpecification')
  );

-- Only one default profile per (team_id, role) pair
CREATE UNIQUE INDEX IF NOT EXISTS idx_team_scoring_profiles_default_per_role
  ON public.team_scoring_profiles (team_id, role)
  WHERE is_default = true;

-- ---------------------------------------------------------------------------
-- RLS: team members may read; only team admins (created_by or team owner) write
-- For simplicity the RLS policy delegates to the team membership table pattern
-- that already exists. Reads are scoped by team_id so users can only see their
-- team's profiles. Writes are restricted to users whose team membership grants
-- admin rights (role = 'admin' or 'owner' in team_members).
-- ---------------------------------------------------------------------------

ALTER TABLE public.team_scoring_profiles ENABLE ROW LEVEL SECURITY;

-- SELECT: any authenticated user who is a member of the team
CREATE POLICY "team_scoring_profiles_select_members"
  ON public.team_scoring_profiles
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.team_members tm
      WHERE tm.team_id = team_scoring_profiles.team_id
        AND tm.user_id = auth.uid()
    )
  );

-- INSERT: only team admins/owners
CREATE POLICY "team_scoring_profiles_insert_admin"
  ON public.team_scoring_profiles
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.team_members tm
      WHERE tm.team_id = team_scoring_profiles.team_id
        AND tm.user_id = auth.uid()
        AND tm.role IN ('admin', 'owner')
    )
  );

-- UPDATE: only team admins/owners
CREATE POLICY "team_scoring_profiles_update_admin"
  ON public.team_scoring_profiles
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM public.team_members tm
      WHERE tm.team_id = team_scoring_profiles.team_id
        AND tm.user_id = auth.uid()
        AND tm.role IN ('admin', 'owner')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.team_members tm
      WHERE tm.team_id = team_scoring_profiles.team_id
        AND tm.user_id = auth.uid()
        AND tm.role IN ('admin', 'owner')
    )
  );

-- DELETE: only team admins/owners
CREATE POLICY "team_scoring_profiles_delete_admin"
  ON public.team_scoring_profiles
  FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM public.team_members tm
      WHERE tm.team_id = team_scoring_profiles.team_id
        AND tm.user_id = auth.uid()
        AND tm.role IN ('admin', 'owner')
    )
  );

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_team_scoring_profiles_team
  ON public.team_scoring_profiles (team_id, role, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_team_scoring_profiles_created_by
  ON public.team_scoring_profiles (created_by);

-- ---------------------------------------------------------------------------
-- Comments
-- ---------------------------------------------------------------------------

COMMENT ON TABLE public.team_scoring_profiles IS
  'Team-scoped scoring profiles with per-role default weights for the AES engine.';
COMMENT ON COLUMN public.team_scoring_profiles.role IS
  'One of: engineer, pm, designer, analyst.';
COMMENT ON COLUMN public.team_scoring_profiles.is_default IS
  'When true this profile is automatically applied to all team members with this role.';
COMMENT ON COLUMN public.team_scoring_profiles.dimension_weights IS
  'JSONB map of DimensionKey -> weight (raw; engine normalizes to sum=1.0).';
