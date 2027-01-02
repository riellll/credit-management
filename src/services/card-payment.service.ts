import { Types } from 'mongoose';
import connectDB from '@/lib/mongodb';
import type { CardBill, CardPaymentInput } from '@/lib/card-bills';
import type { StatementType } from '@/lib/transactions';
import BetterAuthUser from '@/models/BetterAuthUser';
import CardPayment from '@/models/CardPayment';
import Transaction from '@/models/Transaction';
import { accountGone, AccountGoneError, withOccurrence } from '@/services/transaction.service';

/** Most card payments kept for one account. Its oldest go first. */
const MAX_STORED = 500;
/**
 * Most rows asked about after one save, newest first. Importing the file again
 * reaches the rest only once some of these have been removed.
 */
const MAX_ROWS_ASKED = 100;
/** A bill paid on a Friday can reach the card on the Monday. */
const MAX_DAYS_BEFORE = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

const centavos = (amount: number) => Math.round(amount * 100);
const dayOf = (date: Date) => date.toISOString().split('T')[0];

type SavedImport = {
  userId: string;
  source: StatementType;
  /** The id made for this import. */
  statementId: string;
  transactions: { amount?: number | null }[];
  /** Of all rows in the import, those the account already had too. */
  fingerprints: string[];
  cardPayments: CardPaymentInput[];
};

/**
 * Finds wallet and bank rows that may be the payment of a card bill, whose
 * purchases are already counted. Only for asking: nothing here removes a row.
 *
 * Runs after the import is saved and must not make it look failed, so an error
 * gives null. Only an account deleted in the meantime throws, as it does when
 * saving the rows.
 */
export async function findCardBills(saved: SavedImport): Promise<CardBill[] | null> {
  const { userId, source, transactions, fingerprints, cardPayments } = saved;
  try {
    await connectDB();
    if (source === 'credit_card') {
      if (!cardPayments.length) return [];
      await storeCardPayments(saved);
      return await matchRows(userId, cardPayments);
    }
    if (source !== 'wallet' && source !== 'bank') return [];

    const amounts = new Set(transactions.map((row) => centavos(row.amount ?? 0)));
    const stored = await CardPayment.find({ user_id: userId }).select({ date: 1, amount: 1 }).lean();
    const payments = stored
      .filter(({ amount }) => amounts.has(centavos(amount)))
      .map(({ date, amount }) => ({ date: dayOf(date), amount }));
    return await matchRows(userId, payments, fingerprints);
  } catch (error) {
    if (error instanceof AccountGoneError) throw error;
    console.error('Error comparing card payments:', error);
    return null;
  }
}

/** Rows of the account that match a payment, or only those with these fingerprints. */
async function matchRows(userId: string, payments: CardPaymentInput[], fingerprints?: string[]): Promise<CardBill[]> {
  const bills = new Map<string, CardBill>();
  for (const { date, amount } of payments) {
    const key = `${date}|${centavos(amount)}`;
    const bill = bills.get(key) ?? { date, amount: centavos(amount) / 100, count: 0, rows: [] };
    bills.set(key, { ...bill, count: bill.count + 1 });
  }
  if (!bills.size) return [];

  const rows = await Transaction.find({
    user_id: userId,
    type: { $in: ['wallet', 'bank'] },
    ...(fingerprints && { fingerprint: { $in: fingerprints } }),
    $or: [...bills.values()].map(({ date, amount }) => ({
      date: { $gte: new Date(Date.parse(date) - MAX_DAYS_BEFORE * DAY_MS), $lt: new Date(Date.parse(date) + DAY_MS) },
      // Half a centavo either way, as amounts are stored as they were sent.
      amount: { $gt: amount - 0.005, $lt: amount + 0.005 },
    })),
  })
    .sort({ date: -1, _id: 1 })
    .limit(MAX_ROWS_ASKED)
    .lean();

  const found = rows.map((row) => ({
    id: row._id.toString(),
    date: dayOf(row.date),
    title: row.description,
    amount: row.amount,
    type: row.type,
  }));
  return [...bills.values()]
    .map((bill) => ({
      ...bill,
      rows: found.filter((row) => {
        const daysBefore = (Date.parse(bill.date) - Date.parse(row.date)) / DAY_MS;
        return centavos(row.amount) === centavos(bill.amount) && daysBefore >= 0 && daysBefore <= MAX_DAYS_BEFORE;
      }),
    }))
    .filter((bill) => bill.rows.length > 0);
}

/** Keeps the payments of a card statement. One that is already kept is not added again. */
async function storeCardPayments({ userId, statementId, fingerprints, cardPayments }: SavedImport): Promise<void> {
  // For a statement imported again, that is the earlier one, as its purchases
  // were not added again. Without purchases there is none.
  const [holder] = await Transaction.aggregate<{ _id: Types.ObjectId }>([
    { $match: { user_id: userId, fingerprint: { $in: fingerprints } } },
    { $group: { _id: '$statement_id', rows: { $sum: 1 } } },
    { $sort: { rows: -1, _id: 1 } },
    { $limit: 1 },
  ]);

  // Some can be written before it fails, so the account is still checked below.
  let failure: unknown;
  await CardPayment.bulkWrite(
    withOccurrence(cardPayments, ({ date, amount }) => `${date}|${centavos(amount)}`).map(({ row, occurrence }) => ({
      updateOne: {
        filter: { user_id: userId, date: new Date(row.date), amount: centavos(row.amount) / 100, occurrence },
        update: holder
          ? { $set: { statement_id: holder._id } }
          : { $setOnInsert: { statement_id: new Types.ObjectId(statementId) } },
        upsert: true,
      },
    })),
    { ordered: false }
  ).catch((error) => { failure = error; });

  // Checked after writing, like the rows in insertWithinLimit(): payments of an
  // account that is gone would never be cleaned up.
  if (!(await BetterAuthUser.exists({ _id: userId }))) {
    await CardPayment.deleteMany({ user_id: userId });
    throw accountGone();
  }
  if (failure) throw failure;

  // Also after writing, so that the last of several saves sent together sees
  // the payments of all of them.
  const oldest = await CardPayment.find({ user_id: userId })
    .sort({ createdAt: -1, _id: -1 })
    .skip(MAX_STORED)
    .select({ _id: 1 })
    .lean();
  if (oldest.length) await CardPayment.deleteMany({ _id: { $in: oldest.map(({ _id }) => _id) } });
}
