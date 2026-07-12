import { Types } from 'mongoose';
import connectDB from '@/lib/mongodb';
import Transaction from '@/models/Transaction';
import type { StatementType } from '@/services/pdf.service';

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

export async function createTransactions(
  txInputs: ParsedTxInput[],
  userId: string,
  statementName: string,
  statementType: StatementType = "debit"
): Promise<{ id: string; transaction_name: string; count: number }> {
  await connectDB();

  const statementId = new Types.ObjectId();

  const docs = txInputs.map((tx) => ({
    user_id: userId,
    date: tx.date ? new Date(tx.date) : new Date(),
    amount: tx.amount ?? 0,
    description: tx.title,
    type: statementType,
    statement_id: statementId,
    statement_name: statementName,
  }));

  await Transaction.insertMany(docs);

  return { id: statementId.toString(), transaction_name: statementName, count: docs.length };
}

// Manual entries are non-card spend only; card spend comes from PDF uploads.
export type ManualTxType = Exclude<StatementType, "credit_card">;

export type ManualTxInput = {
  date: string; // YYYY-MM-DD
  amount: number;
  description: string;
  type: ManualTxType;
};

// Manual entries are grouped by their own date (+ type, since a statement group
// carries a single type). Each distinct group becomes its own statement.
export async function createManualTransactions(
  rows: ManualTxInput[],
  userId: string
): Promise<{ id: string; transaction_name: string; count: number }[]> {
  await connectDB();

  const groups = new Map<string, { statementId: Types.ObjectId; name: string; rows: ManualTxInput[] }>();

  for (const row of rows) {
    const key = `${row.date}__${row.type}`;
    if (!groups.has(key)) {
      groups.set(key, {
        statementId: new Types.ObjectId(),
        name: `Manual — ${row.date}`,
        rows: [],
      });
    }
    groups.get(key)!.rows.push(row);
  }

  const docs = [];
  const result: { id: string; transaction_name: string; count: number }[] = [];

  for (const group of groups.values()) {
    for (const row of group.rows) {
      docs.push({
        user_id: userId,
        date: new Date(row.date),
        // Manual entries are always expenses (money out), so store as negative
        // regardless of how the amount was typed.
        amount: -Math.abs(row.amount),
        description: row.description,
        type: row.type,
        statement_id: group.statementId,
        statement_name: group.name,
      });
    }
    result.push({ id: group.statementId.toString(), transaction_name: group.name, count: group.rows.length });
  }

  await Transaction.insertMany(docs);

  return result;
}

export async function deleteStatement(statementId: string, userId: string): Promise<number> {
  await connectDB();
  const result = await Transaction.deleteMany({ statement_id: new Types.ObjectId(statementId), user_id: userId });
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
