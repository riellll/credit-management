import crypto from 'crypto';
import connectDB from '@/lib/mongodb';
import Payment from '@/models/Payment';
import { createCheckoutSession as createPayMongoSession, isLiveMode } from '@/lib/paymongo';
import { PRO_PLAN, type PlanId } from '@/lib/plans';

/** Methods offered on the hosted checkout page. */
const PAYMENT_METHOD_TYPES = ['card', 'gcash', 'grab_pay', 'paymaya'];

function baseUrl(): string {
  const url = process.env.NEXT_PUBLIC_BASE_URL;
  if (!url) {
    throw new Error('NEXT_PUBLIC_BASE_URL is not set');
  }
  return url.replace(/\/$/, '');
}

/**
 * Creates a PayMongo Checkout Session for the Pro upgrade and records it as
 * `pending`.
 *
 * The row is written *before* the user is redirected, keyed by the session id
 * PayMongo returns. That row is the only link between a session and a user —
 * the webhook never reads identity out of the payload it receives.
 */
export async function startProCheckout(
  userId: string,
  customerEmail?: string
): Promise<{ checkoutUrl: string; checkoutSessionId: string }> {
  await connectDB();

  // Doubles as PayMongo's Idempotency-Key, so a retried request after a network
  // timeout returns the original session instead of creating a second one.
  const referenceNumber = `pro-${userId}-${crypto.randomUUID()}`;

  const session = await createPayMongoSession({
    lineItems: [
      {
        name: PRO_PLAN.name,
        amount: PRO_PLAN.amount,
        currency: PRO_PLAN.currency,
        quantity: 1,
        description: PRO_PLAN.description,
      },
    ],
    paymentMethodTypes: PAYMENT_METHOD_TYPES,
    successUrl: `${baseUrl()}/billing?status=success`,
    cancelUrl: `${baseUrl()}/billing?status=cancelled`,
    description: PRO_PLAN.description,
    referenceNumber,
    customerEmail,
    // Convenience for reading the PayMongo dashboard only. Never trusted on the
    // way back in — see the webhook handler.
    metadata: { user_id: userId, plan: PRO_PLAN.id },
    idempotencyKey: referenceNumber,
  });

  await Payment.create({
    user_id: userId,
    plan: PRO_PLAN.id,
    checkout_session_id: session.id,
    checkout_url: session.checkoutUrl,
    amount: PRO_PLAN.amount,
    currency: PRO_PLAN.currency,
    status: 'pending',
    livemode: session.livemode,
  });

  return { checkoutUrl: session.checkoutUrl, checkoutSessionId: session.id };
}

/**
 * Marks a checkout session paid.
 *
 * Idempotent by construction: the filter requires `status: 'pending'`, so a
 * redelivered webhook matches nothing and is a no-op. Returns whether this call
 * was the one that flipped the row, which is what the caller logs.
 */
export async function markCheckoutPaid(
  checkoutSessionId: string,
  paymentId?: string
): Promise<boolean> {
  await connectDB();

  const result = await Payment.updateOne(
    { checkout_session_id: checkoutSessionId, status: 'pending' },
    {
      $set: {
        status: 'paid',
        paid_at: new Date(),
        ...(paymentId ? { payment_id: paymentId } : {}),
      },
    }
  );

  return result.modifiedCount > 0;
}

/** Records a failed attempt. The user keeps their existing plan and can retry. */
export async function markCheckoutFailed(checkoutSessionId: string): Promise<boolean> {
  await connectDB();

  const result = await Payment.updateOne(
    { checkout_session_id: checkoutSessionId, status: 'pending' },
    { $set: { status: 'failed' } }
  );

  return result.modifiedCount > 0;
}

/**
 * Resolves a user's plan from their payment history — the Payment collection is
 * the single source of truth, so there is no flag on the user record that could
 * drift out of sync with what was actually paid.
 */
export async function getUserPlan(userId: string): Promise<PlanId> {
  await connectDB();

  const paid = await Payment.exists({
    user_id: userId,
    plan: PRO_PLAN.id,
    status: 'paid',
    // Test-mode payments must not unlock Pro in production, and vice versa.
    livemode: isLiveMode(),
  });

  return paid ? 'pro' : 'free';
}

export type BillingStatus = {
  plan: PlanId;
  planName: string;
  amount: number;
  currency: string;
  paidAt: string | null;
};

/** Powers the billing page. */
export async function getBillingStatus(userId: string): Promise<BillingStatus> {
  await connectDB();

  const paid = await Payment.findOne({
    user_id: userId,
    plan: PRO_PLAN.id,
    status: 'paid',
    livemode: isLiveMode(),
  })
    .sort({ paid_at: -1 })
    .lean();

  return {
    plan: paid ? 'pro' : 'free',
    planName: PRO_PLAN.name,
    amount: PRO_PLAN.amount,
    currency: PRO_PLAN.currency,
    paidAt: paid?.paid_at ? paid.paid_at.toISOString() : null,
  };
}
