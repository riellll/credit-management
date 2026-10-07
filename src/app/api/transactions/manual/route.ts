import { NextRequest, NextResponse } from 'next/server';
import { requireSession } from '@/lib/authz';
import { createManualTransactions, type ManualTxInput } from '@/services/transaction.service';

// Manual entries are non-card spend only; credit_card comes from PDF uploads.
const VALID_TYPES = ['wallet', 'cash'] as const;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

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

    const rows: ManualTxInput[] = [];
    for (const [i, tx] of transactions.entries()) {
      const date = typeof tx?.date === 'string' ? tx.date : '';
      const description = typeof tx?.description === 'string' ? tx.description.trim() : '';
      const amount = typeof tx?.amount === 'number' ? tx.amount : Number(tx?.amount);
      const type = tx?.type;

      if (!DATE_RE.test(date) || Number.isNaN(new Date(date).getTime())) {
        return NextResponse.json({ error: `Row ${i + 1}: invalid date` }, { status: 400 });
      }
      if (!description) {
        return NextResponse.json({ error: `Row ${i + 1}: description is required` }, { status: 400 });
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        return NextResponse.json({ error: `Row ${i + 1}: amount must be greater than 0` }, { status: 400 });
      }
      if (!VALID_TYPES.includes(type)) {
        return NextResponse.json({ error: `Row ${i + 1}: invalid type` }, { status: 400 });
      }

      rows.push({ date, description, amount, type });
    }

    const groups = await createManualTransactions(rows, authz.session.user.id);

    return NextResponse.json(
      { success: true, message: 'Transactions saved successfully', groups },
      { status: 201 }
    );
  } catch (error) {
    console.error('Error saving manual transactions:', error);
    return NextResponse.json(
      { error: 'Failed to save transactions', details: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
