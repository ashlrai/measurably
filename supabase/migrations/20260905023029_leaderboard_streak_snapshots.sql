-- Canonical streak state and deterministic leaderboard-week snapshots.
--
-- daily_metrics is the source of truth for whether a user was active on a UTC
-- calendar day. public.streaks is a derived current-state cache, while
-- leaderboard_weeks.current_streak_days freezes the streak that was alive at
-- the end of that leaderboard period. Re-running an aggregation for an older
-- period therefore produces the same result even if the user's live streak has
-- since changed.

-- Publish the compatible weekly column first. This ordering is deliberate:
-- deployed code treats a missing snapshot RPC as the pre-migration state and
-- omits this field, which is safe once the column exists because its default is
-- zero. Publishing the RPC before the column would let the application infer
-- that the column is writable and could reintroduce the production 42703.
BEGIN;

ALTER TABLE public.leaderboard_weeks
  ADD COLUMN IF NOT EXISTS current_streak_days integer DEFAULT 0;

ALTER TABLE public.leaderboard_weeks
  ALTER COLUMN current_streak_days SET DEFAULT 0;

COMMENT ON COLUMN public.leaderboard_weeks.current_streak_days IS
  'Immutable activity streak snapshot as of period_end, derived from daily_metrics.';

COMMIT;

BEGIN;

-- Privileged trigger helpers belong in a non-exposed schema. The only public
-- function created by this migration is the read-only, service-role RPC below.
CREATE SCHEMA IF NOT EXISTS measurably_private;
REVOKE ALL ON SCHEMA measurably_private FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.streaks (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  current_streak_days integer NOT NULL DEFAULT 0,
  last_activity_date date,
  max_streak_days integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT streaks_current_nonnegative CHECK (current_streak_days >= 0),
  CONSTRAINT streaks_max_nonnegative CHECK (max_streak_days >= 0),
  CONSTRAINT streaks_max_covers_current CHECK (max_streak_days >= current_streak_days)
);

COMMENT ON TABLE public.streaks IS
  'Derived current and maximum UTC-day activity streaks. daily_metrics remains the source of truth.';
COMMENT ON COLUMN public.streaks.current_streak_days IS
  'Consecutive active UTC days ending today or yesterday; zero once the latest activity is older.';
COMMENT ON COLUMN public.streaks.last_activity_date IS
  'Most recent UTC date with daily_metrics.total_prompts greater than zero.';

CREATE INDEX IF NOT EXISTS idx_streaks_active_last_activity
  ON public.streaks (last_activity_date)
  WHERE current_streak_days > 0;

ALTER TABLE public.streaks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "streaks_select_own" ON public.streaks;
CREATE POLICY "streaks_select_own"
  ON public.streaks
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

REVOKE ALL ON TABLE public.streaks FROM anon, authenticated;
GRANT SELECT ON TABLE public.streaks TO authenticated;
REVOKE ALL ON TABLE public.streaks FROM service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.streaks TO service_role;

