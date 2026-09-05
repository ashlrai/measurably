import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createClientMock = vi.hoisted(() => vi.fn());

vi.mock("@supabase/supabase-js", () => ({
  createClient: createClientMock,
}));

import { GET } from "../cron/aggregate-leaderboard/route";

const CRON_SECRET = "test-cron-secret";
const PERIOD_START = "2026-08-31";
const PERIOD_END = "2026-09-06";

function request(secret = CRON_SECRET) {
  return new NextRequest("http://localhost/api/cron/aggregate-leaderboard", {
    headers: { authorization: `Bearer ${secret}` },
  });
}

function thenableChain(value: unknown) {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "gte", "lte", "gt", "order"]) {
    chain[method] = vi.fn().mockReturnValue(chain);
  }
  chain.update = vi.fn().mockReturnValue(chain);
  chain.upsert = vi.fn().mockResolvedValue({ data: null, error: null });
  chain.then = (resolve: (result: unknown) => void) => resolve(value);
  return chain;
}

function makeClient(options: {
  rpcError?: { code: string; message: string } | null;
  rpcRows?: unknown[];
} = {}) {
  const leaderboard = thenableChain({ data: null, error: null });
  const dailyRows = [
    {
      user_id: "user-1",
      avg_pes: 84,
      total_prompts: 6,
      dimension_averages: { specificity: 80, tokenEfficiency: 88 },
    },
  ];
  const fallbackActivity = [
    { user_id: "user-1", date: "2026-09-04", total_prompts: 1 },
    { user_id: "user-1", date: "2026-09-05", total_prompts: 2 },
    { user_id: "user-1", date: "2026-09-06", total_prompts: 3 },
  ];
  let dailyMetricsCalls = 0;

  const client = {
    from: vi.fn((table: string) => {
      if (table === "users") {
        return thenableChain({
          data: [{ id: "user-1", leaderboard_handle: "steady-otter", leaderboard_opt_in: true }],
          error: null,
        });
      }
      if (table === "daily_metrics") {
        dailyMetricsCalls += 1;
        return thenableChain({
          data: dailyMetricsCalls === 1 ? dailyRows : fallbackActivity,
          error: null,
        });
      }
      if (table === "leaderboard_weeks") return leaderboard;
      return thenableChain({ data: null, error: null });
    }),
    rpc: vi.fn().mockResolvedValue({
      data: options.rpcRows ?? [{
        user_id: "user-1",
        current_streak_days: 3,
        max_streak_days: 3,
        last_activity_date: PERIOD_END,
      }],
      error: options.rpcError ?? null,
    }),
  };

  return { client, leaderboard };
}

describe("GET /api/cron/aggregate-leaderboard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-07T00:05:00.000Z"));
    process.env.CRON_SECRET = CRON_SECRET;
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
  });

  it("persists the deterministic period-end snapshot after the migration", async () => {
    const { client, leaderboard } = makeClient();
    createClientMock.mockReturnValue(client);

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(client.rpc).toHaveBeenCalledWith("get_streak_snapshots_as_of", {
      p_user_ids: ["user-1"],
      p_as_of_date: PERIOD_END,
    });
    expect(leaderboard.upsert).toHaveBeenCalledWith(
      [expect.objectContaining({
        user_id: "user-1",
        period_start: PERIOD_START,
        period_end: PERIOD_END,
        current_streak_days: 3,
      })],
      { onConflict: "user_id,period_start" }
    );
  });

  it("derives a meaningful streak but omits the unavailable column before migration", async () => {
    const { client, leaderboard } = makeClient({
      rpcError: {
        code: "PGRST202",
        message: "Could not find get_streak_snapshots_as_of in the schema cache",
      },
    });
    createClientMock.mockReturnValue(client);

    const response = await GET(request());

    expect(response.status).toBe(200);
    const upsertedRows = vi.mocked(leaderboard.upsert as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(upsertedRows[0]).not.toHaveProperty("current_streak_days");
    expect(client.from).toHaveBeenCalledWith("daily_metrics");
  });

  it("fails closed when the snapshot RPC returns an unrelated error", async () => {
    const { client, leaderboard } = makeClient({
      rpcError: { code: "42501", message: "permission denied" },
    });
    createClientMock.mockReturnValue(client);

    const response = await GET(request());

    expect(response.status).toBe(500);
    expect(leaderboard.upsert).not.toHaveBeenCalled();
  });

  it("rejects a missing cron secret", async () => {
    const { client } = makeClient();
    createClientMock.mockReturnValue(client);

    const response = await GET(new NextRequest("http://localhost/api/cron/aggregate-leaderboard"));

    expect(response.status).toBe(401);
    expect(createClientMock).not.toHaveBeenCalled();
  });
});
