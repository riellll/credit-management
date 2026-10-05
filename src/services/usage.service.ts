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
 * Takes one message from the allowance every demo sandbox shares today.
 * Returns false once the cap is reached.
 *
 * Unlike the per-user counters, this cannot be check-then-increment: the
 * counter is shared by every sandbox, so N concurrent requests at cap - 1
 * would all read "one left" and overshoot by N — and N is whatever someone
 * scripting sandboxes chooses. Here the cap is part of the update's filter, so
 * the comparison and the increment happen on the same document atomically.
 *
 * At the cap the filter matches nothing and the upsert tries to insert a
 * second (user_id, period) row, which the unique index rejects — that
 * rejection is the "no slots left" signal. The one retry covers the other way
 * to get it: two requests racing to create the day's first row, where the
 * loser should simply increment the row the winner just made.
 */
async function claimDemoGlobalSlot(dayKey: string): Promise<boolean> {
  const cap = demoGlobalChatDailyCap();
  if (cap <= 0) return false;

  const claim = () =>
    ChatUsage.updateOne(
      { user_id: DEMO_GLOBAL_USAGE_KEY, period: dayKey, count: { $lt: cap } },
      { $inc: { count: 1 } },
      { upsert: true }
    );

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await claim();
      return true;
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
    }
  }
  return false;
}

/**
 * Checks the user's current daily and monthly chat usage and, if within limits,
 * increments both counters. Returns whether the request is allowed.
 *
 * Limits depend on the user's plan: free users get the base allowance, users who
 * bought the one-time Pro upgrade get the higher one. Usage counters are shared
 * across plans, so an upgrade mid-month immediately raises the ceiling on the
 * counts already recorded rather than resetting them.
 *
 * Check-then-increment (not atomic across the two reads) is acceptable here:
 * the worst case is a single extra message during a race, which the Anthropic
 * console spend cap still backstops. The demo-wide counter is the exception —
 * see claimDemoGlobalSlot.
 */
export async function consumeChatQuota(userId: string): Promise<QuotaResult> {
  await connectDB();
  const { dayKey, monthKey } = periodKeys();

  const [plan, docs] = await Promise.all([
    getUserPlan(userId),
    ChatUsage.find({
      user_id: userId,
      period: { $in: [dayKey, monthKey] },
    }).lean(),
  ]);

  const limits = CHAT_LIMITS[plan];
  const canUpgrade = plan === 'free';

  const dayCount = docs.find((d) => d.period === dayKey)?.count ?? 0;
  const monthCount = docs.find((d) => d.period === monthKey)?.count ?? 0;

  if (dayCount >= limits.daily) {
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

  if (monthCount >= limits.monthly) {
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
  if (plan === 'demo') {
    if (!(await claimDemoGlobalSlot(dayKey))) {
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
  }

  await Promise.all([
    ChatUsage.updateOne({ user_id: userId, period: dayKey }, { $inc: { count: 1 } }, { upsert: true }),
    ChatUsage.updateOne({ user_id: userId, period: monthKey }, { $inc: { count: 1 } }, { upsert: true }),
  ]);

  return {
    allowed: true,
    plan,
    dailyRemaining: limits.daily - dayCount - 1,
    monthlyRemaining: limits.monthly - monthCount - 1,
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
