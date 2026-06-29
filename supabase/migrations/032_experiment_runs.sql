-- 032_experiment_runs.sql
-- A/B Testing Framework — experiment metadata storage
-- Table: experiment_runs

-- ---------------------------------------------------------------------------
-- experiment_runs — stores A/B test experiment metadata and aggregated results
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.experiment_runs (
  id               uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid           NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  experiment_id    text           NOT NULL,
  hypothesis       text           NULL,

  -- Variant descriptors (JSONB array of {label, prompt, n})
  variants_meta    jsonb          NOT NULL DEFAULT '[]'::jsonb,

  -- Aggregated result snapshot for quick reads
  winner           text           NULL CHECK (winner IN ('a', 'b', 'tie', NULL)),
  score_delta      numeric(7,3)   NULL,
  p_value          numeric(8,6)   NULL,
  cohens_d         numeric(7,4)   NULL,
  is_significant   boolean        NOT NULL DEFAULT false,
  is_powered       boolean        NOT NULL DEFAULT false,
  recommendation   text           NULL,

  -- Full result blob for audit / replay
  result_json      jsonb          NULL,

  -- Batch flag — true when this run came from /ab-test/batch
  is_batch         boolean        NOT NULL DEFAULT false,

  -- Lifecycle
  created_at       timestamptz    NOT NULL DEFAULT now(),
  updated_at       timestamptz    NOT NULL DEFAULT now()
);

ALTER TABLE public.experiment_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "experiment_runs_select_own"
  ON public.experiment_runs
  FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "experiment_runs_insert_service"
  ON public.experiment_runs
  FOR INSERT
  WITH CHECK (true);

CREATE POLICY "experiment_runs_update_own"
  ON public.experiment_runs
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Indexes for common query patterns
CREATE INDEX IF NOT EXISTS idx_experiment_runs_user_created
  ON public.experiment_runs (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_experiment_runs_experiment_id
  ON public.experiment_runs (experiment_id);

CREATE INDEX IF NOT EXISTS idx_experiment_runs_user_experiment
  ON public.experiment_runs (user_id, experiment_id, created_at DESC);

-- updated_at trigger
CREATE OR REPLACE FUNCTION public.set_experiment_runs_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_experiment_runs_updated_at
  BEFORE UPDATE ON public.experiment_runs
  FOR EACH ROW EXECUTE FUNCTION public.set_experiment_runs_updated_at();

COMMENT ON TABLE public.experiment_runs IS
  'Stores A/B test experiment metadata and aggregated statistical results. '
  'One row per experiment run; full result_json blob retained for audit.';

COMMENT ON COLUMN public.experiment_runs.experiment_id IS
  'Caller-supplied experiment identifier — not unique per row (experiments can have multiple runs).';

COMMENT ON COLUMN public.experiment_runs.variants_meta IS
  'JSONB array of {label: string, prompt: string, n: number} describing each variant.';

COMMENT ON COLUMN public.experiment_runs.result_json IS
  'Full serialized ABTestResult or BatchABTestResult for replay / export.';
