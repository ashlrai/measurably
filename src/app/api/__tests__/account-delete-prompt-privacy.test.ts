import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  deleteUser: vi.fn(),
  deleteCalls: [] as Array<{ table: string; column: string; value: string }>,
  failPromptVersions: false,
}));

vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/rate-limit", () => ({
  rateLimit: vi.fn().mockReturnValue({ success: true }),
}));
vi.mock("@/lib/stripe/client", () => ({
  getStripe: vi.fn(() => ({ subscriptions: { cancel: vi.fn() } })),
}));

import { POST } from "../account/delete/route";

function request() {
  return new NextRequest("http://localhost/api/account/delete", {
    method: "POST",
    headers: { authorization: "Bearer verified-token" },
  });
}

describe("account deletion removes hosted prompt content", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.deleteCalls.length = 0;
    mocks.failPromptVersions = false;

    const authClient = {
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: "11111111-1111-1111-1111-111111111111" } },
          error: null,
        }),
      },
    };
    const adminClient = {
      auth: { admin: { deleteUser: mocks.deleteUser.mockResolvedValue({ error: null }) } },
      from: vi.fn((table: string) => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          })),
        })),
        delete: vi.fn(() => ({
          eq: vi.fn(async (column: string, value: string) => {
            mocks.deleteCalls.push({ table, column, value });
            return {
              error: table === "prompt_versions" && mocks.failPromptVersions
                ? { code: "delete_failed" }
                : null,
            };
          }),
        })),
      })),
    };
    mocks.createClient
      .mockReturnValueOnce(authClient)
      .mockReturnValueOnce(adminClient);
  });

  it("deletes prompt versions before identity records and the auth user", async () => {
    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(mocks.deleteCalls[0]).toEqual({
      table: "prompt_versions",
      column: "user_id",
      value: "11111111-1111-1111-1111-111111111111",
    });
    expect(mocks.deleteCalls.findIndex(({ table }) => table === "prompt_versions"))
      .toBeLessThan(mocks.deleteCalls.findIndex(({ table }) => table === "users"));
    expect(mocks.deleteUser).toHaveBeenCalledWith("11111111-1111-1111-1111-111111111111");
  });

  it("keeps the auth identity when private prompt deletion fails", async () => {
    mocks.failPromptVersions = true;

    const response = await POST(request());

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "account_deletion_failed" });
    expect(mocks.deleteCalls).toHaveLength(1);
    expect(mocks.deleteCalls[0].table).toBe("prompt_versions");
    expect(mocks.deleteUser).not.toHaveBeenCalled();
  });
});
