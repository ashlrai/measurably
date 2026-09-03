import { updateSession } from '@/lib/supabase/middleware';
import { type NextRequest, NextResponse } from 'next/server';
import { permissionsPolicyForPath } from '@/lib/security/permissions-policy';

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

export async function middleware(request: NextRequest) {
  // Handle CORS preflight for all API routes
  if (request.method === 'OPTIONS' && request.nextUrl.pathname.startsWith('/api/')) {
    return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
  }

  const response = await updateSession(request);

  // Security headers for all responses
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set(
    'Referrer-Policy',
    requiresNoReferrer(request.nextUrl.pathname)
      ? 'no-referrer'
      : 'strict-origin-when-cross-origin'
  );
  response.headers.set('Permissions-Policy', permissionsPolicyForPath(request.nextUrl.pathname));

  // Attach CORS headers to all API responses
  if (request.nextUrl.pathname.startsWith('/api/')) {
    Object.entries(CORS_HEADERS).forEach(([k, v]) => response.headers.set(k, v));
  }

  return response;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
