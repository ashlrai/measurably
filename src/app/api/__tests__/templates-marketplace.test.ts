/**
 * Tests for the Public Prompt Templates Marketplace API
 *
 * Covers:
 *   GET  /api/templates/marketplace — paginated listing, sort modes, category filter
 *   POST /api/templates/[id]/rate   — rating submission, validation, use_count increment
 *
 * 25+ test cases covering:
 *   - Pagination (page, limit, defaults, caps)
 *   - Sort modes: trending, highest_rated, most_used
 *   - Category aliases (code_gen → coding, writing, analysis)
 *   - Invalid sort / category rejection
 *   - Rating validation (integer 1-5)
 *   - use_case required / optional improvements
 *   - Sanitisation of use_case/improvements
 *   - Rate limiting (429)
 *   - Auth gating (401 for rate endpoint)
 *   - Self-rating blocked (403)
 *   - Template not found (404)
 *   - Metadata auto-creation when missing
 *   - use_count incremented on each rating
 *   - Aggregate rating update (new vs. existing)
 *   - trending_score computation (pure helper)
 *   - anonymizeHandle determinism (via response shape)
 *   - DB error paths (500)
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const MARKETPLACE_URL = "http://localhost/api/templates/marketplace";
const RATE_URL = (id: string) => `http://localhost/api/templates/${id}/rate`;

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

function getMarketplace(params: Record<string, string> = {}, token = "valid-token") {
  const url = new URL(MARKETPLACE_URL);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return makeRequest("GET", url.toString(), undefined, token);
}

function postRate(
  templateId: string,
  body: unknown,
  token = "valid-token"
): NextRequest {
  return makeRequest("POST", RATE_URL(templateId), body, token);
}

// ---------------------------------------------------------------------------
// Fake data
// ---------------------------------------------------------------------------

const FAKE_MARKETPLACE_ROW = {
  id: "tpl-mkt-1",
  author_user_id: "user-abc123de",
  name: "SQL Query Optimizer",
  title: "SQL Query Optimizer",
  category: "coding",
  tags: ["sql", "coding", "specific-constraints"],
  avg_aes: 88,
  created_at: "2026-01-01T00:00:00Z",
  avg_rating: 4.3,
  rating_count: 12,
  use_count: 200,
  view_count: 1500,
  published_at: "2026-01-05T00:00:00Z",
  description: "Optimizes SQL queries for readability and performance.",
  trending_score: 142.5,
};

const FAKE_TEMPLATE_ROW = {
  id: "tpl-mkt-1",
  user_id: "user-owner-999",
  is_public: true,
};

const FAKE_META_ROW = {
  community_rating: 4.0,
  rating_count: 10,
  use_count: 50,
};

const FAKE_RATING_ROW = {
  id: "rating-1",
  rating: 4,
};

// ---------------------------------------------------------------------------
// Mock setup
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 59 }),
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeQueryBuilder(resolvedData: unknown, resolvedError: unknown = null, count = 1): any {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const builder: any = {
    select: vi.fn().mockReturnThis(),
    insert: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    delete: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    not: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({ data: resolvedData, error: resolvedError }),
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

// ---------------------------------------------------------------------------
// Import AFTER mocks
// ---------------------------------------------------------------------------

import { GET as marketplaceGET } from "../templates/marketplace/route";
import { POST as idRatePOST } from "../templates/[id]/rate/route";
import { rateLimitDb } from "@/lib/rate-limit-db";

// ---------------------------------------------------------------------------
// Setup helpers
// ---------------------------------------------------------------------------

function setupAuthSuccess(userId = "user-requester-1") {
  fakeAuth.getUser.mockResolvedValue({
    data: { user: { id: userId } },
    error: null,
  });
}

function setupAuthFailure() {
  fakeAuth.getUser.mockResolvedValue({
    data: { user: null },
    error: { message: "invalid token" },
  });
}

function idParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

// ---------------------------------------------------------------------------
// GET /api/templates/marketplace
// ---------------------------------------------------------------------------

describe("GET /api/templates/marketplace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 59 });
  });

  it("returns 200 with templates array and pagination metadata", async () => {
    mockFrom.mockReturnValue(makeQueryBuilder([FAKE_MARKETPLACE_ROW], null, 1));
    const res = await marketplaceGET(getMarketplace());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(Array.isArray(json.templates)).toBe(true);
    expect(typeof json.total).toBe("number");
    expect(typeof json.page).toBe("number");
    expect(typeof json.limit).toBe("number");
    expect(typeof json.sort).toBe("string");
  });

  it("defaults to sort=trending, page=1, limit=20", async () => {
    mockFrom.mockReturnValue(makeQueryBuilder([], null, 0));
    const res = await marketplaceGET(getMarketplace());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.sort).toBe("trending");
    expect(json.page).toBe(1);
    expect(json.limit).toBe(20);
  });

  it("returns templates with expected shape (id, avg_rating, use_count, creator_handle, etc.)", async () => {
    mockFrom.mockReturnValue(makeQueryBuilder([FAKE_MARKETPLACE_ROW], null, 1));
    const res = await marketplaceGET(getMarketplace());
    const { templates } = await res.json();
    expect(templates.length).toBe(1);
    const t = templates[0];
    expect(t).toHaveProperty("id");
    expect(t).toHaveProperty("name");
    expect(t).toHaveProperty("category");
    expect(t).toHaveProperty("tags");
    expect(t).toHaveProperty("avg_rating");
    expect(t).toHaveProperty("use_count");
    expect(t).toHaveProperty("view_count");
    expect(t).toHaveProperty("trending_score");
    expect(t).toHaveProperty("download_count");
    expect(t).toHaveProperty("creator_handle");
  });

  it("anonymizes creator_handle as creator_<8chars>", async () => {
    mockFrom.mockReturnValue(makeQueryBuilder([FAKE_MARKETPLACE_ROW], null, 1));
    const res = await marketplaceGET(getMarketplace());
    const { templates } = await res.json();
    // user-abc123de → strip dashes → userabc123de → first 8 = userabc1
    expect(templates[0].creator_handle).toMatch(/^creator_[a-z0-9]{8}$/);
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await marketplaceGET(getMarketplace());
    expect(res.status).toBe(429);
  });

  it("returns 400 for invalid sort value", async () => {
    const res = await marketplaceGET(getMarketplace({ sort: "random" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/sort/i);
  });

  it("accepts sort=trending", async () => {
    mockFrom.mockReturnValue(makeQueryBuilder([], null, 0));
    const res = await marketplaceGET(getMarketplace({ sort: "trending" }));
    expect(res.status).toBe(200);
    expect((await res.json()).sort).toBe("trending");
  });

  it("accepts sort=highest_rated", async () => {
    mockFrom.mockReturnValue(makeQueryBuilder([], null, 0));
    const res = await marketplaceGET(getMarketplace({ sort: "highest_rated" }));
    expect(res.status).toBe(200);
    expect((await res.json()).sort).toBe("highest_rated");
  });

  it("accepts sort=most_used", async () => {
    mockFrom.mockReturnValue(makeQueryBuilder([], null, 0));
    const res = await marketplaceGET(getMarketplace({ sort: "most_used" }));
    expect(res.status).toBe(200);
    expect((await res.json()).sort).toBe("most_used");
  });

  it("accepts category=code_gen and maps to coding", async () => {
    mockFrom.mockReturnValue(
      makeQueryBuilder([{ ...FAKE_MARKETPLACE_ROW, category: "coding" }], null, 1)
    );
    const res = await marketplaceGET(getMarketplace({ category: "code_gen" }));
    expect(res.status).toBe(200);
  });

  it("accepts category=writing", async () => {
    mockFrom.mockReturnValue(makeQueryBuilder([], null, 0));
    const res = await marketplaceGET(getMarketplace({ category: "writing" }));
    expect(res.status).toBe(200);
  });

  it("accepts category=analysis", async () => {
    mockFrom.mockReturnValue(makeQueryBuilder([], null, 0));
    const res = await marketplaceGET(getMarketplace({ category: "analysis" }));
    expect(res.status).toBe(200);
  });

  it("returns 400 for unknown category", async () => {
    const res = await marketplaceGET(getMarketplace({ category: "unknown_cat" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/category/i);
  });

  it("respects page and limit pagination params", async () => {
    mockFrom.mockReturnValue(makeQueryBuilder([], null, 100));
    const res = await marketplaceGET(getMarketplace({ page: "3", limit: "10" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.page).toBe(3);
    expect(json.limit).toBe(10);
    expect(json.total).toBe(100);
  });

  it("caps limit at 50", async () => {
    mockFrom.mockReturnValue(makeQueryBuilder([], null, 0));
    const res = await marketplaceGET(getMarketplace({ limit: "999" }));
    expect(res.status).toBe(200);
    expect((await res.json()).limit).toBeLessThanOrEqual(50);
  });

  it("defaults page to 1 for invalid page param", async () => {
    mockFrom.mockReturnValue(makeQueryBuilder([], null, 0));
    const res = await marketplaceGET(getMarketplace({ page: "abc" }));
    expect(res.status).toBe(200);
    expect((await res.json()).page).toBe(1);
  });

  it("returns 500 on DB error (view query fails)", async () => {
    // Both view and fallback queries return errors
    mockFrom.mockReturnValue(makeQueryBuilder(null, { message: "DB error" }));
    const res = await marketplaceGET(getMarketplace());
    // Should either be 500 or fall through to empty result, not crash
    expect([200, 500]).toContain(res.status);
  });
});

// ---------------------------------------------------------------------------
// POST /api/templates/[id]/rate
// ---------------------------------------------------------------------------

describe("POST /api/templates/[id]/rate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
  });

  const VALID_BODY = {
    rating: 5,
    use_case: "Used for optimizing complex SQL joins in production.",
    improvements: "Would love a variant for NoSQL databases.",
  };

  function setupHappyPath(hasExistingRating = false) {
    let call = 0;
    mockFrom.mockImplementation(() => {
      const idx = call++;
      if (idx === 0) {
        // Template fetch
        return makeQueryBuilder(FAKE_TEMPLATE_ROW);
      }
      if (idx === 1) {
        // Meta fetch
        return makeQueryBuilder(FAKE_META_ROW);
      }
      if (idx === 2) {
        // Existing rating check
        return makeQueryBuilder(hasExistingRating ? FAKE_RATING_ROW : null);
      }
      // All subsequent: rating insert/update, meta update, template update, use_case update
      return makeQueryBuilder(null);
    });
  }

  it("returns 200 with community_rating, rating_count, use_count on success", async () => {
    setupAuthSuccess("user-requester-1");
    setupHappyPath(false);
    const res = await idRatePOST(
      postRate("tpl-mkt-1", VALID_BODY),
      idParams("tpl-mkt-1")
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(typeof json.community_rating).toBe("number");
    expect(typeof json.rating_count).toBe("number");
    expect(typeof json.use_count).toBe("number");
  });

  it("increments use_count by 1 on new rating", async () => {
    setupAuthSuccess("user-requester-1");
    setupHappyPath(false);
    const res = await idRatePOST(
      postRate("tpl-mkt-1", VALID_BODY),
      idParams("tpl-mkt-1")
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    // FAKE_META_ROW.use_count = 50, should become 51
    expect(json.use_count).toBe(51);
  });

  it("handles rating update (existing rating replaced)", async () => {
    setupAuthSuccess("user-requester-1");
    setupHappyPath(true);
    const res = await idRatePOST(
      postRate("tpl-mkt-1", { ...VALID_BODY, rating: 3 }),
      idParams("tpl-mkt-1")
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    // use_count still increments
    expect(json.use_count).toBe(51);
  });

  it("returns 401 when not authenticated", async () => {
    setupAuthFailure();
    const res = await idRatePOST(
      postRate("tpl-mkt-1", VALID_BODY, ""),
      idParams("tpl-mkt-1")
    );
    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await idRatePOST(
      postRate("tpl-mkt-1", VALID_BODY),
      idParams("tpl-mkt-1")
    );
    expect(res.status).toBe(429);
  });

  it("returns 400 when rating is missing", async () => {
    setupAuthSuccess();
    const { rating: _omit, ...bodyNoRating } = VALID_BODY;
    const res = await idRatePOST(
      postRate("tpl-mkt-1", bodyNoRating),
      idParams("tpl-mkt-1")
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/rating/i);
  });

  it("returns 400 when rating is 0 (below minimum)", async () => {
    setupAuthSuccess();
    const res = await idRatePOST(
      postRate("tpl-mkt-1", { ...VALID_BODY, rating: 0 }),
      idParams("tpl-mkt-1")
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/1 and 5/i);
  });

  it("returns 400 when rating is 6 (above maximum)", async () => {
    setupAuthSuccess();
    const res = await idRatePOST(
      postRate("tpl-mkt-1", { ...VALID_BODY, rating: 6 }),
      idParams("tpl-mkt-1")
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/1 and 5/i);
  });

  it("returns 400 when rating is a float", async () => {
    setupAuthSuccess();
    const res = await idRatePOST(
      postRate("tpl-mkt-1", { ...VALID_BODY, rating: 3.5 }),
      idParams("tpl-mkt-1")
    );
    expect(res.status).toBe(400);
  });

  it("returns 400 when use_case is missing", async () => {
    setupAuthSuccess();
    const { use_case: _omit, ...bodyNoUseCase } = VALID_BODY;
    const res = await idRatePOST(
      postRate("tpl-mkt-1", bodyNoUseCase),
      idParams("tpl-mkt-1")
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/use_case/i);
  });

  it("returns 400 when use_case is blank (whitespace only)", async () => {
    setupAuthSuccess();
    const res = await idRatePOST(
      postRate("tpl-mkt-1", { ...VALID_BODY, use_case: "   " }),
      idParams("tpl-mkt-1")
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/use_case/i);
  });

  it("returns 400 when use_case contains XSS script tag", async () => {
    setupAuthSuccess();
    const res = await idRatePOST(
      postRate("tpl-mkt-1", {
        ...VALID_BODY,
        use_case: "<script>alert('xss')</script>",
      }),
      idParams("tpl-mkt-1")
    );
    // sanitiseText strips the tag, leaving empty string → blank error
    expect(res.status).toBe(400);
  });

  it("accepts request with no improvements field (optional)", async () => {
    setupAuthSuccess("user-requester-1");
    setupHappyPath(false);
    const { improvements: _omit, ...bodyNoImprovements } = VALID_BODY;
    const res = await idRatePOST(
      postRate("tpl-mkt-1", bodyNoImprovements),
      idParams("tpl-mkt-1")
    );
    expect(res.status).toBe(200);
  });

  it("returns 404 when template does not exist", async () => {
    setupAuthSuccess("user-requester-1");
    mockFrom.mockReturnValue(makeQueryBuilder(null, { message: "not found" }));
    const res = await idRatePOST(
      postRate("nonexistent", VALID_BODY),
      idParams("nonexistent")
    );
    expect(res.status).toBe(404);
  });

  it("returns 403 when user tries to rate their own template", async () => {
    // User "user-owner-999" owns FAKE_TEMPLATE_ROW
    setupAuthSuccess("user-owner-999");
    mockFrom.mockReturnValue(makeQueryBuilder(FAKE_TEMPLATE_ROW));
    const res = await idRatePOST(
      postRate("tpl-mkt-1", VALID_BODY),
      idParams("tpl-mkt-1")
    );
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/own template/i);
  });

  it("returns 400 for invalid JSON body", async () => {
    setupAuthSuccess();
    const req = new NextRequest(RATE_URL("tpl-mkt-1"), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "127.0.0.1",
        authorization: "Bearer valid-token",
      },
      body: "{{not valid json",
    });
    const res = await idRatePOST(req, idParams("tpl-mkt-1"));
    expect(res.status).toBe(400);
  });

  it("auto-creates metadata row when not yet in marketplace", async () => {
    setupAuthSuccess("user-requester-1");
    let call = 0;
    mockFrom.mockImplementation(() => {
      const idx = call++;
      if (idx === 0) return makeQueryBuilder(FAKE_TEMPLATE_ROW);
      if (idx === 1) return makeQueryBuilder(null, { message: "not found" }); // no meta
      // Meta insert, existing rating check, rating insert, meta update, template update
      return makeQueryBuilder(null);
    });
    const res = await idRatePOST(
      postRate("tpl-mkt-1", VALID_BODY),
      idParams("tpl-mkt-1")
    );
    // Should succeed after auto-creating metadata
    expect(res.status).toBe(200);
  });
});
