import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/authz';
import { startProCheckout } from '@/services/payment.service';

export async function POST() {
  try {
    const authz = await requireSession();
    if (!authz.ok) {
      return NextResponse.json({ error: authz.message }, { status: authz.status });
    }

    const userId = authz.session.user.id;

    // No "already Pro" guard here: Pro is a time-boxed pass, not a lifetime
    // purchase, so paying again — whether renewing early or after it lapsed —
    // is expected. markCheckoutPaid stacks the new expiry on top of any
    // remaining time, so a second payment always adds value.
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
