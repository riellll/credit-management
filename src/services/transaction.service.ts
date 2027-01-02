import { Types } from 'mongoose';
import { createHash } from 'crypto';
import connectDB from '@/lib/mongodb';
import BetterAuthUser from '@/models/BetterAuthUser';
import CardPayment from '@/models/CardPayment';
import Transaction, { type ITransaction } from '@/models/Transaction';
import type { StatementType } from '@/lib/transactions';

export type ParsedTxInput = {
  date?: string | null;
  post?: string | null;
  title: string;
  amount?: number | null;
};

export type StatementGroup = {
  id: string;
  transaction_name: string;
  user_id: string;
  type: StatementType;
  createdAt: string;
  updatedAt: string;
  data: {
    _id: string;
    date: string | null;
    post: string | null;
    title: string;
    amount: number | null;
    type: StatementType;
  }[];
};

export type ImportResult = {
  id: string;
  transaction_name: string;
  /** Rows written on this import. */
  inserted: number;
  /** Rows rejected because this user already holds an identical one. */
  duplicates: number;
};

/** How many transactions one account can hold. See transactionLimitFor(). */
export type TransactionLimit = { max: number; isDemo: boolean };

/** A save that was refused. None of it is kept, and the message is for the user. */
export class SaveRefusedError extends Error {
  constructor(message: string, readonly status: 401 | 409) {
    super(message);
    this.name = 'SaveRefusedError';
  }
}

/** The account would hold too many. `held` is what it had before this save. */
function limitReached({ max, isDemo }: TransactionLimit, held: number): SaveRefusedError {
  const [most, has] = [max, held].map((n) => n.toLocaleString('en-US'));
  const advice = isDemo
    ? `Delete some, ${held < max ? 'add fewer, ' : ''}or sign in with Google for your own account.`
    : 'Delete some to make room.';
  return new SaveRefusedError(
    `Not enough room: ${isDemo ? 'a demo' : 'an'} account can hold ${most} transactions, and you have ${has}. ${advice}`,
    409
  );
}

/**
 * The account was deleted after the session was checked. getDemoState() throws
 * it too, so every route that looks up an account answers with it.
 */
export class AccountGoneError extends SaveRefusedError {
  constructor() {
    super('This account no longer exists. Please sign in again.', 401);
    this.name = 'AccountGoneError';
  }
}

export function accountGone(): AccountGoneError {
  return new AccountGoneError();
}

const DUPLICATE_KEY = 11000;

/**
 * Identity of a spending row, independent of which upload carried it.
 *
 * Re-uploading a statement regenerates the same fingerprints, so the unique
 * index rejects the second copy instead of doubling the user's spending.
 *
 * The description is deliberately **not** part of this. Rows are renameable at
 * import — a wallet statement labels every bill identically, so renaming one
 * to "Meralco" is how it reaches a category — and hashing the description made
 * that rename silently forfeit the row's duplicate protection: on re-import it
 * parsed under its original name, hashed differently, and landed as a second
 * copy. Identity has to come from things a rename cannot touch.
 *
 * `type` keeps a ₱405 wallet charge from colliding with a ₱405 card charge on
 * the same day, and the occurrence counter keeps genuinely repeated charges —
 * two identical coffees on one day — distinct, while a re-import reproduces
 * both and is still rejected.
 */
export function buildFingerprint(
  date: Date,
  amount: number,
  type: StatementType,
  occurrence: number
): string {
  const day = date.toISOString().split('T')[0];
  return createHash('sha256')
    .update(`${day}|${amount.toFixed(2)}|${type}|${occurrence}`)
    .digest('hex');
}

/** Assigns each row its 0-based index among identical rows in the same batch. */
export function withOccurrence<T>(rows: T[], key: (row: T) => string): { row: T; occurrence: number }[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const k = key(row);
    const occurrence = seen.get(k) ?? 0;
    seen.set(k, occurrence + 1);
    return { row, occurrence };
  });
}

type NewTransaction = Omit<ITransaction, '_id' | 'createdAt'>;

type BulkError = {
  insertedDocs?: { fingerprint: string }[];
  writeErrors?: { err?: { code?: number }; code?: number }[];
};

