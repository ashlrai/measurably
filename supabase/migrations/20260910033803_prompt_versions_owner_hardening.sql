-- Keep legacy hosted prompt-version content private while the new prompt
-- library remains device-local. Application writes continue through a
-- verified, owner-scoped server route using the service role.

BEGIN;

ALTER TABLE public.prompt_versions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "prompt_versions_service_all"
  ON public.prompt_versions;

REVOKE ALL ON TABLE public.prompt_versions FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.prompt_versions TO service_role;

-- Defense in depth if a future migration intentionally restores SELECT to
-- authenticated. Grants and policies are separate controls in Postgres.
DROP POLICY IF EXISTS "prompt_versions_select_own"
  ON public.prompt_versions;

CREATE POLICY "prompt_versions_select_own"
  ON public.prompt_versions
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

-- Existing installations may contain ownerless legacy rows. NOT VALID avoids
-- making this forward hardening migration unavailable, while still rejecting
-- every new ownerless row and every update that would remove ownership.
ALTER TABLE public.prompt_versions
  DROP CONSTRAINT IF EXISTS prompt_versions_user_id_required;

ALTER TABLE public.prompt_versions
  ADD CONSTRAINT prompt_versions_user_id_required
  CHECK (user_id IS NOT NULL) NOT VALID;

COMMENT ON TABLE public.prompt_versions IS
  'Legacy hosted prompt-version history. Direct client access is revoked; '
  'verified owner-scoped server routes are the only application access path. '
  'The Measurably desktop private library is separate and device-local.';

COMMIT;
