import mongoose, { Schema, Model } from 'mongoose';

export interface ITransaction {
  _id?: string;
  data: string; // Stringified JSON of transactions array
  user_id: string;
  transaction_name?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const TransactionSchema = new Schema<ITransaction>(
  {
    data: {
      type: String,
      required: [true, 'Transaction data is required'],
    },
    user_id: {
      type: String,
      required: [true, 'User ID is required'],
      index: true,
    },
    transaction_name: {
      type: String,
      trim: true,
    },
  },
  {
    timestamps: true,
  }
);

// Prevent model recompilation in development
const Transaction: Model<ITransaction> =
  mongoose.models.Transaction || mongoose.model<ITransaction>('Transaction', TransactionSchema);

export default Transaction;
