import { NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import BetterAuthUser from '@/models/BetterAuthUser';

export async function GET() {
  try {
    // Connect to MongoDB
    await connectDB();

    // Get all users from Better Auth's user collection using Mongoose model
    const users = await BetterAuthUser.find({}).select('_id email name isOnboarded displayName').lean();

    return NextResponse.json(users);
  } catch (error) {
    console.error('Error listing users:', error);
    return NextResponse.json(
      {
        error: 'Failed to list users',
        details: error instanceof Error ? error.message : 'Unknown error'
      },
      { status: 500 }
    );
  }
}
