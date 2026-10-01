import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getSessionCookie } from 'better-auth/cookies';

/**
 * Optimistic redirect only — this checks that a session cookie is *present*,
 * not that it is valid, and never touches the database.
 *
 * It used to validate the session and look up `isOnboarded` in MongoDB on the
 * Node runtime for nearly every request, which turned each page view and API
 * call into a billed function invocation waiting on two database round-trips.
 * The real checks live where the data is used:
 *   - API routes call `requireSession()` / `requireAdmin()` (see authz.ts),
 *     which is why `/api` is excluded from the matcher below.
 *   - The dashboard layout and onboarding page read the validated session and
 *     handle the `isOnboarded` redirects themselves.
 */
export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const hasSession = getSessionCookie(request) !== null;

  // Public routes that don't require authentication.
  const isPublicRoute = pathname.startsWith('/login') ||
                        // Entry point for demo sandboxes. It has to be reachable
                        // without a session — creating one is the whole point —
                        // and it does its own session and kill-switch checks
                        // before anything is created.
                        pathname === '/demo' ||
                        pathname.startsWith('/privacy') ||
                        pathname.startsWith('/terms');

  // Signed-in users visiting /login are sent home by the login page itself,
  // not here. A cookie that is present but invalid (e.g. signed with a rotated
  // BETTER_AUTH_SECRET) is not cleared by Better Auth, so redirecting on mere
  // presence would loop /login -> / -> /login forever.
  if (isPublicRoute) {
    return NextResponse.next();
  }

  if (!hasSession) {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Pages only. Skipped:
     *   - api: every route authenticates itself (webhooks by signature, cron
     *     by CRON_SECRET, the rest via authz.ts) and must not get an HTML
     *     redirect in place of a 401
     *   - Next.js assets and any file with an extension (public/ images etc.)
     */
    '/((?!api|_next/static|_next/image|favicon.ico|.*\\.[\\w]+$).*)',
  ],
};
