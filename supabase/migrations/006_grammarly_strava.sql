-- 006_grammarly_strava.sql
-- Leaderboard, personal records, and suggestion telemetry

-- Anonymous leaderboard handles
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS leaderboard_handle text UNIQUE,
  ADD COLUMN IF NOT EXISTS leaderboard_opt_in boolean NOT NULL DEFAULT true;

-- Weekly leaderboard snapshots
CREATE TABLE IF NOT EXISTS public.leaderboard_weeks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period_start date NOT NULL,
  period_end date NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  handle text NOT NULL,
  avg_aes real NOT NULL,
  prompt_count integer NOT NULL,
  weighted_score real NOT NULL,
  rank integer,
  percentile real,
  tool_breakdown jsonb,
  dimension_snapshot jsonb,
  boost_count integer DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (period_start, user_id)
);

-- Anonymous boosts (kudos)
CREATE TABLE IF NOT EXISTS public.leaderboard_boosts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  given_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  leaderboard_week_id uuid NOT NULL REFERENCES public.leaderboard_weeks(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (given_by, leaderboard_week_id)
);

-- Personal records per dimension
CREATE TABLE IF NOT EXISTS public.personal_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  dimension text NOT NULL,
  record_score real NOT NULL,
  set_at timestamptz NOT NULL DEFAULT now(),
  tool text,
  previous_record real,
  UNIQUE (user_id, dimension)
);

-- Suggestion telemetry columns on interactions
ALTER TABLE public.interactions
  ADD COLUMN IF NOT EXISTS suggestion_shown boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS suggestion_accepted boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS suggestion_dimension text,
  ADD COLUMN IF NOT EXISTS score_before_suggestion real,
  ADD COLUMN IF NOT EXISTS score_after_suggestion real;

-- Indexes
CREATE INDEX IF NOT EXISTS idx_leaderboard_weeks_period ON public.leaderboard_weeks(period_start, period_end);
CREATE INDEX IF NOT EXISTS idx_leaderboard_weeks_rank ON public.leaderboard_weeks(period_start, rank);
CREATE INDEX IF NOT EXISTS idx_personal_records_user ON public.personal_records(user_id);
CREATE INDEX IF NOT EXISTS idx_boosts_week ON public.leaderboard_boosts(leaderboard_week_id);

-- RLS policies
ALTER TABLE public.leaderboard_weeks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leaderboard_boosts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.personal_records ENABLE ROW LEVEL SECURITY;

-- Leaderboard: everyone can see (anonymous handles only), only service role inserts
CREATE POLICY "Anyone can view leaderboard" ON public.leaderboard_weeks
  FOR SELECT TO authenticated USING (true);

-- Boosts: can see all, can insert own, no update/delete
CREATE POLICY "Anyone can view boosts" ON public.leaderboard_boosts
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "Users can give boosts" ON public.leaderboard_boosts
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = given_by);

-- Personal records: own rows only
CREATE POLICY "Users can view own records" ON public.personal_records
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Users can insert own records" ON public.personal_records
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can update own records" ON public.personal_records
  FOR UPDATE TO authenticated USING (auth.uid() = user_id);
