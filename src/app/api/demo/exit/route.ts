import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/authz';
import { isDemoUser, purgeDemoUser } from '@/services/demo.service';
import { AccountGoneError } from '@/services/transaction.service';

/**
 * Ends a demo sandbox and deletes it immediately.
 *
 * Plain sign-out is wrong for a sandbox: it drops the session but leaves the
 * user row and its seeded transactions behind until the nightly sweep, holding
 * a slot against DEMO_MAX_ACTIVE_USERS for a sandbox nobody can ever reach
 * again — a demo visitor has no credentials to sign back in with.
 *
 * Purging also removes the session rows, so the caller's cookie is dead when
 * this returns and the client can simply navigate to /login.
 */
export async function POST() {
  try {
    const authz = await requireSession();
    if (!authz.ok) {
      return NextResponse.json({ error: authz.message }, { status: authz.status });
    }

    const userId = authz.session.user.id;

    // Scoped to the caller's own sandbox, and only if it is one. Without this
    // check the route would delete whatever account happened to be signed in.
    if (!(await isDemoUser(userId))) {
      return NextResponse.json(
        { error: 'Not a demo sandbox.' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    await purgeDemoUser(userId);

    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof AccountGoneError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: { 'Cache-Control': 'no-store' } });
    }
    console.error('Demo exit error:', error);
    return NextResponse.json({ error: 'Could not end the demo.' }, { status: 500 });
  }
}
