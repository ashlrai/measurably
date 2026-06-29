-- Analytics comparisons table — stores clustering results from
-- POST /api/analytics/compare-dimensions for audit/replay and prompt similarity search.
CREATE TABLE IF NOT EXISTS analytics_comparisons (
  id              uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  created_at      timestamptz NOT NULL DEFAULT now(),

  -- Input snapshot
  prompt_count    integer NOT NULL,
  prompts         text[]  NOT NULL,           -- de-duplicated inputs
  overall_scores  numeric[] NOT NULL,         -- AES per prompt

  -- Clustering output (JSONB for flexibility)
  clusters        jsonb NOT NULL DEFAULT '[]',  -- ClusterResult[]
  duplicates_removed integer NOT NULL DEFAULT 0,

  -- Optional user association for personalised features
  user_id         uuid REFERENCES users(id) ON DELETE SET NULL,

  -- Metadata
  request_ip      text
);

-- Index for prompt-of-the-week queries (most recent first)
CREATE INDEX ON analytics_comparisons (created_at DESC);
-- Index for per-user history
CREATE INDEX ON analytics_comparisons (user_id, created_at DESC) WHERE user_id IS NOT NULL;
