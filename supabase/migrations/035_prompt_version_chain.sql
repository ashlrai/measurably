-- 035_prompt_version_chain.sql
-- Prompt Version History & Diff-Based Scoring — Before/After Efficacy Tracking
--
-- Adds version chain tracking to the prompts concept:
--   - prompt_versions table: immutable history row per edit
--   - Columns on interactions for parent linkage + edit metadata
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- prompt_versions — one row per version of a prompt, immutable
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.prompt_versions (
  id                  uuid          PRIMARY KEY DEFAULT gen_random_uuid(),

  -- The "logical prompt identity" — all versions sharing this share a lineage
  prompt_chain_id     uuid          NOT NULL,

  -- Parent version id (NULL for root / first version)
  parent_version_id   uuid          REFERENCES public.prompt_versions(id)
                                    ON DELETE SET NULL,

  -- Version sequence number within the chain (1-based)
  version_number      integer       NOT NULL DEFAULT 1,

  -- The raw prompt text for this version
  raw_prompt          text          NOT NULL,

  -- How this version was created: 'manual' | 'ai_suggestion' | 'template' | 'import' | 'clone'
  edit_source         text          NOT NULL DEFAULT 'manual'
                                    CHECK (edit_source IN ('manual','ai_suggestion','template','import','clone')),

  -- AES overall score for this version (0-100, set after scoring)
  overall_score       numeric(5,2)  CHECK (overall_score >= 0 AND overall_score <= 100),

  -- Per-dimension scores snapshot: { specificity: 82, contextEngineering: 76, ... }
  dimension_scores    jsonb         NOT NULL DEFAULT '{}'::jsonb,

  -- Diff summary computed at write time (keywords added/removed, length delta)
  diff_summary        jsonb         NOT NULL DEFAULT '{}'::jsonb,

  -- User who created this version
  user_id             uuid          REFERENCES public.users(id) ON DELETE SET NULL,

  -- Lifecycle
  created_at          timestamptz   NOT NULL DEFAULT now()
);

-- Lookup by chain (all versions for a prompt lineage)
CREATE INDEX IF NOT EXISTS idx_pv_chain_id
  ON public.prompt_versions (prompt_chain_id, version_number);

-- Lookup by parent (walk the tree upwards)
CREATE INDEX IF NOT EXISTS idx_pv_parent
  ON public.prompt_versions (parent_version_id);

-- User's own versions
CREATE INDEX IF NOT EXISTS idx_pv_user_id
  ON public.prompt_versions (user_id, created_at DESC);

-- Unique constraint: version_number must be unique within a chain
CREATE UNIQUE INDEX IF NOT EXISTS uidx_pv_chain_version
  ON public.prompt_versions (prompt_chain_id, version_number);

-- RLS
ALTER TABLE public.prompt_versions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "prompt_versions_service_all"
  ON public.prompt_versions
  FOR ALL
  USING (true)
  WITH CHECK (true);

-- ---------------------------------------------------------------------------
-- Comments
-- ---------------------------------------------------------------------------

COMMENT ON TABLE public.prompt_versions IS
  'Immutable version history for prompt lineages. Each row is one edit. '
  'prompt_chain_id groups all versions of the same logical prompt. '
  'parent_version_id forms a linear chain (DAG in theory, enforced linear by API).';

COMMENT ON COLUMN public.prompt_versions.prompt_chain_id IS
  'Groups all versions of the same logical prompt. Generated once at v1 creation.';

COMMENT ON COLUMN public.prompt_versions.parent_version_id IS
  'The version this was edited from. NULL for root. Forms a linked list.';

COMMENT ON COLUMN public.prompt_versions.diff_summary IS
  'Computed diff: { keywords_added: string[], keywords_removed: string[], '
  'length_delta: number, specificity_signals_added: string[], '
  'specificity_signals_removed: string[] }';

COMMENT ON COLUMN public.prompt_versions.edit_source IS
  'How this version was created: manual edit, AI suggestion, template, import, or clone.';
