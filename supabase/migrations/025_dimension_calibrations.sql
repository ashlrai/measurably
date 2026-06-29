-- 025_dimension_calibrations.sql
-- Dimension-Specific Scoring Calibration Engine
--
-- Tables:
--   calibration_samples       — user-labeled prompt ground-truth data
--   dimension_calibrations    — per-dimension calibration vectors keyed by user_id + analyzer_version
--
-- Supports both bulk import and one-at-a-time feedback ingestion.
-- Calibration vectors store histogram, z-score shifts, and confidence intervals
-- for applying personalized score offsets at score time.

-- ---------------------------------------------------------------------------
-- 1. calibration_samples — ground-truth labeled prompts
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.calibration_samples (
  id                  uuid          PRIMARY KEY DEFAULT gen_random_uuid(),

  -- NULL means anonymous / global calibration pool
  user_id             uuid          NULL REFERENCES auth.users (id) ON DELETE SET NULL,

  -- The raw prompt text that was labeled
  raw_prompt          text          NOT NULL CHECK (char_length(raw_prompt) > 0 AND char_length(raw_prompt) <= 10000),

  -- Heuristic scores at capture time (snapshot, keyed by dimension)
  heuristic_scores    jsonb         NOT NULL DEFAULT '{}'::jsonb,

  -- User-perceived quality labels per dimension
  -- Each value must be: 'poor' | 'fair' | 'good' | 'excellent'
  user_labels         jsonb         NOT NULL DEFAULT '{}'::jsonb,

  -- The analyzer version active when this sample was captured
  analyzer_version    text          NOT NULL DEFAULT '1.0.0',

  -- Whether this sample was added via bulk import (true) or single feedback (false)
  is_bulk             boolean       NOT NULL DEFAULT false,

  created_at          timestamptz   NOT NULL DEFAULT now()
);

-- Fast user-scoped queries for calibration computation
CREATE INDEX IF NOT EXISTS idx_calibration_samples_user
  ON public.calibration_samples (user_id, analyzer_version, created_at DESC);

-- Global pool queries (NULL user_id)
CREATE INDEX IF NOT EXISTS idx_calibration_samples_global
  ON public.calibration_samples (analyzer_version, created_at DESC)
  WHERE user_id IS NULL;

ALTER TABLE public.calibration_samples ENABLE ROW LEVEL SECURITY;

CREATE POLICY "calibration_samples_service_all"
  ON public.calibration_samples
  FOR ALL
  USING (true)
  WITH CHECK (true);

COMMENT ON TABLE public.calibration_samples IS
  'Ground-truth labeled prompts used to compute per-dimension calibration vectors. '
  'Each row pairs a raw prompt with heuristic scores and user-perceived quality labels.';

COMMENT ON COLUMN public.calibration_samples.user_labels IS
  'JSON object mapping DimensionKey → quality label. '
  'Valid labels: "poor" | "fair" | "good" | "excellent".';

COMMENT ON COLUMN public.calibration_samples.heuristic_scores IS
  'Snapshot of the heuristic analyzer scores at time of capture. '
  'Stored so calibration can be recomputed without re-scoring.';

