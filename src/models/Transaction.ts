import mongoose, { Schema, Model, Types } from 'mongoose';
import type { StatementType } from '@/lib/transactions';

export interface ITransaction {
  _id?: Types.ObjectId;
  user_id: string;
  date: Date;
  /** Money spent, always a positive magnitude. Every row is spending. */
  amount: number;
  description: string;
  category?: string;
  /** Where the money was spent *from* — never a direction. */
  type: StatementType;
  statement_id: Types.ObjectId;
  statement_name: string;
  /** Stable hash of (date, amount, description, occurrence) — see buildFingerprint. */
  fingerprint: string;
  createdAt?: Date;
}

const TransactionSchema = new Schema<ITransaction>(
  {
    user_id: {
      type: String,
      required: true,
    },
    date: {
      type: Date,
      required: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    description: {
      type: String,
      required: true,
    },
    category: {
      type: String,
    },
    type: {
      type: String,
      enum: ["credit_card", "bank", "wallet", "cash"],
      required: true,
      default: "wallet",
    },
    statement_id: {
      type: Schema.Types.ObjectId,
      required: true,
    },
    statement_name: {
      type: String,
      required: true,
      trim: true,
    },
    fingerprint: {
      type: String,
      required: true,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

TransactionSchema.index({ user_id: 1, date: -1 });
TransactionSchema.index({ statement_id: 1 });
TransactionSchema.index({ category: 1 });

// Duplicate guard. Re-uploading a statement regenerates identical fingerprints,
// so the second insert is rejected per-row rather than silently doubling the
// user's spending. Scoped to user_id so two people can hold the same row.
TransactionSchema.index({ user_id: 1, fingerprint: 1 }, { unique: true });

// Force model re-registration to avoid stale cache in dev
if (mongoose.models.Transaction) {
  delete mongoose.models.Transaction;
}

const Transaction: Model<ITransaction> =
  mongoose.model<ITransaction>('Transaction', TransactionSchema);

export default Transaction;