-- Return one deterministic streak snapshot for every requested user. An
-- activity run is a group of consecutive dates; the current streak is the run
-- ending on the requested date or the preceding date (the same grace rule used
-- by the runtime streak engine).
CREATE OR REPLACE FUNCTION public.get_streak_snapshots_as_of(
  p_user_ids uuid[],
  p_as_of_date date
)
RETURNS TABLE (
  user_id uuid,
  current_streak_days integer,
  max_streak_days integer,
  last_activity_date date
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
  WITH requested AS (
    SELECT DISTINCT requested_user_id AS user_id
    FROM unnest(COALESCE(p_user_ids, ARRAY[]::uuid[])) AS requested_user_id
    WHERE requested_user_id IS NOT NULL
  ),
  active_dates AS (
    SELECT metrics.user_id, metrics.date
    FROM public.daily_metrics AS metrics
    INNER JOIN requested USING (user_id)
    WHERE metrics.total_prompts > 0
      AND metrics.date <= p_as_of_date
    GROUP BY metrics.user_id, metrics.date
  ),
  numbered_dates AS (
    SELECT
      user_id,
      date,
      date - (row_number() OVER (PARTITION BY user_id ORDER BY date))::integer AS run_key
    FROM active_dates
  ),
  runs AS (
    SELECT
      user_id,
      max(date) AS run_end,
      count(*)::integer AS run_days
    FROM numbered_dates
    GROUP BY user_id, run_key
  ),
  latest_runs AS (
    SELECT DISTINCT ON (user_id)
      user_id,
      run_end,
      run_days
    FROM runs
    ORDER BY user_id, run_end DESC
  ),
  maximum_runs AS (
    SELECT user_id, max(run_days)::integer AS max_days
    FROM runs
    GROUP BY user_id
  )
  SELECT
    requested.user_id,
    CASE
      WHEN latest_runs.run_end >= p_as_of_date - 1 THEN latest_runs.run_days
      ELSE 0
    END::integer AS current_streak_days,
    COALESCE(maximum_runs.max_days, 0)::integer AS max_streak_days,
    latest_runs.run_end AS last_activity_date
  FROM requested
  LEFT JOIN latest_runs USING (user_id)
  LEFT JOIN maximum_runs USING (user_id);
$function$;

REVOKE ALL ON FUNCTION public.get_streak_snapshots_as_of(uuid[], date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_streak_snapshots_as_of(uuid[], date)
  TO service_role;

-- Rebuild one user's derived live cache. Kept private because callers should
-- mutate daily_metrics, never streak counters directly.
CREATE OR REPLACE FUNCTION measurably_private.rebuild_user_streak(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  snapshot record;
BEGIN
  SELECT *
  INTO snapshot
  FROM public.get_streak_snapshots_as_of(ARRAY[p_user_id], CURRENT_DATE);

  INSERT INTO public.streaks (
    user_id,
    current_streak_days,
    last_activity_date,
    max_streak_days,
    updated_at
  )
  VALUES (
    p_user_id,
    COALESCE(snapshot.current_streak_days, 0),
    snapshot.last_activity_date,
    COALESCE(snapshot.max_streak_days, 0),
    now()
  )
  ON CONFLICT (user_id) DO UPDATE
  SET current_streak_days = EXCLUDED.current_streak_days,
      last_activity_date = EXCLUDED.last_activity_date,
      max_streak_days = EXCLUDED.max_streak_days,
      updated_at = EXCLUDED.updated_at;
END;
$function$;

REVOKE ALL ON FUNCTION measurably_private.rebuild_user_streak(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Recompute only when the set of active days changes. Normal same-day prompt
-- increments leave total_prompts positive and do not rescan the user's history.
CREATE OR REPLACE FUNCTION measurably_private.sync_streak_from_daily_metrics()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  old_was_active boolean := false;
  new_is_active boolean := false;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    old_was_active := OLD.total_prompts > 0;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_is_active := NEW.total_prompts > 0;
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.user_id = NEW.user_id
     AND OLD.date = NEW.date
     AND old_was_active = new_is_active THEN
    RETURN NEW;
  END IF;

  IF TG_OP <> 'INSERT' AND old_was_active THEN
    PERFORM measurably_private.rebuild_user_streak(OLD.user_id);
  END IF;

  IF TG_OP <> 'DELETE'
     AND new_is_active
     AND (TG_OP = 'INSERT' OR OLD.user_id <> NEW.user_id OR NOT old_was_active) THEN
    PERFORM measurably_private.rebuild_user_streak(NEW.user_id);
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION measurably_private.sync_streak_from_daily_metrics()
  FROM PUBLIC, anon, authenticated, service_role;

COMMIT;

-- Commit the trigger DDL independently so its SHARE ROW EXCLUSIVE lock is not
-- retained through the historical backfills below. This keeps normal reads
-- and writes from waiting on unrelated data work.
BEGIN;

DROP TRIGGER IF EXISTS sync_streak_from_daily_metrics ON public.daily_metrics;
CREATE TRIGGER sync_streak_from_daily_metrics
AFTER INSERT OR UPDATE OR DELETE ON public.daily_metrics
FOR EACH ROW
EXECUTE FUNCTION measurably_private.sync_streak_from_daily_metrics();

COMMIT;

-- Populate the derived current-state cache from existing activity history.
-- This transaction only takes row locks on the new cache table; it does not
-- retain structural locks on daily_metrics or leaderboard_weeks.
BEGIN;

SELECT measurably_private.rebuild_user_streak(existing.user_id)
FROM (
  SELECT DISTINCT user_id
  FROM public.daily_metrics
  WHERE total_prompts > 0
) AS existing;

COMMIT;

-- Backfill every historical weekly row using its own period end, rather than
-- today's live streak state.
BEGIN;

DO $block$
DECLARE
  snapshot_period date;
BEGIN
  FOR snapshot_period IN
    SELECT DISTINCT period_end
    FROM public.leaderboard_weeks
    ORDER BY period_end
  LOOP
    UPDATE public.leaderboard_weeks AS leaderboard
    SET current_streak_days = snapshots.current_streak_days
    FROM public.get_streak_snapshots_as_of(
      ARRAY(
        SELECT period_rows.user_id
        FROM public.leaderboard_weeks AS period_rows
        WHERE period_rows.period_end = snapshot_period
      ),
      snapshot_period
    ) AS snapshots
    WHERE leaderboard.period_end = snapshot_period
      AND leaderboard.user_id = snapshots.user_id;
  END LOOP;
END;
$block$;

UPDATE public.leaderboard_weeks
SET current_streak_days = 0
WHERE current_streak_days IS NULL;

COMMIT;

-- Add and validate the check separately. VALIDATE CONSTRAINT does not need the
-- ACCESS EXCLUSIVE lock that would otherwise be retained through the backfill.
BEGIN;

ALTER TABLE public.leaderboard_weeks
  DROP CONSTRAINT IF EXISTS leaderboard_weeks_current_streak_nonnegative;
ALTER TABLE public.leaderboard_weeks
  ADD CONSTRAINT leaderboard_weeks_current_streak_nonnegative
  CHECK (current_streak_days >= 0) NOT VALID;

COMMIT;

ALTER TABLE public.leaderboard_weeks
  VALIDATE CONSTRAINT leaderboard_weeks_current_streak_nonnegative;

BEGIN;

ALTER TABLE public.leaderboard_weeks
  ALTER COLUMN current_streak_days SET NOT NULL;

COMMIT;
