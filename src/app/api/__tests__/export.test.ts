/**
 * Integration tests for GET /api/export
 *
 * Mocks:
 *   - @/lib/rate-limit-db    — allow / deny
 *   - @supabase/supabase-js  — createClient with fake auth + DB queries
 *   - @/lib/stripe/gates     — hasAccess
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRequest(params: Record<string, string> = {}, token = "valid-token"): NextRequest {
  const url = new URL("http://localhost/api/export");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new NextRequest(url.toString(), {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`,
      "x-forwarded-for": "127.0.0.1",
    },
  });
}

const SAMPLE_METRIC = {
  user_id: "user-1",
  date: "2026-06-01",
  avg_pes: 78,
  total_prompts: 12,
  total_tokens: 4800,
  tool_breakdown: { claude: 8, chatgpt: 4 },
  dimension_averages: {
    specificity: 72,
    contextEngineering: 65,
    taskDecomposition: 60,
    iterationQuality: 55,
    tokenEfficiency: 70,
    outputSpecification: 68,
  },
};

const SAMPLE_INTERACTION = {
  id: "int-1",
  user_id: "user-1",
  session_id: "sess-1",
  tool: "claude",
  prompt_score: 80,
  token_count: 400,
  timestamp: "2026-06-01T10:00:00.000Z",
  dimensions_json: {
    specificity: 75,
    contextEngineering: 68,
    taskDecomposition: 62,
    iterationQuality: 58,
    tokenEfficiency: 72,
    outputSpecification: 70,
  },
  scoring_method: "heuristic",
  raw_prompt: null,
  suggestion_shown: false,
  suggestion_accepted: false,
  suggestion_dimension: null,
  score_before_suggestion: null,
  score_after_suggestion: null,
};

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 9 }),
}));

vi.mock("@/lib/stripe/gates", () => ({
  hasAccess: vi.fn().mockReturnValue(true),
  isFreeTier: vi.fn(),
}));

const fakeAuth = { getUser: vi.fn() };
const fakeFrom = vi.fn();

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    auth: fakeAuth,
    from: fakeFrom,
  })),
}));

// ---------------------------------------------------------------------------
// Import AFTER mocks
// ---------------------------------------------------------------------------

import { GET } from "../export/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { hasAccess } from "@/lib/stripe/gates";

// ---------------------------------------------------------------------------
// Setup helpers
// ---------------------------------------------------------------------------

function setupAuthSuccess(userId = "user-1") {
  fakeAuth.getUser.mockResolvedValue({ data: { user: { id: userId } }, error: null });
}

function setupFromChain(opts: {
  tier?: string;
  metrics?: typeof SAMPLE_METRIC[];
  interactions?: typeof SAMPLE_INTERACTION[];
  userError?: boolean;
} = {}) {
  const {
    tier = "pro",
    metrics = [SAMPLE_METRIC],
    interactions = [SAMPLE_INTERACTION],
    userError = false,
  } = opts;

  fakeFrom.mockImplementation((table: string) => {
    if (table === "users") {
      if (userError) {
        return {
          select: () => ({
            eq: () => ({
              single: () => Promise.resolve({ data: null, error: { message: "not found" } }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            single: () => Promise.resolve({ data: { subscription_tier: tier }, error: null }),
          }),
        }),
      };
    }

    if (table === "daily_metrics") {
      return {
        select: () => ({
          eq: () => ({
            gte: () => ({
              lte: () => ({
                order: () => Promise.resolve({ data: metrics, error: null }),
              }),
              order: () => Promise.resolve({ data: metrics, error: null }),
            }),
          }),
        }),
      };
    }

    if (table === "interactions") {
      return {
        select: () => ({
          eq: () => ({
            gte: () => ({
              lte: () => ({
                order: () => Promise.resolve({ data: interactions, error: null }),
              }),
              order: () => Promise.resolve({ data: interactions, error: null }),
            }),
          }),
        }),
      };
    }

    return {};
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("GET /api/export", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, remaining: 9 });
    vi.mocked(hasAccess).mockReturnValue(true);
  });

  // --- Happy path: JSON -----------------------------------------------------

  it("returns 200 JSON report with correct structure", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await GET(makeRequest({ format: "json" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/application\/json/);

    const json = await res.json();
    expect(json.period_days).toBe(30);
    expect(json.summary).toBeDefined();
    expect(json.summary.total_prompts).toBe(12);
    expect(json.summary.avg_aes).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(json.daily_metrics)).toBe(true);
    expect(Array.isArray(json.interactions)).toBe(true);
    expect(json.generated_at).toBeTruthy();
  });

  it("includes Content-Disposition attachment header for JSON", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await GET(makeRequest({ format: "json" }));
    const disposition = res.headers.get("content-disposition");
    expect(disposition).toMatch(/attachment/);
    expect(disposition).toMatch(/\.json/);
  });

  it("defaults to JSON when format param is omitted", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/application\/json/);
  });

  it("defaults to 30 days when days param is omitted", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await GET(makeRequest({ format: "json" }));
    const json = await res.json();
    expect(json.period_days).toBe(30);
  });

  it("respects days=7 param", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await GET(makeRequest({ format: "json", days: "7" }));
    const json = await res.json();
    expect(json.period_days).toBe(7);
  });

  it("respects days=90 param", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await GET(makeRequest({ format: "json", days: "90" }));
    const json = await res.json();
    expect(json.period_days).toBe(90);
  });

  it("falls back to 30 days for invalid days param", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await GET(makeRequest({ format: "json", days: "45" }));
    const json = await res.json();
    expect(json.period_days).toBe(30);
  });

  // --- Happy path: CSV ------------------------------------------------------

  it("returns 200 CSV with correct content-type", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await GET(makeRequest({ format: "csv" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/csv/);
  });

  it("CSV includes header row and data rows", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await GET(makeRequest({ format: "csv" }));
    const text = await res.text();
    const lines = text.trim().split("\n");

    expect(lines[0]).toContain("date");
    expect(lines[0]).toContain("tool");
    expect(lines[0]).toContain("score");
    expect(lines.length).toBe(2); // header + 1 interaction
  });

  it("CSV data row contains expected values", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await GET(makeRequest({ format: "csv" }));
    const text = await res.text();
    const lines = text.trim().split("\n");
    const dataRow = lines[1];

    expect(dataRow).toContain("claude");
    expect(dataRow).toContain("80"); // prompt_score
  });

  it("includes Content-Disposition attachment header for CSV", async () => {
    setupAuthSuccess();
    setupFromChain();

    const res = await GET(makeRequest({ format: "csv" }));
    const disposition = res.headers.get("content-disposition");
    expect(disposition).toMatch(/attachment/);
    expect(disposition).toMatch(/\.csv/);
  });

  it("returns empty CSV (header only) when no interactions", async () => {
    setupAuthSuccess();
    setupFromChain({ metrics: [], interactions: [] });

    const res = await GET(makeRequest({ format: "csv" }));
    expect(res.status).toBe(200);
    const text = await res.text();
    const lines = text.trim().split("\n");
    expect(lines).toHaveLength(1); // header only
  });

  // --- Auth rejections ------------------------------------------------------

  it("returns 401 when Authorization header is missing", async () => {
    const req = new NextRequest("http://localhost/api/export", { method: "GET" });
    const res = await GET(req);
    expect(res.status).toBe(401);
    expect((await res.json()).error).toMatch(/Authorization/i);
  });

  it("returns 401 when token is invalid", async () => {
    fakeAuth.getUser.mockResolvedValue({ data: { user: null }, error: { message: "invalid" } });

    const res = await GET(makeRequest({}, "bad-token"));
    expect(res.status).toBe(401);
  });

  // --- Tier gate ------------------------------------------------------------

  it("returns 403 for free tier user (upgrade_required)", async () => {
    setupAuthSuccess();
    setupFromChain({ tier: "free" });
    vi.mocked(hasAccess).mockReturnValue(false);

    const res = await GET(makeRequest({ format: "json" }));
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toBe("upgrade_required");
  });

  it("returns 400 when user record not found", async () => {
    setupAuthSuccess();
    setupFromChain({ userError: true });

    const res = await GET(makeRequest({ format: "json" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/not found/i);
  });

  // --- Input validation -----------------------------------------------------

  it("returns 400 for invalid format param", async () => {
    setupAuthSuccess();
    setupFromChain();

    // "xlsx" is now a valid format (returns JSON with xlsx_note).
    // Use a genuinely unsupported format to verify the validation guard.
    const res = await GET(makeRequest({ format: "pdf" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/format/i);
  });

  // --- Rate limiting --------------------------------------------------------

  it("returns 429 when rate limited", async () => {
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({ success: false, remaining: 0 });

    const res = await GET(makeRequest());
    expect(res.status).toBe(429);
  });

  // --- Error degradation ----------------------------------------------------

  it("returns 500 when DB query throws", async () => {
    setupAuthSuccess();
    // Allow user lookup but fail on daily_metrics
    fakeFrom.mockImplementation((table: string) => {
      if (table === "users") {
        return {
          select: () => ({
            eq: () => ({
              single: () => Promise.resolve({ data: { subscription_tier: "pro" }, error: null }),
            }),
          }),
        };
      }
      if (table === "daily_metrics") {
        return {
          select: () => ({
            eq: () => ({
              gte: () => ({
                lte: () => ({
                  order: () => Promise.resolve({ data: null, error: { message: "DB down" } }),
                }),
                order: () => Promise.resolve({ data: null, error: { message: "DB down" } }),
              }),
            }),
          }),
        };
      }
      return {};
    });

    const res = await GET(makeRequest({ format: "json" }));
    expect(res.status).toBe(500);
  });
});
