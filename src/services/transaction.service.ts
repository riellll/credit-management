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
