import { updateSession } from '@/lib/supabase/middleware';
import { type NextRequest, NextResponse } from 'next/server';
import { permissionsPolicyForPath } from '@/lib/security/permissions-policy';
import {
  buildContentSecurityPolicy,
  createCspNonce,
} from '@/lib/security/content-security-policy';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': process.env.NODE_ENV === 'production'
    ? 'https://measurably.dev'
    : 'http://localhost:3000',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

const NO_REFERRER_PATH_PREFIXES = [
  '/api/extension-auth',
  '/auth/extension',
  '/auth/extension-callback',
];

function requiresNoReferrer(pathname: string) {
  return NO_REFERRER_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

function applySecurityHeaders(
  response: NextResponse,
  pathname: string,
  contentSecurityPolicy: string
) {
  response.headers.set('Content-Security-Policy', contentSecurityPolicy);
  // Literal DENY is intentionally not request-derived. Keep this precise
  // suppression beside the invariant instead of disabling the rule globally.
  response.headers.set('X-Frame-Options', 'DENY'); // nosemgrep: javascript.express.security.x-frame-options-misconfiguration.x-frame-options-misconfiguration
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set(
    'Referrer-Policy',
    requiresNoReferrer(pathname)
      ? 'no-referrer'
      : 'strict-origin-when-cross-origin'
  );
  response.headers.set('Permissions-Policy', permissionsPolicyForPath(pathname));
  return response;
}

export async function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const nonce = createCspNonce();
  const contentSecurityPolicy = buildContentSecurityPolicy({
    nonce,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
  });

  // Handle CORS preflight for all API routes
  if (request.method === 'OPTIONS' && pathname.startsWith('/api/')) {
    return applySecurityHeaders(
      new NextResponse(null, { status: 204, headers: CORS_HEADERS }),
      pathname,
      contentSecurityPolicy
    );
  }

  // Next.js extracts this request-scoped nonce and applies it to framework
  // scripts and styles during dynamic rendering.
  const requestHeaderOverrides = new Headers();
  requestHeaderOverrides.set('x-nonce', nonce);
  requestHeaderOverrides.set('Content-Security-Policy', contentSecurityPolicy);
  const response = await updateSession(request, requestHeaderOverrides);

  // Attach CORS headers to all API responses
  if (pathname.startsWith('/api/')) {
    Object.entries(CORS_HEADERS).forEach(([k, v]) => response.headers.set(k, v));
  }

  return applySecurityHeaders(response, pathname, contentSecurityPolicy);
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
