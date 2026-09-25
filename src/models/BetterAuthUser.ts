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

  // Demo sandbox fields. `isAnonymous` is written by Better Auth's anonymous
  // plugin; the other two are stamped on top of it by the user-creation hook in
  // lib/auth.ts. The sandbox is deleted once `demoExpiresAt` passes.
  isAnonymous?: boolean;
  isDemo?: boolean;
  demoExpiresAt?: Date;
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

    // Demo sandbox fields
    isAnonymous: {
      type: Boolean,
      default: false,
    },
    isDemo: {
      type: Boolean,
      default: false,
    },
    demoExpiresAt: Date,
  },
  {
    collection: 'user', // IMPORTANT: Better Auth uses 'user' (singular)
    timestamps: true,
    strict: false, // Allow Better Auth to add fields we don't know about
  }
);

// Drives both the demo cleanup sweep ("which sandboxes have expired?") and the
// capacity check run before every new sandbox is created.
BetterAuthUserSchema.index({ isDemo: 1, demoExpiresAt: 1 });

// Prevent model recompilation in development
const BetterAuthUser: Model<IBetterAuthUser> =
  mongoose.models.BetterAuthUser || mongoose.model<IBetterAuthUser>('BetterAuthUser', BetterAuthUserSchema);

export default BetterAuthUser;
