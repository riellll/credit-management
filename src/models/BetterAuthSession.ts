import mongoose, { Schema, Model, Types } from 'mongoose';

export interface IBetterAuthSession {
  _id: Types.ObjectId;
  userId: string;
  expiresAt: Date;
  token: string;
  ipAddress?: string;
  userAgent?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const BetterAuthSessionSchema = new Schema<IBetterAuthSession>(
  {
    userId: {
      type: String,
      required: true,
      index: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    token: {
      type: String,
      required: true,
    },
    ipAddress: String,
    userAgent: String,
  },
  {
    collection: 'session',
    timestamps: true,
    strict: false,
  }
);

const BetterAuthSession: Model<IBetterAuthSession> =
  mongoose.models.BetterAuthSession || mongoose.model<IBetterAuthSession>('BetterAuthSession', BetterAuthSessionSchema);

export default BetterAuthSession;
