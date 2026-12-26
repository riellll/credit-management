import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import BetterAuthUser from '@/models/BetterAuthUser';
import BetterAuthSession from '@/models/BetterAuthSession';
import BetterAuthAccount from '@/models/BetterAuthAccount';
import Transaction from '@/models/Transaction';
import ChatUsage from '@/models/ChatUsage';
import { requireAdmin } from '@/lib/authz';
import { authUserIdFilter } from '@/lib/auth-user-ref';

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

    // Native collection, not the model: Better Auth stores `userId` in
    // session/account as an ObjectId, and the model would cast the query to a
    // string that matches nothing — see authUserIdFilter.
    const accountResult = await BetterAuthAccount.collection.deleteMany({ userId: authUserIdFilter(userId) });
    const sessionResult = await BetterAuthSession.collection.deleteMany({ userId: authUserIdFilter(userId) });

    // The user goes last so a failure above can simply be retried. Deleting it
    // first could strand its account row, and a stranded row blocks that person
    // from ever signing in with Google again.
    const userResult = await BetterAuthUser.findByIdAndDelete(userId);

    // Transaction/ChatUsage key off the plain string userId (not an
    // ObjectId), same as purgeDemoUser in demo.service.ts. Without this, an
    // admin-deleted user's spending history stayed in the database forever,
    // orphaned under a user_id nothing else references.
    const transactionResult = await Transaction.deleteMany({ user_id: userId });
    const chatUsageResult = await ChatUsage.deleteMany({ user_id: userId });

    return NextResponse.json({
      success: true,
      message: 'User deleted successfully',
      userId: userId,
      deleted: {
        user: userResult ? 1 : 0,
        sessions: sessionResult.deletedCount,
        accounts: accountResult.deletedCount,
        transactions: transactionResult.deletedCount,
        chatUsage: chatUsageResult.deletedCount,
      },
    });
  } catch (error) {
    console.error('Error deleting user:', error);
    return NextResponse.json(
      {
        error: 'Failed to delete user'
      },
      { status: 500 }
    );
  }
}

