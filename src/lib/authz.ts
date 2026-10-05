import { timingSafeEqual } from 'crypto';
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

/** Requires a valid session. Returns the session or a 401 result. */
export async function requireSession(): Promise<AuthzResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { ok: false, status: 401, message: 'Unauthorized' };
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

/**
 * Compares a cron request's `Authorization` header against the expected
 * `Bearer <CRON_SECRET>` value in constant time, the same way paymongo.ts
 * verifies webhook signatures — a plain `!==` on a shared secret is a timing
 * side-channel otherwise.
 */
export function verifyCronSecret(authHeader: string | null, cronSecret: string): boolean {
  const expected = Buffer.from(`Bearer ${cronSecret}`, 'utf8');
  const provided = Buffer.from(authHeader ?? '', 'utf8');
  if (expected.length !== provided.length) return false;
  return timingSafeEqual(expected, provided);
}
