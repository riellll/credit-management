import mongoose, { Schema, Model, Types } from 'mongoose';

/**
 * One row per PayMongo Checkout Session we create.
 *
 * The row is written as `pending` at checkout time with the *session's* user id
 * taken from the server session — never from PayMongo. The webhook then matches
 * on `checkout_session_id` alone, so a forged or replayed payload can never
 * attribute a payment to a different user.
 */
export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'expired';

export interface IPayment {
  _id?: Types.ObjectId;
  user_id: string;
  plan: string;
  checkout_session_id: string;
  checkout_url: string;
  /** Integer centavos, matching what we sent to PayMongo. */
  amount: number;
  currency: string;
  status: PaymentStatus;
  /** PayMongo payment id, filled in from the webhook once paid. */
  payment_id?: string;
  paid_at?: Date;
  livemode: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

const PaymentSchema = new Schema<IPayment>(
  {
    user_id: {
      type: String,
      required: true,
    },
    plan: {
      type: String,
      required: true,
    },
    checkout_session_id: {
      type: String,
      required: true,
      unique: true,
    },
    checkout_url: {
      type: String,
      required: true,
    },
    amount: {
      type: Number,
      required: true,
    },
    currency: {
      type: String,
      required: true,
      default: 'PHP',
    },
    status: {
      type: String,
      enum: ['pending', 'paid', 'failed', 'expired'],
      required: true,
      default: 'pending',
    },
    payment_id: String,
    paid_at: Date,
    livemode: {
      type: Boolean,
      required: true,
      default: false,
    },
  },
  {
    timestamps: true,
  }
);

// Drives the "is this user Pro?" lookup on every quota check.
PaymentSchema.index({ user_id: 1, status: 1 });

const Payment: Model<IPayment> =
  mongoose.models.Payment || mongoose.model<IPayment>('Payment', PaymentSchema);

export default Payment;
