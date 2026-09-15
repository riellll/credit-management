import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import connectDB from "./mongodb";
import mongoose from "mongoose";

// Ensure MongoDB is connected before initializing auth
let authInstance: ReturnType<typeof betterAuth> | null = null;

async function getAuth() {
  if (!authInstance) {
    await connectDB();
    const db = mongoose.connection.db;
    if (!db) {
      throw new Error("MongoDB database not initialized");
    }
    authInstance = betterAuth({
      database: mongodbAdapter(db),
      // Leave unset in dev so better-auth derives the origin from the
      // incoming request (works on whatever port `next dev` actually binds
      // to). Set BETTER_AUTH_URL explicitly in production, where the
      // origin should come from config rather than a Host header.
      baseURL: process.env.BETTER_AUTH_URL,
      emailAndPassword: {
        enabled: false,
      },
      socialProviders: {
        google: {
          clientId: process.env.GOOGLE_CLIENT_ID as string,
          clientSecret: process.env.GOOGLE_CLIENT_SECRET as string,
        },
      },
      secret: process.env.BETTER_AUTH_SECRET as string,
    });
  }
  return authInstance;
}

export const auth = await getAuth();
