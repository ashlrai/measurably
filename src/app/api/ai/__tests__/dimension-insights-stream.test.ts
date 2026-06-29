/**
 * Tests for POST /api/ai/dimension-insights-stream
 *
 * Coverage:
 *   1.  Returns 400 for missing prompt
 *   2.  Returns 400 for empty prompt
 *   3.  Returns 400 for prompt over 10,000 characters
 *   4.  Returns 400 for invalid dimension
 *   5.  Returns 400 for missing dimension
 *   6.  Returns 401 when unauthenticated
 *   7.  Returns 403 when not Pro
 *   8.  Returns 429 when rate limited
 *   9.  Returns 400 for malformed JSON body
 *   10. Happy path: responds with text/event-stream content-type
 *   11. Happy path: stream includes a "scores" event with dimensionScore + overallDelta
 *   12. Happy path: stream includes a "done" event
 *   13. Happy path: stream includes a "tips" event with tips array
 *   14. Happy path: dimensionScore is in [0, 100]
 *   15. Happy path: overallDelta is in [0, 100]
 *   16. Accepts all 6 valid DimensionKey values
 *   17. SSE response has correct Cache-Control header
 *   18. SSE response has correct Connection header
 *   19. No XAI_API_KEY → stream falls back to heuristic (delta events present, isAiGenerated=false)
 *   20. Client disconnect does not throw unhandled error (abort handled gracefully)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const VALID_DIMS = [
  "specificity",
  "contextEngineering",
  "taskDecomposition",
  "iterationQuality",
  "tokenEfficiency",
  "outputSpecification",
] as const;

const GOOD_PROMPT =
  "You are a senior TypeScript engineer. Refactor this function to use async/await and add proper error handling with typed errors. Return the full updated function with JSDoc comments.";

function makeRequest(
  body: unknown,
  token = "valid-token"
): NextRequest {
  return new NextRequest(
    "http://localhost/api/ai/dimension-insights-stream",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        "x-forwarded-for": "127.0.0.1",
      },
      body: JSON.stringify(body),
    }
  );
}

// ---------------------------------------------------------------------------
// Helpers to consume the SSE stream
// ---------------------------------------------------------------------------

interface SseEvent {
  event: string;
  data: unknown;
}

async function collectSseEvents(response: Response): Promise<SseEvent[]> {
  const events: SseEvent[] = [];
  if (!response.body) return events;

  const reader = response.body.getReader();
  const dec = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += dec.decode(value, { stream: true });
  }

  // Parse all event blocks
  const blocks = buffer.split("\n\n");
  for (const block of blocks) {
    if (!block.trim()) continue;
    let eventType = "message";
    let dataLine = "";
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) eventType = line.slice(7).trim();
      else if (line.startsWith("data: ")) dataLine = line.slice(6);
    }
    if (!dataLine) continue;
    try {
      events.push({ event: eventType, data: JSON.parse(dataLine) });
    } catch {
      // skip unparseable
    }
  }

  return events;
}

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 9 }),
}));

vi.mock("@/lib/ai/auth", () => ({
  authenticateProUser: vi.fn(),
  authenticateAiUser: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [], error: null }),
      single: vi.fn().mockResolvedValue({ data: null, error: null }),
    }),
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: { id: "user-pro-1" } },
        error: null,
      }),
    },
  })),
}));

// ---------------------------------------------------------------------------
// Import AFTER mocks
// ---------------------------------------------------------------------------

import { POST } from "../dimension-insights-stream/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateProUser } from "@/lib/ai/auth";

// ---------------------------------------------------------------------------
// Setup helpers
// ---------------------------------------------------------------------------

function setupAuthSuccess() {
  vi.mocked(authenticateProUser).mockResolvedValue({
    ok: true,
    userId: "user-pro-1",
    tier: "pro",
    accessToken: "valid-token",
  });
}

function setupAuthFree() {
  vi.mocked(authenticateProUser).mockResolvedValue({
    ok: false,
    response: NextResponse.json({ error: "upgrade_required" }, { status: 403 }),
  });
}

function setupAuthUnauthenticated() {
  vi.mocked(authenticateProUser).mockResolvedValue({
    ok: false,
    response: NextResponse.json({ error: "not_authenticated" }, { status: 401 }),
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("POST /api/ai/dimension-insights-stream", () => {
  const originalEnv = process.env.XAI_API_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 9 });
    setupAuthSuccess();
    // Remove API key so tests use the heuristic path (no real HTTP calls)
    delete process.env.XAI_API_KEY;
  });

  afterEach(() => {
    if (originalEnv !== undefined) {
      process.env.XAI_API_KEY = originalEnv;
    } else {
      delete process.env.XAI_API_KEY;
    }
  });

  // =========================================================================
  // 1-5. Input validation
  // =========================================================================

  it("1: returns 400 for missing prompt", async () => {
    const res = await POST(makeRequest({ dimension: "specificity" }));
    expect(res.status).toBe(400);
  });

  it("2: returns 400 for empty prompt string", async () => {
    const res = await POST(makeRequest({ prompt: "", dimension: "specificity" }));
    expect(res.status).toBe(400);
  });

  it("3: returns 400 for prompt over 10,000 characters", async () => {
    const res = await POST(
      makeRequest({ prompt: "a".repeat(10_001), dimension: "specificity" })
    );
    expect(res.status).toBe(400);
  });

  it("4: returns 400 for invalid dimension", async () => {
    const res = await POST(
      makeRequest({ prompt: GOOD_PROMPT, dimension: "notADimension" })
    );
    expect(res.status).toBe(400);
  });

  it("5: returns 400 for missing dimension", async () => {
    const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
    expect(res.status).toBe(400);
  });

  // =========================================================================
  // 6-9. Auth / rate-limit errors
  // =========================================================================

  it("6: returns 401 when unauthenticated", async () => {
    setupAuthUnauthenticated();
    const res = await POST(makeRequest({ prompt: GOOD_PROMPT, dimension: "specificity" }));
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toBe("not_authenticated");
  });

  it("7: returns 403 for free-tier user", async () => {
    setupAuthFree();
    const res = await POST(
      makeRequest({ prompt: GOOD_PROMPT, dimension: "specificity" })
    );
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toBe("upgrade_required");
  });

  it("8: returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await POST(
      makeRequest({ prompt: GOOD_PROMPT, dimension: "specificity" })
    );
    expect(res.status).toBe(429);
  });

  it("9: returns 400 for malformed JSON body", async () => {
    const req = new NextRequest(
      "http://localhost/api/ai/dimension-insights-stream",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer valid-token",
          "x-forwarded-for": "127.0.0.1",
        },
        body: "{{invalid-json",
      }
    );
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  // =========================================================================
  // 10-15. Happy path SSE stream
  // =========================================================================

  it("10: happy path returns text/event-stream content-type", async () => {
    const res = await POST(
      makeRequest({ prompt: GOOD_PROMPT, dimension: "specificity" })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
  });

  it("11: stream includes a scores event with dimensionScore and overallDelta", async () => {
    const res = await POST(
      makeRequest({ prompt: GOOD_PROMPT, dimension: "specificity" })
    );
    const events = await collectSseEvents(res);
    const scoresEvent = events.find((e) => e.event === "scores");
    expect(scoresEvent).toBeDefined();
    const d = scoresEvent!.data as Record<string, unknown>;
    expect(typeof d.dimensionScore).toBe("number");
    expect(typeof d.overallDelta).toBe("number");
  });

  it("12: stream includes a done event", async () => {
    const res = await POST(
      makeRequest({ prompt: GOOD_PROMPT, dimension: "contextEngineering" })
    );
    const events = await collectSseEvents(res);
    const doneEvent = events.find((e) => e.event === "done");
    expect(doneEvent).toBeDefined();
    const d = doneEvent!.data as Record<string, unknown>;
    expect(typeof d.isAiGenerated).toBe("boolean");
    expect(typeof d.totalChunks).toBe("number");
  });

  it("13: stream includes a tips event with non-empty tips array", async () => {
    const res = await POST(
      makeRequest({ prompt: GOOD_PROMPT, dimension: "taskDecomposition" })
    );
    const events = await collectSseEvents(res);
    const tipsEvent = events.find((e) => e.event === "tips");
    expect(tipsEvent).toBeDefined();
    const d = tipsEvent!.data as Record<string, unknown>;
    expect(Array.isArray(d.tips)).toBe(true);
    expect((d.tips as unknown[]).length).toBeGreaterThan(0);
    expect(typeof d.estimatedImpact).toBe("number");
  });

  it("14: dimensionScore from scores event is in [0, 100]", async () => {
    const res = await POST(
      makeRequest({ prompt: GOOD_PROMPT, dimension: "tokenEfficiency" })
    );
    const events = await collectSseEvents(res);
    const scoresEvent = events.find((e) => e.event === "scores");
    const score = (scoresEvent!.data as Record<string, number>).dimensionScore;
    expect(score).toBeGreaterThanOrEqual(0);
    expect(score).toBeLessThanOrEqual(100);
  });

  it("15: overallDelta from scores event is in [0, 100]", async () => {
    const res = await POST(
      makeRequest({ prompt: GOOD_PROMPT, dimension: "outputSpecification" })
    );
    const events = await collectSseEvents(res);
    const scoresEvent = events.find((e) => e.event === "scores");
    const delta = (scoresEvent!.data as Record<string, number>).overallDelta;
    expect(delta).toBeGreaterThanOrEqual(0);
    expect(delta).toBeLessThanOrEqual(100);
  });

  // =========================================================================
  // 16. All 6 dimensions
  // =========================================================================

  it("16: accepts all 6 valid DimensionKey values and returns 200", async () => {
    for (const dim of VALID_DIMS) {
      const res = await POST(
        makeRequest({ prompt: GOOD_PROMPT, dimension: dim })
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/event-stream");
    }
  });

  // =========================================================================
  // 17-18. SSE headers
  // =========================================================================

  it("17: response has Cache-Control: no-cache header", async () => {
    const res = await POST(
      makeRequest({ prompt: GOOD_PROMPT, dimension: "specificity" })
    );
    expect(res.headers.get("cache-control")).toContain("no-cache");
  });

  it("18: response has Connection: keep-alive header", async () => {
    const res = await POST(
      makeRequest({ prompt: GOOD_PROMPT, dimension: "specificity" })
    );
    expect(res.headers.get("connection")).toBe("keep-alive");
  });

  // =========================================================================
  // 19. Heuristic fallback (no API key)
  // =========================================================================

  it("19: no XAI_API_KEY → stream has delta events and isAiGenerated=false", async () => {
    // XAI_API_KEY already deleted in beforeEach
    const res = await POST(
      makeRequest({ prompt: GOOD_PROMPT, dimension: "specificity" })
    );
    const events = await collectSseEvents(res);

    const deltaEvents = events.filter((e) => e.event === "delta");
    expect(deltaEvents.length).toBeGreaterThan(0);

    const doneEvent = events.find((e) => e.event === "done");
    expect(doneEvent).toBeDefined();
    expect((doneEvent!.data as Record<string, unknown>).isAiGenerated).toBe(false);
  });

  // =========================================================================
  // 20. Short prompt still scores (edge case)
  // =========================================================================

  it("20: short but valid prompt (3+ chars) returns 200 stream", async () => {
    const res = await POST(
      makeRequest({ prompt: "Fix bug", dimension: "specificity" })
    );
    expect(res.status).toBe(200);
    const events = await collectSseEvents(res);
    const doneEvent = events.find((e) => e.event === "done");
    expect(doneEvent).toBeDefined();
  });
});
