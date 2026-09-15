import { NextRequest, NextResponse } from 'next/server';
import { verifyWebhookSignature } from '@/lib/paymongo';
import { markCheckoutPaid, markPaymentRefunded } from '@/services/payment.service';

/**
 * PayMongo webhook receiver.
 *
 * This route is deliberately unauthenticated — PayMongo has no session — so the
 * signature check IS the authentication. It is also allowlisted in
 * `src/middleware.ts`; without that, the middleware would redirect PayMongo's
 * POST to /login and every delivery would fail.
 */

// The signature is computed over the exact bytes PayMongo sent, so the body must
// never be cached or transformed before it reaches verifyWebhookSignature().
export const dynamic = 'force-dynamic';

/**
 * Event envelope. PayMongo nests the resource under the event:
 *   { data: { id: "evt_…", attributes: { type, livemode, data: { id: "cs_…", attributes } } } }
 * Every field is optional here so a shape change degrades into a 400 rather than
 * a thrown exception that PayMongo would retry forever.
 */
type PayMongoEvent = {
  data?: {
    id?: string;
    attributes?: {
      type?: string;
      livemode?: boolean;
      data?: {
        id?: string;
        attributes?: {
          payments?: { id?: string }[];
          payment_intent?: { id?: string };
        };
      };
    };
  };
};

export async function POST(request: NextRequest) {
  // Both are required: the webhook secret verifies the signature, and the API
  // key's prefix decides whether we check the test (`te`) or live (`li`) field.
  const webhookSecret = process.env.PAYMONGO_WEBHOOK_SECRET;
  if (!webhookSecret || !process.env.PAYMONGO_SECRET_KEY) {
    console.error('PayMongo webhook: PAYMONGO_WEBHOOK_SECRET / PAYMONGO_SECRET_KEY not set');
    return NextResponse.json({ error: 'Webhook not configured' }, { status: 500 });
  }

  // Read as text, not json() — re-serializing would change the bytes and break
  // the signature for legitimate requests.
  const rawBody = await request.text();
  const signature = request.headers.get('paymongo-signature');

  if (!verifyWebhookSignature(rawBody, signature, webhookSecret)) {
    console.warn('PayMongo webhook: signature verification failed');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let event: PayMongoEvent;
  try {
    event = JSON.parse(rawBody) as PayMongoEvent;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const eventId = event.data?.id;
  const eventType = event.data?.attributes?.type;
  const resource = event.data?.attributes?.data;

  try {
    switch (eventType) {
      case 'checkout_session.payment.paid': {
        const checkoutSessionId = resource?.id;
        if (!checkoutSessionId) {
          console.error('PayMongo webhook: paid event missing checkout session id', eventId);
          return NextResponse.json({ error: 'Missing resource id' }, { status: 400 });
        }

        // The user is resolved from our own pending row keyed by this session id —
        // never from the payload — so a forged event cannot grant anyone Pro.
        const paymentId = resource?.attributes?.payments?.[0]?.id;
        const updated = await markCheckoutPaid(checkoutSessionId, paymentId);

        console.log(
          updated
            ? `PayMongo webhook: marked ${checkoutSessionId} paid`
            : `PayMongo webhook: ${checkoutSessionId} already settled, ignoring redelivery`
        );
        break;
      }

      case 'payment.refunded': {
        // The resource here is the Payment itself, not a checkout session —
        // its id is what markCheckoutPaid stored as payment_id earlier.
        const refundedPaymentId = resource?.id;
        if (!refundedPaymentId) {
          console.error('PayMongo webhook: refunded event missing payment id', eventId);
          return NextResponse.json({ error: 'Missing resource id' }, { status: 400 });
        }

        const revoked = await markPaymentRefunded(refundedPaymentId);
        console.log(
          revoked
            ? `PayMongo webhook: revoked Pro for refunded payment ${refundedPaymentId}`
            : `PayMongo webhook: ${refundedPaymentId} not found or already settled, ignoring`
        );
        break;
      }

      default:
        // Unhandled types are acknowledged so PayMongo stops retrying them.
        // Note: a failed attempt leaves our row `pending`, which is harmless —
        // the user simply retries and gets a fresh session.
        console.log(`PayMongo webhook: ignoring event type ${eventType ?? 'unknown'}`);
    }
  } catch (error) {
    // Return 500 so PayMongo retries — the handler is idempotent, so a retry is safe.
    console.error('PayMongo webhook: handler failed', error);
    return NextResponse.json({ error: 'Handler failed' }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
