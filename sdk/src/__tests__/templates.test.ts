/**
 * Unit tests for TemplatesEndpoints — validation and request shaping.
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import { MeasurablyClient } from "../index.js";
import { MeasurablyApiError } from "../types.js";

function makeResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("TemplatesEndpoints — validation", () => {
  it("get() throws validation_error for empty id", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.templates.get("").catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });

  it("create() throws validation_error for empty name", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.templates
      .create({ name: "", raw_prompt: "valid prompt text here" })
      .catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });

  it("create() throws validation_error for empty raw_prompt", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.templates
      .create({ name: "My Template", raw_prompt: "" })
      .catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });

  it("rate() throws validation_error for empty template id", async () => {
    const client = new MeasurablyClient({ token: "t" });
    const err = await client.templates.rate("", 5).catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });

  it("rate() throws validation_error for out-of-range rating", async () => {
    const client = new MeasurablyClient({ token: "t" });
    // @ts-expect-error intentional out-of-range
    const err = await client.templates.rate("tmpl-1", 6).catch((e) => e);
    expect(err).toBeInstanceOf(MeasurablyApiError);
    expect(err.code).toBe("validation_error");
  });
});

describe("TemplatesEndpoints — request shapes", () => {
  afterEach(() => vi.restoreAllMocks());

  it("list() serialises tags array to comma-separated string", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      makeResponse(200, { templates: [], total: 0, page: 1, limit: 20 })
    );
    const client = new MeasurablyClient({ token: "t" });
    await client.templates.list({ tags: ["coding", "typescript"] });

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain("tags=coding%2Ctypescript");
  });

  it("search() sends q param", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      makeResponse(200, { templates: [], total: 0, page: 1, limit: 20 })
    );
    const client = new MeasurablyClient({ token: "t" });
    await client.templates.search("code review");

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain("q=code+review");
  });

  it("get() encodes template id in URL path", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      makeResponse(200, { id: "tmpl-abc", name: "Test", user_id: "u1",
        category: "coding", raw_prompt: "test", dimension_weights: {},
        tags: [], is_public: true, usage_count: 0, avg_aes: 0, created_at: "" })
    );
    const client = new MeasurablyClient({ token: "t" });
    await client.templates.get("tmpl-abc");

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain("/api/templates/tmpl-abc");
  });
});
