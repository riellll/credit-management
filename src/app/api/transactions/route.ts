import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import Transaction from '@/models/Transaction';

export async function POST(request: NextRequest) {
  try {
    // Connect to MongoDB
    await connectDB();

    // Parse request body
    const body = await request.json();
    const { transactions, user_id, transaction_name } = body;

    // Validate required fields
    if (!transactions || !Array.isArray(transactions)) {
      return NextResponse.json(
        { error: 'Invalid transactions data' },
        { status: 400 }
      );
    }

    if (!user_id) {
      return NextResponse.json(
        { error: 'User ID is required' },
        { status: 400 }
      );
    }

    // Generate auto transaction name if not provided
    const finalTransactionName =
      transaction_name || `Statement_${new Date().toISOString().split('T')[0]}`;

    // Stringify the transactions array
    const dataString = JSON.stringify(transactions);

    // Create new transaction document
    const newTransaction = await Transaction.create({
      data: dataString,
      user_id,
      transaction_name: finalTransactionName,
    });

    return NextResponse.json(
      {
        success: true,
        message: 'Transaction saved successfully',
        transaction: {
          id: newTransaction._id,
          transaction_name: newTransaction.transaction_name,
          createdAt: newTransaction.createdAt,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error('Error saving transaction:', error);
    return NextResponse.json(
      { error: 'Failed to save transaction', details: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}

export async function GET() {
  try {
    // Connect to MongoDB
    await connectDB();

    // Get session from Better Auth
    const { auth } = await import('@/lib/auth');
    const { headers } = await import('next/headers');

    const session = await auth.api.getSession({
      headers: await headers(),
    });

    if (!session) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    // Fetch all transactions for the logged-in user
    const transactions = await Transaction.find({ user_id: session.user.id }).sort({ createdAt: -1 });

    // Parse the stringified data back to JSON
    const parsedTransactions = transactions.map((tx) => ({
      id: tx._id,
      data: JSON.parse(tx.data),
      user_id: tx.user_id,
      transaction_name: tx.transaction_name,
      createdAt: tx.createdAt,
      updatedAt: tx.updatedAt,
    }));

    return NextResponse.json(
      {
        success: true,
        count: parsedTransactions.length,
        transactions: parsedTransactions,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Error fetching transactions:', error);
    return NextResponse.json(
      { error: 'Failed to fetch transactions', details: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
