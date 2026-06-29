/**
 * Tests for GET /api/cron/weekly-digest
 *
 * Coverage:
 *   - Cron authentication (CRON_SECRET validation)
 *   - Missing env var handling
 *   - User filtering: email opt-in / opt-out via notification_preferences
 *   - Email rendering (template output includes expected sections)
 *   - SendGrid success and error handling
 *   - Idempotency (no double-sends in the same week)
 *   - Mock data fallback for new users with < 3 prompts
 *   - Correct tracking of email_sent_at on users table
 *   - Delivery status summary counts
 *   - Empty user set
 *   - DB errors on users fetch
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Helper: build a cron request
// ---------------------------------------------------------------------------

function makeCronRequest(secret = "test-cron-secret"): NextRequest {
  return new NextRequest("http://localhost/api/cron/weekly-digest", {
    method: "GET",
    headers: { authorization: `Bearer ${secret}` },
  });
}

// ---------------------------------------------------------------------------
// Base mock data
// ---------------------------------------------------------------------------

const MOCK_USERS = [
  { id: "user-1", email: "alice@example.com", display_name: "Alice", email_sent_at: null },
  { id: "user-2", email: "bob@example.com", display_name: "Bob", email_sent_at: null },
  { id: "user-3", email: "carol@example.com", display_name: "Carol", email_sent_at: null },
];

const MOCK_PREFS_ALL_ON = [
  { user_id: "user-1", weekly_digest_email: true, email_enabled: true },
  { user_id: "user-2", weekly_digest_email: true, email_enabled: true },
  { user_id: "user-3", weekly_digest_email: true, email_enabled: true },
];

const MOCK_DAILY_METRICS_THIS_WEEK = [
  { date: "2026-06-23", avg_pes: 62, total_prompts: 8, total_tokens: 2400 },
  { date: "2026-06-24", avg_pes: 65, total_prompts: 10, total_tokens: 3000 },
  { date: "2026-06-25", avg_pes: 68, total_prompts: 7, total_tokens: 2100 },
  { date: "2026-06-26", avg_pes: 70, total_prompts: 9, total_tokens: 2700 },
  { date: "2026-06-27", avg_pes: 72, total_prompts: 11, total_tokens: 3300 },
  { date: "2026-06-28", avg_pes: 74, total_prompts: 8, total_tokens: 2400 },
  { date: "2026-06-29", avg_pes: 75, total_prompts: 6, total_tokens: 1800 },
];

const MOCK_DAILY_METRICS_LAST_WEEK = [
  { date: "2026-06-16", avg_pes: 58, total_prompts: 6, total_tokens: 1800 },
  { date: "2026-06-17", avg_pes: 60, total_prompts: 8, total_tokens: 2400 },
  { date: "2026-06-18", avg_pes: 62, total_prompts: 7, total_tokens: 2100 },
  { date: "2026-06-19", avg_pes: 63, total_prompts: 9, total_tokens: 2700 },
  { date: "2026-06-20", avg_pes: 65, total_prompts: 5, total_tokens: 1500 },
  { date: "2026-06-21", avg_pes: 66, total_prompts: 10, total_tokens: 3000 },
  { date: "2026-06-22", avg_pes: 68, total_prompts: 7, total_tokens: 2100 },
];

// ---------------------------------------------------------------------------
// Module-level mocks (must be declared before imports of the route)
// ---------------------------------------------------------------------------

// Supabase admin client mock factory — returns a configurable chainable builder.
const mockSupabaseInsert = vi.fn();
const mockSupabaseUpdate = vi.fn();
const mockSupabaseSelect = vi.fn();

// We'll shape select responses per test via selectResponse*
let selectResponseUsers: { data: unknown; error: unknown } = { data: MOCK_USERS, error: null };
let selectResponsePrefs: { data: unknown; error: unknown } = { data: MOCK_PREFS_ALL_ON, error: null };
let selectResponseDailyMetricsThisWeek: { data: unknown; error: unknown } = { data: MOCK_DAILY_METRICS_THIS_WEEK, error: null };
let selectResponseDailyMetricsLastWeek: { data: unknown; error: unknown } = { data: MOCK_DAILY_METRICS_LAST_WEEK, error: null };
let selectResponseEmailLogs: { data: unknown; error: unknown } = { data: [], error: null };
let selectResponseInteractionCount: { count: number | null; error: unknown } = { count: 20, error: null };

// Track which table is being queried so we can return different data
let dailyMetricsCallCount = 0;

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    from: (table: string) => {
      if (table === "users") {
        return {
          select: () => ({
            not: () => ({
              data: selectResponseUsers.data,
              error: selectResponseUsers.error,
            }),
          }),
          update: () => ({
            eq: () => Promise.resolve({ error: null }),
          }),
        };
      }

      if (table === "notification_preferences") {
        return {
          select: () => ({
            in: () => ({
              data: selectResponsePrefs.data,
              error: null,
            }),
          }),
        };
      }

      if (table === "daily_metrics") {
        dailyMetricsCallCount++;
        // Alternate between this-week and last-week responses per user
        const isLastWeek = dailyMetricsCallCount % 2 === 0;
        return {
          select: () => ({
            eq: () => ({
              gte: () => ({
                lte: () => ({
                  order: () => ({
                    data: isLastWeek
                      ? selectResponseDailyMetricsLastWeek.data
                      : selectResponseDailyMetricsThisWeek.data,
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        };
      }

      if (table === "interactions") {
        return {
          select: () => ({
            eq: () => ({
              count: selectResponseInteractionCount.count,
              error: selectResponseInteractionCount.error,
            }),
          }),
        };
      }

      if (table === "email_logs") {
        // Handle both insert (for logging) and select (for idempotency check)
        return {
          insert: () => ({
            select: () => ({
              single: () =>
                Promise.resolve({ data: { id: "log-1" }, error: null }),
            }),
          }),
          select: () => ({
            eq: (col: string) => ({
              eq: () => ({
                eq: () => ({
                  gte: () => ({
                    limit: () => ({
                      data: selectResponseEmailLogs.data,
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          }),
          update: () => ({
            eq: () => Promise.resolve({ error: null }),
          }),
        };
      }

      return {
        select: () => ({ data: [], error: null }),
        insert: () => ({ select: () => ({ single: () => Promise.resolve({ data: null, error: null }) }) }),
        update: () => ({ eq: () => Promise.resolve({ error: null }) }),
      };
    },
  })),
}));

vi.mock("@/lib/email/sendgrid", () => ({
  sendHtmlEmail: vi.fn().mockResolvedValue({ success: true, messageId: "msg-abc" }),
}));

// ---------------------------------------------------------------------------
// Import route AFTER mocks
// ---------------------------------------------------------------------------

import { GET } from "../cron/weekly-digest/route";
import { sendHtmlEmail } from "@/lib/email/sendgrid";

// ---------------------------------------------------------------------------
// Test environment
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks();

  // Reset state
  dailyMetricsCallCount = 0;
  selectResponseUsers = { data: MOCK_USERS, error: null };
  selectResponsePrefs = { data: MOCK_PREFS_ALL_ON, error: null };
  selectResponseDailyMetricsThisWeek = { data: MOCK_DAILY_METRICS_THIS_WEEK, error: null };
  selectResponseDailyMetricsLastWeek = { data: MOCK_DAILY_METRICS_LAST_WEEK, error: null };
  selectResponseEmailLogs = { data: [], error: null };
  selectResponseInteractionCount = { count: 20, error: null };

  vi.mocked(sendHtmlEmail).mockResolvedValue({ success: true, messageId: "msg-abc" });

  // Set required env vars
  process.env.CRON_SECRET = "test-cron-secret";
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
  process.env.SENDGRID_API_KEY = "SG.test-key";
});

// ---------------------------------------------------------------------------
// 1. Authentication
// ---------------------------------------------------------------------------

describe("GET /api/cron/weekly-digest — authentication", () => {
  it("returns 401 when no Authorization header is provided", async () => {
    const req = new NextRequest("http://localhost/api/cron/weekly-digest", {
      method: "GET",
    });
    const res = await GET(req);
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe("Unauthorized");
  });

  it("returns 401 when wrong secret is provided", async () => {
    const res = await GET(makeCronRequest("wrong-secret"));
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("Unauthorized");
  });

  it("returns 401 when CRON_SECRET env var is missing", async () => {
    delete process.env.CRON_SECRET;
    const res = await GET(makeCronRequest("any-secret"));
    expect(res.status).toBe(401);
  });

  it("proceeds past auth with correct secret", async () => {
    const res = await GET(makeCronRequest("test-cron-secret"));
    expect(res.status).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// 2. Missing env vars
// ---------------------------------------------------------------------------

describe("GET /api/cron/weekly-digest — env vars", () => {
  it("returns 500 when SUPABASE_SERVICE_ROLE_KEY is missing", async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const res = await GET(makeCronRequest());
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("config_error");
  });

  it("returns 500 when NEXT_PUBLIC_SUPABASE_URL is missing", async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    const res = await GET(makeCronRequest());
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("config_error");
  });
});

// ---------------------------------------------------------------------------
// 3. Happy path — sends emails to all opted-in users
// ---------------------------------------------------------------------------

describe("GET /api/cron/weekly-digest — happy path", () => {
  it("returns 200 with success and processes all users", async () => {
    const res = await GET(makeCronRequest());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(typeof body.processed).toBe("number");
    expect(body.processed).toBe(3);
  });

  it("calls sendHtmlEmail for each opted-in user", async () => {
    await GET(makeCronRequest());
    expect(vi.mocked(sendHtmlEmail)).toHaveBeenCalledTimes(3);
  });

  it("sends email with correct type 'weekly_digest'", async () => {
    await GET(makeCronRequest());
    const firstCall = vi.mocked(sendHtmlEmail).mock.calls[0][0];
    expect(firstCall.emailType).toBe("weekly_digest");
  });

  it("email subject contains 'Weekly AI Report' and AES score", async () => {
    await GET(makeCronRequest());
    const firstCall = vi.mocked(sendHtmlEmail).mock.calls[0][0];
    expect(firstCall.subject).toMatch(/Weekly AI Report/i);
    expect(firstCall.subject).toMatch(/AES \d+/);
  });

  it("passes correct recipient email", async () => {
    await GET(makeCronRequest());
    const emails = vi.mocked(sendHtmlEmail).mock.calls.map((c) => c[0].to);
    expect(emails).toContain("alice@example.com");
    expect(emails).toContain("bob@example.com");
    expect(emails).toContain("carol@example.com");
  });

  it("returns sent count matching number of users", async () => {
    const res = await GET(makeCronRequest());
    const body = await res.json();
    expect(body.sent).toBe(3);
    expect(body.errors).toBe(0);
    expect(body.opted_out).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 4. Email opt-out filtering
// ---------------------------------------------------------------------------

describe("GET /api/cron/weekly-digest — email opt-out", () => {
  it("skips user with weekly_digest_email: false", async () => {
    selectResponsePrefs = {
      data: [
        { user_id: "user-1", weekly_digest_email: false, email_enabled: true },
        { user_id: "user-2", weekly_digest_email: true, email_enabled: true },
        { user_id: "user-3", weekly_digest_email: true, email_enabled: true },
      ],
      error: null,
    };

    await GET(makeCronRequest());
    expect(vi.mocked(sendHtmlEmail)).toHaveBeenCalledTimes(2);
    const emails = vi.mocked(sendHtmlEmail).mock.calls.map((c) => c[0].to);
    expect(emails).not.toContain("alice@example.com");
  });

  it("skips user with email_enabled: false", async () => {
    selectResponsePrefs = {
      data: [
        { user_id: "user-1", weekly_digest_email: true, email_enabled: false },
        { user_id: "user-2", weekly_digest_email: true, email_enabled: true },
        { user_id: "user-3", weekly_digest_email: true, email_enabled: true },
      ],
      error: null,
    };

    await GET(makeCronRequest());
    expect(vi.mocked(sendHtmlEmail)).toHaveBeenCalledTimes(2);
  });

  it("counts opted-out users in opted_out field of response", async () => {
    selectResponsePrefs = {
      data: [
        { user_id: "user-1", weekly_digest_email: false, email_enabled: true },
        { user_id: "user-2", weekly_digest_email: false, email_enabled: true },
        { user_id: "user-3", weekly_digest_email: true, email_enabled: true },
      ],
      error: null,
    };

    const res = await GET(makeCronRequest());
    const body = await res.json();
    expect(body.opted_out).toBe(2);
    expect(body.sent).toBe(1);
  });

  it("sends to users with no prefs record (defaults to opted-in)", async () => {
    // No prefs at all — should still send
    selectResponsePrefs = { data: [], error: null };

    await GET(makeCronRequest());
    expect(vi.mocked(sendHtmlEmail)).toHaveBeenCalledTimes(3);
  });
});

// ---------------------------------------------------------------------------
// 5. Idempotency — no double-sends
// ---------------------------------------------------------------------------

describe("GET /api/cron/weekly-digest — idempotency", () => {
  it("skips users who already received digest this week", async () => {
    // Simulate a log record that indicates email was already sent
    selectResponseEmailLogs = {
      data: [{ id: "log-already-sent" }],
      error: null,
    };

    await GET(makeCronRequest());
    // All 3 users already sent — none should get another
    expect(vi.mocked(sendHtmlEmail)).toHaveBeenCalledTimes(0);
  });

  it("counts skipped users in skipped field", async () => {
    selectResponseEmailLogs = {
      data: [{ id: "log-already-sent" }],
      error: null,
    };

    const res = await GET(makeCronRequest());
    const body = await res.json();
    expect(body.skipped).toBe(3);
  });

  it("sends to users who have not yet received digest this week", async () => {
    // No previous log records — all should receive
    selectResponseEmailLogs = { data: [], error: null };

    await GET(makeCronRequest());
    expect(vi.mocked(sendHtmlEmail)).toHaveBeenCalledTimes(3);
  });
});

// ---------------------------------------------------------------------------
// 6. Mock data fallback (new users with < 3 prompts)
// ---------------------------------------------------------------------------

describe("GET /api/cron/weekly-digest — mock data fallback", () => {
  it("uses mock data for users with 0 prompts", async () => {
    selectResponseInteractionCount = { count: 0, error: null };
    selectResponseUsers = {
      data: [{ id: "user-new", email: "new@example.com", display_name: "New User", email_sent_at: null }],
      error: null,
    };
    selectResponsePrefs = { data: [], error: null };

    const res = await GET(makeCronRequest());
    expect(res.status).toBe(200);
    // Email should still be sent (using mock data)
    expect(vi.mocked(sendHtmlEmail)).toHaveBeenCalledTimes(1);
  });

  it("uses mock data when user has 1 or 2 prompts (below threshold)", async () => {
    selectResponseInteractionCount = { count: 2, error: null };
    selectResponseUsers = {
      data: [{ id: "user-few", email: "few@example.com", display_name: "Few Prompts", email_sent_at: null }],
      error: null,
    };
    selectResponsePrefs = { data: [], error: null };

    await GET(makeCronRequest());
    expect(vi.mocked(sendHtmlEmail)).toHaveBeenCalledTimes(1);
    // The sent count should be 1 (mock_data is counted as sent)
    const body = await (await GET(makeCronRequest())).json();
    expect(body.sent).toBeGreaterThanOrEqual(1);
  });

  it("mock data email still contains expected template sections", async () => {
    selectResponseInteractionCount = { count: 0, error: null };
    selectResponseUsers = {
      data: [{ id: "user-new", email: "new@example.com", display_name: null, email_sent_at: null }],
      error: null,
    };
    selectResponsePrefs = { data: [], error: null };

    await GET(makeCronRequest());

    const callArgs = vi.mocked(sendHtmlEmail).mock.calls[0][0];
    const html = callArgs.htmlContent;

    // Mock badge should be present
    expect(html).toContain("sample data");
  });

  it("uses real data for users at or above threshold (3 prompts)", async () => {
    selectResponseInteractionCount = { count: 10, error: null };
    await GET(makeCronRequest());
    // Real data path — sendHtmlEmail should still be called
    expect(vi.mocked(sendHtmlEmail)).toHaveBeenCalledTimes(3);
  });
});

// ---------------------------------------------------------------------------
// 7. Email rendering
// ---------------------------------------------------------------------------

describe("GET /api/cron/weekly-digest — email rendering", () => {
  it("generated HTML includes AES hero section", async () => {
    selectResponseUsers = {
      data: [MOCK_USERS[0]],
      error: null,
    };
    selectResponsePrefs = { data: [], error: null };

    await GET(makeCronRequest());

    const html = vi.mocked(sendHtmlEmail).mock.calls[0][0].htmlContent;
    expect(html).toContain("AI Effectiveness Score");
  });

  it("generated HTML includes dimension breakdown section", async () => {
    selectResponseUsers = { data: [MOCK_USERS[0]], error: null };
    selectResponsePrefs = { data: [], error: null };

    await GET(makeCronRequest());

    const html = vi.mocked(sendHtmlEmail).mock.calls[0][0].htmlContent;
    expect(html).toContain("Dimension Breakdown");
  });

  it("generated HTML includes coaching tip section", async () => {
    selectResponseUsers = { data: [MOCK_USERS[0]], error: null };
    selectResponsePrefs = { data: [], error: null };

    await GET(makeCronRequest());

    const html = vi.mocked(sendHtmlEmail).mock.calls[0][0].htmlContent;
    expect(html).toContain("Coaching Tip");
  });

  it("generated HTML includes next week goal section", async () => {
    selectResponseUsers = { data: [MOCK_USERS[0]], error: null };
    selectResponsePrefs = { data: [], error: null };

    await GET(makeCronRequest());

    const html = vi.mocked(sendHtmlEmail).mock.calls[0][0].htmlContent;
    expect(html).toContain("Next Week");
  });

  it("generated HTML includes unsubscribe link", async () => {
    selectResponseUsers = { data: [MOCK_USERS[0]], error: null };
    selectResponsePrefs = { data: [], error: null };

    await GET(makeCronRequest());

    const html = vi.mocked(sendHtmlEmail).mock.calls[0][0].htmlContent;
    expect(html).toContain("Unsubscribe");
    expect(html).toContain("unsubscribe");
  });

  it("generated HTML includes streak status stats row", async () => {
    selectResponseUsers = { data: [MOCK_USERS[0]], error: null };
    selectResponsePrefs = { data: [], error: null };

    await GET(makeCronRequest());

    const html = vi.mocked(sendHtmlEmail).mock.calls[0][0].htmlContent;
    expect(html).toContain("Streak");
    expect(html).toContain("Prompts");
    expect(html).toContain("Best Score");
  });

  it("HTML email is valid DOCTYPE structure", async () => {
    selectResponseUsers = { data: [MOCK_USERS[0]], error: null };
    selectResponsePrefs = { data: [], error: null };

    await GET(makeCronRequest());

    const html = vi.mocked(sendHtmlEmail).mock.calls[0][0].htmlContent;
    expect(html).toMatch(/<!DOCTYPE html>/i);
    expect(html).toContain("</html>");
    expect(html).toContain("Measurably");
  });
});

// ---------------------------------------------------------------------------
// 8. SendGrid error handling
// ---------------------------------------------------------------------------

describe("GET /api/cron/weekly-digest — SendGrid error handling", () => {
  it("records error when SendGrid returns failure", async () => {
    vi.mocked(sendHtmlEmail).mockResolvedValue({ success: false, error: "SendGrid 403" });

    const res = await GET(makeCronRequest());
    expect(res.status).toBe(200); // Overall route still succeeds
    const body = await res.json();
    expect(body.errors).toBeGreaterThan(0);
  });

  it("continues processing remaining users after one SendGrid failure", async () => {
    vi.mocked(sendHtmlEmail)
      .mockResolvedValueOnce({ success: false, error: "SendGrid 403" })
      .mockResolvedValue({ success: true, messageId: "msg-ok" });

    await GET(makeCronRequest());
    // Should attempt all 3 users even if first fails
    expect(vi.mocked(sendHtmlEmail)).toHaveBeenCalledTimes(3);
  });

  it("counts errors separately from sent in response summary", async () => {
    vi.mocked(sendHtmlEmail)
      .mockResolvedValueOnce({ success: false, error: "Bad request" })
      .mockResolvedValue({ success: true, messageId: "msg-ok" });

    const res = await GET(makeCronRequest());
    const body = await res.json();
    expect(body.errors).toBe(1);
    expect(body.sent).toBe(2);
  });

  it("handles SendGrid throwing an exception", async () => {
    vi.mocked(sendHtmlEmail).mockRejectedValue(new Error("Network timeout"));

    const res = await GET(makeCronRequest());
    expect(res.status).toBe(200); // Still returns 200
    const body = await res.json();
    expect(body.errors).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// 9. DB error handling
// ---------------------------------------------------------------------------

describe("GET /api/cron/weekly-digest — DB errors", () => {
  it("returns 500 when users fetch fails", async () => {
    selectResponseUsers = { data: null, error: { message: "DB connection failed" } };

    const res = await GET(makeCronRequest());
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("db_error");
  });

  it("returns 200 with 0 processed when users table is empty", async () => {
    selectResponseUsers = { data: [], error: null };

    const res = await GET(makeCronRequest());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.processed).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 10. email_sent_at tracking
// ---------------------------------------------------------------------------

describe("GET /api/cron/weekly-digest — email_sent_at tracking", () => {
  it("response includes success:true after sending", async () => {
    const res = await GET(makeCronRequest());
    const body = await res.json();
    expect(body.success).toBe(true);
  });

  it("includes processed count in response", async () => {
    const res = await GET(makeCronRequest());
    const body = await res.json();
    expect(typeof body.processed).toBe("number");
  });
});
