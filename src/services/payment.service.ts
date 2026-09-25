import crypto from 'crypto';
import mongoose from 'mongoose';
import connectDB from '@/lib/mongodb';
import Payment from '@/models/Payment';
import { createCheckoutSession as createPayMongoSession, isLiveMode } from '@/lib/paymongo';
import { PRO_PLAN, PRO_DURATION_DAYS, type PlanId } from '@/lib/plans';
import { getDemoState } from '@/services/demo.service';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Methods offered on the hosted checkout page.
 *
 * PayMongo only renders the ones activated on the account and silently drops
 * the rest — request four inactive methods and the checkout page reads "No
 * payment methods are available" with no error anywhere, because the session
 * itself was created fine. Keep `qrph` in this list: it is active by default,
 * so it guarantees the page always has at least one way to pay while the
 * wallet-gated methods are still pending approval.
 */
const PAYMENT_METHOD_TYPES = ['qrph', 'card', 'gcash', 'grab_pay', 'paymaya'];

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
 * Marks a checkout session paid and grants PRO_DURATION_DAYS of access.
 *
 * Idempotent by construction: the filter requires `status: 'pending'`, so a
 * redelivered webhook matches nothing and is a no-op. Returns whether this call
 * was the one that flipped the row, which is what the caller logs.
 *
 * Renewal stacks: the new expiry is PRO_DURATION_DAYS after whichever is later,
 * "now" or the user's current furthest-out paid `expires_at`. Paying again
 * before the current pass runs out extends it instead of wasting the unused
 * time; paying after it lapsed just starts a fresh window from today.
 *
 * The read (current max expiry) and the write (this row -> paid) run inside one
 * transaction so two payments confirmed close together — an accidental
 * double-checkout, or a deliberate early renewal — can't both read the same
 * starting point and each add their own 365 days on top of it, silently
 * dropping one payment's extension. withTransaction retries automatically on
 * the write conflict that produces instead.
 */
export async function markCheckoutPaid(
  checkoutSessionId: string,
  paymentId?: string
): Promise<boolean> {
  await connectDB();

  const session = await mongoose.startSession();
  let didUpdate = false;

  try {
    await session.withTransaction(async () => {
      didUpdate = false;

      const pending = await Payment.findOne(
        { checkout_session_id: checkoutSessionId, status: 'pending' },
        null,
        { session }
      );
      if (!pending) return; // already settled, or an unknown session — redelivery, no-op

      const now = new Date();

      const [maxExpiry] = await Payment.aggregate([
        {
          $match: {
            user_id: pending.user_id,
            plan: pending.plan,
            status: 'paid',
            livemode: pending.livemode,
            expires_at: { $exists: true },
          },
        },
        { $group: { _id: null, value: { $max: '$expires_at' } } },
      ]).session(session);

      const currentExpiry: Date | null = maxExpiry?.value ?? null;
      const base = currentExpiry && currentExpiry > now ? currentExpiry : now;
      const expiresAt = new Date(base.getTime() + PRO_DURATION_DAYS * DAY_MS);

      const result = await Payment.updateOne(
        { _id: pending._id, status: 'pending' },
        {
          $set: {
            status: 'paid',
            paid_at: now,
            expires_at: expiresAt,
            ...(paymentId ? { payment_id: paymentId } : {}),
          },
        },
        { session }
      );

      didUpdate = result.modifiedCount > 0;
    });
  } finally {
    await session.endSession();
  }

  return didUpdate;
}

/**
 * Revokes Pro from a refunded payment by expiring it immediately.
 *
 * Matched on `payment_id`, not `checkout_session_id` — PayMongo's refund event
 * carries the payment id, not the original checkout session. Only a `paid` row
 * can be refunded, so a redelivered or unknown event is a no-op.
 */
