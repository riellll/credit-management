import { timingSafeEqual } from 'crypto';
import { isAPIError } from 'better-auth/api';
import { headers } from 'next/headers';
import { auth } from '@/lib/auth';

type Session = NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>;

/**
 * Result of an authorization check. When `ok` is false, `status` and `message`
 * describe the HTTP error the caller should return.
 */
export type AuthzResult =
  | { ok: true; session: Session }
  | { ok: false; status: 401 | 403; message: string };

/** Admin emails come from the ADMIN_EMAILS env var (comma-separated, case-insensitive). */
function adminEmails(): string[] {
  return (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Whether an Authorization header carries this secret, for routes called by a
 * scheduler instead of a user. Compared in constant time, so how long a refusal
 * takes says nothing about how much of a guess was right.
 */
export function hasBearerSecret(authorization: string | null, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`, 'utf8');
  const provided = Buffer.from(authorization ?? '', 'utf8');
  // timingSafeEqual throws on length mismatch, so screen for that first.
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

/**
 * Who is signed in, or null. Everything on the server asks here, never
 * `auth.api.getSession()` itself: when a session is deleted while the library is
 * renewing it (signed out in another tab), the library throws UNAUTHORIZED
 * instead of answering null. Any other error, such as a database failure, is
 * thrown, so that it never looks like being signed out.
 */
export async function getSession(): Promise<Session | null> {
  try {
    return await auth.api.getSession({ headers: await headers() });
  } catch (error) {
    if (isAPIError(error) && error.status === 'UNAUTHORIZED') return null;
    throw error;
  }
}

/** Requires a valid session. Returns the session or a 401 result. */
export async function requireSession(): Promise<AuthzResult> {
  const session = await getSession();
  if (!session) {
    return { ok: false, status: 401, message: 'Your session has ended. Please sign in again.' };
  }
  return { ok: true, session };
}

/** Requires a valid session whose email is in the ADMIN_EMAILS allowlist. */
export async function requireAdmin(): Promise<AuthzResult> {
  const result = await requireSession();
  if (!result.ok) return result;

  const email = result.session.user.email?.toLowerCase();
  if (!email || !adminEmails().includes(email)) {
    return { ok: false, status: 403, message: 'Forbidden' };
  }
  return result;
}
