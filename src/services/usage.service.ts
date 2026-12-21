import { mongo } from 'mongoose';
import connectDB from '@/lib/mongodb';
import ChatUsage from '@/models/ChatUsage';
import { getUserPlan } from '@/services/payment.service';
import { CHAT_LIMITS, type PlanId } from '@/lib/plans';
import { DEMO_GLOBAL_USAGE_KEY, demoGlobalChatDailyCap } from '@/lib/demo';

export type QuotaResult =
  | { allowed: true; plan: PlanId; dailyRemaining: number; monthlyRemaining: number }
  | { allowed: false; plan: PlanId; reason: 'daily' | 'monthly'; message: string; upgradable: boolean };

function periodKeys(now = new Date()): { dayKey: string; monthKey: string } {
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  return { dayKey: `day:${yyyy}-${mm}-${dd}`, monthKey: `month:${yyyy}-${mm}` };
}

const DUPLICATE_KEY = 11000;

function isDuplicateKeyError(error: unknown): boolean {
  return error instanceof mongo.MongoServerError && error.code === DUPLICATE_KEY;
}

/**
 * Atomically takes one unit from the (key, period) counter if it is below
 * `cap`. Returns the new count, or null when the cap is already reached.
 *
 * This cannot be check-then-increment: N concurrent requests at cap - 1 would
 * all read "one left" and overshoot by N — and N is whatever someone firing
 * parallel requests chooses. Here the cap is part of the update's filter, so
 * the comparison and the increment happen on the same document atomically.
 *
 * At the cap the filter matches nothing and the upsert tries to insert a
 * second (user_id, period) row, which the unique index rejects — that
 * rejection is the "no slots left" signal. The one retry covers the other way
 * to get it: two requests racing to create the period's first row, where the
 * loser should simply increment the row the winner just made.
 */
async function claimSlot(key: string, period: string, cap: number): Promise<number | null> {
  if (cap <= 0) return null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const doc = await ChatUsage.findOneAndUpdate(
        { user_id: key, period, count: { $lt: cap } },
        { $inc: { count: 1 } },
        { upsert: true, returnDocument: 'after' }
      ).lean();
      return doc?.count ?? 1;
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
    }
  }
  return null;
}

/** Gives back a unit taken by claimSlot when a later check refuses the request. */
async function releaseSlot(key: string, period: string): Promise<void> {
  await ChatUsage.updateOne({ user_id: key, period, count: { $gt: 0 } }, { $inc: { count: -1 } });
}

/**
 * Takes one message from the user's daily and monthly allowance, and for a demo
 * sandbox from the allowance every sandbox shares today. Returns whether the
 * request is allowed.
 *
 * Limits depend on the user's plan: free users get the base allowance, users who
 * bought the one-time Pro upgrade get the higher one. Usage counters are shared
 * across plans, so an upgrade mid-month immediately raises the ceiling on the
 * counts already recorded rather than resetting them.
 *
 * Each counter is claimed atomically (see claimSlot). When a later counter
 * refuses, the ones already claimed are released, so a refused request costs
 * nothing against the allowance.
 */
export async function consumeChatQuota(userId: string): Promise<QuotaResult> {
  await connectDB();
  const { dayKey, monthKey } = periodKeys();

  const plan = await getUserPlan(userId);
  const limits = CHAT_LIMITS[plan];
  const canUpgrade = plan === 'free';

  const dayCount = await claimSlot(userId, dayKey, limits.daily);
  if (dayCount === null) {
    return {
      allowed: false,
      plan,
      reason: 'daily',
      upgradable: canUpgrade,
      message: canUpgrade
        ? `You've reached your daily limit of ${limits.daily} AI messages. It resets at midnight UTC — or upgrade to Pro for ${CHAT_LIMITS.pro.daily} a day.`
        : `You've reached your daily limit of ${limits.daily} AI messages. It resets at midnight UTC — check back tomorrow!`,
    };
  }

  const monthCount = await claimSlot(userId, monthKey, limits.monthly);
  if (monthCount === null) {
    await releaseSlot(userId, dayKey);
    return {
      allowed: false,
      plan,
      reason: 'monthly',
      upgradable: canUpgrade,
      message: canUpgrade
        ? `You've reached your monthly limit of ${limits.monthly} AI messages. It resets at the start of next month — or upgrade to Pro for ${CHAT_LIMITS.pro.monthly} a month.`
        : `You've reached your monthly limit of ${limits.monthly} AI messages. It resets at the start of next month.`,
    };
  }

  // The per-sandbox limit above is not a spend cap on its own: anyone who can
  // create N sandboxes gets N times that allowance, and sandbox creation is
  // public. This shared counter is what actually bounds the daily Anthropic
  // bill, no matter how many sandboxes exist.
  if (plan === 'demo' && (await claimSlot(DEMO_GLOBAL_USAGE_KEY, dayKey, demoGlobalChatDailyCap())) === null) {
    await Promise.all([releaseSlot(userId, dayKey), releaseSlot(userId, monthKey)]);
    return {
      allowed: false,
      plan,
      reason: 'daily',
      upgradable: false,
      message:
        "The demo's shared daily AI allowance is used up for today. It resets at midnight UTC — " +
        'sign in with Google for your own account and full limits.',
    };
  }

  return {
    allowed: true,
    plan,
    dailyRemaining: limits.daily - dayCount,
    monthlyRemaining: limits.monthly - monthCount,
  };
}

/**
 * Reverses the single increment `consumeChatQuota` just made for this user
 * (and, for a demo sandbox, the shared global counter too), for when the
 * Anthropic call that quota was meant to pay for never produced a response —
 * an outright failure (bad API key, no credits, provider error) shouldn't
 * also cost the user part of their daily/monthly allowance.
 */
export async function refundChatQuota(userId: string, plan: PlanId): Promise<void> {
  await connectDB();
  const { dayKey, monthKey } = periodKeys();

  const refunds = [
    ChatUsage.updateOne({ user_id: userId, period: dayKey }, { $inc: { count: -1 } }),
    ChatUsage.updateOne({ user_id: userId, period: monthKey }, { $inc: { count: -1 } }),
  ];
  if (plan === 'demo') {
    refunds.push(ChatUsage.updateOne({ user_id: DEMO_GLOBAL_USAGE_KEY, period: dayKey }, { $inc: { count: -1 } }));
  }
  await Promise.all(refunds);
}
