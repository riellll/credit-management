import { mongo } from 'mongoose';
import connectDB from '@/lib/mongodb';
import ChatUsage from '@/models/ChatUsage';
import { getDemoState, isDemoUser } from '@/services/demo.service';
import { getUserPlan } from '@/services/payment.service';
import { accountGone, type TransactionLimit } from '@/services/transaction.service';
import { CHAT_LIMITS, FREE_GLOBAL_USAGE_KEY, freeGlobalChatDailyCap, type PlanId } from '@/lib/plans';
import { DEMO_GLOBAL_USAGE_KEY, demoGlobalChatDailyCap } from '@/lib/demo';

export type QuotaResult =
  | {
      allowed: true;
      plan: PlanId;
      dailyRemaining: number;
      monthlyRemaining: number;
      /** Gives this message back. Call it only if no part of a reply was received. */
      refund: () => Promise<void>;
    }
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
 * Failed AI messages one account gets back per UTC day. Without a bound,
 * someone could send failing requests all day and never reach a limit.
 */
const CHAT_REFUNDS_PER_DAY = 10;

/**
 * Takes one message from the user's daily and monthly allowance, and for a demo
 * sandbox or a free account from the allowance its whole plan shares today.
 * Returns whether the request is allowed.
 *
 * Limits depend on the user's plan: free users get the base allowance, users who
 * bought the one-time Pro upgrade get the higher one. Usage counters are shared
 * across plans, so an upgrade mid-month immediately raises the ceiling on the
 * counts already recorded rather than resetting them.
 *
 * Each counter is claimed atomically (see claimSlot). When a later counter
 * refuses, the ones already claimed are released, so a refused request costs
 * nothing against the allowance.
 *
 * `taken` records those claims with their periods. `refund` returns exactly
 * them, so a message counted just before midnight is taken off that day, and a
 * counter added here later is given back too.
 */
export async function consumeChatQuota(userId: string): Promise<QuotaResult> {
  await connectDB();
  const { dayKey, monthKey } = periodKeys();

  const plan = await getUserPlan(userId);
  const limits = CHAT_LIMITS[plan];
  const canUpgrade = plan === 'free';

  const taken: { key: string; period: string }[] = [];
  const take = async (key: string, period: string, cap: number) => {
    const count = await claimSlot(key, period, cap);
    if (count !== null) taken.push({ key, period });
    return count;
  };
  // Emptying the list first means nothing can be given back twice.
  const giveBack = () => Promise.all(taken.splice(0).map(({ key, period }) => releaseSlot(key, period)));

  const dayCount = await take(userId, dayKey, limits.daily);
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

  const monthCount = await take(userId, monthKey, limits.monthly);
  if (monthCount === null) {
    await giveBack();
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
  if (plan === 'demo' && (await take(DEMO_GLOBAL_USAGE_KEY, dayKey, demoGlobalChatDailyCap())) === null) {
    await giveBack();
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

  // Same reasoning for free accounts: N Google accounts buy N allowances, so
  // this shared counter is what bounds the daily Claude bill from free usage.
  // Pro is outside it (see freeGlobalChatDailyCap), which is also why a free
  // user refused here is told an upgrade would get them through.
  if (plan === 'free' && (await take(FREE_GLOBAL_USAGE_KEY, dayKey, freeGlobalChatDailyCap())) === null) {
    await giveBack();
    return {
      allowed: false,
      plan,
      reason: 'daily',
      upgradable: true,
      message:
        "Today's free AI allowance, shared by all free accounts, is used up. It resets at " +
        "midnight UTC — or upgrade to Pro, which isn't affected by this limit.",
    };
  }

  return {
    allowed: true,
    plan,
    dailyRemaining: limits.daily - dayCount,
    monthlyRemaining: limits.monthly - monthCount,
    refund: async () => {
      try {
        if (!taken.length) return;
        if ((await claimSlot(userId, `chat-refund-${dayKey}`, CHAT_REFUNDS_PER_DAY)) === null) return;
        await giveBack();
      } catch (error) {
        // The caller is already handling the failure that led here, and that is
        // the one the user should hear about.
        console.error('Failed to give back an AI message:', error);
      }
    },
  };
}

/**
 * PDFs one account may send to the parser per UTC day. Free and Pro share a
 * number because this guards against abuse and is not a feature to sell. Demo
 * accounts get less because anyone can create one.
 */
const UPLOADS_PER_DAY = 50;
const DEMO_UPLOADS_PER_DAY = 10;

/**
 * Transactions one account can hold, Free and Pro alike, for the same reason.
 * 20,000 is 300 a month for over five years. A demo account starts with about
 * 100 and is deleted after a day or so.
 *
 * An account that is gone gets no limit at all: reading "not a demo account" as
 * a real one would give a demo that ends during a save room for 20,000 rows.
 */
const MAX_TRANSACTIONS = 20_000;
const DEMO_MAX_TRANSACTIONS = 1_000;

export async function transactionLimitFor(userId: string): Promise<TransactionLimit> {
  const { exists, isDemo } = await getDemoState(userId);
  if (!exists) throw accountGone();
  return { max: isDemo ? DEMO_MAX_TRANSACTIONS : MAX_TRANSACTIONS, isDemo };
}

export type UploadQuotaResult =
  | { allowed: true }
  | { allowed: false; message: string; retryAfterSeconds: number };

function secondsToNextUtcMidnight(now: Date): number {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.ceil((midnight - now.getTime()) / 1000);
}

/**
 * Takes one PDF upload from the user's daily allowance.
 *
 * The `upload-` prefix keeps this count apart from the AI message counts in
 * the same collection. The unit is never released, even when the upload goes
 * on to fail: otherwise a loop of broken files would be unlimited.
 */
export async function consumeUploadQuota(userId: string): Promise<UploadQuotaResult> {
  await connectDB();
  const now = new Date();
  const limit = (await isDemoUser(userId)) ? DEMO_UPLOADS_PER_DAY : UPLOADS_PER_DAY;

  if ((await claimSlot(userId, `upload-${periodKeys(now).dayKey}`, limit)) !== null) {
    return { allowed: true };
  }
  return {
    allowed: false,
    message: `You've reached your daily limit of ${limit} PDF uploads. It resets at midnight UTC. You can still import a CSV.`,
    retryAfterSeconds: secondsToNextUtcMidnight(now),
  };
}
