import { NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import mongoose from 'mongoose';

export async function GET() {
  try {
    await connectDB();
    const db = mongoose.connection.db;

    if (!db) {
      throw new Error('Database connection not established');
    }

    // Get one document from each collection to see the structure
    const userCollection = db.collection('user');
    const accountCollection = db.collection('account');
    const sessionCollection = db.collection('session');
    const verificationCollection = db.collection('verification');

    const sampleUser = await userCollection.findOne({});
    const sampleAccount = await accountCollection.findOne({});
    const sampleSession = await sessionCollection.findOne({});
    const sampleVerification = await verificationCollection.findOne({});

    return NextResponse.json({
      user: sampleUser,
      account: sampleAccount,
      session: sampleSession,
      verification: sampleVerification,
    });
  } catch (error) {
    console.error('Error fetching collection structures:', error);
    return NextResponse.json(
      {
        error: 'Failed to fetch collection structures',
        details: error instanceof Error ? error.message : 'Unknown error'
      },
      { status: 500 }
    );
  }
}
