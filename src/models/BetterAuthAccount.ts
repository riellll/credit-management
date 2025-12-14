import mongoose, { Schema, Model, Types } from 'mongoose';

export interface IBetterAuthAccount {
  _id: Types.ObjectId;
  userId: string;
  accountId: string;
  providerId: string;
  accessToken?: string;
  refreshToken?: string;
  idToken?: string;
  accessTokenExpiresAt?: string;
  expiresAt?: Date;
  scope?: string;
  password?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const BetterAuthAccountSchema = new Schema<IBetterAuthAccount>(
  {
    userId: {
      type: String,
      required: true,
      index: true,
    },
    accountId: {
      type: String,
      required: true,
    },
    providerId: {
      type: String,
      required: true,
    },
    accessToken: String,
    refreshToken: String,
    idToken: String,
    accessTokenExpiresAt: String,
    expiresAt: Date,
    scope: String,
    password: String,
  },
  {
    collection: 'account',
    timestamps: true,
    strict: false,
  }
);

const BetterAuthAccount: Model<IBetterAuthAccount> =
  mongoose.models.BetterAuthAccount || mongoose.model<IBetterAuthAccount>('BetterAuthAccount', BetterAuthAccountSchema);

export default BetterAuthAccount;
