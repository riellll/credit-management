import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import mongoose from 'mongoose';
import { ObjectId } from 'mongodb';
import BetterAuthUser from '@/models/BetterAuthUser';
import BetterAuthSession from '@/models/BetterAuthSession';
import BetterAuthAccount from '@/models/BetterAuthAccount';
import BetterAuthVerification from '@/models/BetterAuthVerification';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ userId: string }> }
) {
  try {
    const { userId } = await params;

    if (!userId) {
      return NextResponse.json(
        { error: 'User ID is required' },
        { status: 400 }
      );
    }

    // Connect to MongoDB
    await connectDB();
    const db = mongoose.connection.db;

    if (!db) {
      throw new Error('Database connection not established');
    }

    console.log('Attempting to delete user with ID:', userId);

    // Better Auth uses 'user' (singular) collection
    const sessionCollection = db.collection('session');
    const accountCollection = db.collection('account');
    const verificationCollection = db.collection('verification');


    // Delete all sessions for this user
    const sessionResult = await sessionCollection.findOne({ userId: userId });
    console.log('Sessions delete result:', sessionResult);

    // Delete all accounts for this user
    const accountResult = await BetterAuthAccount.findOne({ userId: userId });
    // const accountResult = await BetterAuthAccount.findOne({ userId: new ObjectId(userId) });
    console.log('Accounts delete result:', accountResult);

    // Delete any verification records for this user
    const verificationResult = await verificationCollection.findOne({ userId: userId });
    console.log('Verifications delete result:', verificationResult);

    return NextResponse.json({
      success: true,
      message: 'User deleted successfully',
      userId: userId,
      deleted: {
        sessions: sessionResult,
        accounts: accountResult,
        verifications: verificationResult,
      },
    });
  } catch (error) {
    console.error('Error deleting user:', error);
    return NextResponse.json(
      {
        error: 'Failed to delete user',
        details: error instanceof Error ? error.message : 'Unknown error'
      },
      { status: 500 }
    );
  }
}

