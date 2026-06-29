/**
 * Unit tests for MeasurablyHttpClient — auth, retry, timeout, error parsing.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MeasurablyHttpClient } from "../client.js";
import { MeasurablyApiError } from "../types.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

// ---------------------------------------------------------------------------
// Auth token resolution
// ---------------------------------------------------------------------------

describe("MeasurablyHttpClient — token resolution", () => {
  it("resolves a static string token", async () => {
    const client = new MeasurablyHttpClient({ token: "static-token" });
    expect(await client.getToken()).toBe("static-token");
  });

  it("resolves a synchronous factory function", async () => {
    const client = new MeasurablyHttpClient({ token: () => "factory-token" });
    expect(await client.getToken()).toBe("factory-token");
  });

  it("resolves an async factory function", async () => {
    const client = new MeasurablyHttpClient({
      token: async () => "async-token",
    });
    expect(await client.getToken()).toBe("async-token");
  });

  it("calls the token factory on each request", async () => {
    let call = 0;
    const factory = vi.fn(() => `token-${++call}`);
    const client = new MeasurablyHttpClient({ token: factory });

    expect(await client.getToken()).toBe("token-1");
    expect(await client.getToken()).toBe("token-2");
    expect(factory).toHaveBeenCalledTimes(2);
  });
});

// ---------------------------------------------------------------------------
// Configuration defaults
// ---------------------------------------------------------------------------

describe("MeasurablyHttpClient — configuration", () => {
  it("applies default baseUrl", () => {
    const client = new MeasurablyHttpClient({ token: "t" });
    expect(client.baseUrl).toBe("https://app.measurably.dev");
  });

  it("strips trailing slash from baseUrl", () => {
    const client = new MeasurablyHttpClient({
      token: "t",
      baseUrl: "https://example.com/",
    });
    expect(client.baseUrl).toBe("https://example.com");
  });

  it("applies custom baseUrl", () => {
    const client = new MeasurablyHttpClient({
      token: "t",
      baseUrl: "http://localhost:3000",
    });
    expect(client.baseUrl).toBe("http://localhost:3000");
  });

  it("applies default maxRetries", () => {
    const client = new MeasurablyHttpClient({ token: "t" });
    expect(client.maxRetries).toBe(3);
  });

  it("applies custom maxRetries", () => {
    const client = new MeasurablyHttpClient({ token: "t", maxRetries: 5 });
    expect(client.maxRetries).toBe(5);
  });

  it("applies default timeoutMs", () => {
    const client = new MeasurablyHttpClient({ token: "t" });
    expect(client.timeoutMs).toBe(30_000);
  });

  it("applies mock flag", () => {
    const client = new MeasurablyHttpClient({ token: "t", mock: true });
    expect(client.mock).toBe(true);
  });

  it("mock defaults to false", () => {
    const client = new MeasurablyHttpClient({ token: "t" });
    expect(client.mock).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Mock mode
// ---------------------------------------------------------------------------

describe("MeasurablyHttpClient — mock mode", () => {
  it("GET returns empty object without fetching", async () => {
    const client = new MeasurablyHttpClient({ token: "t", mock: true });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const result = await client.get("/api/leaderboard");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result).toEqual({});
    fetchSpy.mockRestore();
  });

  it("POST returns empty object without fetching", async () => {
    const client = new MeasurablyHttpClient({ token: "t", mock: true });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const result = await client.post("/api/ai/score", { prompt: "test" });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result).toEqual({});
    fetchSpy.mockRestore();
  });

  it("stream yields a done event without fetching", async () => {
    const client = new MeasurablyHttpClient({ token: "t", mock: true });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const events = [];
    for await (const ev of client.stream("/api/ai/dimension-insights-stream")) {
      events.push(ev);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe("done");
    fetchSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// Successful requests
// ---------------------------------------------------------------------------

describe("MeasurablyHttpClient — successful requests", () => {
  let fetchMock: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchMock = vi.spyOn(globalThis, "fetch");
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  it("sends Authorization header with Bearer token on GET", async () => {
    fetchMock.mockResolvedValueOnce(makeResponse(200, { ok: true }));
    const client = new MeasurablyHttpClient({ token: "my-token" });
    await client.get("/api/leaderboard");

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)["Authorization"]).toBe(
      "Bearer my-token"
    );
  });

  it("sends Authorization header on POST", async () => {
    fetchMock.mockResolvedValueOnce(makeResponse(200, { result: 1 }));
    const client = new MeasurablyHttpClient({ token: "my-token" });
    await client.post("/api/ai/score", { prompt: "hello" });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)["Authorization"]).toBe(
      "Bearer my-token"
    );
  });

  it("appends query params to GET URL", async () => {
    fetchMock.mockResolvedValueOnce(makeResponse(200, {}));
    const client = new MeasurablyHttpClient({ token: "t" });
    await client.get("/api/leaderboard", { period: "7d", limit: 50 });

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain("period=7d");
    expect(url).toContain("limit=50");
  });

  it("skips undefined query params", async () => {
    fetchMock.mockResolvedValueOnce(makeResponse(200, {}));
    const client = new MeasurablyHttpClient({ token: "t" });
    await client.get("/api/leaderboard", { period: "7d", limit: undefined });

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain("period=7d");
    expect(url).not.toContain("limit");
  });

  it("parses JSON response body", async () => {
    fetchMock.mockResolvedValueOnce(makeResponse(200, { overall: 78 }));
    const client = new MeasurablyHttpClient({ token: "t" });
    const result = await client.get<{ overall: number }>("/api/ai/score");
    expect(result.overall).toBe(78);
  });

  it("returns undefined for empty response body", async () => {
    fetchMock.mockResolvedValueOnce(new Response("", { status: 200 }));
    const client = new MeasurablyHttpClient({ token: "t" });
    const result = await client.get("/api/feedback");
    expect(result).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Error handling
// ---------------------------------------------------------------------------

describe("MeasurablyHttpClient — error handling", () => {
  let fetchMock: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchMock = vi.spyOn(globalThis, "fetch");
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  it("throws MeasurablyApiError on 401", async () => {
    fetchMock.mockResolvedValueOnce(
      makeResponse(401, { error: "unauthorized" })
    );
    const client = new MeasurablyHttpClient({ token: "t", maxRetries: 0 });

    await expect(client.get("/api/leaderboard")).rejects.toMatchObject({
      status: 401,
      code: "unauthorized",
    });
  });

  it("throws MeasurablyApiError on 403", async () => {
    fetchMock.mockResolvedValueOnce(
      makeResponse(403, { error: "upgrade_required", message: "Pro required" })
    );
    const client = new MeasurablyHttpClient({ token: "t", maxRetries: 0 });

    const err = await client.get("/api/analytics/dimension-trends").catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.status).toBe(403);
    expect(err.message).toBe("Pro required");
  });

  it("throws MeasurablyApiError on 404", async () => {
    fetchMock.mockResolvedValueOnce(
      makeResponse(404, { error: "not_found" })
    );
    const client = new MeasurablyHttpClient({ token: "t", maxRetries: 0 });

    const err = await client.get("/api/templates/nonexistent").catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.status).toBe(404);
  });

  it("throws MeasurablyApiError with retryable=true for 429", async () => {
    // Exhaust retries with 429 responses
    fetchMock.mockResolvedValue(makeResponse(429, { error: "rate_limited" }));
    const client = new MeasurablyHttpClient({
      token: "t",
      maxRetries: 1,
      retryBaseDelayMs: 1,
    });

    const err = await client.get("/api/leaderboard").catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.status).toBe(429);
    expect(err.retryable).toBe(true);
  });

  it("throws parse_error for malformed JSON response", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response("not-json", { status: 200 })
    );
    const client = new MeasurablyHttpClient({ token: "t", maxRetries: 0 });

    const err = await client.get("/api/leaderboard").catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("parse_error");
  });
});

// ---------------------------------------------------------------------------
// Retry logic
// ---------------------------------------------------------------------------

describe("MeasurablyHttpClient — retry logic", () => {
  let fetchMock: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchMock = vi.spyOn(globalThis, "fetch");
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  it("retries on 500 and succeeds on second attempt", async () => {
    fetchMock
      .mockResolvedValueOnce(makeResponse(500, { error: "server_error" }))
      .mockResolvedValueOnce(makeResponse(200, { overall: 72 }));

    const client = new MeasurablyHttpClient({
      token: "t",
      maxRetries: 2,
      retryBaseDelayMs: 1,
    });
    const result = await client.get<{ overall: number }>("/api/ai/score");
    expect(result.overall).toBe(72);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries on 429 and succeeds on third attempt", async () => {
    fetchMock
      .mockResolvedValueOnce(makeResponse(429, { error: "rate_limited" }))
      .mockResolvedValueOnce(makeResponse(429, { error: "rate_limited" }))
      .mockResolvedValueOnce(makeResponse(200, { ok: true }));

    const client = new MeasurablyHttpClient({
      token: "t",
      maxRetries: 3,
      retryBaseDelayMs: 1,
    });
    const result = await client.get<{ ok: boolean }>("/api/leaderboard");
    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("honours Retry-After header for 429", async () => {
    const start = Date.now();
    fetchMock
      .mockResolvedValueOnce(
        makeResponse(429, { error: "rate_limited" }, { "Retry-After": "0.05" })
      )
      .mockResolvedValueOnce(makeResponse(200, {}));

    const client = new MeasurablyHttpClient({
      token: "t",
      maxRetries: 2,
      retryBaseDelayMs: 1,
    });
    await client.get("/api/leaderboard");
    // Should have waited ~50ms (Retry-After: 0.05 seconds)
    expect(Date.now() - start).toBeGreaterThanOrEqual(40);
  });

  it("does not retry on 400 client errors", async () => {
    fetchMock.mockResolvedValueOnce(
      makeResponse(400, { error: "validation_error" })
    );
    const client = new MeasurablyHttpClient({
      token: "t",
      maxRetries: 3,
      retryBaseDelayMs: 1,
    });

    await expect(client.post("/api/ai/score", {})).rejects.toMatchObject({
      status: 400,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries network errors up to maxRetries", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    const client = new MeasurablyHttpClient({
      token: "t",
      maxRetries: 2,
      retryBaseDelayMs: 1,
    });

    const err = await client.get("/api/leaderboard").catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("network_error");
    // Initial attempt + 2 retries = 3 total
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

// ---------------------------------------------------------------------------
// MeasurablyApiError class
// ---------------------------------------------------------------------------

describe("MeasurablyApiError", () => {
  it("has correct name", () => {
    const err = new MeasurablyApiError(400, "bad_request", "bad");
    expect(err.name).toBe("MeasurablyApiError");
  });

  it("stores status, code, message", () => {
    const err = new MeasurablyApiError(404, "not_found", "Not found");
    expect(err.status).toBe(404);
    expect(err.code).toBe("not_found");
    expect(err.message).toBe("Not found");
  });

  it("retryable defaults to false", () => {
    const err = new MeasurablyApiError(400, "bad_request", "bad");
    expect(err.retryable).toBe(false);
  });

  it("retryable can be set to true", () => {
    const err = new MeasurablyApiError(429, "rate_limited", "slow down", true);
    expect(err.retryable).toBe(true);
  });

  it("is instanceof Error", () => {
    const err = new MeasurablyApiError(500, "server_error", "oops");
    expect(err instanceof Error).toBe(true);
  });
});
