-- Performance indexes for common query patterns

-- Composite index for fetching user interactions ordered by time (dashboard, sync route)
CREATE INDEX IF NOT EXISTS idx_interactions_user_timestamp
  ON interactions (user_id, timestamp DESC);

-- Index for daily_metrics lookups by user and date range
CREATE INDEX IF NOT EXISTS idx_daily_metrics_user_date
  ON daily_metrics (user_id, date DESC);

-- Index for sessions lookups by user and start time
CREATE INDEX IF NOT EXISTS idx_sessions_user_started
  ON sessions (user_id, started_at DESC);
