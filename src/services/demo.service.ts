import { Types } from 'mongoose';
import connectDB from '@/lib/mongodb';
import BetterAuthUser from '@/models/BetterAuthUser';
import BetterAuthSession from '@/models/BetterAuthSession';
import Transaction from '@/models/Transaction';
import CardPayment from '@/models/CardPayment';
import ChatUsage from '@/models/ChatUsage';
import { buildDemoStatements } from '@/lib/demo-fixtures';
import { accountGone, buildFingerprint, withOccurrence } from '@/services/transaction.service';
import { authUserIdFilter } from '@/lib/auth-user-ref';
import { demoMaxActiveUsers } from '@/lib/demo';

/**
 * Everything that reads or writes demo sandbox state.
 *
 * A sandbox is an ordinary user row flagged `isDemo` with a `demoExpiresAt`
 * timestamp, plus the transactions seeded into it. It is deleted wholesale once
 * it expires — see `sweepExpiredDemoSandboxes`.
 */

export type DemoState = {
  isDemo: boolean;
  expiresAt: Date | null;
};

/**
 * Whether this user is a demo sandbox, and when it lapses.
 *
 * Called on every plan lookup, so it reads only the two fields it needs from
 * the primary-key index rather than hydrating the whole user document.
 *
 * Throws AccountGoneError when there is no such user, which a request already
 * running can meet. Answering "not a demo account" would be read as "a real
 * account", with its higher limits, the paid AI and checkout.
 */
export async function getDemoState(userId: string): Promise<DemoState> {
  await connectDB();

  if (!Types.ObjectId.isValid(userId)) throw accountGone();

  const user = await BetterAuthUser.findById(userId)
    .select({ isDemo: 1, demoExpiresAt: 1 })
    .lean();
  if (!user) throw accountGone();

  return {
    isDemo: Boolean(user.isDemo),
    expiresAt: user.demoExpiresAt ?? null,
  };
}

/** Convenience wrapper for the many callers that only need the boolean. */
export async function isDemoUser(userId: string): Promise<boolean> {
  return (await getDemoState(userId)).isDemo;
}

/** Un-expired sandboxes currently in the database. */
export async function countActiveDemoUsers(now: Date = new Date()): Promise<number> {
  await connectDB();
  return BetterAuthUser.countDocuments({ isDemo: true, demoExpiresAt: { $gt: now } });
}

/** True when there is no room for another sandbox right now. */
export async function demoCapacityReached(now: Date = new Date()): Promise<boolean> {
  return (await countActiveDemoUsers(now)) >= demoMaxActiveUsers();
}

/**
 * Writes the sample statements into a freshly created sandbox.
 *
 * Idempotent by check-then-write: the user-creation hook that calls this can be
 * retried, and seeding twice would double every figure on the dashboard.
 */
export async function seedDemoWorkspace(
  userId: string,
  now: Date = new Date()
): Promise<{ statements: number; transactions: number }> {
  await connectDB();

  const existing = await Transaction.exists({ user_id: userId });
  if (existing) {
    return { statements: 0, transactions: 0 };
  }

  const statements = buildDemoStatements(now);
  const rows = statements.flatMap((statement) => {
    const statementId = new Types.ObjectId();
    return statement.rows.map((row) => ({
      user_id: userId,
      date: row.date,
      amount: row.amount,
      description: row.title,
      category: row.category,
      type: statement.type,
      statement_id: statementId,
      statement_name: statement.name,
    }));
  });

  // `fingerprint` is required and unique per user, so seeded rows need one
  // just like imported ones — without it every insert fails validation and
  // the sandbox opens empty. Occurrences are counted across all statements on
  // the same key buildFingerprint hashes, so repeated fixture charges stay
  // distinct.
  const docs = withOccurrence(
    rows,
    (r) => `${r.date.toISOString().split('T')[0]}|${r.amount.toFixed(2)}|${r.type}`
  ).map(({ row, occurrence }) => ({
    ...row,
    fingerprint: buildFingerprint(row.date, row.amount, row.type, occurrence),
  }));

  await Transaction.insertMany(docs);

  return { statements: statements.length, transactions: docs.length };
}

/**
 * Deletes a sandbox and everything belonging to it.
 *
 * Sessions are removed first so an in-flight request can't re-read the user
 * between deletes. They go through the native collection because Better Auth
 * stores `session.userId` as an ObjectId while the Mongoose schema says
 * string — see `authUserIdFilter`.
 *
 * Transactions and card payments are deleted again after the user. A save that
 * was running can add some after the first time and still find the user there.
 * From here on it finds no user, and takes them back itself.
 *
 * The cleanup finds rows only through their user. So if that last delete fails,
 * the user is put back, for the cleanup to try again once it has expired.
 */
export async function purgeDemoUser(userId: string): Promise<void> {
  await connectDB();

  await BetterAuthSession.collection.deleteMany({ userId: authUserIdFilter(userId) });

  await Promise.all([
    Transaction.deleteMany({ user_id: userId }),
    CardPayment.deleteMany({ user_id: userId }),
    ChatUsage.deleteMany({ user_id: userId }),
  ]);

  const user = await BetterAuthUser.findOneAndDelete({ _id: userId, isDemo: true }).lean();
  try {
    await Promise.all([
      Transaction.deleteMany({ user_id: userId }),
      CardPayment.deleteMany({ user_id: userId }),
    ]);
  } catch (error) {
    if (user) await BetterAuthUser.collection.insertOne(user);
    throw error;
  }
}

/**
 * Deletes every sandbox whose expiry has passed. Driven by the cleanup cron.
 *
 * Sandboxes are purged one at a time rather than with a single bulk delete so
 * that one malformed row can't abort the whole sweep — a stuck sweep means
 * expired sandboxes accumulate indefinitely.
 */
/** Most sandboxes one cron run will delete. Leftovers go to the next run. */
const SWEEP_BATCH_SIZE = 500;

export async function sweepExpiredDemoSandboxes(
  now: Date = new Date()
): Promise<{ swept: number; failures: string[]; more: boolean }> {
  await connectDB();

  // Bounded because the active-sandbox ceiling only counts un-expired ones:
  // if the cron misses a few runs, expired sandboxes accumulate past that
  // limit with nothing holding the number down. A capped batch keeps one
  // sweep's memory and runtime predictable; the leftovers go on the next run,
  // which is why the caller is told whether any remain.
  const expired = await BetterAuthUser.find({ isDemo: true, demoExpiresAt: { $lte: now } })
    .select({ _id: 1 })
    .limit(SWEEP_BATCH_SIZE)
    .lean();

  let swept = 0;
  const failures: string[] = [];

  for (const user of expired) {
    const id = user._id.toString();
    try {
      await purgeDemoUser(id);
      swept += 1;
    } catch (error) {
      console.error(`demo-cleanup: failed to purge sandbox ${id}`, error);
      failures.push(`${id}: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  }

  return { swept, failures, more: expired.length === SWEEP_BATCH_SIZE };
}
