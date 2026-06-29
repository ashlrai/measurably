-- 017_batch_scoring.sql
-- Adds batch_score_metadata table for tracking multi-prompt batch scoring requests.
-- Each row represents one POST /api/ai/batch-score call and stores aggregate
-- analytics (avg score, prompt count) for cohort percentile ranking.

CREATE TABLE IF NOT EXISTS public.batch_score_metadata (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  batch_id    uuid        NOT NULL DEFAULT gen_random_uuid(),
  prompt_count integer    NOT NULL CHECK (prompt_count >= 1 AND prompt_count <= 50),
  avg_score   numeric(5,2) NOT NULL CHECK (avg_score >= 0 AND avg_score <= 100),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- RLS: users can only read their own batch metadata
ALTER TABLE public.batch_score_metadata ENABLE ROW LEVEL SECURITY;

CREATE POLICY "batch_score_metadata_select_own"
  ON public.batch_score_metadata
  FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "batch_score_metadata_insert_own"
  ON public.batch_score_metadata
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- Indexes for analytics queries (cohort percentile ranking, recent history)
CREATE INDEX IF NOT EXISTS idx_batch_score_metadata_user_created
  ON public.batch_score_metadata (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_batch_score_metadata_avg_score
  ON public.batch_score_metadata (avg_score);

COMMENT ON TABLE public.batch_score_metadata IS
  'Stores metadata for each batch scoring request for analytics and cohort ranking.';
COMMENT ON COLUMN public.batch_score_metadata.batch_id IS
  'Opaque identifier returned to the client; stable reference for the batch.';
COMMENT ON COLUMN public.batch_score_metadata.prompt_count IS
  'Number of prompts submitted in the batch (1–50).';
COMMENT ON COLUMN public.batch_score_metadata.avg_score IS
  'Weighted average overall score across all prompts in the batch.';
