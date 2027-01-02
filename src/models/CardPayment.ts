import mongoose, { Schema, Model, Types } from 'mongoose';

/**
 * A payment that a card statement lists: money that went to the card, not
 * spending. It is kept only to find the same payment on a wallet or bank
 * statement, and must never be counted or shown as a transaction.
 */
export interface ICardPayment {
  _id?: Types.ObjectId;
  user_id: string;
  date: Date;
  /** A positive amount, rounded to the centavo. */
  amount: number;
  /** Tells equal payments on one day apart, counting from 0. */
  occurrence: number;
  /** The statement that holds the purchases, so that both are deleted together. */
  statement_id: Types.ObjectId;
  createdAt?: Date;
}

const CardPaymentSchema = new Schema<ICardPayment>(
  {
    user_id: { type: String, required: true },
    date: { type: Date, required: true },
    amount: { type: Number, required: true, min: 0 },
    occurrence: { type: Number, required: true, min: 0 },
    statement_id: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

CardPaymentSchema.index({ user_id: 1, date: 1, amount: 1, occurrence: 1 }, { unique: true });
CardPaymentSchema.index({ statement_id: 1 });

const CardPayment: Model<ICardPayment> =
  mongoose.models.CardPayment || mongoose.model<ICardPayment>('CardPayment', CardPaymentSchema);

export default CardPayment;
