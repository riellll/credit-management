import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import BetterAuthUser from '@/models/BetterAuthUser';
import BetterAuthSession from '@/models/BetterAuthSession';
import BetterAuthAccount from '@/models/BetterAuthAccount';
import CardPayment from '@/models/CardPayment';
import ChatUsage from '@/models/ChatUsage';
import Transaction from '@/models/Transaction';
import { requireAdmin } from '@/lib/authz';
import { authUserIdFilter } from '@/lib/auth-user-ref';

/**
 * Deletes a user and everything they own, except their payment records: a
 * refund from PayMongo needs the row, and it is the only record of the sale.
 *
 * An id with no user still succeeds. Users deleted before this route removed
 * transactions and counters left theirs behind, and calling it again with the
 * old id clears them.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ userId: string }> }
) {
  try {
    const authz = await requireAdmin();
    if (!authz.ok) {
      return NextResponse.json({ error: authz.message }, { status: authz.status });
    }

    // Lower case because transactions and counters store the id as plain text: in
    // capitals it would match the user but none of their rows. The shape check
    // also keeps out the shared AI counters, which sit in the same collection
    // under names like `__free_global__`.
    const userId = (await params).userId.toLowerCase();

    if (!/^[0-9a-f]{24}$/.test(userId)) {
      return NextResponse.json(
        { error: 'Invalid user ID' },
        { status: 400 }
      );
    }

    // Connect to MongoDB
    await connectDB();

    // Sessions go first, so the person cannot start a new request while their
    // rows are being deleted. An import already running can still save its rows
    // afterwards; calling this route again clears them.
    //
    // Native collection, not the model: Better Auth stores `userId` in
    // session/account as an ObjectId, and the model would cast the query to a
    // string that matches nothing — see authUserIdFilter.
    const sessionResult = await BetterAuthSession.collection.deleteMany({ userId: authUserIdFilter(userId) });

    const [transactionResult, cardPaymentResult, counterResult] = await Promise.all([
      Transaction.deleteMany({ user_id: userId }),
      CardPayment.deleteMany({ user_id: userId }),
      ChatUsage.deleteMany({ user_id: userId }),
    ]);

    const accountResult = await BetterAuthAccount.collection.deleteMany({ userId: authUserIdFilter(userId) });

    // The user goes last so a failure above can simply be retried. Deleting it
    // first could strand its account row, and a stranded row blocks that person
    // from ever signing in with Google again.
    const userResult = await BetterAuthUser.findByIdAndDelete(userId);

    return NextResponse.json({
      success: true,
      message: 'User deleted successfully',
      userId: userId,
      deleted: {
        user: userResult ? 1 : 0,
        sessions: sessionResult.deletedCount,
        accounts: accountResult.deletedCount,
        transactions: transactionResult.deletedCount,
        cardPayments: cardPaymentResult.deletedCount,
        counters: counterResult.deletedCount,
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

