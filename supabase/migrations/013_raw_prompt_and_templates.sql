-- 013_raw_prompt_and_templates.sql
-- Add raw_prompt and scoring_method columns to interactions
-- (prompt_templates table was created in 008_features_templates_duels.sql)

-- Store raw prompt text on interactions (capped at 10k chars in sync route)
ALTER TABLE public.interactions
  ADD COLUMN IF NOT EXISTS raw_prompt text;

-- Scoring method: 'heuristic' (default) or 'llm' (for Pro/Team users)
ALTER TABLE public.interactions
  ADD COLUMN IF NOT EXISTS scoring_method text DEFAULT 'heuristic';

-- Index to efficiently query interactions that have raw prompt text
CREATE INDEX IF NOT EXISTS idx_interactions_has_raw_prompt
  ON public.interactions(user_id, timestamp DESC)
  WHERE raw_prompt IS NOT NULL;
