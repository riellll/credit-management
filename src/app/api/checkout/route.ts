import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/authz';
import { startProCheckout } from '@/services/payment.service';
import { getUserPlan } from '@/services/payment.service';

export async function POST() {
  try {
    const authz = await requireSession();
    if (!authz.ok) {
      return NextResponse.json({ error: authz.message }, { status: authz.status });
    }

    const userId = authz.session.user.id;

    // Pro is a one-time purchase — don't let an already-paid user buy it twice.
    const plan = await getUserPlan(userId);
    if (plan === 'pro') {
      return NextResponse.json({ error: 'You are already on Pro.' }, { status: 409 });
    }

    const { checkoutUrl, checkoutSessionId } = await startProCheckout(
      userId,
      authz.session.user.email ?? undefined
    );

    return NextResponse.json({ checkoutUrl, checkoutSessionId });
  } catch (error) {
    console.error('Checkout error:', error);
    return NextResponse.json(
      { error: 'Could not start checkout. Please try again.' },
      { status: 500 }
    );
  }
}
