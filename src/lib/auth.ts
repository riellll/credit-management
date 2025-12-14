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
      baseURL: process.env.BETTER_AUTH_URL || "http://localhost:3000",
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
