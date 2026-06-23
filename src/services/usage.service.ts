import connectDB from '@/lib/mongodb';
import ChatUsage from '@/models/ChatUsage';

export const DAILY_CHAT_LIMIT = 10;
export const MONTHLY_CHAT_LIMIT = 100;

export type QuotaResult =
  | { allowed: true; dailyRemaining: number; monthlyRemaining: number }
  | { allowed: false; reason: 'daily' | 'monthly'; message: string };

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
 * Check-then-increment (not atomic across the two reads) is acceptable here:
 * the worst case is a single extra message during a race, which the Anthropic
 * console spend cap still backstops.
 */
export async function consumeChatQuota(userId: string): Promise<QuotaResult> {
  await connectDB();
  const { dayKey, monthKey } = periodKeys();

  const docs = await ChatUsage.find({
    user_id: userId,
    period: { $in: [dayKey, monthKey] },
  }).lean();

  const dayCount = docs.find((d) => d.period === dayKey)?.count ?? 0;
  const monthCount = docs.find((d) => d.period === monthKey)?.count ?? 0;

  if (dayCount >= DAILY_CHAT_LIMIT) {
    return {
      allowed: false,
      reason: 'daily',
      message: `You've reached your daily limit of ${DAILY_CHAT_LIMIT} AI messages. It resets at midnight UTC — check back tomorrow!`,
    };
  }

  if (monthCount >= MONTHLY_CHAT_LIMIT) {
    return {
      allowed: false,
      reason: 'monthly',
      message: `You've reached your monthly limit of ${MONTHLY_CHAT_LIMIT} AI messages. It resets at the start of next month.`,
    };
  }

  await Promise.all([
    ChatUsage.updateOne({ user_id: userId, period: dayKey }, { $inc: { count: 1 } }, { upsert: true }),
    ChatUsage.updateOne({ user_id: userId, period: monthKey }, { $inc: { count: 1 } }, { upsert: true }),
  ]);

  return {
    allowed: true,
    dailyRemaining: DAILY_CHAT_LIMIT - dayCount - 1,
    monthlyRemaining: MONTHLY_CHAT_LIMIT - monthCount - 1,
  };
}
