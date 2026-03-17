-- Temporary token bridge for Chrome extension OAuth.
-- Tokens are single-use (deleted after retrieval) and expire in 5 minutes.
-- No RLS needed — access is via service role only (server API routes).
CREATE TABLE IF NOT EXISTS extension_auth_tokens (
  id              uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  linking_token   text UNIQUE NOT NULL,          -- random UUID from extension
  access_token    text NOT NULL,                 -- Supabase JWT
  refresh_token   text NOT NULL,
  user_email      text,
  expires_at      timestamptz NOT NULL DEFAULT (now() + interval '5 minutes'),
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ON extension_auth_tokens (linking_token);
CREATE INDEX ON extension_auth_tokens (expires_at);  -- for cleanup queries
