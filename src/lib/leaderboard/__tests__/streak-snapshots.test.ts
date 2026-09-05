import { describe, expect, it, vi } from "vitest";
import {
  calculateStreakSnapshot,
  hydrateWeeklyStreakSnapshots,
  isMissingWeeklyStreakColumn,
  isUnavailableStreakSnapshotRpc,
  loadStreakSnapshotsAsOf,
} from "../streak-snapshots";

function dailyMetricsClient(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.select = vi.fn().mockReturnValue(chain);
  chain.in = vi.fn().mockReturnValue(chain);
  chain.lte = vi.fn().mockReturnValue(chain);
  chain.gt = vi.fn().mockReturnValue(chain);
  chain.order = vi.fn().mockResolvedValue({ data: rows, error: null });
  return {
    from: vi.fn().mockReturnValue(chain),
    rpc: vi.fn(),
  };
}

describe("calculateStreakSnapshot", () => {
  it("computes live and maximum runs from unsorted duplicate dates", () => {
    const snapshot = calculateStreakSnapshot(
      "user-1",
      ["2026-09-04", "2026-09-01", "2026-09-03", "2026-09-01", "2026-08-29"],
      "2026-09-05"
    );

    expect(snapshot).toEqual({
      user_id: "user-1",
      current_streak_days: 2,
      max_streak_days: 2,
      last_activity_date: "2026-09-04",
    });
  });

  it("returns a broken current streak without losing the historical maximum", () => {
    const snapshot = calculateStreakSnapshot(
      "user-1",
      ["2026-08-28", "2026-08-29", "2026-08-30"],
      "2026-09-05"
    );

    expect(snapshot.current_streak_days).toBe(0);
    expect(snapshot.max_streak_days).toBe(3);
    expect(snapshot.last_activity_date).toBe("2026-08-30");
  });

  it("ignores activity after the requested historical period end", () => {
    const snapshot = calculateStreakSnapshot(
      "user-1",
      ["2026-09-01", "2026-09-02", "2026-09-03"],
      "2026-09-02"
    );

    expect(snapshot.current_streak_days).toBe(2);
    expect(snapshot.last_activity_date).toBe("2026-09-02");
  });
});

describe("schema compatibility guards", () => {
  it("matches only the intended missing weekly column", () => {
    expect(isMissingWeeklyStreakColumn({
      code: "42703",
      message: "column leaderboard_weeks.current_streak_days does not exist",
    })).toBe(true);
    expect(isMissingWeeklyStreakColumn({ code: "42703", message: "other column" })).toBe(false);
    expect(isMissingWeeklyStreakColumn({ code: "42501", message: "permission denied" })).toBe(false);
  });

  it("matches only the intended missing snapshot RPC", () => {
    expect(isUnavailableStreakSnapshotRpc({
      code: "PGRST202",
      message: "Could not find get_streak_snapshots_as_of in the schema cache",
    })).toBe(true);
    expect(isUnavailableStreakSnapshotRpc({ code: "PGRST202", message: "other function" })).toBe(false);
    expect(isUnavailableStreakSnapshotRpc({ code: "42501", message: "permission denied" })).toBe(false);
  });
});

describe("loadStreakSnapshotsAsOf", () => {
  it("uses persisted RPC snapshots when the migration is present", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [{
        user_id: "user-1",
        current_streak_days: 4,
        max_streak_days: 9,
        last_activity_date: "2026-09-04",
      }],
      error: null,
    });
    const client = { rpc, from: vi.fn() };

    const result = await loadStreakSnapshotsAsOf(client as never, ["user-1"], "2026-09-05");

    expect(result.persistedSnapshotColumnAvailable).toBe(true);
    expect(result.snapshots[0].current_streak_days).toBe(4);
    expect(client.from).not.toHaveBeenCalled();
  });

  it("falls back to content-free daily metrics only when the RPC is absent", async () => {
    const client = dailyMetricsClient([
      { user_id: "user-1", date: "2026-09-03", total_prompts: 2 },
      { user_id: "user-1", date: "2026-09-04", total_prompts: 1 },
    ]);
    client.rpc.mockResolvedValue({
      data: null,
      error: {
        code: "PGRST202",
        message: "Could not find get_streak_snapshots_as_of in the schema cache",
      },
    });

    const result = await loadStreakSnapshotsAsOf(client as never, ["user-1"], "2026-09-05");

    expect(result.persistedSnapshotColumnAvailable).toBe(false);
    expect(result.snapshots[0].current_streak_days).toBe(2);
    expect(client.from).toHaveBeenCalledWith("daily_metrics");
  });

  it("fails closed for non-compatibility RPC errors", async () => {
    const client = dailyMetricsClient([]);
    client.rpc.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "permission denied" },
    });

    await expect(
      loadStreakSnapshotsAsOf(client as never, ["user-1"], "2026-09-05")
    ).rejects.toMatchObject({ code: "42501" });
    expect(client.from).not.toHaveBeenCalled();
  });
});

describe("hydrateWeeklyStreakSnapshots", () => {
  it("derives each historical row using its own period end", async () => {
    const client = dailyMetricsClient([
      { user_id: "user-1", date: "2026-08-31", total_prompts: 1 },
      { user_id: "user-1", date: "2026-09-01", total_prompts: 1 },
      { user_id: "user-1", date: "2026-09-03", total_prompts: 1 },
      { user_id: "user-1", date: "2026-09-04", total_prompts: 1 },
    ]);

    const rows = await hydrateWeeklyStreakSnapshots(client as never, [
      { user_id: "user-1", period_end: "2026-09-01" },
      { user_id: "user-1", period_end: "2026-09-05" },
    ]);

    expect(rows.map((row) => row.current_streak_days)).toEqual([2, 2]);
  });
});