export async function markPaymentRefunded(paymentId: string): Promise<boolean> {
  await connectDB();

  const result = await Payment.updateOne(
    { payment_id: paymentId, status: 'paid' },
    { $set: { status: 'refunded', expires_at: new Date() } }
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
 *
 * Checks for *any* paid row with a future expiry, rather than picking "the
 * latest paid row" and reading its expiry. With one Payment document per
 * checkout, a user who has renewed has several paid rows; which one was
 * written most recently doesn't necessarily match which one expires furthest
 * out (a delayed webhook for an older attempt could be mistaken for current).
 * "Does an unexpired paid row exist" sidesteps that ordering question entirely.
 */
export async function getUserPlan(userId: string): Promise<PlanId> {
  await connectDB();

  // Checked before the Payment lookup, and deliberately not by writing a fake
  // `paid` row. This collection has a second reader — claimDueRenewalReminders
  // sweeps it nightly — so a counterfeit row would not just inflate revenue
  // figures, it would email a renewal notice to a throwaway demo address.
  const demo = await getDemoState(userId);
  if (demo.isDemo) {
    // Stays 'demo' even once demoExpiresAt has passed. Expiry only marks a
    // sandbox for deletion — it does not end the session, and the sweep that
    // removes it runs on a schedule, so there is a window up to a full cron
    // interval wide where an expired sandbox is still signed in. Downgrading
    // to 'free' there stripped the demo UI while the account was still a
    // sandbox: the banner vanished, billing offered to "renew" a Pro pass the
    // visitor never had, and the upgrade button enabled itself only to 403.
    return 'demo';
  }

  const paid = await Payment.exists({
    user_id: userId,
    plan: PRO_PLAN.id,
    status: 'paid',
    // Test-mode payments must not unlock Pro in production, and vice versa.
    livemode: isLiveMode(),
    expires_at: { $gt: new Date() },
  });

  return paid ? 'pro' : 'free';
}

export type BillingStatus = {
  plan: PlanId;
  planName: string;
  amount: number;
  currency: string;
  paidAt: string | null;
  expiresAt: string | null;
};

/**
 * Powers the billing page. Sorts by `expires_at` (not `paid_at`) so the row
 * shown is always the one that currently governs access — including a lapsed
 * one, so the page can say "expired on {date}" instead of showing nothing.
 */
export async function getBillingStatus(userId: string): Promise<BillingStatus> {
  await connectDB();

  // A sandbox has no payment history to report. `expiresAt` carries the
  // sandbox's own lifetime so the billing page can count it down in the same
  // slot it uses for a real Pro pass.
  const demo = await getDemoState(userId);
  if (demo.isDemo) {
    return {
      // 'demo' regardless of expiry, for the same reason as getUserPlan above.
      plan: 'demo',
      // The product's real name. The demo state is carried by `plan` instead,
      // so the upgrade card can still describe what someone would actually buy.
      planName: PRO_PLAN.name,
      amount: PRO_PLAN.amount,
      currency: PRO_PLAN.currency,
      paidAt: null,
      expiresAt: demo.expiresAt ? demo.expiresAt.toISOString() : null,
    };
  }

  const paid = await Payment.findOne({
    user_id: userId,
    plan: PRO_PLAN.id,
    status: 'paid',
    livemode: isLiveMode(),
  })
    .sort({ expires_at: -1 })
    .lean();

  const isActive = Boolean(paid?.expires_at && paid.expires_at > new Date());

  return {
    plan: isActive ? 'pro' : 'free',
    planName: PRO_PLAN.name,
    amount: PRO_PLAN.amount,
    currency: PRO_PLAN.currency,
    paidAt: paid?.paid_at ? paid.paid_at.toISOString() : null,
    expiresAt: paid?.expires_at ? paid.expires_at.toISOString() : null,
  };
}

type ReminderStage = { field: 'reminder_14_sent_at'; daysBefore: 14 } | { field: 'reminder_3_sent_at'; daysBefore: 3 };

const REMINDER_STAGES: ReminderStage[] = [
  { field: 'reminder_14_sent_at', daysBefore: 14 },
  { field: 'reminder_3_sent_at', daysBefore: 3 },
];

/**
 * Finds paid rows entering a reminder window (a ~2-day band around 14 and 3
 * days before expiry) that haven't had that reminder sent yet, and atomically
 * claims each one by setting its `*_sent_at` field in the same query that
 * finds it — so two overlapping cron runs can't both pick up the same row and
 * send the same email twice.
 *
 * Only the row with the current *max* expires_at per user is a real candidate:
 * an older, already-superseded paid row can still have expires_at in the
 * future-ish range if it was never the one renewal built on top of, and
 * emailing about that one would quote the wrong date.
 */
export async function claimDueRenewalReminders(): Promise<
  { userId: string; expiresAt: Date; daysBefore: 14 | 3 }[]
> {
  await connectDB();

  const maxByUser = await Payment.aggregate<{ _id: string; maxExpiry: Date }>([
    { $match: { plan: PRO_PLAN.id, status: 'paid', livemode: isLiveMode(), expires_at: { $exists: true } } },
    { $group: { _id: '$user_id', maxExpiry: { $max: '$expires_at' } } },
  ]);

  const claimed: { userId: string; expiresAt: Date; daysBefore: 14 | 3 }[] = [];
  const now = new Date();

  for (const { _id: userId, maxExpiry } of maxByUser) {
    for (const stage of REMINDER_STAGES) {
      const windowStart = new Date(maxExpiry.getTime() - (stage.daysBefore + 1) * DAY_MS);
      const windowEnd = new Date(maxExpiry.getTime() - (stage.daysBefore - 1) * DAY_MS);
      if (now < windowStart || now > windowEnd) continue;

      const result = await Payment.updateOne(
        {
          user_id: userId,
          plan: PRO_PLAN.id,
          status: 'paid',
          expires_at: maxExpiry,
          [stage.field]: { $exists: false },
        },
        { $set: { [stage.field]: now } }
      );

      if (result.modifiedCount > 0) {
        claimed.push({ userId, expiresAt: maxExpiry, daysBefore: stage.daysBefore });
      }
    }
  }

  return claimed;
}
