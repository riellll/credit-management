import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/authz';
import { startProCheckout } from '@/services/payment.service';
import { isDemoUser } from '@/services/demo.service';
import { AccountGoneError } from '@/services/transaction.service';

export async function POST() {
  try {
    const authz = await requireSession();
    if (!authz.ok) {
      return NextResponse.json({ error: authz.message }, { status: authz.status });
    }

    const userId = authz.session.user.id;

    // Demo sandboxes already have Pro features and no way to own a payment —
    // they are deleted within hours. Blocked here rather than only hidden in
    // the UI so a demo visitor can never reach live PayMongo and be charged.
    if (await isDemoUser(userId)) {
      return NextResponse.json(
        { error: 'Checkout is disabled in the demo. Sign in with Google to upgrade a real account.' },
        { status: 403 }
      );
    }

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
    if (error instanceof AccountGoneError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Checkout error:', error);
    return NextResponse.json(
      { error: 'Could not start checkout. Please try again.' },
      { status: 500 }
    );
  }
}
