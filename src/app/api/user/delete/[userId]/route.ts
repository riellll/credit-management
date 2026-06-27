import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import BetterAuthUser from '@/models/BetterAuthUser';
import BetterAuthSession from '@/models/BetterAuthSession';
import BetterAuthAccount from '@/models/BetterAuthAccount';
import { requireAdmin } from '@/lib/authz';

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ userId: string }> }
) {
  try {
    const authz = await requireAdmin();
    if (!authz.ok) {
      return NextResponse.json({ error: authz.message }, { status: authz.status });
    }

    const { userId } = await params;

    if (!userId) {
      return NextResponse.json(
        { error: 'User ID is required' },
        { status: 400 }
      );
    }

    // Connect to MongoDB
    await connectDB();

    // Delete from Better Auth 'user' collection using Mongoose model
    const userResult = await BetterAuthUser.findByIdAndDelete(userId);

    // Delete all sessions for this user using Mongoose model
    // userId in session/account collections is stored as string
    const sessionResult = await BetterAuthSession.deleteMany({ userId: userId });

    // Delete all accounts for this user using Mongoose model
    const accountResult = await BetterAuthAccount.deleteMany({ userId: userId });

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

