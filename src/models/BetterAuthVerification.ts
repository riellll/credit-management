import mongoose, { Schema, Model, Types } from 'mongoose';

export interface IBetterAuthVerification {
  _id: Types.ObjectId;
  identifier: string;
  value: string;
  expiresAt: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

const BetterAuthVerificationSchema = new Schema<IBetterAuthVerification>(
  {
    identifier: {
      type: String,
      required: true,
    },
    value: {
      type: String,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    collection: 'verification',
    timestamps: true,
    strict: false,
  }
);

const BetterAuthVerification: Model<IBetterAuthVerification> =
  mongoose.models.BetterAuthVerification || mongoose.model<IBetterAuthVerification>('BetterAuthVerification', BetterAuthVerificationSchema);

export default BetterAuthVerification;
