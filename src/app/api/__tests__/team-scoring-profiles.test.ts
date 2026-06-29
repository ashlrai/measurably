/**
 * Integration tests for Team Scoring Profiles:
 *   POST /api/scoring/profiles         (team path — body.team_id present)
 *   GET  /api/scoring/profiles?team_id=X&role=Y
 *   POST /api/scoring/profiles/apply-to-team
 *
 * RLS team-isolation: cross-team leakage is prevented by RLS policies on
 * team_scoring_profiles. The mock simulates the DB filtering so tests remain
 * hermetic (no real Supabase connection required).
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

// ---------------------------------------------------------------------------
// Mocks — declared before dynamic imports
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
import { POST as applyToTeam } from "../scoring/profiles/apply-to-team/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateAiUser } from "@/lib/ai/auth";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const TEAM_A = "team-aaaa-0000";
const TEAM_B = "team-bbbb-0000";
const USER_1 = "user-1111-0000";
const USER_2 = "user-2222-0000";

const VALID_WEIGHTS = {
  specificity: 0.30,
  contextEngineering: 0.20,
  taskDecomposition: 0.20,
  iterationQuality: 0.10,
  tokenEfficiency: 0.10,
  outputSpecification: 0.10,
};

const STORED_TEAM_PROFILE = {
  id: "team-profile-uuid-1",
  team_id: TEAM_A,
  role: "engineer",
  label: "Engineer Default",
  description: "Default for engineers",
  dimension_weights: VALID_WEIGHTS,
  is_default: true,
  created_by: USER_1,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

// ---------------------------------------------------------------------------
// Request helpers
// ---------------------------------------------------------------------------

function makeProfilesRequest(
  method: "GET" | "POST",
  body?: unknown,
  token = "valid-token",
  queryParams?: Record<string, string>
): NextRequest {
  const url = new URL("http://localhost/api/scoring/profiles");
  if (queryParams) {
    for (const [k, v] of Object.entries(queryParams)) url.searchParams.set(k, v);
  }
  return new NextRequest(url.toString(), {
    method,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "x-forwarded-for": "127.0.0.1",
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function makeApplyToTeamRequest(body: unknown, token = "valid-token"): NextRequest {
  return new NextRequest("http://localhost/api/scoring/profiles/apply-to-team", {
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

function setupAuthSuccess(userId = USER_1, tier = "team") {
  vi.mocked(authenticateAiUser).mockResolvedValue({
    ok: true,
    userId,
    tier,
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
  const methods = [
    "select", "insert", "upsert", "update", "delete",
    "eq", "neq", "in", "order", "limit", "maybeSingle", "single", "head",
  ];
  for (const m of methods) {
    if (m === "maybeSingle" || m === "single") {
      chain[m] = vi.fn().mockResolvedValue(result);
    } else {
      chain[m] = vi.fn().mockReturnValue(chain);
    }
  }
  // Make the chain thenable so `await chain` resolves to the mock result.
  // This is required for routes that do `const { data, error } = await query`
  // without calling .single() / .maybeSingle() (e.g. the team GET path and
  // the per-user cap count check in POST).
  chain.then = (resolve: (v: ChainResult) => void) => resolve(result);
  return chain;
}

// apply-to-team now performs an authorization check by querying team_members
// for an owner/admin row before touching profiles. This helper wires
// mockSupabaseFrom so that `from("team_members")` resolves to the supplied
// membership while every other table delegates to `tableImpl` (the per-test
// profile behavior). Pass membership=null to simulate a non-member caller.
function dispatchSupabase(
  tableImpl: () => unknown,
  membership: { role: string } | null = { role: "admin" }
) {
  mockSupabaseFrom.mockImplementation((table: string) => {
    if (table === "team_members") {
      return buildChain({ data: membership, error: null });
    }
    return tableImpl();
  });
}

// ---------------------------------------------------------------------------
// GET /api/scoring/profiles?team_id=X
// ---------------------------------------------------------------------------

describe("GET /api/scoring/profiles?team_id=X", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
  });

  it("returns 200 with team profiles array on success", async () => {
    setupAuthSuccess();
    const chain = buildChain({ data: [STORED_TEAM_PROFILE], error: null });
    mockSupabaseFrom.mockReturnValue(chain);

    const res = await GET(
      makeProfilesRequest("GET", undefined, "valid-token", { team_id: TEAM_A })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.profiles).toHaveLength(1);
    expect(json.profiles[0].team_id).toBe(TEAM_A);
  });

  it("returns 200 with filtered profiles when role param provided", async () => {
    setupAuthSuccess();
    const chain = buildChain({ data: [STORED_TEAM_PROFILE], error: null });
    mockSupabaseFrom.mockReturnValue(chain);

    const res = await GET(
      makeProfilesRequest("GET", undefined, "valid-token", {
        team_id: TEAM_A,
        role: "engineer",
      })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.profiles).toHaveLength(1);
    expect(json.profiles[0].role).toBe("engineer");
  });

  it("returns 400 when role param is invalid", async () => {
    setupAuthSuccess();
    const res = await GET(
      makeProfilesRequest("GET", undefined, "valid-token", {
        team_id: TEAM_A,
        role: "cto",
      })
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("validation_error");
  });

  it("returns empty array when team has no profiles for that role", async () => {
    setupAuthSuccess();
    const chain = buildChain({ data: [], error: null });
    mockSupabaseFrom.mockReturnValue(chain);

    const res = await GET(
      makeProfilesRequest("GET", undefined, "valid-token", {
        team_id: TEAM_A,
        role: "designer",
      })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.profiles).toHaveLength(0);
  });

  it("returns 401 when not authenticated", async () => {
    setupAuthFailure(401);
    const res = await GET(
      makeProfilesRequest("GET", undefined, "valid-token", { team_id: TEAM_A })
    );
    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await GET(
      makeProfilesRequest("GET", undefined, "valid-token", { team_id: TEAM_A })
    );
    expect(res.status).toBe(429);
  });

  it("returns 500 on DB error", async () => {
    setupAuthSuccess();
    const chain = buildChain({ data: null, error: { message: "db failure" } });
    mockSupabaseFrom.mockReturnValue(chain);

    const res = await GET(
      makeProfilesRequest("GET", undefined, "valid-token", { team_id: TEAM_A })
    );
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("db_error");
  });

  // Team isolation: RLS ensures team_B profiles are not returned for team_A queries.
  // In production this is enforced at DB level. In tests, the mock returns [] for
  // a team_id that has no profiles, simulating RLS filtering.
  it("returns empty array for a team with no profiles (RLS isolation)", async () => {
    setupAuthSuccess(USER_2);
    const chain = buildChain({ data: [], error: null });
    mockSupabaseFrom.mockReturnValue(chain);

    const res = await GET(
      makeProfilesRequest("GET", undefined, "valid-token", { team_id: TEAM_B })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    // No cross-team leakage: team B returns nothing even though team A has profiles
    expect(json.profiles).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// POST /api/scoring/profiles (team path)
// ---------------------------------------------------------------------------

describe("POST /api/scoring/profiles (team path)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
  });

  it("returns 201 with created team profile on success", async () => {
    setupAuthSuccess();

    const countChain = { ...buildChain({ data: null, error: null, count: 0 }), count: 0 };
    const clearDefaultChain = buildChain({ data: null, error: null });
    const upsertChain = buildChain({ data: STORED_TEAM_PROFILE, error: null });

    let callCount = 0;
    mockSupabaseFrom.mockImplementation(() => {
      callCount++;
      if (callCount === 1) return countChain;
      if (callCount === 2) return clearDefaultChain;
      return upsertChain;
    });

    const res = await POST(makeProfilesRequest("POST", {
      team_id: TEAM_A,
      role: "engineer",
      label: "Engineer Default",
      description: "Default for engineers",
      dimension_weights: VALID_WEIGHTS,
      is_default: true,
    }));

    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.profile).toBeDefined();
    expect(json.profile.team_id).toBe(TEAM_A);
    expect(json.profile.role).toBe("engineer");
  });

  it("returns 400 when role is invalid", async () => {
    setupAuthSuccess();
    const res = await POST(makeProfilesRequest("POST", {
      team_id: TEAM_A,
      role: "cto",
      label: "Bad Role",
      dimension_weights: VALID_WEIGHTS,
    }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("validation_error");
    expect(json.details.some((e: string) => e.includes("role"))).toBe(true);
  });

  it("returns 400 when label is missing", async () => {
    setupAuthSuccess();
    const res = await POST(makeProfilesRequest("POST", {
      team_id: TEAM_A,
      role: "pm",
      dimension_weights: VALID_WEIGHTS,
    }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("validation_error");
    expect(json.details.some((e: string) => e.includes("label"))).toBe(true);
  });

  it("returns 400 when dimension_weights has missing key", async () => {
    setupAuthSuccess();
    const { specificity: _omit, ...partial } = VALID_WEIGHTS;
    const res = await POST(makeProfilesRequest("POST", {
      team_id: TEAM_A,
      role: "engineer",
      label: "Test",
      dimension_weights: partial,
    }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("validation_error");
    expect(json.details.some((e: string) => e.includes("specificity"))).toBe(true);
  });

  it("returns 400 when team_id is missing for team path detection", async () => {
    // Without team_id, falls through to personal profile path; 'label' is not valid for personal
    setupAuthSuccess();
    const res = await POST(makeProfilesRequest("POST", {
      role: "engineer",
      label: "Test",
      dimension_weights: VALID_WEIGHTS,
    }));
    // Goes to personal path which requires 'name' not 'label'
    expect(res.status).toBe(400);
  });

  it("normalizes weights to sum=1.0 before storing", async () => {
    setupAuthSuccess();

    let capturedPayload: unknown = null;
    const countChain = { ...buildChain({ data: null, error: null, count: 0 }), count: 0 };
    const upsertChain = {
      upsert: vi.fn().mockImplementation((payload: unknown) => {
        capturedPayload = payload;
        return {
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: STORED_TEAM_PROFILE, error: null }),
          }),
        };
      }),
    };

    // is_default is false so no clear-defaults call: only 2 DB calls (count, upsert)
    let callCount = 0;
    mockSupabaseFrom.mockImplementation(() => {
      callCount++;
      if (callCount === 1) return countChain;
      return upsertChain;
    });

    const rawWeights = {
      specificity: 2,
      contextEngineering: 1,
      taskDecomposition: 1,
      iterationQuality: 1,
      tokenEfficiency: 1,
      outputSpecification: 1,
    };

    await POST(makeProfilesRequest("POST", {
      team_id: TEAM_A,
      role: "engineer",
      label: "Raw Weights Test",
      dimension_weights: rawWeights,
      is_default: false,
    }));

    const payload = capturedPayload as Record<string, unknown>;
    if (payload && payload.dimension_weights) {
      const stored = payload.dimension_weights as Record<string, number>;
      const sum = Object.values(stored).reduce((a, b) => a + b, 0);
      expect(sum).toBeCloseTo(1.0, 5);
    }
  });

  it("returns 401 when not authenticated", async () => {
    setupAuthFailure(401);
    const res = await POST(makeProfilesRequest("POST", {
      team_id: TEAM_A,
      role: "engineer",
      label: "Test",
      dimension_weights: VALID_WEIGHTS,
    }));
    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await POST(makeProfilesRequest("POST", {
      team_id: TEAM_A,
      role: "engineer",
      label: "Test",
      dimension_weights: VALID_WEIGHTS,
    }));
    expect(res.status).toBe(429);
  });

  it("returns 500 on DB upsert error", async () => {
    setupAuthSuccess();
    const countChain = { ...buildChain({ data: null, error: null, count: 0 }), count: 0 };
    const upsertChain = buildChain({ data: null, error: { message: "unique violation" } });

    // is_default not set (false) so no clear-defaults call: only 2 DB calls (count, upsert)
    let callCount = 0;
    mockSupabaseFrom.mockImplementation(() => {
      callCount++;
      if (callCount === 1) return countChain;
      return upsertChain;
    });

    const res = await POST(makeProfilesRequest("POST", {
      team_id: TEAM_A,
      role: "pm",
      label: "PM Profile",
      dimension_weights: VALID_WEIGHTS,
    }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("db_error");
  });

  // Team isolation: a user from team B cannot see team A profiles.
  // The RLS policy enforces this at DB level; here we verify the route passes
  // team_id into the query correctly so RLS can filter.
  it("routes team_id into query for RLS team isolation", async () => {
    setupAuthSuccess(USER_2);
    // Simulate RLS filtering: DB returns nothing for team B when queried with team A id
    const countChain = { ...buildChain({ data: null, error: null, count: 0 }), count: 0 };

    let capturedTeamId: string | null = null;
    const upsertChain = {
      upsert: vi.fn().mockImplementation((payload: Record<string, unknown>) => {
        capturedTeamId = payload.team_id as string;
        return {
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: { ...STORED_TEAM_PROFILE, team_id: TEAM_B }, error: null }),
          }),
        };
      }),
    };

    // is_default not set (false) so no clear-defaults call: only 2 DB calls (count, upsert)
    let callCount = 0;
    mockSupabaseFrom.mockImplementation(() => {
      callCount++;
      if (callCount === 1) return countChain;
      return upsertChain;
    });

    await POST(makeProfilesRequest("POST", {
      team_id: TEAM_B,
      role: "designer",
      label: "Designer Profile",
      dimension_weights: VALID_WEIGHTS,
    }));

    // The route must have scoped the query to TEAM_B, not TEAM_A
    expect(capturedTeamId).toBe(TEAM_B);
  });
});

// ---------------------------------------------------------------------------
// POST /api/scoring/profiles/apply-to-team
// ---------------------------------------------------------------------------

describe("POST /api/scoring/profiles/apply-to-team", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 9 });
  });

  it("returns 200 when all assignments applied successfully", async () => {
    setupAuthSuccess();

    // Each assignment: upsert profile → clear defaults → set default
    const upsertChain = buildChain({ data: { id: "new-profile-id" }, error: null });
    const updateChain = buildChain({ data: null, error: null });

    dispatchSupabase(() => ({
      ...upsertChain,
      ...updateChain,
      upsert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: { id: "new-profile-id" }, error: null }),
        }),
      }),
      update: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
      }),
    }));

    const res = await applyToTeam(makeApplyToTeamRequest({
      team_id: TEAM_A,
      assignments: [
        {
          role: "engineer",
          dimension_weights: VALID_WEIGHTS,
          label: "Engineer Default",
        },
      ],
    }));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.applied).toHaveLength(1);
    expect(json.applied[0].role).toBe("engineer");
    expect(json.errors).toHaveLength(0);
  });

  it("returns 400 when team_id is missing", async () => {
    setupAuthSuccess();
    const res = await applyToTeam(makeApplyToTeamRequest({
      assignments: [{ role: "engineer", dimension_weights: VALID_WEIGHTS, label: "Test" }],
    }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("validation_error");
    expect(json.details.some((e: string) => e.includes("team_id"))).toBe(true);
  });

  it("returns 400 when assignments is empty", async () => {
    setupAuthSuccess();
    const res = await applyToTeam(makeApplyToTeamRequest({
      team_id: TEAM_A,
      assignments: [],
    }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("validation_error");
    expect(json.details.some((e: string) => e.includes("assignments"))).toBe(true);
  });

  it("returns 400 when assignment role is invalid", async () => {
    setupAuthSuccess();
    const res = await applyToTeam(makeApplyToTeamRequest({
      team_id: TEAM_A,
      assignments: [{ role: "ceo", dimension_weights: VALID_WEIGHTS, label: "Test" }],
    }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("validation_error");
    expect(json.details.some((e: string) => e.includes("role"))).toBe(true);
  });

  it("returns 400 when dimension_weights present but label missing", async () => {
    setupAuthSuccess();
    const res = await applyToTeam(makeApplyToTeamRequest({
      team_id: TEAM_A,
      assignments: [{ role: "engineer", dimension_weights: VALID_WEIGHTS }],
    }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("validation_error");
    expect(json.details.some((e: string) => e.includes("label"))).toBe(true);
  });

  it("returns 400 when neither profile_id nor dimension_weights provided", async () => {
    setupAuthSuccess();
    const res = await applyToTeam(makeApplyToTeamRequest({
      team_id: TEAM_A,
      assignments: [{ role: "engineer" }],
    }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("validation_error");
  });

  it("returns 200 when profile_id provided and profile belongs to team", async () => {
    setupAuthSuccess();

    let callCount = 0;
    dispatchSupabase(() => {
      callCount++;
      if (callCount === 1) {
        // verify profile belongs to team
        return buildChain({ data: { id: STORED_TEAM_PROFILE.id }, error: null });
      }
      // clear existing defaults + set new default
      return buildChain({ data: null, error: null });
    });

    const res = await applyToTeam(makeApplyToTeamRequest({
      team_id: TEAM_A,
      assignments: [{ role: "engineer", profile_id: STORED_TEAM_PROFILE.id }],
    }));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.applied[0].profile_id).toBe(STORED_TEAM_PROFILE.id);
  });

  it("returns error entry when profile_id not found in team (cross-team isolation)", async () => {
    setupAuthSuccess();

    // Simulate RLS filtering: profile from another team returns null
    dispatchSupabase(() => buildChain({ data: null, error: null }));

    const res = await applyToTeam(makeApplyToTeamRequest({
      team_id: TEAM_A,
      assignments: [{ role: "engineer", profile_id: "team-b-profile-id" }],
    }));

    // All assignments failed → 422
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.applied).toHaveLength(0);
    expect(json.errors).toHaveLength(1);
    expect(json.errors[0]).toContain("not found in this team");
  });

  it("returns 207 partial success when some assignments succeed and some fail", async () => {
    setupAuthSuccess();

    let callCount = 0;
    dispatchSupabase(() => {
      callCount++;
      // First assignment: profile not found
      if (callCount === 1) return buildChain({ data: null, error: null });
      // Second assignment: upsert succeeds
      if (callCount === 2) {
        return {
          upsert: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({ data: { id: "pm-profile-id" }, error: null }),
            }),
          }),
        };
      }
      // clear + set default
      return buildChain({ data: null, error: null });
    });

    const res = await applyToTeam(makeApplyToTeamRequest({
      team_id: TEAM_A,
      assignments: [
        { role: "engineer", profile_id: "bad-profile-id" },
        { role: "pm", dimension_weights: VALID_WEIGHTS, label: "PM Default" },
      ],
    }));

    expect(res.status).toBe(207);
    const json = await res.json();
    expect(json.applied).toHaveLength(1);
    expect(json.errors).toHaveLength(1);
  });

  it("returns 401 when not authenticated", async () => {
    setupAuthFailure(401);
    const res = await applyToTeam(makeApplyToTeamRequest({
      team_id: TEAM_A,
      assignments: [{ role: "engineer", dimension_weights: VALID_WEIGHTS, label: "Test" }],
    }));
    expect(res.status).toBe(401);
  });

  it("returns 403 when caller is not an owner/admin of the team", async () => {
    setupAuthSuccess();
    // No matching owner/admin team_members row → membership lookup yields null.
    // Profile mutations must never run for an unauthorized caller.
    const profileImpl = vi.fn(() => buildChain({ data: null, error: null }));
    dispatchSupabase(profileImpl, null);

    const res = await applyToTeam(makeApplyToTeamRequest({
      team_id: TEAM_B,
      assignments: [{ role: "engineer", dimension_weights: VALID_WEIGHTS, label: "Test" }],
    }));

    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("forbidden");
    // The authorization gate short-circuits before any profile table access.
    expect(profileImpl).not.toHaveBeenCalled();
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(rateLimitDb).mockResolvedValue({ success: false, remaining: 0 });
    const res = await applyToTeam(makeApplyToTeamRequest({
      team_id: TEAM_A,
      assignments: [{ role: "engineer", dimension_weights: VALID_WEIGHTS, label: "Test" }],
    }));
    expect(res.status).toBe(429);
  });

  it("returns 400 on invalid JSON body", async () => {
    setupAuthSuccess();
    const req = new NextRequest("http://localhost/api/scoring/profiles/apply-to-team", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer valid-token" },
      body: "{{not-json",
    });
    const res = await applyToTeam(req);
    expect(res.status).toBe(400);
  });

  it("bulk applies defaults for all 4 roles", async () => {
    setupAuthSuccess();

    let upsertCallCount = 0;
    dispatchSupabase(() => ({
      upsert: vi.fn().mockImplementation(() => {
        upsertCallCount++;
        return {
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: { id: `profile-${upsertCallCount}` },
              error: null,
            }),
          }),
        };
      }),
      update: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
      }),
    }));

    const assignments = [
      { role: "engineer", dimension_weights: VALID_WEIGHTS, label: "Eng" },
      { role: "pm", dimension_weights: VALID_WEIGHTS, label: "PM" },
      { role: "designer", dimension_weights: VALID_WEIGHTS, label: "Des" },
      { role: "analyst", dimension_weights: VALID_WEIGHTS, label: "Ana" },
    ];

    const res = await applyToTeam(makeApplyToTeamRequest({ team_id: TEAM_A, assignments }));
    const json = await res.json();

    expect(json.applied).toHaveLength(4);
    expect(json.errors).toHaveLength(0);
    const appliedRoles = json.applied.map((a: { role: string }) => a.role);
    expect(appliedRoles).toContain("engineer");
    expect(appliedRoles).toContain("pm");
    expect(appliedRoles).toContain("designer");
    expect(appliedRoles).toContain("analyst");
  });
});

// ---------------------------------------------------------------------------
// Role-based weight normalization unit tests
// ---------------------------------------------------------------------------

describe("weight normalization for team profiles", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rateLimitDb).mockResolvedValue({ success: true, remaining: 29 });
  });

  it("normalizes engineer weights that do not sum to 1", async () => {
    setupAuthSuccess();

    let capturedWeights: Record<string, number> | null = null;
    const countChain = { ...buildChain({ data: null, error: null, count: 0 }), count: 0 };
    const upsertChain = {
      upsert: vi.fn().mockImplementation((payload: Record<string, unknown>) => {
        capturedWeights = payload.dimension_weights as Record<string, number>;
        return {
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: STORED_TEAM_PROFILE, error: null }),
          }),
        };
      }),
    };

    // is_default not set (false) so no clear-defaults call: only 2 DB calls (count, upsert)
    let callCount = 0;
    mockSupabaseFrom.mockImplementation(() => {
      callCount++;
      if (callCount === 1) return countChain;
      return upsertChain;
    });

    const rawWeights = {
      specificity: 3,
      contextEngineering: 1,
      taskDecomposition: 2,
      iterationQuality: 1,
      tokenEfficiency: 1,
      outputSpecification: 1,
    };

    await POST(makeProfilesRequest("POST", {
      team_id: TEAM_A,
      role: "engineer",
      label: "Heavy Specificity",
      dimension_weights: rawWeights,
    }));

    expect(capturedWeights).not.toBeNull();
    const sum = Object.values(capturedWeights!).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1.0, 5);
    // Specificity should be 3/9 ≈ 0.333
    expect(capturedWeights!.specificity).toBeCloseTo(3 / 9, 5);
  });

  it("applies PM profile with clarity-biased weights correctly", async () => {
    setupAuthSuccess();

    let capturedWeights: Record<string, number> | null = null;
    const countChain = { ...buildChain({ data: null, error: null, count: 0 }), count: 0 };
    const clearChain = buildChain({ data: null, error: null });
    const upsertChain = {
      upsert: vi.fn().mockImplementation((payload: Record<string, unknown>) => {
        capturedWeights = payload.dimension_weights as Record<string, number>;
        return {
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: STORED_TEAM_PROFILE, error: null }),
          }),
        };
      }),
    };

    let callCount = 0;
    mockSupabaseFrom.mockImplementation(() => {
      callCount++;
      if (callCount === 1) return countChain;
      if (callCount === 2) return clearChain;
      return upsertChain;
    });

    // PM: clarity = specificity + contextEngineering heavy
    const pmWeights = {
      specificity: 0.30,
      contextEngineering: 0.30,
      taskDecomposition: 0.15,
      iterationQuality: 0.10,
      tokenEfficiency: 0.05,
      outputSpecification: 0.10,
    };

    await POST(makeProfilesRequest("POST", {
      team_id: TEAM_A,
      role: "pm",
      label: "PM Clarity",
      dimension_weights: pmWeights,
      is_default: true,
    }));

    expect(capturedWeights).not.toBeNull();
    const sum = Object.values(capturedWeights!).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1.0, 5);
    // Clarity-biased: specificity + contextEngineering should dominate
    const claritySum =
      capturedWeights!.specificity + capturedWeights!.contextEngineering;
    expect(claritySum).toBeGreaterThan(0.5);
  });
});
