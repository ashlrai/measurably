/**
 * Tests for the Competitive Duel Matchmaking & Skill-Based Bracketing System
 *
 * Covers:
 *  - Pure Elo math (expectedScore, kFactor, computeEloUpdate)
 *  - Bracket generation (generateSeedPairs, buildBracket)
 *  - POST /api/duels/matchmaking
 *  - GET /api/duels/tournaments
 *  - POST /api/duels/[id]/accept
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Pure library tests (no I/O)
// ---------------------------------------------------------------------------

import {
  expectedScore,
  kFactor,
  computeEloUpdate,
  generateSeedPairs,
  buildBracket,
  ELO_INITIAL,
  ELO_K_FLOOR,
  ELO_K_CEIL,
  ELO_PROVISIONAL_GAMES,
} from "@/lib/leaderboard/duel-matchmaking";

describe("expectedScore", () => {
  it("returns 0.5 for equal Elo ratings", () => {
    expect(expectedScore(1500, 1500)).toBeCloseTo(0.5);
  });

  it("returns > 0.5 when player A has higher Elo", () => {
    expect(expectedScore(1600, 1400)).toBeGreaterThan(0.5);
  });

  it("returns < 0.5 when player A has lower Elo", () => {
    expect(expectedScore(1400, 1600)).toBeLessThan(0.5);
  });

  it("approaches 1 with huge Elo advantage", () => {
    expect(expectedScore(2500, 1000)).toBeCloseTo(1, 1);
  });

  it("is symmetric: expA + expB ≈ 1", () => {
    const eA = expectedScore(1550, 1450);
    const eB = expectedScore(1450, 1550);
    expect(eA + eB).toBeCloseTo(1);
  });
});

describe("kFactor", () => {
  it(`returns ${ELO_K_CEIL} for provisional players (< ${ELO_PROVISIONAL_GAMES} games)`, () => {
    expect(kFactor(0)).toBe(ELO_K_CEIL);
    expect(kFactor(ELO_PROVISIONAL_GAMES - 1)).toBe(ELO_K_CEIL);
  });

  it(`returns ${ELO_K_FLOOR} for established players (>= ${ELO_PROVISIONAL_GAMES} games)`, () => {
    expect(kFactor(ELO_PROVISIONAL_GAMES)).toBe(ELO_K_FLOOR);
    expect(kFactor(100)).toBe(ELO_K_FLOOR);
  });
});

describe("computeEloUpdate", () => {
  const eloA = 1500;
  const eloB = 1500;

  it("winner gains Elo, loser loses Elo", () => {
    const { deltaA, deltaB } = computeEloUpdate(eloA, eloB, 5, 5, "win");
    expect(deltaA).toBeGreaterThan(0);
    expect(deltaB).toBeLessThan(0);
  });

  it("delta magnitudes are within K-factor bounds", () => {
    const { deltaA } = computeEloUpdate(eloA, eloB, 5, 5, "win");
    expect(Math.abs(deltaA)).toBeLessThanOrEqual(ELO_K_CEIL);
  });

  it("draw from equal Elo produces ~0 delta", () => {
    const { deltaA, deltaB } = computeEloUpdate(eloA, eloB, 5, 5, "draw");
    expect(deltaA).toBe(0);
    expect(deltaB).toBe(0);
  });

  it("underdog win produces larger delta than favourite win", () => {
    // underdog A (1300) beats favourite B (1700)
    const { deltaA: underdogDelta } = computeEloUpdate(1300, 1700, 5, 5, "win");
    // favourite A (1700) beats underdog B (1300)
    const { deltaA: favouriteDelta } = computeEloUpdate(1700, 1300, 5, 5, "win");
    expect(underdogDelta).toBeGreaterThan(favouriteDelta);
  });

  it("provisional player has higher K than established player", () => {
    // Both at 1500; newbie (0 games) vs veteran (100 games)
    const { deltaA: newbieDelta } = computeEloUpdate(1500, 1500, 0, 100, "win");
    const { deltaA: veteranDelta } = computeEloUpdate(1500, 1500, 100, 0, "win");
    expect(Math.abs(newbieDelta)).toBeGreaterThan(Math.abs(veteranDelta));
  });

  it("loss reverses the delta signs", () => {
    const { deltaA: winDelta } = computeEloUpdate(eloA, eloB, 5, 5, "win");
    const { deltaA: lossDelta } = computeEloUpdate(eloA, eloB, 5, 5, "loss");
    expect(winDelta).toBeGreaterThan(0);
    expect(lossDelta).toBeLessThan(0);
  });

  it("new Elo values are applied correctly", () => {
    const { newEloA, newEloB, deltaA, deltaB } = computeEloUpdate(eloA, eloB, 5, 5, "win");
    expect(newEloA).toBe(eloA + deltaA);
    expect(newEloB).toBe(eloB + deltaB);
  });

  it("ELO_INITIAL is 1500", () => {
    expect(ELO_INITIAL).toBe(1500);
  });
});

// ---------------------------------------------------------------------------
// Bracket generation
// ---------------------------------------------------------------------------

describe("generateSeedPairs", () => {
  it("pairs 2 players as [1, 2]", () => {
    expect(generateSeedPairs(2)).toEqual([[1, 2]]);
  });

  it("pairs 4 players correctly (1v4, 2v3)", () => {
    expect(generateSeedPairs(4)).toEqual([[1, 4], [2, 3]]);
  });

  it("assigns BYEs (-1) for non-power-of-2 counts", () => {
    const pairs = generateSeedPairs(3);
    const hasBye = pairs.some(([, b]) => b === -1);
    expect(hasBye).toBe(true);
  });

  it("returns (bracket/2) pairs for power-of-2 N", () => {
    expect(generateSeedPairs(8)).toHaveLength(4);
    expect(generateSeedPairs(16)).toHaveLength(8);
  });

  it("seed 1 always faces the highest seed in round 1", () => {
    const pairs8 = generateSeedPairs(8);
    expect(pairs8[0]).toEqual([1, 8]);
  });

  it("throws for fewer than 2 participants", () => {
    expect(() => generateSeedPairs(1)).toThrow();
    expect(() => generateSeedPairs(0)).toThrow();
  });
});

describe("buildBracket", () => {
  const participants4 = ["u1", "u2", "u3", "u4"]; // ordered by Elo desc

  it("returns correct number of rounds for 4 players (2 rounds)", () => {
    const rounds = buildBracket(participants4, "t1");
    expect(rounds).toHaveLength(2);
  });

  it("round 1 has 2 matches for 4 players", () => {
    const rounds = buildBracket(participants4, "t1");
    expect(rounds[0].matches).toHaveLength(2);
  });

  it("round 1 first match pairs seed 1 vs seed 4", () => {
    const rounds = buildBracket(participants4, "t1");
    const m = rounds[0].matches[0];
    expect(m.seed_a).toBe(1);
    expect(m.seed_b).toBe(4);
    expect(m.player_a_id).toBe("u1");
    expect(m.player_b_id).toBe("u4");
  });

  it("final round has 1 match", () => {
    const rounds = buildBracket(participants4, "t1");
    const final = rounds[rounds.length - 1];
    expect(final.matches).toHaveLength(1);
  });

  it("match IDs include tournament ID prefix", () => {
    const rounds = buildBracket(participants4, "tour-xyz");
    expect(rounds[0].matches[0].match_id).toMatch(/^tour-xyz/);
  });

  it("BYE match is auto-won by the seeded player", () => {
    // 3 participants → one BYE
    const rounds = buildBracket(["u1", "u2", "u3"], "t2");
    const byeMatch = rounds[0].matches.find((m) => m.status === "bye");
    expect(byeMatch).toBeDefined();
    expect(byeMatch!.winner_id).toBe(byeMatch!.player_a_id);
  });

  it("subsequent rounds have null player IDs (filled in at runtime)", () => {
    const rounds = buildBracket(participants4, "t1");
    const round2 = rounds[1];
    for (const m of round2.matches) {
      expect(m.player_a_id).toBeNull();
      expect(m.player_b_id).toBeNull();
    }
  });

  it("throws for fewer than 2 participants", () => {
    expect(() => buildBracket(["u1"], "t1")).toThrow();
  });

  it("throws for more than 64 participants", () => {
    const tooMany = Array.from({ length: 65 }, (_, i) => `u${i}`);
    expect(() => buildBracket(tooMany, "t1")).toThrow();
  });

  it("round numbers are sequential starting at 1", () => {
    const rounds = buildBracket(["u1", "u2", "u3", "u4", "u5", "u6", "u7", "u8"], "t1");
    rounds.forEach((r, idx) => {
      expect(r.round_number).toBe(idx + 1);
    });
  });
});

// ---------------------------------------------------------------------------
// API route tests
// ---------------------------------------------------------------------------

// Mocks
vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 9 }),
}));

const fakeAuth = { getUser: vi.fn() };
const fakeFrom = vi.fn();

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({ auth: fakeAuth, from: fakeFrom })),
}));

vi.mock("@/lib/leaderboard/duel-matchmaking", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/leaderboard/duel-matchmaking")>();
  return {
    ...actual,
    getOrCreateEloProfile: vi.fn(),
    findMatchCandidates: vi.fn(),
    getMatchHistory: vi.fn(),
    applyEloUpdate: vi.fn(),
  };
});

import { rateLimitDb } from "@/lib/rate-limit-db";
import {
  getOrCreateEloProfile,
  findMatchCandidates,
  getMatchHistory,
  applyEloUpdate,
} from "@/lib/leaderboard/duel-matchmaking";

import { POST as matchmakingPOST } from "@/app/api/duels/matchmaking/route";
import { GET as tournamentsGET } from "@/app/api/duels/tournaments/route";
import { POST as acceptPOST } from "@/app/api/duels/[id]/accept/route";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRequest(
  url: string,
  method: "GET" | "POST" = "POST",
  body?: Record<string, unknown>,
  token = "valid-token"
): NextRequest {
  return new NextRequest(url, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "x-forwarded-for": "127.0.0.1",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function setupAuthSuccess(userId = "user-1") {
  fakeAuth.getUser.mockResolvedValue({ data: { user: { id: userId } }, error: null });
}

function setupAuthFailure() {
  fakeAuth.getUser.mockResolvedValue({ data: { user: null }, error: { message: "invalid" } });
}

// Supabase from() chain builder
function makeChain(returnData: unknown, returnError: unknown = null) {
  const chain: Record<string, unknown> = {};
  const terminal = { data: returnData, error: returnError };
  const methods = ["select", "insert", "update", "upsert", "eq", "neq", "gte", "lte",
                   "in", "or", "is", "not", "order", "limit", "maybeSingle", "single"];
  for (const m of methods) {
    chain[m] = vi.fn(() => chain);
  }
  // Terminal calls return the terminal value
  (chain.maybeSingle as ReturnType<typeof vi.fn>).mockResolvedValue(terminal);
  (chain.single as ReturnType<typeof vi.fn>).mockResolvedValue(terminal);
  // Make the chain itself thenable (for await on insert/update)
  (chain as unknown as { then: Promise<unknown>["then"] }).then = ((
    resolve?: ((v: unknown) => unknown) | null
  ) => Promise.resolve(terminal).then(resolve)) as Promise<unknown>["then"];
  return chain;
}

// ---------------------------------------------------------------------------
// POST /api/duels/matchmaking
// ---------------------------------------------------------------------------

describe("POST /api/duels/matchmaking", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 9 });
  });

  it("returns 401 when no auth header", async () => {
    const req = new NextRequest("http://localhost/api/duels/matchmaking", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dimension: "overall" }),
    });
    const res = await matchmakingPOST(req);
    expect(res.status).toBe(401);
  });

  it("returns 401 for invalid token", async () => {
    setupAuthFailure();
    const res = await matchmakingPOST(
      makeRequest("http://localhost/api/duels/matchmaking", "POST", { dimension: "overall" }, "bad-token")
    );
    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await matchmakingPOST(
      makeRequest("http://localhost/api/duels/matchmaking", "POST", { dimension: "overall" })
    );
    expect(res.status).toBe(429);
  });

  it("returns 400 for invalid dimension", async () => {
    setupAuthSuccess();
    vi.mocked(getOrCreateEloProfile).mockResolvedValue({
      user_id: "user-1", elo_rating: 1500, games_played: 5,
      wins: 2, losses: 2, draws: 1, last_match_at: null,
    });
    const res = await matchmakingPOST(
      makeRequest("http://localhost/api/duels/matchmaking", "POST", { dimension: "invalid_dim" })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/dimension/i);
  });

  it("returns 200 with Elo, suggestions, and history on success", async () => {
    setupAuthSuccess();
    vi.mocked(getOrCreateEloProfile).mockResolvedValue({
      user_id: "user-1", elo_rating: 1600, games_played: 10,
      wins: 6, losses: 3, draws: 1, last_match_at: "2026-06-01T00:00:00Z",
    });
    vi.mocked(findMatchCandidates).mockResolvedValue([
      { user_id: "user-2", elo_rating: 1620, elo_delta: 20, games_played: 8, last_match_at: null },
    ]);
    vi.mocked(getMatchHistory).mockResolvedValue([]);

    // Mock the from() for tournament lookup
    fakeFrom.mockReturnValue(makeChain(null));

    const res = await matchmakingPOST(
      makeRequest("http://localhost/api/duels/matchmaking", "POST", { dimension: "overall" })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.user_elo).toBe(1600);
    expect(json.suggested_opponents).toHaveLength(1);
    expect(json.match_history).toEqual([]);
    expect(json).toHaveProperty("match_found");
    expect(json).toHaveProperty("tournament_status");
  });

  it("returns match_found=false when no candidates", async () => {
    setupAuthSuccess();
    vi.mocked(getOrCreateEloProfile).mockResolvedValue({
      user_id: "user-1", elo_rating: 1500, games_played: 0,
      wins: 0, losses: 0, draws: 0, last_match_at: null,
    });
    vi.mocked(findMatchCandidates).mockResolvedValue([]);
    vi.mocked(getMatchHistory).mockResolvedValue([]);
    fakeFrom.mockReturnValue(makeChain(null));

    const res = await matchmakingPOST(
      makeRequest("http://localhost/api/duels/matchmaking", "POST", { dimension: "specificity" })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.match_found).toBe(false);
    expect(json.duel_id).toBeNull();
    expect(json.suggested_opponents).toHaveLength(0);
  });

  it("includes games_played in response", async () => {
    setupAuthSuccess();
    vi.mocked(getOrCreateEloProfile).mockResolvedValue({
      user_id: "user-1", elo_rating: 1550, games_played: 7,
      wins: 4, losses: 2, draws: 1, last_match_at: null,
    });
    vi.mocked(findMatchCandidates).mockResolvedValue([]);
    vi.mocked(getMatchHistory).mockResolvedValue([]);
    fakeFrom.mockReturnValue(makeChain(null));

    const res = await matchmakingPOST(
      makeRequest("http://localhost/api/duels/matchmaking", "POST", { dimension: "overall" })
    );
    const json = await res.json();
    expect(json.games_played).toBe(7);
  });

  it("accepts all valid dimensions", async () => {
    const validDimensions = [
      "specificity", "contextEngineering", "taskDecomposition",
      "iterationQuality", "tokenEfficiency", "outputSpecification", "overall",
    ];
    for (const dimension of validDimensions) {
      vi.clearAllMocks();
      vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 9 });
      setupAuthSuccess();
      vi.mocked(getOrCreateEloProfile).mockResolvedValue({
        user_id: "user-1", elo_rating: 1500, games_played: 0,
        wins: 0, losses: 0, draws: 0, last_match_at: null,
      });
      vi.mocked(findMatchCandidates).mockResolvedValue([]);
      vi.mocked(getMatchHistory).mockResolvedValue([]);
      fakeFrom.mockReturnValue(makeChain(null));

      const res = await matchmakingPOST(
        makeRequest("http://localhost/api/duels/matchmaking", "POST", { dimension })
      );
      expect(res.status).toBe(200);
    }
  });
});

// ---------------------------------------------------------------------------
// GET /api/duels/tournaments
// ---------------------------------------------------------------------------

describe("GET /api/duels/tournaments", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
  });

  it("returns 401 when no auth header", async () => {
    const req = new NextRequest("http://localhost/api/duels/tournaments", { method: "GET" });
    const res = await tournamentsGET(req);
    expect(res.status).toBe(401);
  });

  it("returns 401 for invalid token", async () => {
    setupAuthFailure();
    const res = await tournamentsGET(
      makeRequest("http://localhost/api/duels/tournaments", "GET", undefined, "bad-token")
    );
    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await tournamentsGET(
      makeRequest("http://localhost/api/duels/tournaments", "GET")
    );
    expect(res.status).toBe(429);
  });

  it("returns empty list when no tournaments exist", async () => {
    setupAuthSuccess();

    const chain = makeChain([]);
    fakeFrom.mockReturnValue(chain);

    const res = await tournamentsGET(
      makeRequest("http://localhost/api/duels/tournaments", "GET")
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.tournaments).toEqual([]);
  });

  it("returns active tournaments with bracket rounds", async () => {
    setupAuthSuccess();

    const fakeTournaments = [
      {
        id: "t-1",
        name: "Daily Duel — 2026-06-29 (overall)",
        type: "daily",
        status: "active",
        dimension: "overall",
        starts_at: "2026-06-29T00:00:00Z",
        ends_at: "2026-06-30T00:00:00Z",
        participant_count: 4,
        created_at: "2026-06-29T00:00:00Z",
      },
    ];

    const fakeMatches = [
      {
        tournament_id: "t-1",
        match_id: "t-1-r1-m1",
        round_number: 1,
        seed_a: 1, seed_b: 4,
        player_a_id: "u1", player_b_id: "u4",
        winner_id: null, duel_id: null, status: "pending",
      },
    ];

    fakeFrom
      .mockReturnValueOnce(makeChain(fakeTournaments))   // tournaments query
      .mockReturnValueOnce(makeChain(fakeMatches))        // matches query
      .mockReturnValueOnce(makeChain([]));                // participation query

    const res = await tournamentsGET(
      makeRequest("http://localhost/api/duels/tournaments", "GET")
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.tournaments).toHaveLength(1);
    expect(json.tournaments[0].id).toBe("t-1");
    expect(json.tournaments[0].rounds).toBeDefined();
  });

  it("filters by status query param", async () => {
    setupAuthSuccess();

    fakeFrom.mockReturnValue(makeChain([]));

    const req = new NextRequest("http://localhost/api/duels/tournaments?status=completed", {
      method: "GET",
      headers: {
        authorization: "Bearer valid-token",
        "x-forwarded-for": "127.0.0.1",
      },
    });
    const res = await tournamentsGET(req);
    expect(res.status).toBe(200);
  });

  it("includes user_participation in response", async () => {
    setupAuthSuccess("user-99");

    const fakeTournaments = [{
      id: "t-2", name: "Weekly", type: "weekly", status: "active",
      dimension: "specificity", starts_at: "2026-06-23T00:00:00Z",
      ends_at: "2026-06-30T00:00:00Z", participant_count: 8,
      created_at: "2026-06-23T00:00:00Z",
    }];

    fakeFrom
      .mockReturnValueOnce(makeChain(fakeTournaments))
      .mockReturnValueOnce(makeChain([]))
      .mockReturnValueOnce(makeChain([{ tournament_id: "t-2", seed: 3, eliminated: false }]));

    const res = await tournamentsGET(
      makeRequest("http://localhost/api/duels/tournaments", "GET")
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(Array.isArray(json.user_participation)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// POST /api/duels/[id]/accept
// ---------------------------------------------------------------------------

describe("POST /api/duels/[id]/accept", () => {
  const fakeDuelPending = {
    id: "duel-1",
    challenger_id: "user-challenger",
    opponent_id: "user-1",
    status: "pending",
    winner_id: null,
    challenger_score: 0,
    opponent_score: 0,
    ends_at: new Date(Date.now() + 86400000).toISOString(),
    elo_change_challenger: null,
    elo_change_opponent: null,
  };

  const fakeDuelActive = { ...fakeDuelPending, status: "active" };
  const fakeDuelCompleted = {
    ...fakeDuelPending,
    status: "completed",
    winner_id: "user-1",
    elo_change_challenger: null,
    elo_change_opponent: null,
  };

  async function callAccept(body: Record<string, unknown>, duelData: unknown, userId = "user-1") {
    setupAuthSuccess(userId);
    const chain = makeChain(duelData);
    fakeFrom.mockReturnValue(chain);

    return acceptPOST(
      makeRequest("http://localhost/api/duels/duel-1/accept", "POST", body),
      { params: Promise.resolve({ id: "duel-1" }) }
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 19 });
    vi.mocked(applyEloUpdate).mockResolvedValue({ deltaChallenger: 12, deltaOpponent: -12 });
  });

  it("returns 401 when no auth header", async () => {
    const req = new NextRequest("http://localhost/api/duels/duel-1/accept", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "accept" }),
    });
    const res = await acceptPOST(req, { params: Promise.resolve({ id: "duel-1" }) });
    expect(res.status).toBe(401);
  });

  it("returns 401 for invalid token", async () => {
    setupAuthFailure();
    const res = await acceptPOST(
      makeRequest("http://localhost/api/duels/duel-1/accept", "POST", { action: "accept" }, "bad"),
      { params: Promise.resolve({ id: "duel-1" }) }
    );
    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await acceptPOST(
      makeRequest("http://localhost/api/duels/duel-1/accept", "POST", { action: "accept" }),
      { params: Promise.resolve({ id: "duel-1" }) }
    );
    expect(res.status).toBe(429);
  });

  it("returns 400 for invalid action", async () => {
    setupAuthSuccess();
    fakeFrom.mockReturnValue(makeChain(fakeDuelPending));
    const res = await acceptPOST(
      makeRequest("http://localhost/api/duels/duel-1/accept", "POST", { action: "noop" }),
      { params: Promise.resolve({ id: "duel-1" }) }
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/action/i);
  });

  it("returns 404 when duel not found", async () => {
    setupAuthSuccess();
    fakeFrom.mockReturnValue(makeChain(null, { message: "not found" }));
    const res = await acceptPOST(
      makeRequest("http://localhost/api/duels/duel-1/accept", "POST", { action: "accept" }),
      { params: Promise.resolve({ id: "duel-1" }) }
    );
    expect(res.status).toBe(404);
  });

  it("returns 403 when non-opponent tries to accept", async () => {
    const res = await callAccept({ action: "accept" }, fakeDuelPending, "user-stranger");
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/opponent/i);
  });

  it("returns 400 when trying to accept non-pending duel", async () => {
    const res = await callAccept({ action: "accept" }, fakeDuelActive);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/pending/i);
  });

  it("accepts a pending duel successfully", async () => {
    setupAuthSuccess("user-1");
    const selectChain = makeChain(fakeDuelPending);
    const updateChain = makeChain({ ...fakeDuelPending, status: "active" });
    fakeFrom
      .mockReturnValueOnce(selectChain)
      .mockReturnValueOnce(updateChain);

    const res = await acceptPOST(
      makeRequest("http://localhost/api/duels/duel-1/accept", "POST", { action: "accept" }),
      { params: Promise.resolve({ id: "duel-1" }) }
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.message).toMatch(/accepted/i);
  });

  it("declines a pending duel successfully", async () => {
    setupAuthSuccess("user-1");
    const selectChain = makeChain(fakeDuelPending);
    const updateChain = makeChain({ ...fakeDuelPending, status: "declined" });
    fakeFrom
      .mockReturnValueOnce(selectChain)
      .mockReturnValueOnce(updateChain);

    const res = await acceptPOST(
      makeRequest("http://localhost/api/duels/duel-1/accept", "POST", { action: "decline" }),
      { params: Promise.resolve({ id: "duel-1" }) }
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.message).toMatch(/declined/i);
  });

  it("returns 403 when non-participant tries to decline", async () => {
    const res = await callAccept({ action: "decline" }, fakeDuelPending, "stranger-id");
    expect(res.status).toBe(403);
  });

  it("applies Elo update for completed duel", async () => {
    setupAuthSuccess("user-1");
    const selectChain = makeChain(fakeDuelCompleted);
    fakeFrom.mockReturnValue(selectChain);

    const res = await acceptPOST(
      makeRequest("http://localhost/api/duels/duel-1/accept", "POST", { action: "complete_elo" }),
      { params: Promise.resolve({ id: "duel-1" }) }
    );
    expect(res.status).toBe(200);
    expect(vi.mocked(applyEloUpdate)).toHaveBeenCalledOnce();
    const json = await res.json();
    expect(json.elo_change_challenger).toBe(12);
    expect(json.elo_change_opponent).toBe(-12);
  });

  it("is idempotent: returns existing Elo deltas if already applied", async () => {
    const alreadyApplied = {
      ...fakeDuelCompleted,
      elo_change_challenger: 8,
      elo_change_opponent: -8,
    };
    const res = await callAccept({ action: "complete_elo" }, alreadyApplied);
    expect(res.status).toBe(200);
    expect(vi.mocked(applyEloUpdate)).not.toHaveBeenCalled();
    const json = await res.json();
    expect(json.elo_change_challenger).toBe(8);
  });

  it("returns 400 when trying to apply Elo to non-completed duel", async () => {
    const res = await callAccept({ action: "complete_elo" }, fakeDuelActive);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/completed/i);
  });

  it("returns 400 when no opponent for Elo update (challenger calls)", async () => {
    // Challenger (user-challenger) tries to apply Elo on a duel with no opponent
    const noOpponent = { ...fakeDuelCompleted, opponent_id: null };
    const res = await callAccept({ action: "complete_elo" }, noOpponent, "user-challenger");
    // Challenger IS a participant but duel has no opponent → 400
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/opponent/i);
  });
});
