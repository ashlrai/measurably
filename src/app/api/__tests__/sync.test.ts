/**
 * Integration tests for POST /api/sync
 *
 * Strategy: mock the three external boundaries —
 *   1. @/lib/rate-limit-db  — always allow (success: true)
 *   2. @supabase/supabase-js createClient — return a fake client
 *   3. @/lib/supabase/queries — insertInteraction / batchCheckPersonalRecords
 *   4. @/lib/ai/client — chatCompletion / extractContent (skipped for heuristic path)
 *
 * The route handler is called directly as an async function.
 * NextRequest is constructed with the `Request` global (available in node env).
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const VALID_DIMENSIONS = {
  specificity: 70,
  contextEngineering: 60,
  taskDecomposition: 55,
  iterationQuality: 50,
  tokenEfficiency: 65,
  outputSpecification: 60,
};

const VALID_BODY = {
  sessionId: "sess-abc-123",
  tool: "claude",
  promptScore: 75,
  tokenCount: 120,
  dimensionsJson: VALID_DIMENSIONS,
};

function makeRequest(body: unknown, token = "valid-token"): NextRequest {
  return new NextRequest("http://localhost/api/sync", {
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
// Mocks — declared before importing the route so vi.mock hoisting works
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 59 }),
}));

vi.mock("@/lib/ai/client", () => ({
  chatCompletion: vi.fn(),
  extractContent: vi.fn(),
}));

// Shared fake Supabase client state — mutated per test
const fakeAuth = {
  getUser: vi.fn(),
};

const fakeFrom = vi.fn();
const fakeRpc = vi.fn();

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    auth: fakeAuth,
    from: fakeFrom,
    rpc: fakeRpc,
  })),
}));

vi.mock("@/lib/supabase/queries", () => ({
  insertInteraction: vi.fn(),
  batchCheckPersonalRecords: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Import AFTER mocks
// ---------------------------------------------------------------------------

import { POST } from "../sync/route";
import { insertInteraction, batchCheckPersonalRecords } from "@/lib/supabase/queries";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { chatCompletion } from "@/lib/ai/client";

// ---------------------------------------------------------------------------
// Reusable mock setup helpers
// ---------------------------------------------------------------------------

function setupAuthSuccess(userId = "user-1") {
  fakeAuth.getUser.mockResolvedValue({
    data: { user: { id: userId } },
    error: null,
  });
}

function setupFromChain(overrides: {
  subscriptionTier?: string;
  llmCount?: number;
  dailyRow?: { total_prompts: number; avg_pes: number } | null;
} = {}) {
  const { subscriptionTier = "free", llmCount = 0, dailyRow = { total_prompts: 5, avg_pes: 72 } } = overrides;

  fakeFrom.mockImplementation((table: string) => {
    if (table === "users") {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: { subscription_tier: subscriptionTier }, error: null }),
          }),
        }),
      };
    }
    if (table === "interactions") {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              gte: () => Promise.resolve({ count: llmCount }),
            }),
          }),
        }),
        update: () => ({
          eq: () => Promise.resolve({ error: null }),
        }),
      };
    }
    if (table === "daily_metrics") {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: dailyRow, error: null }),
            }),
          }),
        }),
      };
    }
    return {};
  });

  fakeRpc.mockResolvedValue({ error: null });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("POST /api/sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, remaining: 59 });
    (insertInteraction as ReturnType<typeof vi.fn>).mockResolvedValue({ id: "interaction-1" });
    (batchCheckPersonalRecords as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  });

  // --- Happy path -----------------------------------------------------------

  it("returns 200 with success on valid request", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await POST(makeRequest(VALID_BODY));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.interaction).toEqual({ id: "interaction-1" });
    expect(json.scoringMethod).toBe("heuristic");
    expect(json.dailyMetrics).toEqual({ totalPrompts: 5, avgPes: 72 });
  });

  it("calls insertInteraction with mapped fields", async () => {
    setupAuthSuccess("user-42");
    setupFromChain();

    await POST(makeRequest(VALID_BODY));

    expect(insertInteraction).toHaveBeenCalledOnce();
    const [, payload] = (insertInteraction as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(payload.user_id).toBe("user-42");
    expect(payload.session_id).toBe("sess-abc-123");
    expect(payload.tool).toBe("claude");
    expect(payload.prompt_score).toBe(75);
    expect(payload.token_count).toBe(120);
    expect(payload.scoring_method).toBe("heuristic");
    expect(payload.raw_prompt).toBeNull();
  });

  it("ignores a supplied prompt body instead of sending or persisting it", async () => {
    setupAuthSuccess("user-42");
    setupFromChain({ subscriptionTier: "pro" });

    await POST(makeRequest({ ...VALID_BODY, rawPrompt: "PROMPT_SENTINEL_private" }));

    const [, payload] = (insertInteraction as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(payload.raw_prompt).toBeNull();
    expect(chatCompletion).not.toHaveBeenCalled();
  });

  it("coerces unknown tool to 'other'", async () => {
    setupAuthSuccess();
    setupFromChain();

    await POST(makeRequest({ ...VALID_BODY, tool: "unknown-tool-xyz" }));

    const [, payload] = (insertInteraction as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(payload.tool).toBe("other");
  });

  it("returns newRecords when personal records are set", async () => {
    setupAuthSuccess();
    setupFromChain();
    (batchCheckPersonalRecords as ReturnType<typeof vi.fn>).mockResolvedValue([
      { dimension: "specificity", score: 90, previousRecord: 80 },
    ]);

    const res = await POST(makeRequest(VALID_BODY));
    const json = await res.json();

    expect(json.newRecords).toHaveLength(1);
    expect(json.newRecords[0].dimension).toBe("specificity");
  });

  it("omits newRecords from response when none were set", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await POST(makeRequest(VALID_BODY));
    const json = await res.json();

    expect(json.newRecords).toBeUndefined();
  });

  // --- Auth rejections ------------------------------------------------------

  it("returns 401 when Authorization header is missing", async () => {
    const req = new NextRequest("http://localhost/api/sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(VALID_BODY),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toMatch(/Authorization/i);
  });

  it("returns 401 when token is invalid", async () => {
    fakeAuth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: "invalid token" },
    });

    const res = await POST(makeRequest(VALID_BODY, "bad-token"));
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toMatch(/invalid|expired/i);
  });

  // --- Rate limiting --------------------------------------------------------

  it("returns 429 when rate limited", async () => {
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: false, remaining: 0 });

    const res = await POST(makeRequest(VALID_BODY));
    expect(res.status).toBe(429);
  });

  // --- Input validation -----------------------------------------------------

  it("returns 400 when sessionId is missing", async () => {
    setupAuthSuccess();
    setupFromChain();

    const { sessionId: _omit, ...noSession } = VALID_BODY;
    const res = await POST(makeRequest(noSession));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/sessionId/);
  });

  it("returns 400 when promptScore is out of range (> 100)", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await POST(makeRequest({ ...VALID_BODY, promptScore: 150 }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/promptScore/);
  });

  it("returns 400 when promptScore is negative", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await POST(makeRequest({ ...VALID_BODY, promptScore: -5 }));
    expect(res.status).toBe(400);
  });

  it("returns 400 when dimensionsJson is missing", async () => {
    setupAuthSuccess();
    setupFromChain();

    const { dimensionsJson: _omit, ...noDims } = VALID_BODY;
    const res = await POST(makeRequest(noDims));
    expect(res.status).toBe(400);
  });

  it("returns 400 when a dimension value is out of range", async () => {
    setupAuthSuccess();
    setupFromChain();

    const badDims = { ...VALID_DIMENSIONS, specificity: 110 };
    const res = await POST(makeRequest({ ...VALID_BODY, dimensionsJson: badDims }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/specificity/);
  });

  it("returns 400 when body is not valid JSON", async () => {
    setupAuthSuccess();

    const req = new NextRequest("http://localhost/api/sync", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer valid-token",
      },
      body: "not-json{{{",
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/JSON/i);
  });

  it("accepts tokenCount = 0 (optional field)", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await POST(makeRequest({ ...VALID_BODY, tokenCount: 0 }));
    expect(res.status).toBe(200);
  });

  it("returns 400 when tokenCount is negative", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await POST(makeRequest({ ...VALID_BODY, tokenCount: -1 }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/tokenCount/);
  });

  // --- Error degradation ----------------------------------------------------

  it("returns 500 when insertInteraction throws", async () => {
    setupAuthSuccess();
    setupFromChain();
    (insertInteraction as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("DB down"));

    const res = await POST(makeRequest(VALID_BODY));
    expect(res.status).toBe(500);
  });

  it("still returns 200 when batchCheckPersonalRecords throws (non-fatal)", async () => {
    setupAuthSuccess();
    setupFromChain();
    (batchCheckPersonalRecords as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("PR check failed"));

    const res = await POST(makeRequest(VALID_BODY));
    // Personal records failure is caught and logged — response should still succeed
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
  });
});
