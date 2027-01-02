import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/authz';
import { getBillingStatus } from '@/services/payment.service';
import { AccountGoneError } from '@/services/transaction.service';
import { CHAT_LIMITS, PRO_DURATION_DAYS } from '@/lib/plans';

// Plan state changes out of band — a webhook flips a row while the tab sits
// open — so this response must never be reused. Without an explicit directive
// a 200 carries no freshness info and the browser may heuristically cache it,
// which shows a stale plan to someone who has already paid.
export const dynamic = 'force-dynamic';

/** Applied to every response so no layer between here and the tab holds on to it. */
const NO_STORE = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
} as const;

export async function GET() {
  try {
    const authz = await requireSession();
    if (!authz.ok) {
      return NextResponse.json({ error: authz.message }, { status: authz.status, headers: NO_STORE });
    }

    const status = await getBillingStatus(authz.session.user.id);

    return NextResponse.json(
      {
        ...status,
        limits: CHAT_LIMITS[status.plan],
        proLimits: CHAT_LIMITS.pro,
        freeLimits: CHAT_LIMITS.free,
        // Served rather than hardcoded in the UI so the pass length has one
        // source of truth — the page quotes it and the extend dialog does the
        // arithmetic with it.
        durationDays: PRO_DURATION_DAYS,
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    if (error instanceof AccountGoneError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: NO_STORE });
    }
    console.error('Billing status error:', error);
    return NextResponse.json(
      { error: 'Could not load billing status.' },
      { status: 500, headers: NO_STORE }
    );
  }
}
