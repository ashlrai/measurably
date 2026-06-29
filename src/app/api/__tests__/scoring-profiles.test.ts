/**
 * Integration tests for:
 *   GET  /api/scoring/profiles
 *   POST /api/scoring/profiles
 *   POST /api/ai/score  (with profile_id)
 *
 * All Supabase calls are mocked so no real DB is required.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

// ---------------------------------------------------------------------------
// Mocks — must be declared before dynamic imports
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 29 }),
}));

vi.mock("@/lib/ai/free-uses", () => ({
  rollbackFreeAiUse: vi.fn().mockResolvedValue(undefined),
  claimFreeAiUse: vi.fn().mockResolvedValue({ allowed: true }),
}));

vi.mock("@/lib/ai/client", () => ({
  chatCompletion: vi.fn(),
  extractContent: vi.fn(),
}));

vi.mock("@/lib/ai/auth", () => ({
  authenticateAiUser: vi.fn(),
  authenticateProUser: vi.fn(),
}));

// Supabase client mock — we control per-test
const mockSupabaseFrom = vi.fn();
vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    from: mockSupabaseFrom,
  })),
}));

// ---------------------------------------------------------------------------
// Lazy imports (after mocks)
// ---------------------------------------------------------------------------

import { GET, POST } from "../scoring/profiles/route";
import { POST as scorePost } from "../ai/score/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { chatCompletion, extractContent } from "@/lib/ai/client";
import { authenticateAiUser } from "@/lib/ai/auth";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const VALID_WEIGHTS = {
  specificity: 0.35,
  contextEngineering: 0.25,
  taskDecomposition: 0.20,
  iterationQuality: 0.05,
  tokenEfficiency: 0.05,
  outputSpecification: 0.10,
};

const STORED_PROFILE = {
  id: "profile-uuid-1",
  user_id: "user-1",
  name: "Code Generation",
  description: "Optimized for code gen",
  dimension_weights: VALID_WEIGHTS,
  preset_templates: ["code"],
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const VALID_AI_SCORE = {
  overall: 72,
  specificity: 70,
  contextEngineering: 68,
  taskDecomposition: 65,
  iterationQuality: 60,
  tokenEfficiency: 75,
  outputSpecification: 80,
  feedback: "Good prompt.",
};

// ---------------------------------------------------------------------------
// Request helpers
// ---------------------------------------------------------------------------

function makeProfilesRequest(method: "GET" | "POST", body?: unknown, token = "valid-token"): NextRequest {
  return new NextRequest("http://localhost/api/scoring/profiles", {
    method,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "x-forwarded-for": "127.0.0.1",
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function makeScoreRequest(body: unknown, token = "valid-token"): NextRequest {
  return new NextRequest("http://localhost/api/ai/score", {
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
// Auth helpers
// ---------------------------------------------------------------------------

function setupAuthSuccess(opts: { tier?: string } = {}) {
  vi.mocked(authenticateAiUser).mockResolvedValue({
    ok: true,
    userId: "user-1",
    tier: opts.tier ?? "pro",
    accessToken: "valid-token",
    isFreeUse: false,
  });
}

function setupAuthFailure(status = 401, error = "not_authenticated") {
  vi.mocked(authenticateAiUser).mockResolvedValue({
    ok: false,
    response: NextResponse.json({ error }, { status }),
  });
}

// ---------------------------------------------------------------------------
// Supabase chain builder
// ---------------------------------------------------------------------------

type ChainResult = { data?: unknown; error?: unknown; count?: number | null };

function buildChain(result: ChainResult) {
  const chain: Record<string, unknown> = {};
  const methods = ["select", "insert", "upsert", "update", "delete", "eq", "order", "limit", "maybeSingle", "single", "head", "then"];
  for (const m of methods) {
    if (m === "maybeSingle" || m === "single") {
      chain[m] = vi.fn().mockResolvedValue(result);
    } else if (m === "then") {
      // for fire-and-forget .then() calls
      chain[m] = vi.fn().mockImplementation((cb: (r: ChainResult) => void) => {
        cb(result);
        return Promise.resolve();
      });
    } else {
      chain[m] = vi.fn().mockReturnValue(chain);
    }
  }
  return chain;
}

// ---------------------------------------------------------------------------
// GET /api/scoring/profiles
// ---------------------------------------------------------------------------

describe("GET /api/scoring/profiles", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
  });

  it("returns 200 with profiles array on success", async () => {
    setupAuthSuccess();
    const chain = buildChain({ data: [STORED_PROFILE], error: null });
    mockSupabaseFrom.mockReturnValue(chain);

    const res = await GET(makeProfilesRequest("GET"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.profiles).toHaveLength(1);
    expect(json.profiles[0].id).toBe(STORED_PROFILE.id);
  });

  it("returns empty array when user has no profiles", async () => {
    setupAuthSuccess();
    const chain = buildChain({ data: [], error: null });
    mockSupabaseFrom.mockReturnValue(chain);

    const res = await GET(makeProfilesRequest("GET"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.profiles).toHaveLength(0);
  });

  it("returns 401 when not authenticated", async () => {
    setupAuthFailure(401, "not_authenticated");
    const res = await GET(makeProfilesRequest("GET"));
    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await GET(makeProfilesRequest("GET"));
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe("rate_limited");
  });

  it("returns 500 on DB error", async () => {
    setupAuthSuccess();
    const chain = buildChain({ data: null, error: { message: "db failure" } });
    mockSupabaseFrom.mockReturnValue(chain);

    const res = await GET(makeProfilesRequest("GET"));
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toBe("db_error");
  });
});

// ---------------------------------------------------------------------------
// POST /api/scoring/profiles
// ---------------------------------------------------------------------------

describe("POST /api/scoring/profiles", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
  });

  it("returns 201 with created profile on success", async () => {
    setupAuthSuccess();
    // count check, then upsert
    const countChain = { ...buildChain({ data: null, error: null, count: 0 }), count: 0 };
    const upsertChain = buildChain({ data: STORED_PROFILE, error: null });

    let callCount = 0;
    mockSupabaseFrom.mockImplementation(() => {
      callCount++;
      return callCount === 1 ? countChain : upsertChain;
    });

    const res = await POST(makeProfilesRequest("POST", {
      name: "Code Generation",
      description: "For code tasks",
      dimension_weights: VALID_WEIGHTS,
      preset_templates: ["code"],
    }));

    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.profile).toBeDefined();
  });

  it("returns 400 on invalid JSON body", async () => {
    setupAuthSuccess();
    const req = new NextRequest("http://localhost/api/scoring/profiles", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer valid-token" },
      body: "{{not json",
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Invalid JSON body");
  });

  it("returns 400 when name is missing", async () => {
    setupAuthSuccess();
    const res = await POST(makeProfilesRequest("POST", { dimension_weights: VALID_WEIGHTS }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("validation_error");
    expect(json.details.some((e: string) => e.includes("name"))).toBe(true);
  });

  it("returns 400 when dimension_weights has missing key", async () => {
    setupAuthSuccess();
    const { specificity: _omit, ...partial } = VALID_WEIGHTS;
    const res = await POST(makeProfilesRequest("POST", { name: "Test", dimension_weights: partial }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("validation_error");
    expect(json.details.some((e: string) => e.includes("specificity"))).toBe(true);
  });

  it("returns 400 when dimension_weights has all-zero values", async () => {
    setupAuthSuccess();
    const zeros = {
      specificity: 0, contextEngineering: 0, taskDecomposition: 0,
      iterationQuality: 0, tokenEfficiency: 0, outputSpecification: 0,
    };
    const res = await POST(makeProfilesRequest("POST", { name: "Test", dimension_weights: zeros }));
    expect(res.status).toBe(400);
  });

  it("returns 400 when name exceeds max length", async () => {
    setupAuthSuccess();
    const res = await POST(makeProfilesRequest("POST", {
      name: "x".repeat(101),
      dimension_weights: VALID_WEIGHTS,
    }));
    expect(res.status).toBe(400);
  });

  it("returns 401 when not authenticated", async () => {
    setupAuthFailure(401);
    const res = await POST(makeProfilesRequest("POST", { name: "Test", dimension_weights: VALID_WEIGHTS }));
    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await POST(makeProfilesRequest("POST", { name: "Test", dimension_weights: VALID_WEIGHTS }));
    expect(res.status).toBe(429);
  });

  it("stores normalized weights (sum=1.0) even when raw weights don't sum to 1", async () => {
    setupAuthSuccess();

    let capturedPayload: unknown = null;
    const countChain = { ...buildChain({ data: null, error: null, count: 0 }), count: 0 };
    const upsertChain = {
      upsert: vi.fn().mockImplementation((payload: unknown) => {
        capturedPayload = payload;
        return {
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: STORED_PROFILE, error: null }),
          }),
        };
      }),
    };

    let callCount = 0;
    mockSupabaseFrom.mockImplementation(() => {
      callCount++;
      return callCount === 1 ? countChain : upsertChain;
    });

    const rawWeights = {
      specificity: 2, contextEngineering: 1, taskDecomposition: 1,
      iterationQuality: 1, tokenEfficiency: 1, outputSpecification: 1,
    };

    await POST(makeProfilesRequest("POST", { name: "Test", dimension_weights: rawWeights }));

    // The stored payload's dimension_weights should be normalized
    const payload = capturedPayload as Record<string, unknown>;
    if (payload && payload.dimension_weights) {
      const stored = payload.dimension_weights as Record<string, number>;
      const sum = Object.values(stored).reduce((a, b) => a + b, 0);
      expect(sum).toBeCloseTo(1.0, 5);
    }
  });

  it("returns 500 on DB upsert error", async () => {
    setupAuthSuccess();
    const countChain = { ...buildChain({ data: null, error: null, count: 0 }), count: 0 };
    const upsertChain = buildChain({ data: null, error: { message: "unique violation" } });

    let callCount = 0;
    mockSupabaseFrom.mockImplementation(() => {
      callCount++;
      return callCount === 1 ? countChain : upsertChain;
    });

    const res = await POST(makeProfilesRequest("POST", { name: "Test", dimension_weights: VALID_WEIGHTS }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("db_error");
  });
});

// ---------------------------------------------------------------------------
// POST /api/ai/score with profile_id
// ---------------------------------------------------------------------------

describe("POST /api/ai/score with profile_id", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
  });

  function setupAiScore(score = VALID_AI_SCORE) {
    vi.mocked(chatCompletion).mockResolvedValue({
      id: "chat-1",
      choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(score) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 50, completion_tokens: 100, total_tokens: 150 },
    });
    vi.mocked(extractContent).mockReturnValue(JSON.stringify(score));
  }

  it("returns 200 with re-weighted overall when valid profile_id provided", async () => {
    setupAuthSuccess();
    setupAiScore();

    // Profile fetch + usage log insert
    const profileChain = buildChain({ data: STORED_PROFILE, error: null });
    const logChain = {
      insert: vi.fn().mockReturnValue({
        then: vi.fn().mockResolvedValue(undefined),
      }),
    };

    let callCount = 0;
    mockSupabaseFrom.mockImplementation(() => {
      callCount++;
      return callCount === 1 ? profileChain : logChain;
    });

    const res = await scorePost(makeScoreRequest({
      prompt: "Write a TypeScript function that sorts an array.",
      profile_id: STORED_PROFILE.id,
    }));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.overall).toBeDefined();
    expect(json.applied_profile).toBeDefined();
    expect(json.applied_profile.profile_id).toBe(STORED_PROFILE.id);
    expect(json.applied_profile.profile_name).toBe(STORED_PROFILE.name);
  });

  it("returns normalizedWeights in applied_profile", async () => {
    setupAuthSuccess();
    setupAiScore();

    const profileChain = buildChain({ data: STORED_PROFILE, error: null });
    const logChain = { insert: vi.fn().mockReturnValue({ then: vi.fn().mockResolvedValue(undefined) }) };
    let callCount = 0;
    mockSupabaseFrom.mockImplementation(() => { callCount++; return callCount === 1 ? profileChain : logChain; });

    const res = await scorePost(makeScoreRequest({
      prompt: "Explain recursion in TypeScript.",
      profile_id: STORED_PROFILE.id,
    }));

    const json = await res.json();
    const w = json.applied_profile.normalizedWeights;
    expect(w).toBeDefined();
    const sum = Object.values(w as Record<string, number>).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1.0, 5);
  });

  it("returns 404 when profile_id not found", async () => {
    setupAuthSuccess();
    setupAiScore();

    const profileChain = buildChain({ data: null, error: null });
    mockSupabaseFrom.mockReturnValue(profileChain);

    const res = await scorePost(makeScoreRequest({
      prompt: "Write a sorting algorithm.",
      profile_id: "non-existent-uuid",
    }));

    expect(res.status).toBe(404);
    const json = await res.json();
    expect(json.error).toBe("profile_not_found");
  });

  it("returns 404 when profile belongs to different user", async () => {
    setupAuthSuccess();
    setupAiScore();

    // .eq("user_id", auth.userId) filters it out → null
    const profileChain = buildChain({ data: null, error: null });
    mockSupabaseFrom.mockReturnValue(profileChain);

    const res = await scorePost(makeScoreRequest({
      prompt: "Build a REST API endpoint.",
      profile_id: "other-user-profile",
    }));

    expect(res.status).toBe(404);
  });

  it("returns 200 without applied_profile when no profile_id", async () => {
    setupAuthSuccess();
    setupAiScore();

    const res = await scorePost(makeScoreRequest({
      prompt: "Write a TypeScript sorting function.",
    }));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.applied_profile).toBeUndefined();
    expect(json.overall).toBeDefined();
  });

  it("profile re-weighting produces different overall when weights differ from uniform", async () => {
    // Score where specificity is very high, others low
    const biasedScore = {
      overall: 50,
      specificity: 95,
      contextEngineering: 20,
      taskDecomposition: 20,
      iterationQuality: 20,
      tokenEfficiency: 20,
      outputSpecification: 20,
      feedback: "Specific but missing context.",
    };

    setupAuthSuccess();
    vi.mocked(chatCompletion).mockResolvedValue({
      id: "chat-1",
      choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(biasedScore) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 50, completion_tokens: 100, total_tokens: 150 },
    });
    vi.mocked(extractContent).mockReturnValue(JSON.stringify(biasedScore));

    const specificityHeavyProfile = {
      ...STORED_PROFILE,
      dimension_weights: {
        specificity: 0.9, contextEngineering: 0.02, taskDecomposition: 0.02,
        iterationQuality: 0.02, tokenEfficiency: 0.02, outputSpecification: 0.02,
      },
    };

    const profileChain = buildChain({ data: specificityHeavyProfile, error: null });
    const logChain = { insert: vi.fn().mockReturnValue({ then: vi.fn().mockResolvedValue(undefined) }) };
    let callCount = 0;
    mockSupabaseFrom.mockImplementation(() => { callCount++; return callCount === 1 ? profileChain : logChain; });

    const res = await scorePost(makeScoreRequest({
      prompt: "Use a very specific prompt here please.",
      profile_id: STORED_PROFILE.id,
    }));

    const json = await res.json();
    // With 90% weight on specificity=95, overall should be much higher than uniform-weighted 50
    expect(json.applied_profile.profile_id).toBe(STORED_PROFILE.id);
    expect(json.overall).toBeGreaterThan(60);
  });
});
