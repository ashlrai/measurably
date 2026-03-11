-- Fix: migration 008 creates dimension_duels but all code queries duels
ALTER TABLE IF EXISTS dimension_duels RENAME TO duels;

-- Add scoring_method to interactions
ALTER TABLE interactions ADD COLUMN IF NOT EXISTS scoring_method TEXT DEFAULT 'heuristic';

-- Supabase-based rate limiting table
CREATE TABLE IF NOT EXISTS rate_limit_entries (
  key TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  count INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (key, window_start)
);

-- RPC for atomic check-and-increment
CREATE OR REPLACE FUNCTION check_rate_limit(
  p_key TEXT,
  p_window_seconds INTEGER,
  p_max_requests INTEGER
) RETURNS TABLE(allowed BOOLEAN, remaining INTEGER) AS $$
DECLARE
  v_window_start TIMESTAMPTZ;
  v_count INTEGER;
BEGIN
  v_window_start := date_trunc('second', NOW()) - (EXTRACT(EPOCH FROM NOW())::INTEGER % p_window_seconds) * INTERVAL '1 second';

  -- Upsert and increment
  INSERT INTO rate_limit_entries (key, window_start, count)
  VALUES (p_key, v_window_start, 1)
  ON CONFLICT (key, window_start)
  DO UPDATE SET count = rate_limit_entries.count + 1
  RETURNING count INTO v_count;

  -- Clean up old entries (older than 2 windows)
  DELETE FROM rate_limit_entries
  WHERE window_start < NOW() - (p_window_seconds * 2) * INTERVAL '1 second';

  allowed := v_count <= p_max_requests;
  remaining := GREATEST(0, p_max_requests - v_count);
  RETURN NEXT;
END;
$$ LANGUAGE plpgsql;

-- CLI token storage
ALTER TABLE users ADD COLUMN IF NOT EXISTS cli_token_hash TEXT;
