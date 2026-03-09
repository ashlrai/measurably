-- Schema alignment: add columns expected by edge functions
-- Fixes aggregate-daily and weekly-digest schema mismatches

-- daily_metrics: add dimension columns and best_pes for richer aggregation
ALTER TABLE public.daily_metrics
  ADD COLUMN IF NOT EXISTS best_pes real DEFAULT 0,
  ADD COLUMN IF NOT EXISTS dim_specificity real DEFAULT 0,
  ADD COLUMN IF NOT EXISTS dim_context_engineering real DEFAULT 0,
  ADD COLUMN IF NOT EXISTS dim_task_decomposition real DEFAULT 0,
  ADD COLUMN IF NOT EXISTS dim_iteration_quality real DEFAULT 0,
  ADD COLUMN IF NOT EXISTS dim_token_efficiency real DEFAULT 0,
  ADD COLUMN IF NOT EXISTS dim_output_specification real DEFAULT 0,
  ADD COLUMN IF NOT EXISTS computed_at timestamptz;

-- improvement_trends: add columns for richer weekly digest data
ALTER TABLE public.improvement_trends
  ADD COLUMN IF NOT EXISTS avg_pes real DEFAULT 0,
  ADD COLUMN IF NOT EXISTS prompt_count integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS metadata jsonb,
  ADD COLUMN IF NOT EXISTS computed_at timestamptz;

-- sessions: expand tool CHECK constraint to match extension content scripts
ALTER TABLE public.sessions DROP CONSTRAINT IF EXISTS sessions_tool_check;
ALTER TABLE public.sessions ADD CONSTRAINT sessions_tool_check
  CHECK (tool IN ('chatgpt', 'claude', 'copilot', 'cursor', 'gemini', 'grok', 'deepseek', 'perplexity', 'other'));
