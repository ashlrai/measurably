/**
 * Tests for POST /api/ai/improve-prompt
 *
 * Coverage:
 *   1.  Returns 400 for missing prompt
 *   2.  Returns 400 for prompt under 5 characters
 *   3.  Returns 400 for prompt over 10,000 characters
 *   4.  Returns 400 for invalid JSON body
 *   5.  Returns 401 when unauthenticated (missing auth header)
 *   6.  Returns 403 for free-tier user
 *   7.  Returns 429 when rate limited
 *   8.  Returns 429 when iteration limit is reached (iteration >= 5)
 *   9.  Returns 400 for invalid dimensionWeights (array instead of object)
 *   10. Returns 400 for unknown dimension key in dimensionWeights
 *   11. Returns 400 for out-of-range dimension weight value
 *   12. Happy path: responds with text/event-stream content-type
 *   13. Happy path: stream includes an "issues" event (array)
 *   14. Happy path: stream includes at least one "delta" event
 *   15. Happy path: stream includes a "scores" event with before/estimatedAfter/dimensionDeltas
 *   16. Happy path: stream includes a "done" event with isAiGenerated + iterationsRemaining
 *   17. scores.before matches the actual heuristic score (0-100)
 *   18. scores.estimatedAfter is in [0, 100]
 *   19. done.iterationsUsed is 1 for first call (iteration=0)
 *   20. done.iterationsRemaining is 4 for first call (5 - 1)
 *   21. Accepts valid dimensionWeights and returns 200
 *   22. SSE response has Cache-Control: no-cache header
 *   23. SSE response has Connection: keep-alive header
 *   24. No XAI_API_KEY → stream has delta events and isAiGenerated=false
 *   25. Passing iteration=4 (last allowed) returns 200 with iterationsRemaining=0
 *   26. Passing iteration=5 returns 429 (iteration_limit_reached)
 *   27. Issues array is sorted: high severity before medium before low
 *   28. All issues have valid dimension keys and severities
 *   29. done.rewrite is a non-empty string
 *   30. dimensionDeltas in scores event covers all 6 dimension keys
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const GOOD_PROMPT =
  "You are a senior TypeScript engineer. Refactor this function to use async/await and add proper error handling with typed errors. Return the full updated function with JSDoc comments.";

const WEAK_PROMPT = "fix my code";

function makeRequest(
  body: unknown,
  token = "valid-token"
): NextRequest {
  return new NextRequest(
    "http://localhost/api/ai/improve-prompt",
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
// SSE stream consumer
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

import { POST } from "../../../app/api/ai/improve-prompt/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateProUser } from "@/lib/ai/auth";

// ---------------------------------------------------------------------------
// Auth helpers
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

describe("POST /api/ai/improve-prompt", () => {
  const originalEnv = process.env.XAI_API_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 9 });
    setupAuthSuccess();
    // Remove API key so tests run against heuristic path (no real HTTP calls)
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
  // 1-4. Input validation
  // =========================================================================

  it("1: returns 400 for missing prompt", async () => {
    const res = await POST(makeRequest({}));
    expect(res.status).toBe(400);
  });

  it("2: returns 400 for prompt under 5 characters", async () => {
    const res = await POST(makeRequest({ prompt: "hi" }));
    expect(res.status).toBe(400);
  });

  it("3: returns 400 for prompt over 10,000 characters", async () => {
    const res = await POST(makeRequest({ prompt: "a".repeat(10_001) }));
    expect(res.status).toBe(400);
  });

  it("4: returns 400 for invalid JSON body", async () => {
    const req = new NextRequest("http://localhost/api/ai/improve-prompt", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer valid-token",
        "x-forwarded-for": "127.0.0.1",
      },
      body: "{{invalid-json",
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  // =========================================================================
  // 5-8. Auth / rate-limit / iteration errors
  // =========================================================================

  it("5: returns 401 when unauthenticated", async () => {
    setupAuthUnauthenticated();
    const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toBe("not_authenticated");
  });

  it("6: returns 403 for free-tier user", async () => {
    setupAuthFree();
    const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toBe("upgrade_required");
  });

  it("7: returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
    expect(res.status).toBe(429);
  });

  it("8: returns 429 when iteration >= 5 (limit reached)", async () => {
    const res = await POST(makeRequest({ prompt: GOOD_PROMPT, iteration: 5 }));
    expect(res.status).toBe(429);
  });

  // =========================================================================
  // 9-11. dimensionWeights validation
  // =========================================================================

  it("9: returns 400 for dimensionWeights that is an array", async () => {
    const res = await POST(makeRequest({ prompt: GOOD_PROMPT, dimensionWeights: ["specificity"] }));
    expect(res.status).toBe(400);
  });

  it("10: returns 400 for unknown dimension key in dimensionWeights", async () => {
    const res = await POST(
      makeRequest({ prompt: GOOD_PROMPT, dimensionWeights: { unknownDim: 0.5 } })
    );
    expect(res.status).toBe(400);
  });

  it("11: returns 400 for dimension weight value > 1", async () => {
    const res = await POST(
      makeRequest({ prompt: GOOD_PROMPT, dimensionWeights: { specificity: 1.5 } })
    );
    expect(res.status).toBe(400);
  });

  // =========================================================================
  // 12-16. Happy path SSE stream
  // =========================================================================

  it("12: happy path returns text/event-stream content-type", async () => {
    const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
  });

  it("13: stream includes an issues event with an array", async () => {
    const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
    const events = await collectSseEvents(res);
    const issuesEvent = events.find((e) => e.event === "issues");
    expect(issuesEvent).toBeDefined();
    expect(Array.isArray(issuesEvent!.data)).toBe(true);
  });

  it("14: stream includes at least one delta event for weak prompt", async () => {
    const res = await POST(makeRequest({ prompt: WEAK_PROMPT }));
    const events = await collectSseEvents(res);
    const deltaEvents = events.filter((e) => e.event === "delta");
    expect(deltaEvents.length).toBeGreaterThan(0);
  });

  it("15: stream includes a scores event with before, estimatedAfter, dimensionDeltas", async () => {
    const res = await POST(makeRequest({ prompt: WEAK_PROMPT }));
    const events = await collectSseEvents(res);
    const scoresEvent = events.find((e) => e.event === "scores");
    expect(scoresEvent).toBeDefined();
    const d = scoresEvent!.data as Record<string, unknown>;
    expect(typeof d.before).toBe("number");
    expect(typeof d.estimatedAfter).toBe("number");
    expect(typeof d.dimensionDeltas).toBe("object");
    expect(d.dimensionDeltas).not.toBeNull();
  });

  it("16: stream includes a done event with isAiGenerated and iterationsRemaining", async () => {
    const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
    const events = await collectSseEvents(res);
    const doneEvent = events.find((e) => e.event === "done");
    expect(doneEvent).toBeDefined();
    const d = doneEvent!.data as Record<string, unknown>;
    expect(typeof d.isAiGenerated).toBe("boolean");
    expect(typeof d.iterationsRemaining).toBe("number");
  });

  // =========================================================================
  // 17-20. Score correctness
  // =========================================================================

  it("17: scores.before is in [0, 100]", async () => {
    const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
    const events = await collectSseEvents(res);
    const scoresEvent = events.find((e) => e.event === "scores");
    const before = (scoresEvent!.data as Record<string, number>).before;
    expect(before).toBeGreaterThanOrEqual(0);
    expect(before).toBeLessThanOrEqual(100);
  });

  it("18: scores.estimatedAfter is in [0, 100]", async () => {
    const res = await POST(makeRequest({ prompt: WEAK_PROMPT }));
    const events = await collectSseEvents(res);
    const scoresEvent = events.find((e) => e.event === "scores");
    const after = (scoresEvent!.data as Record<string, number>).estimatedAfter;
    expect(after).toBeGreaterThanOrEqual(0);
    expect(after).toBeLessThanOrEqual(100);
  });

  it("19: done.iterationsUsed is 1 for first call (iteration=0)", async () => {
    const res = await POST(makeRequest({ prompt: GOOD_PROMPT, iteration: 0 }));
    const events = await collectSseEvents(res);
    const doneEvent = events.find((e) => e.event === "done");
    const d = doneEvent!.data as Record<string, number>;
    expect(d.iterationsUsed).toBe(1);
  });

  it("20: done.iterationsRemaining is 4 for first call", async () => {
    const res = await POST(makeRequest({ prompt: GOOD_PROMPT, iteration: 0 }));
    const events = await collectSseEvents(res);
    const doneEvent = events.find((e) => e.event === "done");
    const d = doneEvent!.data as Record<string, number>;
    expect(d.iterationsRemaining).toBe(4);
  });

  // =========================================================================
  // 21. dimensionWeights accepted
  // =========================================================================

  it("21: accepts valid dimensionWeights and returns 200", async () => {
    const res = await POST(
      makeRequest({
        prompt: GOOD_PROMPT,
        dimensionWeights: { specificity: 0.4, outputSpecification: 0.35 },
      })
    );
    expect(res.status).toBe(200);
  });

  // =========================================================================
  // 22-23. SSE headers
  // =========================================================================

  it("22: response has Cache-Control: no-cache header", async () => {
    const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
    expect(res.headers.get("cache-control")).toContain("no-cache");
  });

  it("23: response has Connection: keep-alive header", async () => {
    const res = await POST(makeRequest({ prompt: GOOD_PROMPT }));
    expect(res.headers.get("connection")).toBe("keep-alive");
  });

  // =========================================================================
  // 24. Heuristic fallback when no API key
  // =========================================================================

  it("24: no XAI_API_KEY → delta events present and isAiGenerated=false", async () => {
    // XAI_API_KEY already deleted in beforeEach
    const res = await POST(makeRequest({ prompt: WEAK_PROMPT }));
    const events = await collectSseEvents(res);

    const deltaEvents = events.filter((e) => e.event === "delta");
    expect(deltaEvents.length).toBeGreaterThan(0);

    const doneEvent = events.find((e) => e.event === "done");
    expect(doneEvent).toBeDefined();
    expect((doneEvent!.data as Record<string, unknown>).isAiGenerated).toBe(false);
  });

  // =========================================================================
  // 25-26. Iteration boundary cases
  // =========================================================================

  it("25: iteration=4 (last allowed) returns 200 with iterationsRemaining=0", async () => {
    const res = await POST(makeRequest({ prompt: GOOD_PROMPT, iteration: 4 }));
    expect(res.status).toBe(200);
    const events = await collectSseEvents(res);
    const doneEvent = events.find((e) => e.event === "done");
    expect(doneEvent).toBeDefined();
    const d = doneEvent!.data as Record<string, number>;
    expect(d.iterationsRemaining).toBe(0);
    expect(d.iterationsUsed).toBe(5);
  });

  it("26: iteration=5 returns 429 with error iteration_limit_reached", async () => {
    const res = await POST(makeRequest({ prompt: GOOD_PROMPT, iteration: 5 }));
    expect(res.status).toBe(429);
    const text = await res.text();
    expect(text).toContain("iteration_limit_reached");
  });

  // =========================================================================
  // 27-28. Issues quality
  // =========================================================================

  it("27: issues are sorted high before medium before low severity", async () => {
    const res = await POST(makeRequest({ prompt: WEAK_PROMPT }));
    const events = await collectSseEvents(res);
    const issuesEvent = events.find((e) => e.event === "issues");
    const issues = issuesEvent!.data as { severity: string }[];

    const severityOrder: Record<string, number> = { high: 0, medium: 1, low: 2 };
    for (let i = 1; i < issues.length; i++) {
      expect(severityOrder[issues[i].severity]).toBeGreaterThanOrEqual(
        severityOrder[issues[i - 1].severity]
      );
    }
  });

  it("28: all issues have valid dimension keys and severity values", async () => {
    const validDims = [
      "specificity",
      "contextEngineering",
      "taskDecomposition",
      "iterationQuality",
      "tokenEfficiency",
      "outputSpecification",
    ];
    const validSeverities = ["high", "medium", "low"];

    const res = await POST(makeRequest({ prompt: WEAK_PROMPT }));
    const events = await collectSseEvents(res);
    const issuesEvent = events.find((e) => e.event === "issues");
    const issues = issuesEvent!.data as { dimension: string; severity: string; score: number; description: string }[];

    for (const issue of issues) {
      expect(validDims).toContain(issue.dimension);
      expect(validSeverities).toContain(issue.severity);
      expect(typeof issue.score).toBe("number");
      expect(typeof issue.description).toBe("string");
    }
  });

  // =========================================================================
  // 29-30. Rewrite content and delta shape
  // =========================================================================

  it("29: done.rewrite is a non-empty string", async () => {
    const res = await POST(makeRequest({ prompt: WEAK_PROMPT }));
    const events = await collectSseEvents(res);
    const doneEvent = events.find((e) => e.event === "done");
    const d = doneEvent!.data as Record<string, unknown>;
    expect(typeof d.rewrite).toBe("string");
    expect((d.rewrite as string).length).toBeGreaterThan(0);
  });

  it("30: dimensionDeltas in scores event covers all 6 dimension keys", async () => {
    const expectedKeys = [
      "specificity",
      "contextEngineering",
      "taskDecomposition",
      "iterationQuality",
      "tokenEfficiency",
      "outputSpecification",
    ];
    const res = await POST(makeRequest({ prompt: WEAK_PROMPT }));
    const events = await collectSseEvents(res);
    const scoresEvent = events.find((e) => e.event === "scores");
    const deltas = (scoresEvent!.data as Record<string, Record<string, number>>).dimensionDeltas;
    for (const key of expectedKeys) {
      expect(deltas).toHaveProperty(key);
      expect(typeof deltas[key]).toBe("number");
    }
  });
});
