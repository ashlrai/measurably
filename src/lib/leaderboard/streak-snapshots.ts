import type { SupabaseClient } from "@supabase/supabase-js";

type DatabaseError = {
  code?: string;
  message?: string;
};

export type DailyActivityRow = {
  user_id: string;
  date: string;
  total_prompts: number;
};

export type StreakSnapshot = {
  user_id: string;
  current_streak_days: number;
  max_streak_days: number;
  last_activity_date: string | null;
};

export type WeeklyStreakRow = {
  user_id: string;
  period_end: string | null;
  current_streak_days?: number | null;
};

const USER_QUERY_CHUNK_SIZE = 200;

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

function previousUTCDate(date: string): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() - 1);
  return value.toISOString().split("T")[0];
}

function todayUTC(): string {
  return new Date().toISOString().split("T")[0];
}

function clampAsOfDate(periodEnd: string | null, today: string): string {
  if (!periodEnd || periodEnd > today) return today;
  return periodEnd;
}

export function isMissingWeeklyStreakColumn(error: unknown): boolean {
  const dbError = (error ?? {}) as DatabaseError;
  return dbError.code === "42703"
    && (dbError.message ?? "").includes("current_streak_days");
}

export function isUnavailableStreakSnapshotRpc(error: unknown): boolean {
  const dbError = (error ?? {}) as DatabaseError;
  const missingFunction = dbError.code === "42883" || dbError.code === "PGRST202";
  return missingFunction
    && (dbError.message ?? "").includes("get_streak_snapshots_as_of");
}

/**
 * Derive a streak as of an explicit UTC date from content-free daily activity.
 * The current streak remains alive when the most recent activity was on the
 * requested date or the preceding date.
 */
export function calculateStreakSnapshot(
  userId: string,
  activityDates: string[],
  asOfDate: string
): StreakSnapshot {
  const dates = unique(activityDates.filter((date) => date <= asOfDate)).sort();
  if (dates.length === 0) {
    return {
      user_id: userId,
      current_streak_days: 0,
      max_streak_days: 0,
      last_activity_date: null,
    };
  }

  let currentRun = 1;
  let maxRun = 1;
  let latestRun = 1;

  for (let index = 1; index < dates.length; index += 1) {
    currentRun = previousUTCDate(dates[index]) === dates[index - 1]
      ? currentRun + 1
      : 1;
    maxRun = Math.max(maxRun, currentRun);
    if (index === dates.length - 1) latestRun = currentRun;
  }

  const lastActivityDate = dates[dates.length - 1];
  const isAlive = lastActivityDate === asOfDate
    || lastActivityDate === previousUTCDate(asOfDate);

  return {
    user_id: userId,
    current_streak_days: isAlive ? latestRun : 0,
    max_streak_days: maxRun,
    last_activity_date: lastActivityDate,
  };
}

async function loadDailyActivity(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  userIds: string[],
  throughDate: string
): Promise<DailyActivityRow[]> {
  const rows: DailyActivityRow[] = [];
  const distinctUserIds = unique(userIds);

  for (let offset = 0; offset < distinctUserIds.length; offset += USER_QUERY_CHUNK_SIZE) {
    const chunk = distinctUserIds.slice(offset, offset + USER_QUERY_CHUNK_SIZE);
    // Only aggregate metadata is read. Raw prompts and interaction content are
    // deliberately outside this compatibility path.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase.from("daily_metrics") as any)
      .select("user_id, date, total_prompts")
      .in("user_id", chunk)
      .lte("date", throughDate)
      .gt("total_prompts", 0)
      .order("date", { ascending: true });

    if (error) throw error;
    rows.push(...((data ?? []) as DailyActivityRow[]));
  }

  return rows;
}

function groupActivityDates(rows: DailyActivityRow[]): Map<string, string[]> {
  const datesByUser = new Map<string, string[]>();
  for (const row of rows) {
    if (row.total_prompts <= 0) continue;
    const dates = datesByUser.get(row.user_id) ?? [];
    dates.push(row.date);
    datesByUser.set(row.user_id, dates);
  }
  return datesByUser;
}

export async function deriveStreakSnapshotsAsOf(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  userIds: string[],
  asOfDate: string
): Promise<StreakSnapshot[]> {
  if (userIds.length === 0) return [];
  const activity = await loadDailyActivity(supabase, userIds, asOfDate);
  const datesByUser = groupActivityDates(activity);
  return unique(userIds).map((userId) =>
    calculateStreakSnapshot(userId, datesByUser.get(userId) ?? [], asOfDate)
  );
}

/**
 * Prefer the post-migration RPC. Only the exact missing-function signatures
 * fall back to direct metadata derivation during the deploy-before-DDL window.
 */
export async function loadStreakSnapshotsAsOf(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  userIds: string[],
  asOfDate: string
): Promise<{ snapshots: StreakSnapshot[]; persistedSnapshotColumnAvailable: boolean }> {
  if (userIds.length === 0) {
    return { snapshots: [], persistedSnapshotColumnAvailable: true };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.rpc as any)("get_streak_snapshots_as_of", {
    p_user_ids: unique(userIds),
    p_as_of_date: asOfDate,
  });

  if (!error) {
    return {
      snapshots: (data ?? []) as StreakSnapshot[],
      persistedSnapshotColumnAvailable: true,
    };
  }

  if (!isUnavailableStreakSnapshotRpc(error)) throw error;

  return {
    snapshots: await deriveStreakSnapshotsAsOf(supabase, userIds, asOfDate),
    persistedSnapshotColumnAvailable: false,
  };
}

/** Hydrate rows read from the pre-migration leaderboard schema. */
export async function hydrateWeeklyStreakSnapshots<T extends WeeklyStreakRow>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  rows: T[]
): Promise<Array<T & { current_streak_days: number }>> {
  if (rows.length === 0) return [];

  const today = todayUTC();
  const throughDate = rows.reduce((latest, row) => {
    const asOf = clampAsOfDate(row.period_end, today);
    return asOf > latest ? asOf : latest;
  }, "1970-01-01");
  const activity = await loadDailyActivity(
    supabase,
    rows.map((row) => row.user_id),
    throughDate
  );
  const datesByUser = groupActivityDates(activity);

  return rows.map((row) => {
    const asOfDate = clampAsOfDate(row.period_end, today);
    return {
      ...row,
      current_streak_days: calculateStreakSnapshot(
        row.user_id,
        datesByUser.get(row.user_id) ?? [],
        asOfDate
      ).current_streak_days,
    };
  });
}
