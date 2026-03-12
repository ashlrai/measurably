-- Separate budget for LLM scoring (10/day free, unlimited Pro)
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_score_uses_count INTEGER DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_score_uses_reset_at TIMESTAMPTZ DEFAULT NOW();
