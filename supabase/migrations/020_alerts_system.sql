-- 020_alerts_system.sql
-- Real-Time Prompt Quality Alerts & Anomaly Detection System
-- Tables: alerts_config, alerts_log

-- ---------------------------------------------------------------------------
-- alerts_config — per-user alert threshold configuration
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.alerts_config (
  id            uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid           NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  alert_type    text           NOT NULL CHECK (alert_type IN (
                                 'score_drop',
                                 'dimension_regression',
                                 'tool_mismatch',
                                 'token_efficiency'
                               )),
  enabled       boolean        NOT NULL DEFAULT true,
  threshold     numeric(6,2)   NOT NULL DEFAULT 15.0,
  channel       text           NOT NULL DEFAULT 'in-app' CHECK (channel IN ('email', 'in-app', 'both')),
  created_at    timestamptz    NOT NULL DEFAULT now(),
  updated_at    timestamptz    NOT NULL DEFAULT now(),
  UNIQUE (user_id, alert_type)
);

ALTER TABLE public.alerts_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY "alerts_config_select_own"
  ON public.alerts_config
  FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "alerts_config_insert_own"
  ON public.alerts_config
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "alerts_config_update_own"
  ON public.alerts_config
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "alerts_config_delete_own"
  ON public.alerts_config
  FOR DELETE
  USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_alerts_config_user
  ON public.alerts_config (user_id, alert_type);

COMMENT ON TABLE public.alerts_config IS
  'Per-user configuration for prompt quality alert thresholds and channels. One row per (user_id, alert_type).';

-- ---------------------------------------------------------------------------
-- alerts_log — persisted alert events
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.alerts_log (
  id             uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid           NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  alert_type     text           NOT NULL CHECK (alert_type IN (
                                  'score_drop',
                                  'dimension_regression',
                                  'tool_mismatch',
                                  'token_efficiency'
                                )),
  triggered_at   timestamptz    NOT NULL DEFAULT now(),
  metadata       jsonb          NOT NULL DEFAULT '{}'::jsonb,
  dismissed_at   timestamptz    NULL,
  -- accuracy tracking: was_actioned = true if user improved prompt after alert
  was_actioned   boolean        NULL
);

ALTER TABLE public.alerts_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "alerts_log_select_own"
  ON public.alerts_log
  FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "alerts_log_insert_service"
  ON public.alerts_log
  FOR INSERT
  WITH CHECK (true);  -- service role inserts; RLS allows user reads

CREATE POLICY "alerts_log_update_own"
  ON public.alerts_log
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_alerts_log_user_triggered
  ON public.alerts_log (user_id, triggered_at DESC);

CREATE INDEX IF NOT EXISTS idx_alerts_log_user_type
  ON public.alerts_log (user_id, alert_type, triggered_at DESC);

CREATE INDEX IF NOT EXISTS idx_alerts_log_undismissed
  ON public.alerts_log (user_id, dismissed_at)
  WHERE dismissed_at IS NULL;

COMMENT ON TABLE public.alerts_log IS
  'Persisted alert events. metadata JSONB carries alert-type-specific context (scores, deltas, tool names, etc.).';

-- ---------------------------------------------------------------------------
-- Helper: default alert configs for a new user
-- Call from application layer after user creation if desired.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_default_alert_configs(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  INSERT INTO public.alerts_config (user_id, alert_type, enabled, threshold, channel)
  VALUES
    (p_user_id, 'score_drop',           true,  15.0, 'in-app'),
    (p_user_id, 'dimension_regression', true,  20.0, 'in-app'),
    (p_user_id, 'tool_mismatch',        true,   0.0, 'in-app'),
    (p_user_id, 'token_efficiency',     true, 2000.0, 'in-app')
  ON CONFLICT (user_id, alert_type) DO NOTHING;
END;
$$;

COMMENT ON FUNCTION public.create_default_alert_configs IS
  'Seeds default alert_config rows for a new user. Idempotent.';
