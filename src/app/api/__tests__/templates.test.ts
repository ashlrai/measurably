/**
 * Tests for the Prompt Template Library API
 *
 * Covers:
 *   GET    /api/templates          — list (pagination, filters, trending)
 *   POST   /api/templates          — create (validation, auto-tagging, scoring)
 *   GET    /api/templates/[id]     — detail (public/private access)
 *   PUT    /api/templates/[id]     — update (ownership, field validation)
 *   DELETE /api/templates/[id]     — delete (ownership)
 *
 * Mocks:
 *   - @/lib/rate-limit-db          — allow / deny
 *   - @supabase/supabase-js        — createClient
 *   - @supabase/ssr                — createServerClient
 *   - next/headers                 — cookies
 *   - @/lib/scoring/engine         — scorePrompt
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const BASE_URL = "http://localhost/api/templates";

function makeRequest(
  method: string,
  url: string,
  body?: unknown,
  token = "valid-token"
): NextRequest {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-forwarded-for": "127.0.0.1",
  };
  if (token) headers["authorization"] = `Bearer ${token}`;
  return new NextRequest(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function getReq(params: Record<string, string> = {}, token = "valid-token") {
  const url = new URL(BASE_URL);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return makeRequest("GET", url.toString(), undefined, token);
}

function postReq(body: unknown, token = "valid-token") {
  return makeRequest("POST", BASE_URL, body, token);
}

// ---------------------------------------------------------------------------
// Fake data
// ---------------------------------------------------------------------------

const FAKE_TEMPLATE = {
  id: "tpl-1",
  user_id: "user-1",
  name: "My Template",
  title: "My Template",
  category: "coding",
  raw_prompt: "Write a TypeScript function that sorts an array of numbers in ascending order.",
  template_text: "Write a TypeScript function that sorts an array of numbers in ascending order.",
  dimension_weights: { specificity: 0.3 },
  tags: ["coding", "specific-constraints"],
  is_public: true,
  usage_count: 42,
  times_used: 42,
  avg_aes: 75,
  created_at: "2026-01-01T00:00:00Z",
};

const FAKE_PRIVATE_TEMPLATE = {
  ...FAKE_TEMPLATE,
  id: "tpl-private",
  is_public: false,
  user_id: "user-owner",
};

// ---------------------------------------------------------------------------
// Mock setup
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 99 }),
}));

// Supabase query builder factory — returns chainable mock
function makeQueryBuilder(resolvedData: unknown, resolvedError: unknown = null, count = 1) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const builder: any = {
    select: vi.fn().mockReturnThis(),
    insert: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    delete: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    contains: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({ data: resolvedData, error: resolvedError }),
    // Awaitable version for chained queries that don't call .single()
    then: (resolve: (v: unknown) => void) =>
      resolve({ data: resolvedData, error: resolvedError, count }),
  };
  return builder;
}

const fakeAuth = { getUser: vi.fn() };
const mockFrom = vi.fn();

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    auth: fakeAuth,
    from: mockFrom,
  })),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(() => ({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }) },
  })),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn().mockResolvedValue({ getAll: () => [], set: vi.fn() }),
}));

vi.mock("@/lib/scoring/engine", () => ({
  scorePrompt: vi.fn().mockReturnValue({
    overall: 75,
    dimensions: {
      specificity: { score: 70, feedback: "", tips: [] },
      contextEngineering: { score: 65, feedback: "", tips: [] },
      taskDecomposition: { score: 60, feedback: "", tips: [] },
      iterationQuality: { score: 55, feedback: "", tips: [] },
      tokenEfficiency: { score: 80, feedback: "", tips: [] },
      outputSpecification: { score: 72, feedback: "", tips: [] },
    },
    promptLength: 80,
    estimatedTokens: 20,
    timestamp: Date.now(),
  }),
}));

// ---------------------------------------------------------------------------
// Import AFTER mocks
// ---------------------------------------------------------------------------

import { GET as templatesGET, POST as templatesPOST, autoGenerateTags } from "../templates/route";
import {
  GET as templateDetailGET,
  PUT as templatePUT,
  DELETE as templateDELETE,
} from "../templates/[id]/route";
import { rateLimitDb } from "@/lib/rate-limit-db";

// ---------------------------------------------------------------------------
// Setup helpers
// ---------------------------------------------------------------------------

function setupAuthSuccess(userId = "user-1") {
  fakeAuth.getUser.mockResolvedValue({
    data: { user: { id: userId } },
    error: null,
  });
}

function setupAuthFailure() {
  fakeAuth.getUser.mockResolvedValue({ data: { user: null }, error: { message: "invalid" } });
}

function setupListQuery(templates = [FAKE_TEMPLATE], total = 1) {
  mockFrom.mockReturnValue(makeQueryBuilder(templates, null, total));
}

function setupSingleQuery(
  template: typeof FAKE_TEMPLATE | null = FAKE_TEMPLATE,
  error: unknown = null
) {
  const builder = makeQueryBuilder(template, error);
  mockFrom.mockReturnValue(builder);
}

function setupInsertQuery(template = FAKE_TEMPLATE) {
  mockFrom.mockReturnValue(makeQueryBuilder(template));
}

function setupSequentialQueries(results: Array<{ data: unknown; error: unknown }>) {
  let callIdx = 0;
  mockFrom.mockImplementation(() => {
    const { data, error } = results[Math.min(callIdx++, results.length - 1)];
    return makeQueryBuilder(data, error);
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("autoGenerateTags", () => {
  it("detects specific-constraints from constraint keywords", () => {
    const tags = autoGenerateTags("You must return exactly 5 items, no more than that.");
    expect(tags).toContain("specific-constraints");
  });

  it("detects context-rich from context keywords", () => {
    const tags = autoGenerateTags("You are a senior developer. Given that the environment is Node.js...");
    expect(tags).toContain("context-rich");
  });

  it("detects multi-step from numbered steps", () => {
    const tags = autoGenerateTags("1. First analyze the data. 2. Then summarize. 3. Finally output.");
    expect(tags).toContain("multi-step");
  });

  it("detects output-specified from format keywords", () => {
    const tags = autoGenerateTags("Return the output as a JSON object with keys: name, value.");
    expect(tags).toContain("output-specified");
  });

  it("detects coding tag from code keywords", () => {
    const tags = autoGenerateTags("Write a TypeScript function that uses React hooks.");
    expect(tags).toContain("coding");
  });

  it("detects writing tag from writing keywords", () => {
    const tags = autoGenerateTags("Write a blog article about async programming.");
    expect(tags).toContain("writing");
  });

  it("returns deduplicated tags", () => {
    const tags = autoGenerateTags("You must return exactly 5 items. You must also specify constraints.");
    const unique = new Set(tags);
    expect(unique.size).toBe(tags.length);
  });

  it("returns at most 10 tags", () => {
    const longPrompt = "You are an expert. Must return exactly 5. Step 1. Step 2. Format as JSON. " +
      "Given context, research the literature, analyze data, write an article, code a function.";
    const tags = autoGenerateTags(longPrompt);
    expect(tags.length).toBeLessThanOrEqual(10);
  });

  it("returns empty array for very short or unrecognized prompt", () => {
    const tags = autoGenerateTags("Hello world.");
    expect(Array.isArray(tags)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// GET /api/templates — list
// ---------------------------------------------------------------------------

describe("GET /api/templates", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 99 });
  });

  it("returns 200 with templates array and total", async () => {
    setupListQuery([FAKE_TEMPLATE], 1);
    const res = await templatesGET(getReq());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(Array.isArray(json.templates)).toBe(true);
    expect(json.total).toBe(1);
  });

  it("normalizes row to spec schema shape", async () => {
    setupListQuery([FAKE_TEMPLATE], 1);
    const res = await templatesGET(getReq());
    const { templates } = await res.json();
    const tpl = templates[0];
    expect(tpl).toHaveProperty("name");
    expect(tpl).toHaveProperty("raw_prompt");
    expect(tpl).toHaveProperty("dimension_weights");
    expect(tpl).toHaveProperty("is_public");
    expect(tpl).toHaveProperty("usage_count");
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await templatesGET(getReq());
    expect(res.status).toBe(429);
  });

  it("supports pagination via page and limit params", async () => {
    setupListQuery([FAKE_TEMPLATE], 50);
    const res = await templatesGET(getReq({ page: "2", limit: "10" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.page).toBe(2);
    expect(json.limit).toBe(10);
    expect(json.total).toBe(50);
  });

  it("caps limit at 100", async () => {
    setupListQuery([], 0);
    const res = await templatesGET(getReq({ limit: "9999" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.limit).toBeLessThanOrEqual(100);
  });

  it("defaults to page 1 when page param is missing", async () => {
    setupListQuery([], 0);
    const res = await templatesGET(getReq());
    const json = await res.json();
    expect(json.page).toBe(1);
  });

  it("returns 400 for unknown category filter", async () => {
    const res = await templatesGET(getReq({ category: "invalid-category" }));
    expect(res.status).toBe(400);
  });

  it("accepts valid category filter without error", async () => {
    setupListQuery([FAKE_TEMPLATE], 1);
    const res = await templatesGET(getReq({ category: "coding" }));
    expect(res.status).toBe(200);
  });

  it("accepts tags filter and applies it", async () => {
    setupListQuery([FAKE_TEMPLATE], 1);
    const res = await templatesGET(getReq({ tags: "coding,multi-step" }));
    expect(res.status).toBe(200);
  });

  it("returns trending templates when trending=true", async () => {
    setupListQuery([FAKE_TEMPLATE], 1);
    const res = await templatesGET(getReq({ trending: "true" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.trending).toBe(true);
    expect(Array.isArray(json.templates)).toBe(true);
  });

  it("returns 401 when requesting private templates without auth", async () => {
    setupAuthFailure();
    const res = await templatesGET(getReq({ public: "false" }, ""));
    expect(res.status).toBe(401);
  });

  it("returns 500 on DB error", async () => {
    mockFrom.mockReturnValue(makeQueryBuilder(null, { message: "DB down" }));
    const res = await templatesGET(getReq());
    expect(res.status).toBe(500);
  });
});

// ---------------------------------------------------------------------------
// POST /api/templates — create
// ---------------------------------------------------------------------------

describe("POST /api/templates", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 99 });
  });

  const VALID_BODY = {
    name: "My Coding Template",
    category: "coding",
    raw_prompt: "Write a TypeScript function that sorts an array of numbers in ascending order using quicksort.",
    dimension_weights: { specificity: 0.3, contextEngineering: 0.2 },
    tags: ["typescript", "sorting"],
    is_public: true,
  };

  it("creates template and returns 201 with template", async () => {
    setupAuthSuccess();
    setupInsertQuery(FAKE_TEMPLATE);
    const res = await templatesPOST(postReq(VALID_BODY));
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.template).toBeDefined();
  });

  it("returns 401 when not authenticated", async () => {
    setupAuthFailure();
    const res = await templatesPOST(postReq(VALID_BODY));
    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await templatesPOST(postReq(VALID_BODY));
    expect(res.status).toBe(429);
  });

  it("returns 400 when name is empty", async () => {
    setupAuthSuccess();
    const res = await templatesPOST(postReq({ ...VALID_BODY, name: "" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/name/i);
  });

  it("returns 400 when name is missing", async () => {
    setupAuthSuccess();
    const { name: _omit, ...bodyWithoutName } = VALID_BODY;
    const res = await templatesPOST(postReq(bodyWithoutName));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/name/i);
  });

  it("returns 400 when name exceeds 200 chars", async () => {
    setupAuthSuccess();
    const res = await templatesPOST(postReq({ ...VALID_BODY, name: "x".repeat(201) }));
    expect(res.status).toBe(400);
  });

  it("returns 400 when raw_prompt is missing", async () => {
    setupAuthSuccess();
    const { raw_prompt: _omit, ...bodyNoPrompt } = VALID_BODY;
    const res = await templatesPOST(postReq(bodyNoPrompt));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/raw_prompt/i);
  });

  it("returns 400 when raw_prompt exceeds 10,000 chars", async () => {
    setupAuthSuccess();
    const res = await templatesPOST(postReq({ ...VALID_BODY, raw_prompt: "x".repeat(10_001) }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/10,000/);
  });

  it("returns 400 when raw_prompt is blank (whitespace only)", async () => {
    setupAuthSuccess();
    const res = await templatesPOST(postReq({ ...VALID_BODY, raw_prompt: "   " }));
    expect(res.status).toBe(400);
  });

  it("returns 400 for invalid category", async () => {
    setupAuthSuccess();
    const res = await templatesPOST(postReq({ ...VALID_BODY, category: "bad-cat" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/category/i);
  });

  it("returns 400 for invalid dimension_weights key", async () => {
    setupAuthSuccess();
    const res = await templatesPOST(
      postReq({ ...VALID_BODY, dimension_weights: { notADimension: 0.5 } })
    );
    expect(res.status).toBe(400);
  });

  it("returns 400 for dimension_weights value out of range", async () => {
    setupAuthSuccess();
    const res = await templatesPOST(
      postReq({ ...VALID_BODY, dimension_weights: { specificity: 1.5 } })
    );
    expect(res.status).toBe(400);
  });

  it("returns 400 when tags array exceeds 10 items", async () => {
    setupAuthSuccess();
    const res = await templatesPOST(
      postReq({ ...VALID_BODY, tags: Array.from({ length: 11 }, (_, i) => `tag${i}`) })
    );
    expect(res.status).toBe(400);
  });

  it("merges user-supplied tags with auto-generated tags", async () => {
    setupAuthSuccess();
    // Capture what gets inserted
    let insertedRow: Record<string, unknown> | null = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const builder: any = {
      select: vi.fn().mockReturnThis(),
      insert: vi.fn().mockImplementation((row: unknown) => {
        insertedRow = row as Record<string, unknown>;
        return builder;
      }),
      update: vi.fn().mockReturnThis(),
      delete: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      contains: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: FAKE_TEMPLATE, error: null }),
      then: (resolve: (v: unknown) => void) => resolve({ data: FAKE_TEMPLATE, error: null, count: 1 }),
    };
    mockFrom.mockReturnValue(builder);

    const promptWithOutputSpec =
      "Write a TypeScript function and return it as a JSON object with key 'code'. " +
      "You must follow the given constraints exactly.";

    await templatesPOST(
      postReq({ ...VALID_BODY, raw_prompt: promptWithOutputSpec, tags: ["typescript"] })
    );

    expect(insertedRow).not.toBeNull();
    const tags = (insertedRow as unknown as Record<string, unknown>).tags as string[];
    expect(Array.isArray(tags)).toBe(true);
    // "typescript" user tag should be present
    expect(tags).toContain("typescript");
    // auto-tags like "coding" or "output-specified" should also appear
    expect(tags.length).toBeGreaterThan(1);
  });

  it("returns 400 for invalid JSON body", async () => {
    setupAuthSuccess();
    const req = new NextRequest(BASE_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "127.0.0.1", authorization: "Bearer valid-token" },
      body: "{{not-json",
    });
    const res = await templatesPOST(req);
    expect(res.status).toBe(400);
  });

  it("scores raw_prompt using scorePrompt and stores avg_aes", async () => {
    setupAuthSuccess();
    let insertedRow: Record<string, unknown> | null = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const builder: any = {
      select: vi.fn().mockReturnThis(),
      insert: vi.fn().mockImplementation((row: unknown) => { insertedRow = row as Record<string, unknown>; return builder; }),
      eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), range: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: FAKE_TEMPLATE, error: null }),
      then: (resolve: (v: unknown) => void) => resolve({ data: FAKE_TEMPLATE, error: null, count: 1 }),
    };
    mockFrom.mockReturnValue(builder);

    await templatesPOST(postReq(VALID_BODY));
    expect(insertedRow).not.toBeNull();
    expect((insertedRow as unknown as Record<string, unknown>).avg_aes).toBe(75); // from mocked scorePrompt
  });

  it("returns 500 on DB insert error", async () => {
    setupAuthSuccess();
    mockFrom.mockReturnValue(makeQueryBuilder(null, { message: "constraint violation" }));
    const res = await templatesPOST(postReq(VALID_BODY));
    expect(res.status).toBe(500);
  });
});

// ---------------------------------------------------------------------------
// GET /api/templates/[id] — detail
// ---------------------------------------------------------------------------

describe("GET /api/templates/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 99 });
  });

  function idParams(id: string) {
    return { params: Promise.resolve({ id }) };
  }

  it("returns 200 with template for public template", async () => {
    setupSingleQuery(FAKE_TEMPLATE);
    const req = makeRequest("GET", `${BASE_URL}/tpl-1`);
    const res = await templateDetailGET(req, idParams("tpl-1"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.template.id).toBe("tpl-1");
  });

  it("returns 404 when template does not exist", async () => {
    setupSingleQuery(null, { message: "not found" });
    const req = makeRequest("GET", `${BASE_URL}/nonexistent`);
    const res = await templateDetailGET(req, idParams("nonexistent"));
    expect(res.status).toBe(404);
  });

  it("returns 403 for private template accessed by non-owner", async () => {
    setupSingleQuery(FAKE_PRIVATE_TEMPLATE);
    setupAuthSuccess("user-other"); // different user
    const req = makeRequest("GET", `${BASE_URL}/tpl-private`);
    const res = await templateDetailGET(req, idParams("tpl-private"));
    expect(res.status).toBe(403);
  });

  it("returns 200 for private template accessed by owner", async () => {
    setupSingleQuery(FAKE_PRIVATE_TEMPLATE);
    setupAuthSuccess("user-owner");
    const req = makeRequest("GET", `${BASE_URL}/tpl-private`);
    const res = await templateDetailGET(req, idParams("tpl-private"));
    expect(res.status).toBe(200);
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const req = makeRequest("GET", `${BASE_URL}/tpl-1`);
    const res = await templateDetailGET(req, idParams("tpl-1"));
    expect(res.status).toBe(429);
  });
});

// ---------------------------------------------------------------------------
// PUT /api/templates/[id] — update
// ---------------------------------------------------------------------------

describe("PUT /api/templates/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 99 });
  });

  function idParams(id: string) {
    return { params: Promise.resolve({ id }) };
  }

  function putReq(id: string, body: unknown, token = "valid-token") {
    return makeRequest("PUT", `${BASE_URL}/${id}`, body, token);
  }

  it("updates template name and returns 200", async () => {
    setupAuthSuccess("user-1");
    setupSequentialQueries([
      { data: { id: "tpl-1", user_id: "user-1" }, error: null }, // ownership check
      { data: { ...FAKE_TEMPLATE, name: "Updated Name" }, error: null }, // update result
    ]);
    const res = await templatePUT(putReq("tpl-1", { name: "Updated Name" }), idParams("tpl-1"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
  });

  it("returns 401 when not authenticated", async () => {
    setupAuthFailure();
    const res = await templatePUT(putReq("tpl-1", { name: "x" }, ""), idParams("tpl-1"));
    expect(res.status).toBe(401);
  });

  it("returns 403 when user does not own template", async () => {
    setupAuthSuccess("user-other");
    setupSequentialQueries([
      { data: { id: "tpl-1", user_id: "user-1" }, error: null }, // owner is user-1, not user-other
    ]);
    const res = await templatePUT(putReq("tpl-1", { name: "Hack" }), idParams("tpl-1"));
    expect(res.status).toBe(403);
  });

  it("returns 404 when template does not exist", async () => {
    setupAuthSuccess("user-1");
    setupSequentialQueries([{ data: null, error: { message: "not found" } }]);
    const res = await templatePUT(putReq("nope", { name: "x" }), idParams("nope"));
    expect(res.status).toBe(404);
  });

  it("returns 400 for empty name in update", async () => {
    setupAuthSuccess("user-1");
    setupSequentialQueries([{ data: { id: "tpl-1", user_id: "user-1" }, error: null }]);
    const res = await templatePUT(putReq("tpl-1", { name: "" }), idParams("tpl-1"));
    expect(res.status).toBe(400);
  });

  it("returns 400 for invalid category in update", async () => {
    setupAuthSuccess("user-1");
    setupSequentialQueries([{ data: { id: "tpl-1", user_id: "user-1" }, error: null }]);
    const res = await templatePUT(putReq("tpl-1", { category: "unknown" }), idParams("tpl-1"));
    expect(res.status).toBe(400);
  });

  it("returns 400 when raw_prompt exceeds 10k chars in update", async () => {
    setupAuthSuccess("user-1");
    setupSequentialQueries([{ data: { id: "tpl-1", user_id: "user-1" }, error: null }]);
    const res = await templatePUT(
      putReq("tpl-1", { raw_prompt: "x".repeat(10_001) }),
      idParams("tpl-1")
    );
    expect(res.status).toBe(400);
  });

  it("returns 400 when no valid fields are provided", async () => {
    setupAuthSuccess("user-1");
    setupSequentialQueries([{ data: { id: "tpl-1", user_id: "user-1" }, error: null }]);
    const res = await templatePUT(putReq("tpl-1", {}), idParams("tpl-1"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/No valid fields/i);
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await templatePUT(putReq("tpl-1", { name: "x" }), idParams("tpl-1"));
    expect(res.status).toBe(429);
  });
});

// ---------------------------------------------------------------------------
// DELETE /api/templates/[id]
// ---------------------------------------------------------------------------

describe("DELETE /api/templates/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 99 });
  });

  function idParams(id: string) {
    return { params: Promise.resolve({ id }) };
  }

  function delReq(id: string, token = "valid-token") {
    return makeRequest("DELETE", `${BASE_URL}/${id}`, undefined, token);
  }

  it("deletes owned template and returns 200", async () => {
    setupAuthSuccess("user-1");
    setupSequentialQueries([
      { data: { id: "tpl-1", user_id: "user-1" }, error: null }, // ownership fetch
      { data: null, error: null }, // delete result
    ]);
    const res = await templateDELETE(delReq("tpl-1"), idParams("tpl-1"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.id).toBe("tpl-1");
  });

  it("returns 401 when not authenticated", async () => {
    setupAuthFailure();
    const res = await templateDELETE(delReq("tpl-1", ""), idParams("tpl-1"));
    expect(res.status).toBe(401);
  });

  it("returns 403 when user does not own template", async () => {
    setupAuthSuccess("user-other");
    setupSequentialQueries([
      { data: { id: "tpl-1", user_id: "user-1" }, error: null }, // owned by user-1
    ]);
    const res = await templateDELETE(delReq("tpl-1"), idParams("tpl-1"));
    expect(res.status).toBe(403);
  });

  it("returns 404 when template does not exist", async () => {
    setupAuthSuccess("user-1");
    setupSequentialQueries([{ data: null, error: { message: "not found" } }]);
    const res = await templateDELETE(delReq("ghost"), idParams("ghost"));
    expect(res.status).toBe(404);
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await templateDELETE(delReq("tpl-1"), idParams("tpl-1"));
    expect(res.status).toBe(429);
  });
});
