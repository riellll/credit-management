import mongoose, { Schema, Model, Types } from 'mongoose';

export interface ITransaction {
  _id?: Types.ObjectId;
  user_id: string;
  date: Date;
  amount: number;
  description: string;
  category?: string;
  type: "credit_card" | "debit" | "cash";
  statement_id: Types.ObjectId;
  statement_name: string;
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
      enum: ["credit_card", "debit", "cash"],
      required: true,
      default: "debit",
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
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

TransactionSchema.index({ user_id: 1, date: -1 });
TransactionSchema.index({ statement_id: 1 });
TransactionSchema.index({ category: 1 });

// Force model re-registration to avoid stale cache in dev
if (mongoose.models.Transaction) {
  delete mongoose.models.Transaction;
}

const Transaction: Model<ITransaction> =
  mongoose.model<ITransaction>('Transaction', TransactionSchema);

export default Transaction;
