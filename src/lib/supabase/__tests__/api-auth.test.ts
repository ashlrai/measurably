import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerClient: vi.fn(),
  getUser: vi.fn(),
}));

vi.mock("../server", () => ({ createServerClient: mocks.createServerClient }));

import { verifyApiUser } from "../api-auth";

describe("verifyApiUser", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createServerClient.mockReturnValue({ auth: { getUser: mocks.getUser } });
    mocks.getUser.mockResolvedValue({
      data: { user: { id: "verified-user" } },
      error: null,
    });
  });

  it.each([null, "", "Basic token", "Bearer   "])(
    "rejects missing or empty bearer credentials: %s",
    async (authorization) => {
      expect(await verifyApiUser(authorization)).toEqual({
        ok: false,
        error: "unauthorized",
      });
      expect(mocks.createServerClient).not.toHaveBeenCalled();
    }
  );

  it("returns the verified user and server client", async () => {
    const result = await verifyApiUser("Bearer verified-token");

    expect(mocks.getUser).toHaveBeenCalledWith("verified-token");
    expect(result).toMatchObject({
      ok: true,
      value: { user: { id: "verified-user" } },
    });
  });

  it("fails closed when Supabase rejects or cannot verify the token", async () => {
    mocks.getUser.mockResolvedValueOnce({ data: { user: null }, error: { message: "expired" } });
    expect(await verifyApiUser("Bearer expired")).toEqual({
      ok: false,
      error: "unauthorized",
    });

    mocks.createServerClient.mockImplementationOnce(() => {
      throw new Error("provider unavailable");
    });
    expect(await verifyApiUser("Bearer uncertain")).toEqual({
      ok: false,
      error: "service_unavailable",
    });
  });
});
