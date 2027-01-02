import { NextRequest, NextResponse } from 'next/server';
import { requireSession } from '@/lib/authz';
import { createTransactions, getTransactionsByUser, deleteStatement, deleteTransaction, SaveRefusedError } from '@/services/transaction.service';
import { findCardBills } from '@/services/card-payment.service';
import { transactionLimitFor } from '@/services/usage.service';
import { isCardPayment, MAX_CARD_PAYMENTS } from '@/lib/card-bills';
import { isStatementType, STATEMENT_TYPES } from '@/lib/transactions';
import { MAX_IMPORT_ROWS, MAX_STATEMENT_NAME_LENGTH, rowProblems } from '@/lib/import-rows';

export async function POST(request: NextRequest) {
  try {
    // Always write to the caller's own account. The user id comes from the
    // session, never from the request body, to prevent cross-tenant writes.
    const authz = await requireSession();
    if (!authz.ok) {
      return NextResponse.json({ error: authz.message }, { status: authz.status });
    }

    const body = await request.json();
    const { transactions, transaction_name, statement_type, card_payments = [] } = body;

    if (!transactions || !Array.isArray(transactions)) {
      return NextResponse.json({ error: 'Invalid transactions data' }, { status: 400 });
    }

    if (!Array.isArray(card_payments) || card_payments.length > MAX_CARD_PAYMENTS) {
      return NextResponse.json(
        { error: `Card payments must be a list of at most ${MAX_CARD_PAYMENTS}` },
        { status: 400 }
      );
    }

    // The bill can be paid in a month without purchases.
    const nothingToSave = transactions.length === 0 && card_payments.length === 0;
    if (nothingToSave || transactions.length > MAX_IMPORT_ROWS) {
      return NextResponse.json(
        { error: `Send between 1 and ${MAX_IMPORT_ROWS} transactions at a time` },
        { status: 400 }
      );
    }

    // Every cell is editable in the review table, so rows are user input.
    // Reject a bad row outright: createTransactions would otherwise store a
    // missing date as today and a missing amount as ₱0.
    for (let i = 0; i < transactions.length; i++) {
      const problems = rowProblems(transactions[i] ?? {});
      if (problems.length) {
        return NextResponse.json(
          { error: `Row ${i + 1}: invalid ${problems.join(', ')}` },
          { status: 400 }
        );
      }
    }

    const badPayment = card_payments.findIndex((payment) => !isCardPayment(payment));
    if (badPayment !== -1) {
      return NextResponse.json(
        { error: `Card payment ${badPayment + 1}: invalid date or amount` },
        { status: 400 }
      );
    }

    // The source decides which account the spending is filed under, so an
    // unrecognised value is rejected rather than quietly defaulted.
    if (statement_type !== undefined && !isStatementType(statement_type)) {
      return NextResponse.json(
        { error: `Unknown statement type. Expected one of: ${STATEMENT_TYPES.join(', ')}` },
        { status: 400 }
      );
    }

    if (card_payments.length > 0 && statement_type !== 'credit_card') {
      return NextResponse.json(
        { error: 'Only a credit card statement can have card payments' },
        { status: 400 }
      );
    }

    // Refused rather than cut, so nobody's name is changed without them knowing.
    const sentName = transaction_name ?? '';
    if (typeof sentName !== 'string') {
      return NextResponse.json({ error: 'The statement name must be text' }, { status: 400 });
    }
    if (sentName.length > MAX_STATEMENT_NAME_LENGTH) {
      return NextResponse.json(
        { error: `The statement name can be at most ${MAX_STATEMENT_NAME_LENGTH} characters` },
        { status: 400 }
      );
    }

    const statementName =
      sentName.trim() || `Statement_${new Date().toISOString().split('T')[0]}`;

    const userId = authz.session.user.id;
    const source = statement_type ?? 'wallet';
    const { fingerprints, ...result } = await createTransactions(
      transactions,
      userId,
      await transactionLimitFor(userId),
      statementName,
      source
    );
    const cardBills = await findCardBills({
      userId,
      source,
      statementId: result.id,
      transactions,
      fingerprints,
      cardPayments: card_payments,
    });

    return NextResponse.json(
      {
        success: true,
        message:
          result.duplicates > 0
            ? `Saved ${result.inserted} transactions, skipped ${result.duplicates} already imported`
            : 'Transaction saved successfully',
        transaction: result,
        // Null when they could not be compared. The import itself is saved.
        card_bills: cardBills,
      },
      { status: 201, headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } }
    );
  } catch (error) {
    if (error instanceof SaveRefusedError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Error saving transaction:', error);
    return NextResponse.json(
      { error: 'Failed to save transaction' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const authz = await requireSession();
    if (!authz.ok) {
      return NextResponse.json({ error: authz.message }, { status: authz.status });
    }
    const { session } = authz;

    const body = await request.json() as { type: 'statement'; statement_id: string } | { type: 'transaction'; transaction_id: string };

    if (body.type === 'statement') {
      const deleted = await deleteStatement(body.statement_id, session.user.id);
      return NextResponse.json({ success: true, deleted }, { status: 200 });
    }

    if (body.type === 'transaction') {
      const deleted = await deleteTransaction(body.transaction_id, session.user.id);
      return NextResponse.json({ success: true, deleted }, { status: 200 });
    }

    return NextResponse.json({ error: 'Invalid delete type' }, { status: 400 });
  } catch (error) {
    console.error('Error deleting transaction:', error);
    return NextResponse.json(
      { error: 'Failed to delete' },
      { status: 500 }
    );
  }
}

export async function GET() {
  try {
    const authz = await requireSession();
    if (!authz.ok) {
      return NextResponse.json({ error: authz.message }, { status: authz.status });
    }

    const transactions = await getTransactionsByUser(authz.session.user.id);

    // Per-user data that changes on every upload or delete. With no explicit
    // directive the browser may heuristically cache this 200 and keep serving
    // a list that no longer matches the account.
    return NextResponse.json(
      { success: true, count: transactions.length, transactions },
      { status: 200, headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } }
    );
  } catch (error) {
    console.error('Error fetching transactions:', error);
    return NextResponse.json(
      { error: 'Failed to fetch transactions' },
      { status: 500 }
    );
  }
}