/**
 * insertMany, tolerating duplicate-key rejections but nothing else. Returns the
 * fingerprints of the rows that were written.
 *
 * `ordered: false` lets every non-duplicate row land even when some rows in
 * the batch are already held — important when a statement overlaps one that
 * was imported earlier.
 */
async function insertSkippingDuplicates(docs: NewTransaction[]): Promise<Set<string>> {
  if (!docs.length) return new Set();
  try {
    const written = await Transaction.insertMany(docs, { ordered: false });
    return new Set(written.map((d) => d.fingerprint));
  } catch (error) {
    const bulk = error as BulkError;
    // Mongoose sets `insertedDocs` on every error, a lost connection included,
    // so only the write errors say whether the rows were duplicates. With none,
    // nothing was compared, and calling the rows duplicates would be false.
    const failures = bulk.writeErrors ?? [];
    const onlyDuplicates = failures.length > 0 && failures.every((w) => (w.err?.code ?? w.code) === DUPLICATE_KEY);
    if (!onlyDuplicates || !bulk.insertedDocs) throw error;

    return new Set(bulk.insertedDocs.map((d) => d.fingerprint));
  }
}

/**
 * Inserts these new statements, unless the account would then hold more than
 * its limit: that throws SaveRefusedError and keeps none of the rows.
 * Returns the fingerprints written for each statement.
 *
 * Counting first is not enough, as saves sent together would all see the same
 * free room. Each one therefore counts again after writing, and takes its own
 * rows back if the total is too high. The last to finish sees the rows of all
 * the others, so the account cannot stay above its limit. Two saves that would
 * each fit alone may both be refused, which is the safe way to be wrong.
 *
 * It also checks that the account was not deleted during the save. Nothing
 * would ever clean up rows without an account. If it is deleted right after
 * this check, purgeDemoUser() deletes these rows.
 *
 * The rows are also taken back when anything here fails, the second count
 * included. Otherwise a failure would be a way past the limit.
 */
async function insertWithinLimit(
  statements: NewTransaction[][],
  userId: string,
  limit: TransactionLimit
): Promise<Set<string>[]> {
  const docs = statements.flat();
  const held = await Transaction.countDocuments({ user_id: userId });
  if (held + docs.length > limit.max) {
    // Rows the account already has take no room, so a full account can still
    // import its own export.
    const known = await Transaction.countDocuments({
      user_id: userId,
      fingerprint: { $in: docs.map((d) => d.fingerprint) },
    });
    const added = docs.length - known;
    if (added > 0 && held + added > limit.max) throw limitReached(limit, held);
  }

  try {
    const written: Set<string>[] = [];
    for (const statement of statements) written.push(await insertSkippingDuplicates(statement));

    const added = written.reduce((n, { size }) => n + size, 0);
    const [total, user] = await Promise.all([
      Transaction.countDocuments({ user_id: userId }),
      BetterAuthUser.exists({ _id: userId }),
    ]);
    if (!user) throw accountGone();
    if (added > 0 && total > limit.max) throw limitReached(limit, held);
    return written;
  } catch (error) {
    // Only this save's rows: its statement ids were made for it.
    await Transaction.deleteMany({ user_id: userId, statement_id: { $in: docs.map((d) => d.statement_id) } });
    throw error;
  }
}

export async function createTransactions(
  txInputs: ParsedTxInput[],
  userId: string,
  limit: TransactionLimit,
  statementName: string,
  statementType: StatementType = "wallet"
): Promise<ImportResult & { fingerprints: string[] }> {
  await connectDB();

  const statementId = new Types.ObjectId();

  const prepared = txInputs.map((tx) => ({
    date: tx.date ? new Date(tx.date) : new Date(),
    // Every imported row is spending, stored as a positive magnitude.
    amount: Math.abs(tx.amount ?? 0),
    description: tx.title,
  }));

  const docs = withOccurrence(
    prepared,
    (p) => `${p.date.toISOString().split('T')[0]}|${p.amount.toFixed(2)}`
  ).map(({ row, occurrence }) => ({
    user_id: userId,
    date: row.date,
    amount: row.amount,
    description: row.description,
    type: statementType,
    statement_id: statementId,
    statement_name: statementName,
    fingerprint: buildFingerprint(row.date, row.amount, statementType, occurrence),
  }));

  const [{ size: inserted }] = await insertWithinLimit([docs], userId, limit);

  return {
    id: statementId.toString(),
    transaction_name: statementName,
    inserted,
    duplicates: docs.length - inserted,
    fingerprints: docs.map((d) => d.fingerprint),
  };
}

