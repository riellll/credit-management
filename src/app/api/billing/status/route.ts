import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/authz';
import { getBillingStatus } from '@/services/payment.service';
import { CHAT_LIMITS } from '@/lib/plans';

export async function GET() {
  try {
    const authz = await requireSession();
    if (!authz.ok) {
      return NextResponse.json({ error: authz.message }, { status: authz.status });
    }

    const status = await getBillingStatus(authz.session.user.id);

    return NextResponse.json({
      ...status,
      limits: CHAT_LIMITS[status.plan],
      proLimits: CHAT_LIMITS.pro,
      freeLimits: CHAT_LIMITS.free,
    });
  } catch (error) {
    console.error('Billing status error:', error);
    return NextResponse.json({ error: 'Could not load billing status.' }, { status: 500 });
  }
}
