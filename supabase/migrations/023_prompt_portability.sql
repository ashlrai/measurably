-- 023_prompt_portability.sql
-- Multi-Tool Prompt Fingerprinting + Portability Score
-- Table: prompt_portability
-- Tracks how well a raw prompt transfers across AI tools without modification.

-- ---------------------------------------------------------------------------
-- prompt_portability — one row per unique raw_prompt_hash
-- Updated in-place as more tools are tested against the same prompt.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.prompt_portability (
  id                uuid           PRIMARY KEY DEFAULT gen_random_uuid(),

  -- SHA-256 hex digest of the raw prompt (lowercased, trimmed)
  raw_prompt_hash   text           NOT NULL UNIQUE,

  -- Which tools have been tested (array of tool name strings)
  tools_tested      text[]         NOT NULL DEFAULT '{}',

  -- Per-tool scores: { "ChatGPT": 85, "Claude": 82, "Copilot": 79 }
  tool_scores       jsonb          NOT NULL DEFAULT '{}'::jsonb,

  -- Computed portability score 0–100
  -- 100 = all tools within 5 points of each other
  -- Decays linearly to 0 at 50+ point spread
  portability_score numeric(5,2)   NOT NULL DEFAULT 0
                       CHECK (portability_score >= 0 AND portability_score <= 100),

  -- Human-readable pattern insights: which dimensions each tool favours
  patterns_found    jsonb          NOT NULL DEFAULT '[]'::jsonb,

  -- Lifecycle
  created_at        timestamptz    NOT NULL DEFAULT now(),
  updated_at        timestamptz    NOT NULL DEFAULT now()
);

-- Allow fast lookup by hash (primary key covers uniqueness; this covers reads)
CREATE INDEX IF NOT EXISTS idx_prompt_portability_hash
  ON public.prompt_portability (raw_prompt_hash);

-- Allow sorted listing by portability score for dashboard queries
CREATE INDEX IF NOT EXISTS idx_prompt_portability_score
  ON public.prompt_portability (portability_score DESC);

-- RLS — open service-role writes; no direct user reads needed (API mediates access)
ALTER TABLE public.prompt_portability ENABLE ROW LEVEL SECURITY;

CREATE POLICY "prompt_portability_service_all"
  ON public.prompt_portability
  FOR ALL
  USING (true)
  WITH CHECK (true);

COMMENT ON TABLE public.prompt_portability IS
  'Portability analysis for prompts tested across multiple AI tools. '
  'Keyed by SHA-256 hash of the raw prompt. '
  'portability_score: 100 when all tool scores within 5 pts; 0 at 50+ pt spread.';

COMMENT ON COLUMN public.prompt_portability.raw_prompt_hash IS
  'SHA-256 hex digest of trim(lower(raw_prompt)). Triggers portability analysis when hash is seen >1 time across tool submissions.';

COMMENT ON COLUMN public.prompt_portability.tool_scores IS
  'JSON object mapping tool name → score (0–100). e.g. {"ChatGPT":85,"Claude":82,"Copilot":79}';

COMMENT ON COLUMN public.prompt_portability.patterns_found IS
  'Array of pattern insight objects: [{tool, dimension, strength},...]. '
  'Describes which tools favour which prompt dimensions.';
