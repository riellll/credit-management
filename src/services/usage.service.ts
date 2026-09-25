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
 * console spend cap still backstops.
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
    const globalCap = demoGlobalChatDailyCap();
    const globalCount =
      (await ChatUsage.findOne({ user_id: DEMO_GLOBAL_USAGE_KEY, period: dayKey }).lean())?.count ?? 0;

    if (globalCount >= globalCap) {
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

    await ChatUsage.updateOne(
      { user_id: DEMO_GLOBAL_USAGE_KEY, period: dayKey },
      { $inc: { count: 1 } },
      { upsert: true }
    );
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
