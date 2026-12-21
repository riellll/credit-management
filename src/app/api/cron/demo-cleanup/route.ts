import { NextRequest, NextResponse } from 'next/server';
import { countActiveDemoUsers, sweepExpiredDemoSandboxes } from '@/services/demo.service';
import { verifyCronSecret } from '@/lib/authz';

/**
 * Deletes demo sandboxes whose lifetime has run out, along with everything
 * seeded or created inside them (see vercel.json for the schedule).
 *
 * A sandbox stops working the moment `demoExpiresAt` passes, but its rows sit
 * in the database until this sweep runs — so the schedule, not the TTL, sets
 * how long anything a visitor uploaded actually persists. With a daily cron the
 * worst case is roughly TTL + 24h; shorten the schedule to tighten that.
 *
 * Unauthenticated by design — cron platforms can't hold a user session — so a
 * shared secret is the only gate. Without CRON_SECRET set, the route refuses
 * to run rather than silently allowing anyone who finds the URL to trigger it.
 */
export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error('demo-cleanup: CRON_SECRET is not set');
    return NextResponse.json({ error: 'Cron not configured' }, { status: 500 });
  }

  const authHeader = request.headers.get('authorization');
  if (!verifyCronSecret(authHeader, cronSecret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { swept, failures, more } = await sweepExpiredDemoSandboxes();
    const remaining = await countActiveDemoUsers();

    // `more` means the batch cap was hit and expired sandboxes are still
    // waiting — worth noticing, because it means deletions are falling behind
    // the rate sandboxes are being created.
    return NextResponse.json({ swept, remaining, more, failures });
  } catch (error) {
    console.error('demo-cleanup: sweep failed', error);
    return NextResponse.json({ error: 'Sweep failed' }, { status: 500 });
  }
}
