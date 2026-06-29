-- 016_templates_spec_columns.sql
-- Extend prompt_templates to match the Template Library API spec:
--   name, raw_prompt, dimension_weights, is_public, usage_count
-- All additions are backward-compatible (IF NOT EXISTS / DEFAULT values).

-- Human-readable template name (alias for title; both columns coexist)
ALTER TABLE public.prompt_templates
  ADD COLUMN IF NOT EXISTS name text;

-- Copy existing title values into name so old rows are queryable by either column
UPDATE public.prompt_templates SET name = title WHERE name IS NULL;

-- Raw prompt text (the actual prompt body, capped at 10k chars in application layer)
ALTER TABLE public.prompt_templates
  ADD COLUMN IF NOT EXISTS raw_prompt text;

-- Copy existing template_text into raw_prompt for old rows
UPDATE public.prompt_templates SET raw_prompt = template_text WHERE raw_prompt IS NULL;

-- Per-dimension weight overrides stored as JSONB
-- e.g. {"specificity": 0.3, "contextEngineering": 0.2, ...}
ALTER TABLE public.prompt_templates
  ADD COLUMN IF NOT EXISTS dimension_weights jsonb DEFAULT '{}'::jsonb;

-- Public/private visibility flag (replaces is_premium for discoverability)
ALTER TABLE public.prompt_templates
  ADD COLUMN IF NOT EXISTS is_public boolean NOT NULL DEFAULT true;

-- Authoritative usage counter (separate from legacy times_used)
ALTER TABLE public.prompt_templates
  ADD COLUMN IF NOT EXISTS usage_count integer NOT NULL DEFAULT 0;

-- Sync legacy times_used → usage_count for existing rows
UPDATE public.prompt_templates SET usage_count = times_used WHERE usage_count = 0 AND times_used > 0;

-- Indexes for common query patterns
CREATE INDEX IF NOT EXISTS idx_prompt_templates_name
  ON public.prompt_templates (name);

CREATE INDEX IF NOT EXISTS idx_prompt_templates_is_public
  ON public.prompt_templates (is_public, usage_count DESC);

CREATE INDEX IF NOT EXISTS idx_prompt_templates_tags
  ON public.prompt_templates USING gin (tags);

CREATE INDEX IF NOT EXISTS idx_prompt_templates_user_created
  ON public.prompt_templates (user_id, created_at DESC);
