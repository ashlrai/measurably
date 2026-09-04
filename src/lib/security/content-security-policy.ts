export interface ContentSecurityPolicyOptions {
  nonce: string;
  supabaseUrl?: string;
  isDevelopment?: boolean;
}

const CSP_NONCE_PATTERN = /^[A-Za-z0-9+/_-]+={0,2}$/;

function supabaseConnectSources(
  supabaseUrl: string | undefined,
  isDevelopment: boolean
): string[] {
  if (!supabaseUrl) return [];

  try {
    const httpOrigin = new URL(supabaseUrl);
    const isLoopback =
      httpOrigin.hostname === "localhost" ||
      httpOrigin.hostname === "127.0.0.1" ||
      httpOrigin.hostname === "[::1]";
    const isAllowedHttpDevelopmentOrigin =
      isDevelopment && httpOrigin.protocol === "http:" && isLoopback;
    if (
      httpOrigin.protocol !== "https:" &&
      !isAllowedHttpDevelopmentOrigin
    ) {
      return [];
    }

    const websocketOrigin = new URL(httpOrigin.origin);
    websocketOrigin.protocol = httpOrigin.protocol === "https:" ? "wss:" : "ws:";

    return [httpOrigin.origin, websocketOrigin.origin];
  } catch {
    return [];
  }
}

/**
 * Create an unpredictable, CSP-safe per-request nonce without relying on a
 * Node-only encoding API. A UUID v4 retains 122 bits of entropy after its
 * separators are removed.
 */
export function createCspNonce(): string {
  return crypto.randomUUID().replaceAll("-", "");
}

/**
 * Build the browser policy from the only external origin used directly by
 * client code: the configured Supabase project. Stripe, SendGrid, GitHub, and
 * xAI calls happen server-side or through top-level navigation and therefore
 * do not belong in the page's source allowlist.
 */
export function buildContentSecurityPolicy({
  nonce,
  supabaseUrl,
  isDevelopment = process.env.NODE_ENV === "development",
}: ContentSecurityPolicyOptions): string {
  if (!CSP_NONCE_PATTERN.test(nonce)) {
    throw new Error("CSP nonce contains invalid characters");
  }

  const scriptSources = [
    "'self'",
    `'nonce-${nonce}'`,
    "'strict-dynamic'",
    ...(isDevelopment ? ["'unsafe-eval'"] : []),
  ];
  const connectSources = [
    "'self'",
    ...supabaseConnectSources(supabaseUrl, isDevelopment),
    ...(isDevelopment
      ? [
          "http://localhost:*",
          "http://127.0.0.1:*",
          "ws://localhost:*",
          "ws://127.0.0.1:*",
        ]
      : []),
  ];
  const styleElementSources = isDevelopment
    ? ["'self'", "'unsafe-inline'"]
    : ["'self'", `'nonce-${nonce}'`];

  const directives = [
    ["default-src", "'self'"],
    ["script-src", ...scriptSources],
    ["script-src-attr", "'none'"],
    ["style-src", "'self'"],
    ["style-src-elem", ...styleElementSources],
    // React style props are used throughout the current UI. Keep the exception
    // scoped to attributes; executable scripts and untrusted style elements
    // still require a nonce.
    ["style-src-attr", "'unsafe-inline'"],
    ["img-src", "'self'", "data:", "blob:"],
    ["font-src", "'self'"],
    ["connect-src", ...connectSources],
    ["media-src", "'self'", "blob:"],
    ["worker-src", "'self'", "blob:"],
    ["manifest-src", "'self'"],
    ["object-src", "'none'"],
    ["frame-src", "'none'"],
    ["frame-ancestors", "'none'"],
    ["base-uri", "'self'"],
    ["form-action", "'self'"],
    ...(isDevelopment ? [] : [["upgrade-insecure-requests"]]),
  ];

  return directives.map((directive) => `${directive.join(" ")};`).join(" ");
}
