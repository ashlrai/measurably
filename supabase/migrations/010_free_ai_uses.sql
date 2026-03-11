-- Free AI uses: 3 per week for free-tier users
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_free_uses_count INTEGER DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_free_uses_reset_at TIMESTAMPTZ DEFAULT NOW();
