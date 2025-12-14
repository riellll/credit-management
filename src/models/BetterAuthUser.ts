import mongoose, { Schema, Model, Types } from 'mongoose';

export interface IBetterAuthUser {
  _id: Types.ObjectId;
  email: string;
  name: string;
  emailVerified?: boolean;
  image?: string;
  createdAt?: Date;
  updatedAt?: Date;

  // Onboarding fields
  isOnboarded?: boolean;
  displayName?: string;
  company?: string;
  phone?: string;
  acceptedTerms?: boolean;
  acceptedTermsAt?: Date;
}

const BetterAuthUserSchema = new Schema<IBetterAuthUser>(
  {
    email: {
      type: String,
      required: true,
    },
    name: {
      type: String,
      required: true,
    },
    emailVerified: Boolean,
    image: String,

    // Onboarding fields
    isOnboarded: {
      type: Boolean,
      default: false,
    },
    displayName: String,
    company: String,
    phone: String,
    acceptedTerms: {
      type: Boolean,
      default: false,
    },
    acceptedTermsAt: Date,
  },
  {
    collection: 'user', // IMPORTANT: Better Auth uses 'user' (singular)
    timestamps: true,
    strict: false, // Allow Better Auth to add fields we don't know about
  }
);

// Prevent model recompilation in development
const BetterAuthUser: Model<IBetterAuthUser> =
  mongoose.models.BetterAuthUser || mongoose.model<IBetterAuthUser>('BetterAuthUser', BetterAuthUserSchema);

export default BetterAuthUser;