-- ---------------------------------------------------------------------------
-- 2. dimension_calibrations — per-dimension calibration vectors
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.dimension_calibrations (
  id                  uuid          PRIMARY KEY DEFAULT gen_random_uuid(),

  -- NULL = generic/global calibration; non-NULL = personalized for this user
  user_id             uuid          NULL REFERENCES auth.users (id) ON DELETE CASCADE,

  -- Which analyzer version these calibration vectors apply to
  analyzer_version    text          NOT NULL DEFAULT '1.0.0',

  -- Which scoring dimension this calibration row covers
  dimension           text          NOT NULL
                        CHECK (dimension IN (
                          'specificity', 'contextEngineering', 'taskDecomposition',
                          'iterationQuality', 'tokenEfficiency', 'outputSpecification'
                        )),

  -- Number of labeled samples used to compute this calibration
  sample_count        integer       NOT NULL DEFAULT 0 CHECK (sample_count >= 0),

  -- Score histogram: binned distribution of heuristic scores for each quality label.
  -- Structure: { poor: number[], fair: number[], good: number[], excellent: number[] }
  -- Each array contains the raw heuristic scores for samples with that label.
  histogram           jsonb         NOT NULL DEFAULT '{}'::jsonb,

  -- Per-bin statistics: mean, median, std_dev of heuristic scores within each quality bin
  -- Structure: { poor: {mean, median, std_dev, count}, fair: {...}, ... }
  bin_stats           jsonb         NOT NULL DEFAULT '{}'::jsonb,

  -- The calibration offset to apply at score time.
  -- Positive = heuristic tends to underestimate; negative = overestimate.
  -- Example: +8.0 means "add 8 points to heuristic score for this dimension"
  score_offset        numeric(6,2)  NOT NULL DEFAULT 0.0,

  -- Standard error of the offset estimate (confidence)
  offset_std_error    numeric(6,2)  NOT NULL DEFAULT 0.0,

  -- 95% confidence interval: [lower_bound, upper_bound]
  confidence_interval jsonb         NOT NULL DEFAULT '{"lower": 0, "upper": 0}'::jsonb,

  -- Z-score normalization parameters: mean and std_dev of heuristic scores in training set
  z_score_mean        numeric(6,2)  NOT NULL DEFAULT 50.0,
  z_score_std_dev     numeric(6,2)  NOT NULL DEFAULT 15.0,

  -- Precision and recall at 'good' threshold (score >= 70 == "good or excellent")
  precision_at_good   numeric(5,4)  NULL CHECK (precision_at_good BETWEEN 0 AND 1),
  recall_at_good      numeric(5,4)  NULL CHECK (recall_at_good BETWEEN 0 AND 1),

  -- Suggested parameter tweak for the analyzer (human-readable, informational)
  suggested_tweak     text          NULL,

  -- Whether this calibration is deemed "confident" enough to apply automatically
  -- (requires sample_count >= 10 and offset_std_error < 15)
  is_confident        boolean       NOT NULL DEFAULT false,

  computed_at         timestamptz   NOT NULL DEFAULT now(),
  created_at          timestamptz   NOT NULL DEFAULT now(),
  updated_at          timestamptz   NOT NULL DEFAULT now()
);

-- One row per (user_id, analyzer_version, dimension) — upsert target
CREATE UNIQUE INDEX IF NOT EXISTS idx_dimension_calibrations_key
  ON public.dimension_calibrations (user_id, analyzer_version, dimension)
  WHERE user_id IS NOT NULL;

-- Global calibration index (NULL user)
CREATE UNIQUE INDEX IF NOT EXISTS idx_dimension_calibrations_global
  ON public.dimension_calibrations (analyzer_version, dimension)
  WHERE user_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_dimension_calibrations_user
  ON public.dimension_calibrations (user_id, computed_at DESC);

ALTER TABLE public.dimension_calibrations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "dimension_calibrations_service_all"
  ON public.dimension_calibrations
  FOR ALL
  USING (true)
  WITH CHECK (true);

COMMENT ON TABLE public.dimension_calibrations IS
  'Per-dimension calibration vectors keyed by (user_id, analyzer_version, dimension). '
  'Stores histogram, z-score parameters, confidence intervals, and score offsets '
  'that are applied at scoring time to correct systematic bias in the heuristic analyzers.';

COMMENT ON COLUMN public.dimension_calibrations.score_offset IS
  'Additive correction to apply to the raw heuristic score for this dimension. '
  'Positive = heuristic underestimates (add points); negative = overestimates (subtract).';

COMMENT ON COLUMN public.dimension_calibrations.is_confident IS
  'True when sample_count >= 10 and offset_std_error < 15. '
  'Only confident calibrations are applied automatically at score time.';
