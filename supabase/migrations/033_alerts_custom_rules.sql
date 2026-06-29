-- 033_alerts_custom_rules.sql
-- Advanced Alert Rule Builder + Custom Thresholds
-- Table: alerts_custom_rules
--
-- Stores user-defined multi-condition alert rules. Rules use flat boolean
-- logic (AND/OR/NOT, no nesting) over prompt dimension scores and lookback
-- windows.  Conditions are stored as a JSONB array; the rule_logic field
-- records the top-level combinator ("AND" | "OR").

-- ---------------------------------------------------------------------------
-- alerts_custom_rules
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.alerts_custom_rules (
  rule_id              uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid          NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  -- Human-readable label for the rule
  name                 text          NOT NULL DEFAULT '',

  -- Top-level combinator joining conditions: "AND" | "OR"
  rule_logic           text          NOT NULL DEFAULT 'AND'
                         CHECK (rule_logic IN ('AND', 'OR')),

  -- JSONB array of condition objects.  Each element has shape:
  -- {
  --   "metric":    "specificity" | "contextEngineering" | "taskDecomposition" |
  --                "iterationQuality" | "tokenEfficiency" | "outputSpecification" |
  --                "overall" | "tokenCount",
  --   "operator":  "<" | "<=" | ">" | ">=" | "drop_gt",
  --   "value":     number,
  --   "lookback":  "1d" | "7d" | "30d",   -- used for drop_gt operator
  --   "negate":    boolean                 -- optional NOT modifier
  -- }
  conditions           jsonb         NOT NULL DEFAULT '[]'::jsonb,

  -- Where to send the alert when the rule fires
  notification_channel text          NOT NULL DEFAULT 'in-app'
                         CHECK (notification_channel IN ('email', 'in-app', 'both')),

  -- Whether the rule is active
  enabled              boolean       NOT NULL DEFAULT true,

  -- Optional: which built-in template this rule was forked from
  template_id          text          NULL,

  created_at           timestamptz   NOT NULL DEFAULT now(),
  updated_at           timestamptz   NOT NULL DEFAULT now()
);

ALTER TABLE public.alerts_custom_rules ENABLE ROW LEVEL SECURITY;

CREATE POLICY "custom_rules_select_own"
  ON public.alerts_custom_rules
  FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "custom_rules_insert_own"
  ON public.alerts_custom_rules
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "custom_rules_update_own"
  ON public.alerts_custom_rules
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "custom_rules_delete_own"
  ON public.alerts_custom_rules
  FOR DELETE
  USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_custom_rules_user
  ON public.alerts_custom_rules (user_id, enabled, updated_at DESC);

COMMENT ON TABLE public.alerts_custom_rules IS
  'User-defined multi-condition alert rules for Pro+ subscribers. Conditions are flat AND/OR boolean expressions over prompt dimension scores and lookback windows.';

COMMENT ON COLUMN public.alerts_custom_rules.conditions IS
  'JSONB array of condition objects: {metric, operator, value, lookback?, negate?}';
