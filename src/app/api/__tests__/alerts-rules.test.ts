/**
 * Tests for the Advanced Alert Rule Builder + Custom Thresholds API
 *
 * Covers:
 *   1.  validateCondition — valid/invalid shapes (8 cases)
 *   2.  validateCreateRuleInput — full rule validation (10 cases)
 *   3.  detectImpossibleRule — contradiction detection (8 cases)
 *   4.  evaluateCondition — all operators incl. drop_gt, negate (12 cases)
 *   5.  evaluateRule — AND/OR logic, disabled rules, empty conditions (8 cases)
 *   6.  evaluateCustomRules — batch evaluation (5 cases)
 *   7.  RULE_TEMPLATES — template structure (4 cases)
 *   8.  POST /api/alerts/rules/create — happy path, auth, validation,
 *       impossible rule, rate limit (9 cases)
 *
 * Total: 64 test cases
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Pure-function imports
// ---------------------------------------------------------------------------

import {
  validateCondition,
  validateCreateRuleInput,
  detectImpossibleRule,
  evaluateCondition,
  evaluateRule,
  evaluateCustomRules,
  RULE_TEMPLATES,
  VALID_METRICS,
  VALID_OPERATORS,
  VALID_LOOKBACKS,
  MAX_CONDITIONS_PER_RULE,
  type RuleCondition,
  type CustomAlertRule,
  type EvalScores,
  type HistoricalAverages,
} from "@/lib/alerts/rule-engine";

// ---------------------------------------------------------------------------
// Mocks for route tests
// ---------------------------------------------------------------------------

vi.mock("@/lib/rate-limit-db", () => ({
  rateLimitDb: vi.fn().mockResolvedValue({ success: true, remaining: 19 }),
}));

vi.mock("@/lib/ai/auth", () => ({
  authenticateProUser: vi.fn(),
}));

const mockFrom = vi.fn();
vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({ from: mockFrom })),
}));

// Lazy imports (after mocks)
import { POST as rulesCreate } from "../alerts/rules/create/route";
import { rateLimitDb } from "@/lib/rate-limit-db";
import { authenticateProUser } from "@/lib/ai/auth";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const GOOD_SCORES: EvalScores = {
  overall: 78,
  tokenCount: 500,
  specificity: 72,
  contextEngineering: 68,
  taskDecomposition: 65,
  iterationQuality: 60,
  tokenEfficiency: 75,
  outputSpecification: 70,
};

const HISTORICAL: HistoricalAverages = {
  "1d": { ...GOOD_SCORES, overall: 88 }, // 10-point drop vs current
  "7d": { ...GOOD_SCORES, overall: 82 },
  "30d": { ...GOOD_SCORES, overall: 80 },
};

function makeRule(overrides: Partial<CustomAlertRule> = {}): CustomAlertRule {
  return {
    rule_id: "r-1",
    user_id: "u-1",
    name: "Test Rule",
    rule_logic: "AND",
    conditions: [{ metric: "overall", operator: "<", value: 60 }],
    notification_channel: "in-app",
    enabled: true,
    ...overrides,
  };
}

function makeRequest(
  method: string,
  url: string,
  body?: unknown
): NextRequest {
  return new NextRequest(url, {
    method,
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "127.0.0.1",
      authorization: "Bearer test-token",
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function setupAuthSuccess(userId = "user-pro") {
  (authenticateProUser as ReturnType<typeof vi.fn>).mockResolvedValue({
    ok: true,
    userId,
    tier: "pro",
    accessToken: "test-token",
  });
}

function setupAuthFailure() {
  (authenticateProUser as ReturnType<typeof vi.fn>).mockResolvedValue({
    ok: false,
    response: new Response(JSON.stringify({ error: "not_authenticated" }), {
      status: 401,
    }),
  });
}

// ---------------------------------------------------------------------------
// 1. validateCondition (8 cases)
// ---------------------------------------------------------------------------

describe("validateCondition", () => {
  it("passes a valid simple condition", () => {
    const r = validateCondition(
      { metric: "overall", operator: "<", value: 60 },
      0
    );
    expect(r.valid).toBe(true);
  });

  it("passes a valid drop_gt condition with lookback", () => {
    const r = validateCondition(
      { metric: "specificity", operator: "drop_gt", value: 10, lookback: "7d" },
      0
    );
    expect(r.valid).toBe(true);
  });

  it("fails when metric is missing", () => {
    const r = validateCondition({ operator: "<", value: 60 }, 0);
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("metric"))).toBe(true);
  });

  it("fails when metric is invalid", () => {
    const r = validateCondition({ metric: "badMetric", operator: "<", value: 60 }, 0);
    expect(r.valid).toBe(false);
  });

  it("fails when operator is missing", () => {
    const r = validateCondition({ metric: "overall", value: 60 }, 0);
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("operator"))).toBe(true);
  });

  it("fails when value is out of range", () => {
    const r = validateCondition({ metric: "overall", operator: "<", value: 99999 }, 0);
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("value"))).toBe(true);
  });

  it("fails when drop_gt is missing lookback", () => {
    const r = validateCondition(
      { metric: "overall", operator: "drop_gt", value: 10 },
      0
    );
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("lookback"))).toBe(true);
  });

  it("fails when negate is not a boolean", () => {
    const r = validateCondition(
      { metric: "overall", operator: "<", value: 60, negate: "yes" },
      0
    );
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("negate"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. validateCreateRuleInput (10 cases)
// ---------------------------------------------------------------------------

describe("validateCreateRuleInput", () => {
  it("passes a minimal valid rule (conditions only)", () => {
    const r = validateCreateRuleInput({
      conditions: [{ metric: "overall", operator: "<", value: 55 }],
    });
    expect(r.valid).toBe(true);
  });

  it("passes a full valid rule", () => {
    const r = validateCreateRuleInput({
      name: "My Rule",
      rule_logic: "OR",
      conditions: [
        { metric: "specificity", operator: "<", value: 60 },
        { metric: "overall", operator: "drop_gt", value: 10, lookback: "1d" },
      ],
      notification_channel: "email",
      enabled: true,
    });
    expect(r.valid).toBe(true);
  });

  it("fails when conditions array is empty", () => {
    const r = validateCreateRuleInput({ conditions: [] });
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("at least one"))).toBe(true);
  });

  it("fails when conditions is missing entirely", () => {
    const r = validateCreateRuleInput({ name: "no conditions" });
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("conditions"))).toBe(true);
  });

  it(`fails when conditions exceeds ${MAX_CONDITIONS_PER_RULE} items`, () => {
    const tooMany = Array.from({ length: MAX_CONDITIONS_PER_RULE + 1 }, () => ({
      metric: "overall",
      operator: "<",
      value: 50,
    }));
    const r = validateCreateRuleInput({ conditions: tooMany });
    expect(r.valid).toBe(false);
  });

  it("fails when rule_logic is invalid", () => {
    const r = validateCreateRuleInput({
      conditions: [{ metric: "overall", operator: "<", value: 55 }],
      rule_logic: "XOR",
    });
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("rule_logic"))).toBe(true);
  });

  it("fails when notification_channel is invalid", () => {
    const r = validateCreateRuleInput({
      conditions: [{ metric: "overall", operator: "<", value: 55 }],
      notification_channel: "sms",
    });
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("notification_channel"))).toBe(true);
  });

  it("fails when name is too long", () => {
    const r = validateCreateRuleInput({
      name: "x".repeat(201),
      conditions: [{ metric: "overall", operator: "<", value: 55 }],
    });
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("name"))).toBe(true);
  });

  it("fails gracefully for non-object input", () => {
    expect(validateCreateRuleInput(null).valid).toBe(false);
    expect(validateCreateRuleInput("string").valid).toBe(false);
    expect(validateCreateRuleInput([]).valid).toBe(false);
  });

  it("propagates nested condition errors with index", () => {
    const r = validateCreateRuleInput({
      conditions: [
        { metric: "overall", operator: "<", value: 50 },
        { metric: "badMetric", operator: "<", value: 50 }, // invalid
      ],
    });
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("conditions[1]"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 3. detectImpossibleRule (8 cases)
// ---------------------------------------------------------------------------

describe("detectImpossibleRule", () => {
  it("returns not-impossible for a normal AND rule", () => {
    const conditions: RuleCondition[] = [
      { metric: "overall", operator: "<", value: 60 },
      { metric: "specificity", operator: "<", value: 50 },
    ];
    const r = detectImpossibleRule(conditions, "AND");
    expect(r.impossible).toBe(false);
  });

  it("detects impossible when metric < X and metric > X for same metric (AND)", () => {
    const conditions: RuleCondition[] = [
      { metric: "overall", operator: "<", value: 50 },
      { metric: "overall", operator: ">", value: 50 }, // can't be < 50 AND > 50
    ];
    const r = detectImpossibleRule(conditions, "AND");
    expect(r.impossible).toBe(true);
    expect(r.reason).toBeDefined();
  });

  it("detects impossible when < 40 AND > 60 for same metric", () => {
    const conditions: RuleCondition[] = [
      { metric: "specificity", operator: "<", value: 40 },
      { metric: "specificity", operator: ">", value: 60 },
    ];
    const r = detectImpossibleRule(conditions, "AND");
    expect(r.impossible).toBe(true);
  });

  it("does not flag OR rules as impossible", () => {
    const conditions: RuleCondition[] = [
      { metric: "overall", operator: "<", value: 50 },
      { metric: "overall", operator: ">", value: 70 },
    ];
    const r = detectImpossibleRule(conditions, "OR");
    expect(r.impossible).toBe(false);
  });

  it("does not flag contradictions on different metrics", () => {
    const conditions: RuleCondition[] = [
      { metric: "overall", operator: "<", value: 40 },
      { metric: "specificity", operator: ">", value: 60 },
    ];
    const r = detectImpossibleRule(conditions, "AND");
    expect(r.impossible).toBe(false);
  });

  it("does not flag negated conditions as impossible", () => {
    // negate=true flips the sense; we skip negated conditions in detection
    const conditions: RuleCondition[] = [
      { metric: "overall", operator: "<", value: 50 },
      { metric: "overall", operator: ">", value: 70, negate: true }, // NOT(>70) = <=70
    ];
    const r = detectImpossibleRule(conditions, "AND");
    expect(r.impossible).toBe(false);
  });

  it("detects <= X AND >= Y where Y > X as impossible", () => {
    const conditions: RuleCondition[] = [
      { metric: "overall", operator: "<=", value: 40 },
      { metric: "overall", operator: ">=", value: 60 },
    ];
    const r = detectImpossibleRule(conditions, "AND");
    expect(r.impossible).toBe(true);
  });

  it("returns false for an empty conditions array", () => {
    const r = detectImpossibleRule([], "AND");
    expect(r.impossible).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 4. evaluateCondition (12 cases)
// ---------------------------------------------------------------------------

describe("evaluateCondition", () => {
  it("evaluates < correctly (true)", () => {
    expect(
      evaluateCondition({ metric: "overall", operator: "<", value: 80 }, GOOD_SCORES)
    ).toBe(true); // 78 < 80
  });

  it("evaluates < correctly (false)", () => {
    expect(
      evaluateCondition({ metric: "overall", operator: "<", value: 70 }, GOOD_SCORES)
    ).toBe(false); // 78 not < 70
  });

  it("evaluates <= correctly at boundary", () => {
    expect(
      evaluateCondition({ metric: "overall", operator: "<=", value: 78 }, GOOD_SCORES)
    ).toBe(true); // 78 <= 78
  });

  it("evaluates > correctly (true)", () => {
    expect(
      evaluateCondition({ metric: "specificity", operator: ">", value: 70 }, GOOD_SCORES)
    ).toBe(true); // 72 > 70
  });

  it("evaluates >= correctly (false at boundary + 1)", () => {
    expect(
      evaluateCondition({ metric: "specificity", operator: ">=", value: 73 }, GOOD_SCORES)
    ).toBe(false); // 72 not >= 73
  });

  it("evaluates drop_gt correctly when historical available (true)", () => {
    // HISTORICAL["1d"].overall = 88, current overall = 78, drop = 10, value = 9 → triggers
    expect(
      evaluateCondition(
        { metric: "overall", operator: "drop_gt", value: 9, lookback: "1d" },
        GOOD_SCORES,
        HISTORICAL
      )
    ).toBe(true);
  });

  it("evaluates drop_gt correctly when drop is not enough (false)", () => {
    // drop = 10, value = 10 → NOT strictly greater
    expect(
      evaluateCondition(
        { metric: "overall", operator: "drop_gt", value: 10, lookback: "1d" },
        GOOD_SCORES,
        HISTORICAL
      )
    ).toBe(false);
  });

  it("returns false for drop_gt when historical window is absent", () => {
    expect(
      evaluateCondition(
        { metric: "overall", operator: "drop_gt", value: 5, lookback: "1d" },
        GOOD_SCORES,
        {} // no history
      )
    ).toBe(false);
  });

  it("applies negate=true to invert result", () => {
    // overall < 80 is true, negated → false
    expect(
      evaluateCondition(
        { metric: "overall", operator: "<", value: 80, negate: true },
        GOOD_SCORES
      )
    ).toBe(false);
  });

  it("applies negate=true to invert a false result", () => {
    // overall > 90 is false, negated → true
    expect(
      evaluateCondition(
        { metric: "overall", operator: ">", value: 90, negate: true },
        GOOD_SCORES
      )
    ).toBe(true);
  });

  it("evaluates tokenCount metric correctly", () => {
    // tokenCount = 500, < 1000 → true
    expect(
      evaluateCondition(
        { metric: "tokenCount", operator: "<", value: 1000 },
        GOOD_SCORES
      )
    ).toBe(true);
  });

  it("evaluates tokenEfficiency dimension correctly", () => {
    // tokenEfficiency = 75, >= 70 → true
    expect(
      evaluateCondition(
        { metric: "tokenEfficiency", operator: ">=", value: 70 },
        GOOD_SCORES
      )
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 5. evaluateRule (8 cases)
// ---------------------------------------------------------------------------

describe("evaluateRule", () => {
  it("returns null for a disabled rule", () => {
    const rule = makeRule({ enabled: false });
    expect(evaluateRule(rule, GOOD_SCORES)).toBeNull();
  });

  it("returns null for a rule with no conditions", () => {
    const rule = makeRule({ conditions: [] });
    expect(evaluateRule(rule, GOOD_SCORES)).toBeNull();
  });

  it("fires AND rule when ALL conditions match", () => {
    const rule = makeRule({
      rule_logic: "AND",
      conditions: [
        { metric: "overall", operator: "<", value: 80 }, // 78 < 80 → true
        { metric: "specificity", operator: ">", value: 70 }, // 72 > 70 → true
      ],
    });
    const result = evaluateRule(rule, GOOD_SCORES);
    expect(result).not.toBeNull();
    expect(result?.rule_id).toBe("r-1");
  });

  it("does NOT fire AND rule when one condition fails", () => {
    const rule = makeRule({
      rule_logic: "AND",
      conditions: [
        { metric: "overall", operator: "<", value: 80 }, // true
        { metric: "overall", operator: ">", value: 90 }, // false — 78 not > 90
      ],
    });
    expect(evaluateRule(rule, GOOD_SCORES)).toBeNull();
  });

  it("fires OR rule when ANY condition matches", () => {
    const rule = makeRule({
      rule_logic: "OR",
      conditions: [
        { metric: "overall", operator: ">", value: 90 }, // false
        { metric: "specificity", operator: "<", value: 80 }, // 72 < 80 → true
      ],
    });
    expect(evaluateRule(rule, GOOD_SCORES)).not.toBeNull();
  });

  it("does NOT fire OR rule when NO conditions match", () => {
    const rule = makeRule({
      rule_logic: "OR",
      conditions: [
        { metric: "overall", operator: ">", value: 90 }, // false
        { metric: "specificity", operator: ">", value: 90 }, // false
      ],
    });
    expect(evaluateRule(rule, GOOD_SCORES)).toBeNull();
  });

  it("includes matched_conditions in the trigger", () => {
    const rule = makeRule({
      rule_logic: "OR",
      conditions: [
        { metric: "overall", operator: ">", value: 90 }, // false
        { metric: "overall", operator: "<", value: 80 }, // true
      ],
    });
    const result = evaluateRule(rule, GOOD_SCORES);
    expect(result?.matched_conditions).toHaveLength(1);
    expect(result?.matched_conditions[0].operator).toBe("<");
  });

  it("evaluates drop_gt condition correctly within a rule", () => {
    const rule = makeRule({
      rule_logic: "AND",
      conditions: [
        { metric: "overall", operator: "drop_gt", value: 9, lookback: "1d" },
      ],
    });
    expect(evaluateRule(rule, GOOD_SCORES, HISTORICAL)).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 6. evaluateCustomRules (5 cases)
// ---------------------------------------------------------------------------

describe("evaluateCustomRules", () => {
  it("returns empty array when no rules provided", () => {
    expect(evaluateCustomRules([], GOOD_SCORES)).toHaveLength(0);
  });

  it("returns only the triggered rules", () => {
    const rules: CustomAlertRule[] = [
      makeRule({ rule_id: "fires", conditions: [{ metric: "overall", operator: "<", value: 80 }] }),
      makeRule({ rule_id: "silent", conditions: [{ metric: "overall", operator: ">", value: 90 }] }),
    ];
    const result = evaluateCustomRules(rules, GOOD_SCORES);
    expect(result).toHaveLength(1);
    expect(result[0].rule_id).toBe("fires");
  });

  it("returns all triggered rules when multiple fire", () => {
    const rules: CustomAlertRule[] = [
      makeRule({ rule_id: "r1", conditions: [{ metric: "overall", operator: "<", value: 80 }] }),
      makeRule({ rule_id: "r2", conditions: [{ metric: "specificity", operator: "<", value: 75 }] }),
    ];
    const result = evaluateCustomRules(rules, GOOD_SCORES);
    expect(result).toHaveLength(2);
  });

  it("skips disabled rules", () => {
    const rules: CustomAlertRule[] = [
      makeRule({ rule_id: "disabled", enabled: false, conditions: [{ metric: "overall", operator: "<", value: 80 }] }),
    ];
    expect(evaluateCustomRules(rules, GOOD_SCORES)).toHaveLength(0);
  });

  it("passes historical context to drop_gt conditions", () => {
    const rules: CustomAlertRule[] = [
      makeRule({
        rule_id: "drop-rule",
        conditions: [{ metric: "overall", operator: "drop_gt", value: 5, lookback: "1d" }],
      }),
    ];
    // With history: 1d avg = 88, current = 78, drop = 10 > 5 → fires
    expect(evaluateCustomRules(rules, GOOD_SCORES, HISTORICAL)).toHaveLength(1);
    // Without history: no window data → does not fire
    expect(evaluateCustomRules(rules, GOOD_SCORES, {})).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// 7. RULE_TEMPLATES (4 cases)
// ---------------------------------------------------------------------------

describe("RULE_TEMPLATES", () => {
  it("exports exactly 3 templates", () => {
    expect(RULE_TEMPLATES).toHaveLength(3);
  });

  it("each template has required fields", () => {
    for (const tmpl of RULE_TEMPLATES) {
      expect(tmpl.template_id).toBeTruthy();
      expect(tmpl.label).toBeTruthy();
      expect(tmpl.description).toBeTruthy();
      expect(Array.isArray(tmpl.rule.conditions)).toBe(true);
      expect(tmpl.rule.conditions.length).toBeGreaterThan(0);
    }
  });

  it("template conditions are valid per validateCondition", () => {
    for (const tmpl of RULE_TEMPLATES) {
      for (let i = 0; i < tmpl.rule.conditions.length; i++) {
        const r = validateCondition(tmpl.rule.conditions[i], i);
        expect(r.valid).toBe(true);
      }
    }
  });

  it("template IDs match known set", () => {
    const ids = RULE_TEMPLATES.map((t) => t.template_id);
    expect(ids).toContain("quality_guardian");
    expect(ids).toContain("momentum_tracker");
    expect(ids).toContain("tool_consistency");
  });
});

// ---------------------------------------------------------------------------
// 8. POST /api/alerts/rules/create (9 cases)
// ---------------------------------------------------------------------------

describe("POST /api/alerts/rules/create", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      remaining: 19,
    });
  });

  it("returns 401 when unauthenticated", async () => {
    setupAuthFailure();
    const req = makeRequest("POST", "http://localhost/api/alerts/rules/create", {
      conditions: [{ metric: "overall", operator: "<", value: 55 }],
    });
    const res = await rulesCreate(req);
    expect(res.status).toBe(401);
  });

  it("returns 400 for missing conditions", async () => {
    setupAuthSuccess();
    const req = makeRequest("POST", "http://localhost/api/alerts/rules/create", {
      name: "No conditions",
    });
    const res = await rulesCreate(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("validation_error");
  });

  it("returns 400 for invalid condition operator", async () => {
    setupAuthSuccess();
    const req = makeRequest("POST", "http://localhost/api/alerts/rules/create", {
      conditions: [{ metric: "overall", operator: "!=", value: 55 }],
    });
    const res = await rulesCreate(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("validation_error");
  });

  it("returns 400 for invalid JSON body", async () => {
    setupAuthSuccess();
    const req = new NextRequest("http://localhost/api/alerts/rules/create", {
      method: "POST",
      headers: {
        authorization: "Bearer test-token",
        "content-type": "application/json",
      },
      body: "not-json",
    });
    const res = await rulesCreate(req);
    expect(res.status).toBe(400);
  });

  it("returns 400 for impossible rule (AND with contradictory thresholds)", async () => {
    setupAuthSuccess();
    const req = makeRequest("POST", "http://localhost/api/alerts/rules/create", {
      rule_logic: "AND",
      conditions: [
        { metric: "overall", operator: "<", value: 40 },
        { metric: "overall", operator: ">", value: 60 },
      ],
    });
    const res = await rulesCreate(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("impossible_rule");
    expect(body.reason).toBeDefined();
  });

  it("returns 201 on successful creation", async () => {
    setupAuthSuccess();
    const returnedRule = {
      rule_id: "new-rule-id",
      user_id: "user-pro",
      name: "My Rule",
      rule_logic: "AND",
      conditions: [{ metric: "overall", operator: "<", value: 60 }],
      notification_channel: "in-app",
      enabled: true,
      template_id: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    mockFrom.mockReturnValue({
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: returnedRule, error: null }),
        }),
      }),
    });

    const req = makeRequest("POST", "http://localhost/api/alerts/rules/create", {
      name: "My Rule",
      conditions: [{ metric: "overall", operator: "<", value: 60 }],
    });
    const res = await rulesCreate(req);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.rule).toBeDefined();
    expect(body.rule.rule_id).toBe("new-rule-id");
  });

  it("sets defaults when optional fields are omitted", async () => {
    setupAuthSuccess();
    let capturedPayload: Record<string, unknown> | null = null;
    mockFrom.mockReturnValue({
      insert: vi.fn().mockImplementation((payload: Record<string, unknown>) => {
        capturedPayload = payload;
        return {
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: { rule_id: "r-default", ...payload },
              error: null,
            }),
          }),
        };
      }),
    });

    const req = makeRequest("POST", "http://localhost/api/alerts/rules/create", {
      conditions: [{ metric: "overall", operator: "<", value: 55 }],
    });
    await rulesCreate(req);
    const payload = capturedPayload as Record<string, unknown> | null;
    expect(payload?.rule_logic).toBe("AND");
    expect(payload?.notification_channel).toBe("in-app");
    expect(payload?.enabled).toBe(true);
    expect(payload?.name).toBe("");
  });

  it("returns 429 when rate limited", async () => {
    (rateLimitDb as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: false,
      remaining: 0,
    });
    const req = makeRequest("POST", "http://localhost/api/alerts/rules/create", {
      conditions: [{ metric: "overall", operator: "<", value: 55 }],
    });
    const res = await rulesCreate(req);
    expect(res.status).toBe(429);
  });

  it("returns 500 when Supabase insert fails", async () => {
    setupAuthSuccess();
    mockFrom.mockReturnValue({
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: null,
            error: { message: "DB constraint violation" },
          }),
        }),
      }),
    });

    const req = makeRequest("POST", "http://localhost/api/alerts/rules/create", {
      conditions: [{ metric: "overall", operator: "<", value: 60 }],
    });
    const res = await rulesCreate(req);
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe("db_error");
  });
});
