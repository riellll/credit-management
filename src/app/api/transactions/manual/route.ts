import { NextRequest, NextResponse } from 'next/server';
import { requireSession } from '@/lib/authz';
import { createManualTransactions, TransactionLimitError, type ManualTxInput } from '@/services/transaction.service';
import { transactionLimitFor } from '@/services/usage.service';
import { rowProblems } from '@/lib/import-rows';

// Manual entries are non-card spend only; credit_card comes from PDF uploads.
const VALID_TYPES = ['wallet', 'cash'] as const;

/**
 * Manual entries are typed one at a time or confirmed from AI proposals, so a
 * real request carries a handful. The cap keeps one request — including from a
 * public demo sandbox — from writing an unbounded number of rows.
 */
const MAX_MANUAL_ROWS = 100;

const PROBLEM_MESSAGES = {
  date: 'invalid date',
  title: 'description is required (200 characters max)',
  amount: 'amount must be greater than zero',
} as const;

export async function POST(request: NextRequest) {
  try {
    // The user id always comes from the session, never the request body,
    // to prevent cross-tenant writes.
    const authz = await requireSession();
    if (!authz.ok) {
      return NextResponse.json({ error: authz.message }, { status: authz.status });
    }

    const body = await request.json();
    const { transactions } = body;

    if (!Array.isArray(transactions) || transactions.length === 0) {
      return NextResponse.json({ error: 'Provide at least one transaction' }, { status: 400 });
    }
    if (transactions.length > MAX_MANUAL_ROWS) {
      return NextResponse.json(
        { error: `Add at most ${MAX_MANUAL_ROWS} transactions at a time` },
        { status: 400 }
      );
    }

    const rows: ManualTxInput[] = [];
    for (const [i, tx] of transactions.entries()) {
      const date = typeof tx?.date === 'string' ? tx.date : '';
      const description = typeof tx?.description === 'string' ? tx.description.trim() : '';
      const amount = typeof tx?.amount === 'number' ? tx.amount : Number(tx?.amount);
      const type = tx?.type;

      // Same rules as POST /api/transactions: spending is a positive amount.
      const problems = rowProblems({ date, title: description, amount });
      if (problems.length) {
        return NextResponse.json(
          { error: `Row ${i + 1}: ${PROBLEM_MESSAGES[problems[0]]}` },
          { status: 400 }
        );
      }
      if (!VALID_TYPES.includes(type)) {
        return NextResponse.json({ error: `Row ${i + 1}: invalid type` }, { status: 400 });
      }

      rows.push({ date, description, amount, type });
    }

    const userId = authz.session.user.id;
    const { groups, rowStatuses } = await createManualTransactions(rows, userId, await transactionLimitFor(userId));

    // One result per row, in the order sent. A row the user already has is not
    // an error, but the caller must not say it was added.
    return NextResponse.json(
      { success: true, results: rowStatuses.map((status) => ({ status })), groups },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof TransactionLimitError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error('Error saving manual transactions:', error);
    return NextResponse.json({ error: 'Failed to save transactions' }, { status: 500 });
  }
}