// Manual entries cover spending that never appears on a statement. Card and bank
// spend come from uploads, so they are not offered here.
export type ManualTxType = Exclude<StatementType, "credit_card" | "bank">;

export type ManualTxInput = {
  date: string; // YYYY-MM-DD
  amount: number;
  description: string;
  type: ManualTxType;
};

/**
 * `duplicate`: not written, because this user already holds an identical row.
 * `existing` is how many of those there are now. It comes with every duplicate,
 * and with a row that createManualCopy() added.
 */
export type ManualRowResult = { status: 'added' | 'duplicate'; existing?: number };

type ManualSave = { groups: ImportResult[]; results: ManualRowResult[] };

function manualDoc(
  row: ManualTxInput,
  userId: string,
  statementId: Types.ObjectId,
  occurrence: number
): NewTransaction {
  const date = new Date(row.date);
  const amount = Math.abs(row.amount);
  return {
    user_id: userId,
    date,
    amount,
    description: row.description,
    type: row.type,
    statement_id: statementId,
    statement_name: `Manual — ${row.date}`,
    fingerprint: buildFingerprint(date, amount, row.type, occurrence),
  };
}

/** One new statement, of which the rows with a fingerprint in `written` were saved. */
function importResultOf(docs: NewTransaction[], written: Set<string>): ImportResult {
  return {
    id: docs[0].statement_id.toString(),
    transaction_name: docs[0].statement_name,
    inserted: written.size,
    duplicates: docs.length - written.size,
  };
}

/** What buildFingerprint() hashes, without the occurrence. Equal rows share it. */
function identityOf({ date, amount, type }: Pick<ITransaction, 'date' | 'amount' | 'type'>): string {
  return `${date.toISOString().split('T')[0]}|${amount.toFixed(2)}|${type}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The fingerprints of the rows this user holds that equal one of `docs`, by identity. */
async function findEqualRows(userId: string, docs: NewTransaction[]): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>(docs.map((doc) => [identityOf(doc), []]));
  if (!docs.length) return found;

  const rows = await Transaction.find({
    user_id: userId,
    $or: docs.map(({ date, amount, type }) => ({
      date: { $gte: date, $lt: new Date(date.getTime() + DAY_MS) },
      // Fingerprints round to centavos, and a stored amount may have more decimals.
      amount: { $gte: amount - 0.01, $lte: amount + 0.01 },
      type,
    })),
  })
    .select('date amount type fingerprint')
    .lean();
  for (const row of rows) found.get(identityOf(row))?.push(row.fingerprint);
  return found;
}

/**
 * The result of each duplicate, for after a save. By then the new rows are
 * stored, so when the count fails it must not turn the answer into an error. A
 * duplicate always has at least one equal row.
 */
async function duplicateResults(userId: string, docs: NewTransaction[]): Promise<ManualRowResult[]> {
  const equal = await findEqualRows(userId, docs).catch((error) => {
    console.error('Error counting equal transactions:', error);
    return new Map<string, string[]>();
  });
  return docs.map((doc) => ({
    status: 'duplicate',
    existing: Math.max(1, equal.get(identityOf(doc))?.length ?? 1),
  }));
}

// Manual entries are grouped by their own date (+ type, since a statement group
// carries a single type). Each distinct group becomes its own statement.
// `results` has one entry per row, in the order given: only the insert knows
// which of several rows was rejected, so callers must not work it out themselves.
export async function createManualTransactions(
  rows: ManualTxInput[],
  userId: string,
  limit: TransactionLimit
): Promise<ManualSave> {
  await connectDB();

  const groups = new Map<string, { row: ManualTxInput; position: number }[]>();
  for (const [position, row] of rows.entries()) {
    const key = `${row.date}__${row.type}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push({ row, position });
  }

  const statements = [...groups.values()].map((group) => {
    const statementId = new Types.ObjectId();
    return withOccurrence(
      group,
      ({ row }) => `${row.date}|${Math.abs(row.amount).toFixed(2)}|${row.type}`
    ).map(({ row: { row, position }, occurrence }) => ({
      position,
      doc: manualDoc(row, userId, statementId, occurrence),
    }));
  });

  const docs = statements.map((statement) => statement.map(({ doc }) => doc));
  const written = await insertWithinLimit(docs, userId, limit);

  const results: ManualRowResult[] = rows.map(() => ({ status: 'added' }));
  const skipped = statements.flatMap((statement, n) => statement.filter(({ doc }) => !written[n].has(doc.fingerprint)));
  const duplicates = await duplicateResults(userId, skipped.map(({ doc }) => doc));
  skipped.forEach(({ position }, i) => { results[position] = duplicates[i]; });

  return { groups: docs.map((statement, n) => importResultOf(statement, written[n])), results };
}

