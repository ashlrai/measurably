import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  updateSession: vi.fn(),
}));

vi.mock("@/lib/supabase/middleware", () => ({
  updateSession: mocks.updateSession,
}));

import { middleware } from "@/middleware";

const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

describe("middleware security headers", () => {
  beforeEach(() => {
    mocks.updateSession.mockReset();
    mocks.updateSession.mockResolvedValue(NextResponse.next());
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://project.supabase.co";
  });

  afterEach(() => {
    if (originalSupabaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_URL = originalSupabaseUrl;
    }
  });

  it("forwards one nonce to rendering and returns the matching enforced policy", async () => {
    const response = await middleware(
      new NextRequest("https://measurably.dev/privacy")
    );

    expect(mocks.updateSession).toHaveBeenCalledOnce();
    const requestHeaderOverrides = mocks.updateSession.mock.calls[0]?.[1] as Headers;
    const nonce = requestHeaderOverrides.get("x-nonce");
    const requestPolicy = requestHeaderOverrides.get("Content-Security-Policy");
    const responsePolicy = response.headers.get("Content-Security-Policy");

    expect(nonce).toMatch(/^[a-f0-9]{32}$/);
    expect(requestPolicy).toBe(responsePolicy);
    expect(responsePolicy).toContain(`'nonce-${nonce}'`);
    expect(responsePolicy).toContain(
      "connect-src 'self' https://project.supabase.co wss://project.supabase.co"
    );
    expect(response.headers.get("x-nonce")).toBeNull();
    expect(response.headers.get("X-Frame-Options")).toBe("DENY");
    expect(response.headers.get("Permissions-Policy")).toContain("microphone=()");
  });

  it("applies the same security floor to API preflight responses", async () => {
    const response = await middleware(
      new NextRequest("https://measurably.dev/api/sync", { method: "OPTIONS" })
    );

    expect(response.status).toBe(204);
    expect(mocks.updateSession).not.toHaveBeenCalled();
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "frame-ancestors 'none'"
    );
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
      "http://localhost:3000"
    );
  });
});
