import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildContentSecurityPolicy,
  createCspNonce,
} from "../content-security-policy";

function source(relativePath: string): string {
  return readFileSync(join(process.cwd(), relativePath), "utf8");
}

function directive(policy: string, name: string): string {
  return (
    policy
      .split(";")
      .map((value) => value.trim())
      .find((value) => value.startsWith(`${name} `)) ?? ""
  );
}

describe("content security policy", () => {
  it("uses a nonce-based production script policy and narrowly scopes client connections", () => {
    const policy = buildContentSecurityPolicy({
      nonce: "0123456789abcdef0123456789abcdef",
      supabaseUrl: "https://project.supabase.co/rest/v1",
      isDevelopment: false,
    });

    expect(directive(policy, "script-src")).toBe(
      "script-src 'self' 'nonce-0123456789abcdef0123456789abcdef' 'strict-dynamic'"
    );
    expect(directive(policy, "script-src")).not.toContain("'unsafe-inline'");
    expect(directive(policy, "script-src")).not.toContain("'unsafe-eval'");
    expect(directive(policy, "script-src-attr")).toBe("script-src-attr 'none'");
    expect(directive(policy, "connect-src")).toBe(
      "connect-src 'self' https://project.supabase.co wss://project.supabase.co"
    );
    expect(policy).not.toContain("*.supabase.co");
    expect(policy).not.toContain("api.x.ai");
    expect(policy).not.toContain("stripe.com");
    expect(policy).toContain("object-src 'none';");
    expect(policy).toContain("frame-src 'none';");
    expect(policy).toContain("frame-ancestors 'none';");
    expect(policy).toContain("base-uri 'self';");
    expect(policy).toContain("form-action 'self';");
    expect(policy).toContain("upgrade-insecure-requests;");
  });

  it("limits the inline-style compatibility exception to style attributes", () => {
    const policy = buildContentSecurityPolicy({
      nonce: "safeNonce",
      isDevelopment: false,
    });

    expect(directive(policy, "style-src")).toBe("style-src 'self'");
    expect(directive(policy, "style-src-elem")).toBe(
      "style-src-elem 'self' 'nonce-safeNonce'"
    );
    expect(directive(policy, "style-src-attr")).toBe(
      "style-src-attr 'unsafe-inline'"
    );
  });

  it("supports local development without weakening production", () => {
    const policy = buildContentSecurityPolicy({
      nonce: "safeNonce",
      supabaseUrl: "http://127.0.0.1:54321",
      isDevelopment: true,
    });

    expect(directive(policy, "script-src")).toContain("'unsafe-eval'");
    expect(directive(policy, "style-src-elem")).toBe(
      "style-src-elem 'self' 'unsafe-inline'"
    );
    expect(directive(policy, "connect-src")).toContain("http://127.0.0.1:54321");
    expect(directive(policy, "connect-src")).toContain("ws://127.0.0.1:54321");
    expect(policy).not.toContain("upgrade-insecure-requests");
  });

  it("fails closed for unusable external origins and rejects unsafe nonces", () => {
    const invalidOriginPolicy = buildContentSecurityPolicy({
      nonce: "safeNonce",
      supabaseUrl: "javascript:alert(1)",
      isDevelopment: false,
    });

    expect(directive(invalidOriginPolicy, "connect-src")).toBe("connect-src 'self'");
    expect(
      directive(
        buildContentSecurityPolicy({
          nonce: "safeNonce",
          supabaseUrl: "http://project.supabase.co",
          isDevelopment: false,
        }),
        "connect-src"
      )
    ).toBe("connect-src 'self'");
    expect(() =>
      buildContentSecurityPolicy({
        nonce: "bad' nonce",
        isDevelopment: false,
      })
    ).toThrow("CSP nonce contains invalid characters");
  });

  it("generates unique CSP-safe nonces", () => {
    const first = createCspNonce();
    const second = createCspNonce();

    expect(first).toMatch(/^[a-f0-9]{32}$/);
    expect(second).toMatch(/^[a-f0-9]{32}$/);
    expect(second).not.toBe(first);
  });
});

describe("CSP and landmark integration contracts", () => {
  it("forwards the nonce through middleware and applies it to every inline script", () => {
    const middleware = source("src/middleware.ts");
    const layout = source("src/app/layout.tsx");
    const landing = source("src/app/page.tsx");
    const methodology = source("src/app/methodology/page.tsx");

    expect(middleware).toContain("requestHeaderOverrides.set('x-nonce', nonce)");
    expect(middleware).toContain(
      "requestHeaderOverrides.set('Content-Security-Policy', contentSecurityPolicy)"
    );
    expect(middleware).toContain(
      "response.headers.set('Content-Security-Policy', contentSecurityPolicy)"
    );
    for (const inlineScriptSource of [layout, landing, methodology]) {
      expect(inlineScriptSource).toContain('get("x-nonce")');
      expect(inlineScriptSource).toContain("nonce={nonce}");
    }
  });

  it("gives the privacy page a semantic main landmark", () => {
    const privacy = source("src/app/privacy/page.tsx");

    expect(privacy).toContain('<main className="min-h-screen');
    expect(privacy).toContain("</main>");
  });
});
