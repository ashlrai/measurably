/**
 * Tests for coaching feedback loop tracking + conversion metrics
 *
 * Suite 1: POST /api/ai/coaching-feedback — insert feedback rows
 * Suite 2: getCoachingAcceptanceRate — compute acceptance rates from mock data
 * Suite 3: POST /api/analytics/coaching-efficacy — per-dimension acceptance % + AES delta
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeFeedbackRequest(
  body: unknown,
  token = "valid-token"
): NextRequest {
  return new NextRequest("http://localhost/api/ai/coaching-feedback", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "x-forwarded-for": "127.0.0.1",
    },
    body: JSON.stringify(body),
  });
}

function makeEfficacyRequest(
  body: unknown,
  token = "valid-token"
): NextRequest {
  return new NextRequest("http://localhost/api/analytics/coaching-efficacy", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "x-forwarded-for": "127.0.0.1",
    },
    body: JSON.stringify(body),
  });
}

// ---------------------------------------------------------------------------
// Mock: rate-limit-db
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 59 }),
}));

// ---------------------------------------------------------------------------
// Mock: @supabase/supabase-js
//
// We use a fluent builder pattern to simulate the Supabase query chain.
// Each suite configures `.mockImplementation` on `createClient` to control
// what the route sees.
// ---------------------------------------------------------------------------

const mockInsertChain = {
  insert: vi.fn(),
  select: vi.fn(),
  single: vi.fn(),
};

const mockSelectChain = {
  select: vi.fn(),
  eq: vi.fn(),
  gte: vi.fn(),
  like: vi.fn(),
  not: vi.fn(),
};

// Shared `from` mock that routes to the right chain
const mockFrom = vi.fn();
const mockGetUser = vi.fn();
const mockAuth = { getUser: mockGetUser };

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    auth: mockAuth,
    from: mockFrom,
  })),
}));

// ---------------------------------------------------------------------------
// Mock: scoring engine (for efficacy delta computation)
// ---------------------------------------------------------------------------

vi.mock("@/lib/scoring/engine", () => ({
  scorePrompt: vi.fn((prompt: string) => {
    // Return a deterministic score based on prompt length for testing
    const overall = Math.min(100, 40 + Math.floor(prompt.length / 10));
    return {
      overall,
      dimensions: {
        specificity: overall,
        contextEngineering: overall,
        taskDecomposition: overall,
        iterationQuality: overall,
        tokenEfficiency: overall,
        outputSpecification: overall,
      },
    };
  }),
}));

// ---------------------------------------------------------------------------
// Import routes AFTER mocks
// ---------------------------------------------------------------------------

import { POST as postFeedback } from "../ai/coaching-feedback/route";
import { POST as postEfficacy } from "../analytics/coaching-efficacy/route";
import { getCoachingAcceptanceRate } from "@/lib/supabase/queries";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { createClient } from "@supabase/supabase-js";

// ---------------------------------------------------------------------------
// Setup helpers
// ---------------------------------------------------------------------------

function setupAuth(userId = "user-1") {
  mockGetUser.mockResolvedValue({
    data: { user: { id: userId } },
    error: null,
  });
}

function setupAuthFailure() {
  mockGetUser.mockResolvedValue({
    data: { user: null },
    error: new Error("session_expired"),
  });
}

function setupInsertSuccess(row = { id: "fb-1", tip_id: "specificity:t1", action: "accepted", created_at: "2026-06-29T00:00:00Z" }) {
  // Build fluent chain: from("coaching_feedback").insert(...).select(...).single()
  mockInsertChain.single.mockResolvedValue({ data: row, error: null });
  mockInsertChain.select.mockReturnValue(mockInsertChain);
  mockInsertChain.insert.mockReturnValue(mockInsertChain);
  mockFrom.mockReturnValue(mockInsertChain);
}

function setupInsertError() {
  mockInsertChain.single.mockResolvedValue({ data: null, error: new Error("DB error") });
  mockInsertChain.select.mockReturnValue(mockInsertChain);
  mockInsertChain.insert.mockReturnValue(mockInsertChain);
  mockFrom.mockReturnValue(mockInsertChain);
}

// ---------------------------------------------------------------------------
// SUITE 1: POST /api/ai/coaching-feedback — insert feedback
// ---------------------------------------------------------------------------

describe("POST /api/ai/coaching-feedback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 59 });
  });

  it("returns 200 and inserted row on valid 'accepted' action", async () => {
    setupAuth();
    setupInsertSuccess();

    const res = await postFeedback(
      makeFeedbackRequest({ tip_id: "specificity:tip-1", action: "accepted" })
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.action).toBe("accepted");
    expect(json.tip_id).toBe("specificity:t1");
  });

  it("returns 200 on 'dismissed' action", async () => {
    setupAuth();
    setupInsertSuccess({ id: "fb-2", tip_id: "tokenEfficiency:t2", action: "dismissed", created_at: "2026-06-29T00:00:00Z" });

    const res = await postFeedback(
      makeFeedbackRequest({ tip_id: "tokenEfficiency:t2", action: "dismissed" })
    );

    expect(res.status).toBe(200);
  });

  it("returns 200 on 'applied' action with applied_to_prompt", async () => {
    setupAuth();
    setupInsertSuccess({ id: "fb-3", tip_id: "contextEngineering:t3", action: "applied", created_at: "2026-06-29T00:00:00Z" });

    const res = await postFeedback(
      makeFeedbackRequest({
        tip_id: "contextEngineering:t3",
        action: "applied",
        applied_to_prompt: "Rewritten prompt with context added.",
      })
    );

    expect(res.status).toBe(200);
    expect(mockInsertChain.insert).toHaveBeenCalledWith(
      expect.objectContaining({ applied_prompt_snapshot: null })
    );
    expect(JSON.stringify(mockInsertChain.insert.mock.calls[0][0])).not.toContain(
      "Rewritten prompt with context added."
    );
  });

  it("returns 400 when tip_id is missing", async () => {
    setupAuth();

    const res = await postFeedback(
      makeFeedbackRequest({ action: "accepted" })
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/tip_id/);
  });

  it("returns 400 when action is invalid", async () => {
    setupAuth();

    const res = await postFeedback(
      makeFeedbackRequest({ tip_id: "specificity:t1", action: "clicked" })
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/action/);
  });

  it("returns 400 when applied_to_prompt is sent with non-applied action", async () => {
    setupAuth();

    const res = await postFeedback(
      makeFeedbackRequest({
        tip_id: "specificity:t1",
        action: "accepted",
        applied_to_prompt: "some prompt text",
      })
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/applied_to_prompt/);
  });

  it("returns 401 when not authenticated", async () => {
    setupAuthFailure();

    const res = await postFeedback(
      makeFeedbackRequest({ tip_id: "specificity:t1", action: "accepted" }, "")
    );

    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });

    const res = await postFeedback(
      makeFeedbackRequest({ tip_id: "specificity:t1", action: "accepted" })
    );

    expect(res.status).toBe(429);
  });

  it("returns 500 when DB insert fails", async () => {
    setupAuth();
    setupInsertError();

    const res = await postFeedback(
      makeFeedbackRequest({ tip_id: "specificity:t1", action: "accepted" })
    );

    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/Failed to record feedback/);
  });
});

// ---------------------------------------------------------------------------
// SUITE 2: getCoachingAcceptanceRate — unit test the query helper
// ---------------------------------------------------------------------------

describe("getCoachingAcceptanceRate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function buildMockClient(rows: { tip_id: string; action: string }[]) {
    // Thenable chain: every method returns the same chain, and the chain itself
    // is awaitable at any point (resolves to { data: rows, error: null }).
    const result = { data: rows, error: null };
    const chain: Record<string, unknown> = {
      then: (resolve: (v: unknown) => void) => resolve(result),
    };
    const returnChain = () => chain;
    chain["select"] = vi.fn(returnChain);
    chain["eq"] = vi.fn(returnChain);
    chain["gte"] = vi.fn(returnChain);
    chain["like"] = vi.fn(returnChain);
    chain["not"] = vi.fn(returnChain);

    return { from: vi.fn(() => chain) };
  }

  it("returns zero rates when there are no feedback rows", async () => {
    const client = buildMockClient([]);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await getCoachingAcceptanceRate(client as any, "user-1");

    expect(result.total).toBe(0);
    expect(result.acceptanceRatePct).toBeNull();
    expect(result.applyRatePct).toBeNull();
    expect(result.byDimension).toEqual({});
  });

  it("computes correct acceptance rate for mixed actions", async () => {
    const rows = [
      { tip_id: "specificity:t1", action: "accepted" },
      { tip_id: "specificity:t2", action: "dismissed" },
      { tip_id: "specificity:t3", action: "applied" },
      { tip_id: "specificity:t4", action: "dismissed" },
    ];

    const client = buildMockClient(rows);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await getCoachingAcceptanceRate(client as any, "user-1");

    expect(result.total).toBe(4);
    expect(result.accepted).toBe(2); // accepted + applied
    expect(result.dismissed).toBe(2);
    expect(result.applied).toBe(1);
    expect(result.acceptanceRatePct).toBe(50); // 2/4 = 50%
    expect(result.applyRatePct).toBe(25); // 1/4 = 25%
  });

  it("breaks down acceptance rates by dimension", async () => {
    const rows = [
      { tip_id: "specificity:t1", action: "accepted" },
      { tip_id: "specificity:t2", action: "dismissed" },
      { tip_id: "tokenEfficiency:t1", action: "applied" },
      { tip_id: "tokenEfficiency:t2", action: "applied" },
    ];

    const client = buildMockClient(rows);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await getCoachingAcceptanceRate(client as any, "user-1");

    expect(result.byDimension["specificity"]).toBeDefined();
    expect(result.byDimension["specificity"].total).toBe(2);
    expect(result.byDimension["specificity"].acceptanceRatePct).toBe(50);

    expect(result.byDimension["tokenEfficiency"]).toBeDefined();
    expect(result.byDimension["tokenEfficiency"].total).toBe(2);
    expect(result.byDimension["tokenEfficiency"].acceptanceRatePct).toBe(100);
  });

  it("handles 100% acceptance rate correctly", async () => {
    const rows = [
      { tip_id: "contextEngineering:t1", action: "accepted" },
      { tip_id: "contextEngineering:t2", action: "applied" },
    ];

    const client = buildMockClient(rows);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await getCoachingAcceptanceRate(client as any, "user-1");

    expect(result.acceptanceRatePct).toBe(100);
    expect(result.dismissed).toBe(0);
  });

  it("handles 0% acceptance rate correctly", async () => {
    const rows = [
      { tip_id: "taskDecomposition:t1", action: "dismissed" },
      { tip_id: "taskDecomposition:t2", action: "dismissed" },
    ];

    const client = buildMockClient(rows);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await getCoachingAcceptanceRate(client as any, "user-1");

    expect(result.acceptanceRatePct).toBe(0);
    expect(result.accepted).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// SUITE 3: POST /api/analytics/coaching-efficacy — per-dimension % + delta
// ---------------------------------------------------------------------------

describe("POST /api/analytics/coaching-efficacy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
  });

  /**
   * Configure the createClient mock to return auth success + DB data for the
   * efficacy route. We need to handle multiple `from(...)` calls in sequence:
   *   1. auth check  → supabase.auth.getUser
   *   2. coaching_feedback (acceptance rates)
   *   3. coaching_feedback with action=applied (delta computation)
   *   4. interactions (baseline AES)
   */
  function setupEfficacyMocks(opts: {
    feedbackRows?: { tip_id: string; action: string }[];
    appliedRows?: { tip_id: string; applied_prompt_snapshot: string }[];
    interactionRows?: { prompt_score: number }[];
  } = {}) {
    const feedbackRows = opts.feedbackRows ?? [];
    const appliedRows = opts.appliedRows ?? [];
    const interactionRows = opts.interactionRows ?? [];

    mockGetUser.mockResolvedValue({
      data: { user: { id: "user-1" } },
      error: null,
    });

    // Track how many times `from` is called to return the right data
    let callCount = 0;

    mockFrom.mockImplementation((table: string) => {
      callCount++;

      if (table === "coaching_feedback") {
        // Both acceptance-rate queries and delta queries use coaching_feedback
        // First set of calls: acceptance rate (returns feedbackRows)
        // Second set: applied rows with snapshots (returns appliedRows)
        // callCount===1: acceptance-rate query (feedbackRows)
        // callCount===2: applied-snapshot delta query (appliedRows)
        const rows = callCount === 1 ? feedbackRows : appliedRows;

        return buildChain(rows);
      }

      if (table === "interactions") {
        return buildChain(interactionRows);
      }

      return buildChain([]);
    });
  }

  /**
   * Build a fluent Supabase query chain where every method returns the same
   * chain object, and the chain itself is thenable (awaitable) at any point.
   * This handles chains of any length regardless of which method is last.
   */
  function buildChain(rows: unknown[]) {
    const result = { data: rows, error: null };

    // The chain IS the awaitable — awaiting it at any step resolves to `result`
    const chain: Record<string, unknown> = {
      then: (resolve: (v: unknown) => void) => resolve(result),
    };

    const returnChain = () => chain;
    chain["select"] = vi.fn(returnChain);
    chain["eq"] = vi.fn(returnChain);
    chain["gte"] = vi.fn(returnChain);
    chain["like"] = vi.fn(returnChain);
    chain["not"] = vi.fn(returnChain);

    return chain;
  }

  it("returns 200 with empty stats when user has no feedback", async () => {
    setupEfficacyMocks();

    const res = await postEfficacy(makeEfficacyRequest({}));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.overall.total).toBe(0);
    expect(json.overall.acceptanceRatePct).toBeNull();
    expect(json.byDimension).toEqual({});
    expect(json.user_id).toBe("user-1");
    expect(json.computed_at).toBeDefined();
  });

  it("returns correct per-dimension acceptance % with mixed feedback", async () => {
    setupEfficacyMocks({
      feedbackRows: [
        { tip_id: "specificity:t1", action: "accepted" },
        { tip_id: "specificity:t2", action: "dismissed" },
        { tip_id: "tokenEfficiency:t1", action: "applied" },
        { tip_id: "tokenEfficiency:t2", action: "accepted" },
      ],
    });

    const res = await postEfficacy(makeEfficacyRequest({}));

    expect(res.status).toBe(200);
    const json = await res.json();

    // Overall: 3 accepted/applied out of 4 = 75%
    expect(json.overall.total).toBe(4);
    expect(json.overall.acceptanceRatePct).toBe(75);

    // Per-dimension
    expect(json.byDimension["specificity"]).toBeDefined();
    expect(json.byDimension["specificity"].acceptanceRatePct).toBe(50);
    expect(json.byDimension["tokenEfficiency"].acceptanceRatePct).toBe(100);
  });

  it("computes AES delta when applied rows with snapshots exist", async () => {
    // Applied snapshot score will be ~50 (40 + 10*10/10 = 50 for 100-char prompt)
    // Baseline from interactions: avg prompt_score = 40
    const snapshot = "A".repeat(100); // scorePrompt → overall = min(100, 40+10) = 50

    setupEfficacyMocks({
      feedbackRows: [
        { tip_id: "specificity:t1", action: "applied" },
      ],
      appliedRows: [
        { tip_id: "specificity:t1", applied_prompt_snapshot: snapshot },
      ],
      interactionRows: [
        { prompt_score: 40 },
        { prompt_score: 40 },
      ],
    });

    const res = await postEfficacy(makeEfficacyRequest({}));

    expect(res.status).toBe(200);
    const json = await res.json();

    // AES delta should be positive (snapshot score > baseline)
    expect(json.overall.avgAesDeltaPrePost).toBeGreaterThan(0);
  });

  it("returns 400 when days is out of range", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });

    const res = await postEfficacy(makeEfficacyRequest({ days: 400 }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/days/);
  });

  it("returns 400 when days is not an integer", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });

    const res = await postEfficacy(makeEfficacyRequest({ days: 7.5 }));

    expect(res.status).toBe(400);
  });

  it("returns 401 when not authenticated", async () => {
    setupAuthFailure();

    const res = await postEfficacy(makeEfficacyRequest({}, ""));

    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });

    const res = await postEfficacy(makeEfficacyRequest({}));

    expect(res.status).toBe(429);
  });

  it("respects days parameter by passing it through", async () => {
    setupEfficacyMocks({
      feedbackRows: [
        { tip_id: "iterationQuality:t1", action: "accepted" },
      ],
    });

    const res = await postEfficacy(makeEfficacyRequest({ days: 7 }));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.period_days).toBe(7);
  });

  it("filters to single dimension when dimension param provided", async () => {
    setupEfficacyMocks({
      feedbackRows: [
        { tip_id: "specificity:t1", action: "accepted" },
      ],
    });

    const res = await postEfficacy(makeEfficacyRequest({ dimension: "specificity" }));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.byDimension).toBeDefined();
  });

  it("returns 400 for empty string dimension", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });

    const res = await postEfficacy(makeEfficacyRequest({ dimension: "  " }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/dimension/);
  });
});
