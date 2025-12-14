import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import BetterAuthUser from '@/models/BetterAuthUser';
import BetterAuthSession from '@/models/BetterAuthSession';
import BetterAuthAccount from '@/models/BetterAuthAccount';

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

    console.log('Attempting to delete user with ID:', userId);

    // Check if user exists in Better Auth collection
    const existingUser = await BetterAuthUser.findById(userId);
    console.log('Found user in "user" collection:', existingUser);

    // Delete from Better Auth 'user' collection using Mongoose model
    const userResult = await BetterAuthUser.findByIdAndDelete(userId);
    console.log('User delete result from "user":', userResult);

    // Delete all sessions for this user using Mongoose model
    // userId in session/account collections is stored as string
    const sessionResult = await BetterAuthSession.deleteMany({ userId: userId });
    console.log('Sessions delete result:', sessionResult);

    // Delete all accounts for this user using Mongoose model
    const accountResult = await BetterAuthAccount.deleteMany({ userId: userId });
    console.log('Accounts delete result:', accountResult);

    return NextResponse.json({
      success: true,
      message: 'User deleted successfully',
      userId: userId,
      deleted: {
        user: userResult ? 1 : 0,
        sessions: sessionResult.deletedCount,
        accounts: accountResult.deletedCount,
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