/**
 * Adds one more row that equals rows this user already holds, for a second real
 * purchase. `existing` is how many of those the user was told about. With more
 * than that by now, one was added since, perhaps by this same request sent
 * before, so it is a duplicate again.
 *
 * The row takes the lowest free occurrence, which is what an import of the same
 * rows counts from. Importing an export or the statement later then still
 * matches every row. Two requests that arrive together find the same number
 * free, and the unique index lets one of them have it. The other must not look
 * for the next number, or one press could add two rows.
 */
export async function createManualCopy(
  row: ManualTxInput,
  userId: string,
  limit: TransactionLimit,
  existing: number
): Promise<ManualSave> {
  await connectDB();

  const statementId = new Types.ObjectId();
  const first = manualDoc(row, userId, statementId, 0);
  const held = (await findEqualRows(userId, [first])).get(identityOf(first)) ?? [];
  if (held.length > existing) {
    return { groups: [], results: [{ status: 'duplicate', existing: held.length }] };
  }

  const taken = new Set(held);
  let doc = first;
  for (let n = 1; taken.has(doc.fingerprint); n++) doc = manualDoc(row, userId, statementId, n);

  const [written] = await insertWithinLimit([[doc]], userId, limit);
  if (written.size === 0) return { groups: [], results: await duplicateResults(userId, [doc]) };
  return { groups: [importResultOf([doc], written)], results: [{ status: 'added', existing: held.length + 1 }] };
}

export async function deleteStatement(statementId: string, userId: string): Promise<number> {
  await connectDB();
  const statement = { statement_id: new Types.ObjectId(statementId), user_id: userId };
  // First, so that if this fails the statement is still listed and can be deleted again.
  await CardPayment.deleteMany(statement);
  const result = await Transaction.deleteMany(statement);
  return result.deletedCount;
}

export async function deleteTransaction(transactionId: string, userId: string): Promise<boolean> {
  await connectDB();
  const result = await Transaction.deleteOne({ _id: new Types.ObjectId(transactionId), user_id: userId });
  return result.deletedCount === 1;
}

export async function getTransactionsByUser(userId: string): Promise<StatementGroup[]> {
  await connectDB();

  const transactions = await Transaction.find({ user_id: userId })
    .sort({ createdAt: -1 })
    .lean();

  // Group by statement_id — keeps frontend response shape identical
  const grouped = new Map<string, StatementGroup>();

  for (const tx of transactions) {
    const sid = tx.statement_id.toString();
    if (!grouped.has(sid)) {
      grouped.set(sid, {
        id: sid,
        transaction_name: tx.statement_name,
        user_id: tx.user_id,
        type: tx.type as StatementType,
        createdAt: tx.createdAt?.toISOString() ?? '',
        updatedAt: '',
        data: [],
      });
    }
    grouped.get(sid)!.data.push({
      _id: tx._id.toString(),
      date: tx.date.toISOString().split('T')[0],
      post: null,
      title: tx.description,
      amount: tx.amount,
      type: tx.type as StatementType,
    });
  }

  return Array.from(grouped.values());
}
