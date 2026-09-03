import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

import { GET as pollExtensionAuth } from "../extension-auth/route";
import { GET as extensionCallback } from "../../auth/extension-callback/route";

describe("retired extension OAuth credential bridge", () => {
  it("never exchanges a public bearer UUID for session credentials", async () => {
    const response = await pollExtensionAuth();

    expect(response.status).toBe(410);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await response.json()).toEqual({ error: "secure_pairing_required" });
  });

  it("rejects legacy OAuth callbacks without reflecting credentials", async () => {
    const request = new NextRequest(
      "https://measurably.dev/auth/extension-callback?code=SECRET&token=00000000-0000-4000-8000-000000000001"
    );
    const response = await extensionCallback(request);

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://measurably.dev/auth/extension"
    );
    expect(response.headers.get("location")).not.toContain("SECRET");
    expect(response.headers.get("location")).not.toContain("00000000");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("contains no credential exchange or token persistence path", () => {
    const routeSources = [
      "src/app/api/extension-auth/route.ts",
      "src/app/auth/extension-callback/route.ts",
    ].map((path) => readFileSync(join(process.cwd(), path), "utf8"));

    for (const source of routeSources) {
      expect(source).not.toMatch(
        /extension_auth_tokens|access_token|refresh_token|createClient|exchangeCodeForSession/
      );
    }

    const middlewareSource = readFileSync(
      join(process.cwd(), "src/middleware.ts"),
      "utf8"
    );
    expect(middlewareSource).toContain("'/auth/extension-callback'");
    expect(middlewareSource).toContain("? 'no-referrer'");
  });
});
