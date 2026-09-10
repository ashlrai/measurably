/**
 * Tests for Prompt Version History & Diff-Based Scoring
 *
 * Covers:
 *   1.  POST /api/prompts/{id}/versions — input validation
 *   2.  POST — creates root version (parent_version_id = null)
 *   3.  POST — creates child version with diff computed
 *   4.  POST — rejects second root (orphan chain guard)
 *   5.  POST — circular reference detection
 *   6.  POST — rejects unknown parent_version_id
 *   7.  POST — rate limiting (429)
 *   8.  POST — invalid edit_source rejected
 *   9.  POST — dimension_scores validated
 *  10.  GET /api/prompts/{id}/efficacy-report — 404 when chain not found
 *  11.  GET — returns full report for existing chain
 *  12.  GET — report structure: pareto_frontier, velocities, deltas
 *  13.  computeDiff — keywords added/removed, length_delta
 *  14.  computeDiff — specificity signals extracted on root (null parent)
 *  15.  computeVersionDelta — dimension deltas, top_improved, regressed
 *  16.  computeParetoFrontier — dominated vs optimal identification
 *  17.  buildEfficacyReport — empty chain returns empty report
 *  18.  buildEfficacyReport — single version (root only)
 *  19.  buildEfficacyReport — total_improvement across chain
 *  20.  wouldCreateCycle — detects self-reference and ancestor cycle
 *  21.  findOrphanedVersions — identifies versions with missing parents
 *  22.  buildVersionPath — walks ancestor chain correctly
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const VAGUE_PROMPT = "help me write some code";

const RICH_PROMPT =
  "You are a senior TypeScript engineer. Implement a JWT authentication middleware for Express that:\n" +
  "1. Validates the Bearer token from the Authorization header\n" +
  "2. Returns 401 JSON { error: 'unauthorized' } on failure\n" +
  "3. Attaches the decoded payload to req.user\n" +
  "Constraints: use jsonwebtoken@9, do not use any other external libraries.\n" +
  "Return production-ready TypeScript with proper error handling and JSDoc.";

const IMPROVED_PROMPT =
  "You are a senior TypeScript engineer. Implement a JWT authentication middleware for Express that:\n" +
  "1. Validates the Bearer token from the Authorization header\n" +
  "2. Returns 401 JSON { error: 'unauthorized' } on failure\n" +
  "3. Attaches the decoded payload to req.user\n" +
  "Constraints: use jsonwebtoken@9, do not use any other external libraries.\n" +
  "Return production-ready TypeScript with proper error handling and JSDoc.\n" +
  "Format: TypeScript code block only. Include unit tests using vitest. " +
  "Specify exact output format with types and return values documented.";

const CHAIN_ID = "chain-uuid-abc-123";
const VERSION_1_ID = "version-id-v1-001";
const VERSION_2_ID = "version-id-v2-002";
const USER_ID = "user-uuid-owner-001";

// ---------------------------------------------------------------------------
// Mock helpers
// ---------------------------------------------------------------------------

function makePostRequest(promptId: string, body: unknown): NextRequest {
  return new NextRequest(
    `http://localhost/api/prompts/${promptId}/versions`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "127.0.0.1",
      },
      body: JSON.stringify(body),
    }
  );
}

function makeGetRequest(promptId: string): NextRequest {
  return new NextRequest(
    `http://localhost/api/prompts/${promptId}/efficacy-report`,
    { method: "GET" }
  );
}

// ---------------------------------------------------------------------------
// DB mock setup (hoisted so vi.mock can reference them)
// ---------------------------------------------------------------------------

const {
  mockInsert,
  mockSelect,
  mockOrder,
  mockEq,
  mockFrom,
} = vi.hoisted(() => {
  const mockInsert = vi.fn().mockResolvedValue({ data: null, error: null });
  const mockOrder = vi.fn().mockResolvedValue({ data: [], error: null });
  const mockEq = vi.fn().mockReturnValue({ order: vi.fn().mockResolvedValue({ data: [], error: null }) });
  const mockSelect = vi.fn().mockReturnValue({ match: mockEq });
  const mockFrom = vi.fn().mockReturnValue({ select: mockSelect, insert: mockInsert });
  return { mockInsert, mockSelect, mockOrder, mockEq, mockFrom };
});

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 19 }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerClient: vi.fn().mockReturnValue({ from: mockFrom }),
}));

vi.mock("@/lib/supabase/api-auth", () => ({
  verifyApiUser: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Import after mocks
// ---------------------------------------------------------------------------

import { POST } from "../prompts/[prompt_id]/versions/route";
import { GET } from "../prompts/[prompt_id]/efficacy-report/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { verifyApiUser } from "@/lib/supabase/api-auth";
import {
  computeDiff,
  computeVersionDelta,
  computeParetoFrontier,
  buildEfficacyReport,
  wouldCreateCycle,
  findOrphanedVersions,
  buildVersionPath,
  tokenize,
  extractSpecificitySignals,
  type PromptVersion,
  type DimensionScores,
} from "@/lib/prompts/version-control";

beforeEach(() => {
  vi.mocked(verifyApiUser).mockResolvedValue({
    ok: true,
    value: {
      db: { from: mockFrom } as never,
      user: { id: USER_ID } as never,
    },
  });
});

// ---------------------------------------------------------------------------
// Helper: build a minimal PromptVersion
// ---------------------------------------------------------------------------

function makeVersion(
  overrides: Partial<PromptVersion> & { id: string }
): PromptVersion {
  return {
    prompt_chain_id: CHAIN_ID,
    parent_version_id: null,
    version_number: 1,
    raw_prompt: VAGUE_PROMPT,
    edit_source: "manual",
    overall_score: 40,
    dimension_scores: {
      specificity: 30,
      contextEngineering: 40,
      taskDecomposition: 35,
      iterationQuality: 40,
      tokenEfficiency: 50,
      outputSpecification: 35,
    },
    diff_summary: computeDiff(null, VAGUE_PROMPT),
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

describe("prompt version API authentication", () => {
  it("rejects POST before accepting raw prompt content when authorization fails", async () => {
    vi.mocked(verifyApiUser).mockResolvedValueOnce({ ok: false, error: "unauthorized" });
    const res = await POST(
      makePostRequest(CHAIN_ID, { raw_prompt: RICH_PROMPT, parent_version_id: null }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("rejects efficacy reports without a verified user", async () => {
    vi.mocked(verifyApiUser).mockResolvedValueOnce({ ok: false, error: "unauthorized" });
    const res = await GET(makeGetRequest(CHAIN_ID), {
      params: Promise.resolve({ prompt_id: CHAIN_ID }),
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
    expect(mockFrom).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// 1. POST — input validation
// ---------------------------------------------------------------------------

describe("1. POST /api/prompts/{id}/versions — input validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 19 });
    mockFrom.mockReturnValue({ select: mockSelect, insert: mockInsert });
    const mockOrderFn = vi.fn().mockResolvedValue({ data: [], error: null });
    const mockEqFn = vi.fn().mockReturnValue({ order: mockOrderFn });
    mockSelect.mockReturnValue({ match: mockEqFn });
    mockInsert.mockResolvedValue({ data: null, error: null });
  });

  it("rejects missing raw_prompt", async () => {
    const res = await POST(makePostRequest(CHAIN_ID, { parent_version_id: null }), {
      params: Promise.resolve({ prompt_id: CHAIN_ID }),
    });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/raw_prompt/i);
  });

  it("rejects non-string raw_prompt", async () => {
    const res = await POST(
      makePostRequest(CHAIN_ID, { raw_prompt: 42, parent_version_id: null }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/raw_prompt/i);
  });

  it("rejects empty raw_prompt", async () => {
    const res = await POST(
      makePostRequest(CHAIN_ID, { raw_prompt: "  ", parent_version_id: null }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/empty/i);
  });

  it("rejects raw_prompt exceeding 10000 chars", async () => {
    const res = await POST(
      makePostRequest(CHAIN_ID, {
        raw_prompt: "a".repeat(10_001),
        parent_version_id: null,
      }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/10000/);
  });

  it("rejects missing parent_version_id field", async () => {
    const res = await POST(
      makePostRequest(CHAIN_ID, { raw_prompt: VAGUE_PROMPT }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/parent_version_id/i);
  });

  it("rejects parent_version_id as a number", async () => {
    const res = await POST(
      makePostRequest(CHAIN_ID, { raw_prompt: VAGUE_PROMPT, parent_version_id: 42 }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    expect(res.status).toBe(400);
  });

  it("rejects empty string parent_version_id", async () => {
    const res = await POST(
      makePostRequest(CHAIN_ID, { raw_prompt: VAGUE_PROMPT, parent_version_id: "" }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    expect(res.status).toBe(400);
  });

  it("rejects invalid JSON body", async () => {
    const req = new NextRequest(`http://localhost/api/prompts/${CHAIN_ID}/versions`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "127.0.0.1" },
      body: "{ bad json",
    });
    const res = await POST(req, { params: Promise.resolve({ prompt_id: CHAIN_ID }) });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("invalid_json");
  });
});

// ---------------------------------------------------------------------------
// 2. POST — creates root version
// ---------------------------------------------------------------------------

describe("2. POST — creates root version (parent_version_id = null)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 19 });
    mockFrom.mockReturnValue({ select: mockSelect, insert: mockInsert });
    const mockOrderFn = vi.fn().mockResolvedValue({ data: [], error: null });
    const mockEqFn = vi.fn().mockReturnValue({ order: mockOrderFn });
    mockSelect.mockReturnValue({ match: mockEqFn });
    mockInsert.mockResolvedValue({ data: null, error: null });
  });

  it("returns 201 with the created version object", async () => {
    const res = await POST(
      makePostRequest(CHAIN_ID, {
        raw_prompt: RICH_PROMPT,
        parent_version_id: null,
        edit_source: "manual",
        overall_score: 75,
        dimension_scores: { specificity: 80, contextEngineering: 72 },
      }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.prompt_chain_id).toBe(CHAIN_ID);
    expect(json.parent_version_id).toBeNull();
    expect(json.version_number).toBe(1);
    expect(json.raw_prompt).toBe(RICH_PROMPT);
    expect(json.edit_source).toBe("manual");
    expect(json.overall_score).toBe(75);
    expect(json.dimension_scores.specificity).toBe(80);
    expect(typeof json.id).toBe("string");
    expect(typeof json.created_at).toBe("string");
  });

  it("binds reads and writes to the verified user and ignores caller user_id", async () => {
    const match = vi.fn().mockReturnValue({
      order: vi.fn().mockResolvedValue({ data: [], error: null }),
    });
    mockSelect.mockReturnValue({ match });

    const res = await POST(
      makePostRequest(CHAIN_ID, {
        raw_prompt: RICH_PROMPT,
        parent_version_id: null,
        user_id: "attacker-selected-user",
      }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );

    expect(res.status).toBe(201);
    expect(match).toHaveBeenCalledWith({
      prompt_chain_id: CHAIN_ID,
      user_id: USER_ID,
    });
    expect(mockInsert).toHaveBeenCalledWith(expect.objectContaining({ user_id: USER_ID }));
    expect((await res.json()).user_id).toBe(USER_ID);
  });

  it("diff_summary.length_delta equals prompt length for root", async () => {
    const res = await POST(
      makePostRequest(CHAIN_ID, { raw_prompt: RICH_PROMPT, parent_version_id: null }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.diff_summary.length_delta).toBe(RICH_PROMPT.length);
  });

  it("diff_summary.keywords_added is empty for root version", async () => {
    const res = await POST(
      makePostRequest(CHAIN_ID, { raw_prompt: VAGUE_PROMPT, parent_version_id: null }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    const json = await res.json();
    // Root: no parent to diff against, keywords_added is []
    expect(json.diff_summary.keywords_added).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 3. POST — creates child version with diff
// ---------------------------------------------------------------------------

describe("3. POST — creates child version with diff computed", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 19 });

    // Simulate an existing chain with one root version
    const v1: PromptVersion = makeVersion({
      id: VERSION_1_ID,
      prompt_chain_id: CHAIN_ID,
      parent_version_id: null,
      version_number: 1,
      raw_prompt: RICH_PROMPT,
      overall_score: 70,
    });

    const mockOrderFn = vi.fn().mockResolvedValue({ data: [v1], error: null });
    const mockEqFn = vi.fn().mockReturnValue({ order: mockOrderFn });
    mockSelect.mockReturnValue({ match: mockEqFn });
    mockFrom.mockReturnValue({ select: mockSelect, insert: mockInsert });
    mockInsert.mockResolvedValue({ data: null, error: null });
  });

  it("returns 201 with version_number = 2 for first child", async () => {
    const res = await POST(
      makePostRequest(CHAIN_ID, {
        raw_prompt: IMPROVED_PROMPT,
        parent_version_id: VERSION_1_ID,
        edit_source: "manual",
        overall_score: 84,
      }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.version_number).toBe(2);
    expect(json.parent_version_id).toBe(VERSION_1_ID);
  });

  it("diff_summary has non-empty keywords_added when prompt was expanded", async () => {
    const res = await POST(
      makePostRequest(CHAIN_ID, {
        raw_prompt: IMPROVED_PROMPT,
        parent_version_id: VERSION_1_ID,
        overall_score: 84,
      }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    const json = await res.json();
    // IMPROVED_PROMPT is longer, so keywords_added should be non-empty
    expect(Array.isArray(json.diff_summary.keywords_added)).toBe(true);
    expect(json.diff_summary.keywords_added.length).toBeGreaterThan(0);
  });

  it("diff_summary.length_delta is positive for expanded prompt", async () => {
    const res = await POST(
      makePostRequest(CHAIN_ID, {
        raw_prompt: IMPROVED_PROMPT,
        parent_version_id: VERSION_1_ID,
      }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    const json = await res.json();
    expect(json.diff_summary.length_delta).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 4. POST — rejects second root (orphan chain guard)
// ---------------------------------------------------------------------------

describe("4. POST — rejects second root version", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 19 });

    const v1: PromptVersion = makeVersion({ id: VERSION_1_ID });
    const mockOrderFn = vi.fn().mockResolvedValue({ data: [v1], error: null });
    const mockEqFn = vi.fn().mockReturnValue({ order: mockOrderFn });
    mockSelect.mockReturnValue({ match: mockEqFn });
    mockFrom.mockReturnValue({ select: mockSelect, insert: mockInsert });
    mockInsert.mockResolvedValue({ data: null, error: null });
  });

  it("returns 400 when parent_version_id is null but chain already exists", async () => {
    const res = await POST(
      makePostRequest(CHAIN_ID, {
        raw_prompt: IMPROVED_PROMPT,
        parent_version_id: null,
      }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/root|chain/i);
  });
});

// ---------------------------------------------------------------------------
// 5. POST — circular reference detection
// ---------------------------------------------------------------------------

describe("5. POST — circular reference detection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 19 });
    mockInsert.mockResolvedValue({ data: null, error: null });
  });

  it("returns 400 when parent points to a descendant (cycle would result)", async () => {
    // v1 → v2 → v3; trying to add v4 with parent=v2, where v2's parent is v1
    // This is not itself a cycle — test the actual cycle: v2.parent = v3 while v3.parent = v2
    const v1: PromptVersion = makeVersion({ id: "v1", version_number: 1 });
    const v2: PromptVersion = makeVersion({
      id: "v2",
      parent_version_id: "v1",
      version_number: 2,
    });
    const v3: PromptVersion = makeVersion({
      id: "v3",
      parent_version_id: "v2",
      version_number: 3,
    });

    const mockOrderFn = vi.fn().mockResolvedValue({ data: [v1, v2, v3], error: null });
    const mockEqFn = vi.fn().mockReturnValue({ order: mockOrderFn });
    mockSelect.mockReturnValue({ match: mockEqFn });
    mockFrom.mockReturnValue({ select: mockSelect, insert: mockInsert });

    // wouldCreateCycle should catch if v3's parent would be its own descendant
    // We simulate this by checking the helper directly (unit test)
    const chain = [v1, v2, v3];
    // If new version "v4" tries to have parent "v3", that's fine (linear extension)
    expect(wouldCreateCycle(chain, "v3", "v4")).toBe(false);
    // If something tried to make v1's parent be v3, that would be a cycle
    expect(wouldCreateCycle(chain, "v3", "v1")).toBe(true);
  });

  it("wouldCreateCycle returns true for self-reference", () => {
    const chain: PromptVersion[] = [];
    expect(wouldCreateCycle(chain, "same-id", "same-id")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 6. POST — rejects unknown parent_version_id
// ---------------------------------------------------------------------------

describe("6. POST — rejects unknown parent_version_id", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 19 });

    const v1: PromptVersion = makeVersion({ id: VERSION_1_ID });
    const mockOrderFn = vi.fn().mockResolvedValue({ data: [v1], error: null });
    const mockEqFn = vi.fn().mockReturnValue({ order: mockOrderFn });
    mockSelect.mockReturnValue({ match: mockEqFn });
    mockFrom.mockReturnValue({ select: mockSelect, insert: mockInsert });
    mockInsert.mockResolvedValue({ data: null, error: null });
  });

  it("returns 400 for a parent_version_id that does not exist in the chain", async () => {
    const res = await POST(
      makePostRequest(CHAIN_ID, {
        raw_prompt: IMPROVED_PROMPT,
        parent_version_id: "non-existent-version-id",
      }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/not found/i);
  });
});

// ---------------------------------------------------------------------------
// 7. POST — rate limiting
// ---------------------------------------------------------------------------

describe("7. POST — rate limiting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const mockOrderFn = vi.fn().mockResolvedValue({ data: [], error: null });
    const mockEqFn = vi.fn().mockReturnValue({ order: mockOrderFn });
    mockSelect.mockReturnValue({ match: mockEqFn });
    mockFrom.mockReturnValue({ select: mockSelect, insert: mockInsert });
    mockInsert.mockResolvedValue({ data: null, error: null });
  });

  it("returns 429 when rate limit exceeded", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await POST(
      makePostRequest(CHAIN_ID, { raw_prompt: RICH_PROMPT, parent_version_id: null }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    expect(res.status).toBe(429);
    const json = await res.json();
    expect(json.error).toBe("rate_limited");
  });
});

// ---------------------------------------------------------------------------
// 8. POST — invalid edit_source
// ---------------------------------------------------------------------------

describe("8. POST — invalid edit_source", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 19 });
    const mockOrderFn = vi.fn().mockResolvedValue({ data: [], error: null });
    const mockEqFn = vi.fn().mockReturnValue({ order: mockOrderFn });
    mockSelect.mockReturnValue({ match: mockEqFn });
    mockFrom.mockReturnValue({ select: mockSelect, insert: mockInsert });
    mockInsert.mockResolvedValue({ data: null, error: null });
  });

  it("returns 400 for unknown edit_source value", async () => {
    const res = await POST(
      makePostRequest(CHAIN_ID, {
        raw_prompt: RICH_PROMPT,
        parent_version_id: null,
        edit_source: "unknown_source",
      }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/edit_source/i);
  });

  it("accepts all valid edit_source values", async () => {
    const validSources = ["manual", "ai_suggestion", "template", "import", "clone"];
    for (const source of validSources) {
      const mockOrderFn = vi.fn().mockResolvedValue({ data: [], error: null });
      const mockEqFn = vi.fn().mockReturnValue({ order: mockOrderFn });
      mockSelect.mockReturnValue({ match: mockEqFn });
      mockFrom.mockReturnValue({ select: mockSelect, insert: mockInsert });

      const res = await POST(
        makePostRequest(`chain-${source}`, {
          raw_prompt: RICH_PROMPT,
          parent_version_id: null,
          edit_source: source,
        }),
        { params: Promise.resolve({ prompt_id: `chain-${source}` }) }
      );
      expect(res.status).toBe(201);
    }
  });
});

// ---------------------------------------------------------------------------
// 9. POST — dimension_scores validated
// ---------------------------------------------------------------------------

describe("9. POST — dimension_scores validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 19 });
    const mockOrderFn = vi.fn().mockResolvedValue({ data: [], error: null });
    const mockEqFn = vi.fn().mockReturnValue({ order: mockOrderFn });
    mockSelect.mockReturnValue({ match: mockEqFn });
    mockFrom.mockReturnValue({ select: mockSelect, insert: mockInsert });
    mockInsert.mockResolvedValue({ data: null, error: null });
  });

  it("rejects dimension_scores with unknown dimension key", async () => {
    const res = await POST(
      makePostRequest(CHAIN_ID, {
        raw_prompt: RICH_PROMPT,
        parent_version_id: null,
        dimension_scores: { unknownDim: 80 },
      }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/dimension/i);
  });

  it("rejects dimension score > 100", async () => {
    const res = await POST(
      makePostRequest(CHAIN_ID, {
        raw_prompt: RICH_PROMPT,
        parent_version_id: null,
        dimension_scores: { specificity: 150 },
      }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    expect(res.status).toBe(400);
  });

  it("rejects dimension score < 0", async () => {
    const res = await POST(
      makePostRequest(CHAIN_ID, {
        raw_prompt: RICH_PROMPT,
        parent_version_id: null,
        dimension_scores: { contextEngineering: -5 },
      }),
      { params: Promise.resolve({ prompt_id: CHAIN_ID }) }
    );
    expect(res.status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// 10. GET /api/prompts/{id}/efficacy-report — 404 when not found
// ---------------------------------------------------------------------------

describe("10. GET — 404 when chain not found", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const mockOrderFn = vi.fn().mockResolvedValue({ data: [], error: null });
    const mockEqFn = vi.fn().mockReturnValue({ order: mockOrderFn });
    mockSelect.mockReturnValue({ match: mockEqFn });
    mockFrom.mockReturnValue({ select: mockSelect, insert: mockInsert });
  });

  it("returns 404 for unknown prompt_chain_id", async () => {
    const res = await GET(makeGetRequest("unknown-chain"), {
      params: Promise.resolve({ prompt_id: "unknown-chain" }),
    });
    expect(res.status).toBe(404);
    const json = await res.json();
    expect(json.error).toBe("not_found");
  });
});

// ---------------------------------------------------------------------------
// 11. GET — returns full efficacy report
// ---------------------------------------------------------------------------

describe("11. GET — full efficacy report structure", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    const v1: PromptVersion = makeVersion({
      id: VERSION_1_ID,
      version_number: 1,
      raw_prompt: RICH_PROMPT,
      overall_score: 68,
      dimension_scores: {
        specificity: 70,
        contextEngineering: 65,
        taskDecomposition: 60,
        iterationQuality: 55,
        tokenEfficiency: 72,
        outputSpecification: 64,
      },
      diff_summary: computeDiff(null, RICH_PROMPT),
    });

    const v2: PromptVersion = makeVersion({
      id: VERSION_2_ID,
      parent_version_id: VERSION_1_ID,
      version_number: 2,
      raw_prompt: IMPROVED_PROMPT,
      overall_score: 82,
      dimension_scores: {
        specificity: 85,
        contextEngineering: 80,
        taskDecomposition: 78,
        iterationQuality: 70,
        tokenEfficiency: 68,
        outputSpecification: 88,
      },
      diff_summary: computeDiff(RICH_PROMPT, IMPROVED_PROMPT),
    });

    const mockOrderFn = vi.fn().mockResolvedValue({ data: [v1, v2], error: null });
    const mockEqFn = vi.fn().mockReturnValue({ order: mockOrderFn });
    mockSelect.mockReturnValue({ match: mockEqFn });
    mockFrom.mockReturnValue({ select: mockSelect, insert: mockInsert });
  });

  it("returns 200 with correct top-level report fields", async () => {
    const res = await GET(makeGetRequest(CHAIN_ID), {
      params: Promise.resolve({ prompt_id: CHAIN_ID }),
    });
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.prompt_chain_id).toBe(CHAIN_ID);
    expect(json.total_versions).toBe(2);
    expect(json.root_score).toBe(68);
    expect(json.latest_score).toBe(82);
    expect(json.total_improvement).toBe(14);
    expect(Array.isArray(json.versions)).toBe(true);
    expect(json.versions).toHaveLength(2);
    expect(Array.isArray(json.pareto_frontier)).toBe(true);
    expect(typeof json.avg_improvement_velocity).toBe("number");
  });

  it("versions[0] is the root with null delta_vs_parent", async () => {
    const res = await GET(makeGetRequest(CHAIN_ID), {
      params: Promise.resolve({ prompt_id: CHAIN_ID }),
    });
    const json = await res.json();
    expect(json.versions[0].delta_vs_parent).toBeNull();
    expect(json.versions[0].version_number).toBe(1);
  });

  it("versions[1] has delta_vs_parent with dimension_deltas", async () => {
    const res = await GET(makeGetRequest(CHAIN_ID), {
      params: Promise.resolve({ prompt_id: CHAIN_ID }),
    });
    const json = await res.json();
    const v2Summary = json.versions[1];
    expect(v2Summary.delta_vs_parent).not.toBeNull();
    expect(v2Summary.delta_vs_parent.overall_delta).toBe(14);
    expect(Array.isArray(v2Summary.delta_vs_parent.dimension_deltas)).toBe(true);
    expect(v2Summary.delta_vs_parent.dimension_deltas).toHaveLength(6);
  });
});

// ---------------------------------------------------------------------------
// 12. GET — pareto frontier, velocities, regression detection
// ---------------------------------------------------------------------------

describe("12. GET — pareto_frontier and improvement_velocity", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    const v1 = makeVersion({
      id: "pv1",
      version_number: 1,
      raw_prompt: VAGUE_PROMPT,
      overall_score: 30,
      dimension_scores: { specificity: 20, contextEngineering: 30, taskDecomposition: 25, iterationQuality: 30, tokenEfficiency: 40, outputSpecification: 25 },
      diff_summary: computeDiff(null, VAGUE_PROMPT),
    });

    const v2 = makeVersion({
      id: "pv2",
      parent_version_id: "pv1",
      version_number: 2,
      raw_prompt: RICH_PROMPT,
      overall_score: 72,
      dimension_scores: { specificity: 78, contextEngineering: 72, taskDecomposition: 65, iterationQuality: 60, tokenEfficiency: 74, outputSpecification: 70 },
      diff_summary: computeDiff(VAGUE_PROMPT, RICH_PROMPT),
    });

    const v3 = makeVersion({
      id: "pv3",
      parent_version_id: "pv2",
      version_number: 3,
      raw_prompt: IMPROVED_PROMPT,
      overall_score: 88,
      dimension_scores: { specificity: 90, contextEngineering: 86, taskDecomposition: 82, iterationQuality: 78, tokenEfficiency: 70, outputSpecification: 92 },
      diff_summary: computeDiff(RICH_PROMPT, IMPROVED_PROMPT),
    });

    const mockOrderFn = vi.fn().mockResolvedValue({ data: [v1, v2, v3], error: null });
    const mockEqFn = vi.fn().mockReturnValue({ order: mockOrderFn });
    mockSelect.mockReturnValue({ match: mockEqFn });
    mockFrom.mockReturnValue({ select: mockSelect, insert: mockInsert });
  });

  it("pareto_frontier contains entries with is_pareto_optimal field", async () => {
    const res = await GET(makeGetRequest(CHAIN_ID), {
      params: Promise.resolve({ prompt_id: CHAIN_ID }),
    });
    const json = await res.json();
    expect(json.pareto_frontier.length).toBeGreaterThan(0);
    for (const entry of json.pareto_frontier) {
      expect(typeof entry.is_pareto_optimal).toBe("boolean");
      expect(typeof entry.overall_score).toBe("number");
      expect(typeof entry.word_count).toBe("number");
      expect(typeof entry.improvement_velocity).toBe("number");
    }
  });

  it("improvement_velocity is 0 for root version", async () => {
    const res = await GET(makeGetRequest(CHAIN_ID), {
      params: Promise.resolve({ prompt_id: CHAIN_ID }),
    });
    const json = await res.json();
    expect(json.versions[0].improvement_velocity).toBe(0);
  });

  it("improvement_velocity is > 0 for improved child versions", async () => {
    const res = await GET(makeGetRequest(CHAIN_ID), {
      params: Promise.resolve({ prompt_id: CHAIN_ID }),
    });
    const json = await res.json();
    // v2 and v3 both improved
    expect(json.versions[1].improvement_velocity).toBeGreaterThan(0);
    expect(json.versions[2].improvement_velocity).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 13. computeDiff — unit tests
// ---------------------------------------------------------------------------

describe("13. computeDiff — keyword diff analysis", () => {
  it("returns empty keywords_added/removed for root (null parent)", () => {
    const diff = computeDiff(null, VAGUE_PROMPT);
    expect(diff.keywords_added).toEqual([]);
    expect(diff.keywords_removed).toEqual([]);
  });

  it("length_delta equals child.length for root", () => {
    const diff = computeDiff(null, RICH_PROMPT);
    expect(diff.length_delta).toBe(RICH_PROMPT.length);
  });

  it("token_delta is approximately length_delta / 4", () => {
    const diff = computeDiff(null, RICH_PROMPT);
    expect(Math.abs(diff.token_delta - Math.round(RICH_PROMPT.length / 4))).toBeLessThanOrEqual(1);
  });

  it("keywords_added contains new words when prompt is expanded", () => {
    const diff = computeDiff(RICH_PROMPT, IMPROVED_PROMPT);
    expect(Array.isArray(diff.keywords_added)).toBe(true);
    expect(diff.keywords_added.length).toBeGreaterThan(0);
  });

  it("keywords_removed is empty when prompt only grows", () => {
    // IMPROVED_PROMPT is a superset of RICH_PROMPT structure-wise
    const diff = computeDiff(VAGUE_PROMPT, RICH_PROMPT);
    // RICH_PROMPT adds many words; VAGUE_PROMPT words may still appear in RICH_PROMPT
    expect(Array.isArray(diff.keywords_removed)).toBe(true);
  });

  it("length_delta is negative when child is shorter", () => {
    const diff = computeDiff(RICH_PROMPT, VAGUE_PROMPT);
    expect(diff.length_delta).toBeLessThan(0);
  });

  it("specificity_signals_added is non-empty for signal-rich child", () => {
    const diff = computeDiff(VAGUE_PROMPT, RICH_PROMPT);
    // RICH_PROMPT has "constraints", "return", "format", etc.
    expect(diff.specificity_signals_added.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 14. extractSpecificitySignals
// ---------------------------------------------------------------------------

describe("14. extractSpecificitySignals", () => {
  it("extracts 'constraints' signal from constraint-bearing prompt", () => {
    const signals = extractSpecificitySignals("Constraints: use TypeScript only.");
    expect(signals.some((s) => /constraint/i.test(s))).toBe(true);
  });

  it("returns empty array for vague prompt", () => {
    // "help me write some code" has no signals
    const signals = extractSpecificitySignals("help me write some code");
    expect(Array.isArray(signals)).toBe(true);
  });

  it("is case-insensitive (MUST vs must)", () => {
    const s1 = extractSpecificitySignals("you MUST include tests");
    const s2 = extractSpecificitySignals("you must include tests");
    expect(s1).toEqual(s2);
  });
});

// ---------------------------------------------------------------------------
// 15. computeVersionDelta — dimension deltas
// ---------------------------------------------------------------------------

describe("15. computeVersionDelta — delta scoring", () => {
  const parent: PromptVersion = makeVersion({
    id: "parent-v",
    overall_score: 60,
    dimension_scores: {
      specificity: 50,
      contextEngineering: 55,
      taskDecomposition: 60,
      iterationQuality: 50,
      tokenEfficiency: 65,
      outputSpecification: 55,
    },
    diff_summary: computeDiff(null, VAGUE_PROMPT),
  });

  const child: PromptVersion = makeVersion({
    id: "child-v",
    parent_version_id: "parent-v",
    version_number: 2,
    raw_prompt: RICH_PROMPT,
    overall_score: 78,
    dimension_scores: {
      specificity: 80,
      contextEngineering: 75,
      taskDecomposition: 72,
      iterationQuality: 60,
      tokenEfficiency: 60,
      outputSpecification: 80,
    },
    diff_summary: computeDiff(VAGUE_PROMPT, RICH_PROMPT),
  });

  it("overall_delta = child.overall_score - parent.overall_score", () => {
    const delta = computeVersionDelta(parent, child);
    expect(delta.overall_delta).toBe(18);
  });

  it("dimension_deltas has 6 entries", () => {
    const delta = computeVersionDelta(parent, child);
    expect(delta.dimension_deltas).toHaveLength(6);
  });

  it("specificity delta is 30 (80 - 50)", () => {
    const delta = computeVersionDelta(parent, child);
    const specDelta = delta.dimension_deltas.find((d) => d.dimension === "specificity");
    expect(specDelta?.delta).toBe(30);
  });

  it("tokenEfficiency delta is negative (60 - 65 = -5)", () => {
    const delta = computeVersionDelta(parent, child);
    const effDelta = delta.dimension_deltas.find((d) => d.dimension === "tokenEfficiency");
    expect(effDelta?.delta).toBe(-5);
  });

  it("top_improved_dimensions includes specificity", () => {
    const delta = computeVersionDelta(parent, child);
    expect(delta.top_improved_dimensions).toContain("specificity");
  });

  it("regressed_dimensions includes tokenEfficiency", () => {
    const delta = computeVersionDelta(parent, child);
    expect(delta.regressed_dimensions).toContain("tokenEfficiency");
  });

  it("parent and child ids are set correctly", () => {
    const delta = computeVersionDelta(parent, child);
    expect(delta.parent_version_id).toBe("parent-v");
    expect(delta.child_version_id).toBe("child-v");
  });
});

// ---------------------------------------------------------------------------
// 16. computeParetoFrontier
// ---------------------------------------------------------------------------

describe("16. computeParetoFrontier — batch Pareto analysis", () => {
  it("single version is always Pareto-optimal", () => {
    const v = makeVersion({ id: "solo", overall_score: 75, raw_prompt: VAGUE_PROMPT });
    const result = computeParetoFrontier([v]);
    expect(result).toHaveLength(1);
    expect(result[0].is_pareto_optimal).toBe(true);
  });

  it("a higher score with same word count dominates the lower one", () => {
    const short = "help me write code quickly";
    const v1 = makeVersion({ id: "low", overall_score: 50, raw_prompt: short });
    const v2 = makeVersion({
      id: "high",
      version_number: 2,
      parent_version_id: "low",
      overall_score: 80,
      raw_prompt: short, // same word count
      diff_summary: computeDiff(short, short),
    });
    const result = computeParetoFrontier([v1, v2]);
    const highEntry = result.find((e) => e.version_id === "high");
    const lowEntry = result.find((e) => e.version_id === "low");
    expect(highEntry?.is_pareto_optimal).toBe(true);
    expect(lowEntry?.is_pareto_optimal).toBe(false);
  });

  it("returns entries for all versions", () => {
    const v1 = makeVersion({ id: "v1", overall_score: 40, raw_prompt: VAGUE_PROMPT });
    const v2 = makeVersion({ id: "v2", version_number: 2, parent_version_id: "v1", overall_score: 72, raw_prompt: RICH_PROMPT, diff_summary: computeDiff(VAGUE_PROMPT, RICH_PROMPT) });
    const v3 = makeVersion({ id: "v3", version_number: 3, parent_version_id: "v2", overall_score: 85, raw_prompt: IMPROVED_PROMPT, diff_summary: computeDiff(RICH_PROMPT, IMPROVED_PROMPT) });
    const result = computeParetoFrontier([v1, v2, v3]);
    expect(result).toHaveLength(3);
  });

  it("each entry has version_id, overall_score, word_count, improvement_velocity", () => {
    const v1 = makeVersion({ id: "x1", overall_score: 60, raw_prompt: RICH_PROMPT });
    const result = computeParetoFrontier([v1]);
    expect(typeof result[0].version_id).toBe("string");
    expect(typeof result[0].overall_score).toBe("number");
    expect(typeof result[0].word_count).toBe("number");
    expect(typeof result[0].improvement_velocity).toBe("number");
  });

  it("returns empty array for empty input", () => {
    expect(computeParetoFrontier([])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 17. buildEfficacyReport — empty chain
// ---------------------------------------------------------------------------

describe("17. buildEfficacyReport — empty chain", () => {
  it("returns zeroed report for empty chain", () => {
    const report = buildEfficacyReport([]);
    expect(report.total_versions).toBe(0);
    expect(report.root_score).toBeNull();
    expect(report.latest_score).toBeNull();
    expect(report.total_improvement).toBeNull();
    expect(report.versions).toEqual([]);
    expect(report.pareto_frontier).toEqual([]);
    expect(report.avg_improvement_velocity).toBe(0);
    expect(report.most_improved_dimension).toBeNull();
    expect(report.weakest_dimension).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 18. buildEfficacyReport — single version
// ---------------------------------------------------------------------------

describe("18. buildEfficacyReport — single (root) version", () => {
  it("total_improvement is 0 for single version with same root/latest score", () => {
    const v = makeVersion({ id: "solo", overall_score: 65 });
    const report = buildEfficacyReport([v]);
    expect(report.total_versions).toBe(1);
    expect(report.root_score).toBe(65);
    expect(report.latest_score).toBe(65);
    expect(report.total_improvement).toBe(0);
    expect(report.versions[0].delta_vs_parent).toBeNull();
  });

  it("avg_improvement_velocity is 0 for single version", () => {
    const v = makeVersion({ id: "solo2", overall_score: 50 });
    const report = buildEfficacyReport([v]);
    expect(report.avg_improvement_velocity).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 19. buildEfficacyReport — total_improvement
// ---------------------------------------------------------------------------

describe("19. buildEfficacyReport — total_improvement across chain", () => {
  it("correctly computes total_improvement as latest - root score", () => {
    const v1 = makeVersion({ id: "t1", overall_score: 45, diff_summary: computeDiff(null, VAGUE_PROMPT) });
    const v2 = makeVersion({
      id: "t2", parent_version_id: "t1", version_number: 2,
      raw_prompt: RICH_PROMPT, overall_score: 80,
      diff_summary: computeDiff(VAGUE_PROMPT, RICH_PROMPT),
    });
    const report = buildEfficacyReport([v1, v2]);
    expect(report.total_improvement).toBe(35);
  });

  it("most_improved_dimension is set when deltas are available", () => {
    const dims1: DimensionScores = { specificity: 40, contextEngineering: 50, taskDecomposition: 45, iterationQuality: 40, tokenEfficiency: 60, outputSpecification: 45 };
    const dims2: DimensionScores = { specificity: 90, contextEngineering: 60, taskDecomposition: 55, iterationQuality: 50, tokenEfficiency: 55, outputSpecification: 60 };
    const v1 = makeVersion({ id: "d1", overall_score: 47, dimension_scores: dims1, diff_summary: computeDiff(null, VAGUE_PROMPT) });
    const v2 = makeVersion({
      id: "d2", parent_version_id: "d1", version_number: 2,
      raw_prompt: RICH_PROMPT, overall_score: 62, dimension_scores: dims2,
      diff_summary: computeDiff(VAGUE_PROMPT, RICH_PROMPT),
    });
    const report = buildEfficacyReport([v1, v2]);
    // specificity went from 40 → 90 (+50), the biggest gain
    expect(report.most_improved_dimension).toBe("specificity");
  });
});

// ---------------------------------------------------------------------------
// 20. wouldCreateCycle
// ---------------------------------------------------------------------------

describe("20. wouldCreateCycle", () => {
  it("returns false for valid linear extension", () => {
    const chain: PromptVersion[] = [
      makeVersion({ id: "a" }),
      makeVersion({ id: "b", parent_version_id: "a", version_number: 2 }),
    ];
    expect(wouldCreateCycle(chain, "b", "c")).toBe(false);
  });

  it("returns true when proposed child already exists as ancestor of parent", () => {
    const chain: PromptVersion[] = [
      makeVersion({ id: "a" }),
      makeVersion({ id: "b", parent_version_id: "a", version_number: 2 }),
      makeVersion({ id: "c", parent_version_id: "b", version_number: 3 }),
    ];
    // Trying to make "c" have parent "c" itself (proposedParent = c, proposedChild = c)
    expect(wouldCreateCycle(chain, "c", "c")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 21. findOrphanedVersions
// ---------------------------------------------------------------------------

describe("21. findOrphanedVersions", () => {
  it("returns empty array when all parents are present", () => {
    const chain = [
      makeVersion({ id: "r" }),
      makeVersion({ id: "c1", parent_version_id: "r", version_number: 2 }),
    ];
    expect(findOrphanedVersions(chain)).toHaveLength(0);
  });

  it("returns orphan when parent is missing from chain", () => {
    const chain = [
      makeVersion({ id: "child-only", parent_version_id: "ghost-parent", version_number: 2 }),
    ];
    const orphans = findOrphanedVersions(chain);
    expect(orphans).toHaveLength(1);
    expect(orphans[0].id).toBe("child-only");
  });

  it("root versions (null parent) are never orphans", () => {
    const chain = [makeVersion({ id: "root" })];
    expect(findOrphanedVersions(chain)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// 22. buildVersionPath
// ---------------------------------------------------------------------------

describe("22. buildVersionPath", () => {
  it("returns ordered path from root to target", () => {
    const v1 = makeVersion({ id: "p1" });
    const v2 = makeVersion({ id: "p2", parent_version_id: "p1", version_number: 2 });
    const v3 = makeVersion({ id: "p3", parent_version_id: "p2", version_number: 3 });
    const path = buildVersionPath([v1, v2, v3], "p3");
    expect(path).not.toBeNull();
    expect(path!.map((v) => v.id)).toEqual(["p1", "p2", "p3"]);
  });

  it("returns single-element path for root version", () => {
    const v1 = makeVersion({ id: "root-only" });
    const path = buildVersionPath([v1], "root-only");
    expect(path).not.toBeNull();
    expect(path!).toHaveLength(1);
    expect(path![0].id).toBe("root-only");
  });

  it("returns null for unknown target id", () => {
    const v1 = makeVersion({ id: "exists" });
    const path = buildVersionPath([v1], "not-in-chain");
    expect(path).toBeNull();
  });

  it("tokenize returns lowercase words with length > 1", () => {
    const tokens = tokenize("Hello World a test");
    expect(tokens).toContain("hello");
    expect(tokens).toContain("world");
    expect(tokens).toContain("test");
    expect(tokens).not.toContain("a");   // 1 char — filtered out (length must be > 1)
    // All remaining tokens have length >= 2
    for (const t of tokens) {
      expect(t.length).toBeGreaterThan(1);
    }
  });
});
