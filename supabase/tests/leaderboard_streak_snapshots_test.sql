BEGIN;
SELECT plan(21);

SELECT has_table('public', 'streaks', 'streaks table exists');
SELECT has_column('public', 'leaderboard_weeks', 'current_streak_days', 'weekly snapshot column exists');
SELECT col_type_is(
  'public',
  'leaderboard_weeks',
  'current_streak_days',
  'integer',
  'weekly snapshot uses integer days'
);
SELECT col_not_null(
  'public',
  'leaderboard_weeks',
  'current_streak_days',
  'weekly snapshot is non-null'
);
SELECT col_default_is(
  'public',
  'leaderboard_weeks',
  'current_streak_days',
  '0',
  'weekly snapshot defaults to zero during compatible inserts'
);
SELECT ok(
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.streaks'::regclass),
  'RLS is enabled on streaks'
);
SELECT ok(
  has_table_privilege('authenticated', 'public.streaks', 'SELECT'),
  'authenticated users have table-level SELECT access'
);
SELECT ok(
  NOT has_table_privilege('service_role', 'public.streaks', 'DELETE'),
  'service role cannot delete derived streak state directly'
);
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.streaks', 'INSERT'),
  'authenticated users cannot insert derived streak state'
);
SELECT ok(
  has_function_privilege(
    'service_role',
    'public.get_streak_snapshots_as_of(uuid[],date)',
    'EXECUTE'
  ),
  'service role can execute the snapshot RPC'
);
SELECT ok(
  NOT has_function_privilege(
    'authenticated',
    'public.get_streak_snapshots_as_of(uuid[],date)',
    'EXECUTE'
  ),
  'authenticated users cannot execute the cross-user snapshot RPC'
);
SELECT ok(
  EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'measurably_private'),
  'private helper schema exists'
);
SELECT ok(
  NOT has_schema_privilege('authenticated', 'measurably_private', 'USAGE'),
  'authenticated users cannot access the private helper schema'
);

INSERT INTO auth.users (id, email)
VALUES ('00000000-0000-0000-0000-000000000036', 'streak-test@example.invalid');

INSERT INTO public.daily_metrics (user_id, date, total_prompts)
VALUES
  ('00000000-0000-0000-0000-000000000036', CURRENT_DATE - 5, 1),
  ('00000000-0000-0000-0000-000000000036', CURRENT_DATE - 4, 1),
  ('00000000-0000-0000-0000-000000000036', CURRENT_DATE - 3, 1),
  ('00000000-0000-0000-0000-000000000036', CURRENT_DATE - 1, 1),
  ('00000000-0000-0000-0000-000000000036', CURRENT_DATE, 1);

SELECT is(
  (SELECT current_streak_days FROM public.streaks WHERE user_id = '00000000-0000-0000-0000-000000000036'),
  2,
  'daily_metrics trigger derives the live two-day streak'
);
SELECT is(
  (SELECT max_streak_days FROM public.streaks WHERE user_id = '00000000-0000-0000-0000-000000000036'),
  3,
  'daily_metrics trigger retains the longest historical run'
);
SELECT is(
  (
    SELECT current_streak_days
    FROM public.get_streak_snapshots_as_of(
      ARRAY['00000000-0000-0000-0000-000000000036'::uuid],
      CURRENT_DATE
    )
  ),
  2,
  'snapshot RPC derives the same current streak as of today'
);
SELECT is(
  (
    SELECT current_streak_days
    FROM public.get_streak_snapshots_as_of(
      ARRAY['00000000-0000-0000-0000-000000000036'::uuid],
      CURRENT_DATE - 2
    )
  ),
  3,
  'snapshot RPC deterministically reconstructs a historical period end'
);
SELECT is(
  (
    SELECT current_streak_days
    FROM public.get_streak_snapshots_as_of(
      ARRAY['00000000-0000-0000-0000-000000000099'::uuid],
      CURRENT_DATE
    )
  ),
  0,
  'snapshot RPC returns zero for a requested user without activity'
);

DELETE FROM public.daily_metrics
WHERE user_id = '00000000-0000-0000-0000-000000000036'
  AND date = CURRENT_DATE;

SELECT is(
  (SELECT current_streak_days FROM public.streaks WHERE user_id = '00000000-0000-0000-0000-000000000036'),
  1,
  'deleting an activity day recomputes the derived cache'
);
SELECT throws_ok(
  $$UPDATE public.streaks
    SET current_streak_days = -1
    WHERE user_id = '00000000-0000-0000-0000-000000000036'$$,
  '23514',
  NULL,
  'negative streaks violate the table constraint'
);
SELECT is(
  (
    SELECT count(*)::integer
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'streaks'
      AND policyname = 'streaks_select_own'
  ),
  1,
  'exactly one owner-read policy protects streaks'
);

SELECT * FROM finish();
ROLLBACK;
