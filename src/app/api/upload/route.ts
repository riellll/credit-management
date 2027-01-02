import { NextRequest, NextResponse } from 'next/server';
import { extractText, parseTransactions } from '@/services/pdf.service';
import { readBankStatement, readingDeadline, StatementTooLongError, UnreadablePageError } from '@/services/statements';
import { toUpload } from '@/services/statements/upload';
import { AccountGoneError } from '@/services/transaction.service';
import { consumeUploadQuota } from '@/services/usage.service';
import { requireSession } from '@/lib/authz';

// Seconds. A real statement takes about one.
export const maxDuration = 30;

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

export async function POST(request: NextRequest) {
  try {
    const authz = await requireSession();
    if (!authz.ok) {
      return NextResponse.json({ error: authz.message }, { status: authz.status });
    }

    // Before the body is read, so a refused request costs no parsing time.
    const quota = await consumeUploadQuota(authz.session.user.id);
    if (!quota.allowed) {
      return NextResponse.json(
        { error: quota.message },
        {
          status: 429,
          headers: {
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            'Retry-After': String(quota.retryAfterSeconds),
          },
        }
      );
    }

    const formData = await request.formData();
    const file = formData.get('file') as File | null;

    if (!file) {
      return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });
    }

    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      return NextResponse.json({ error: 'Only PDF files are supported' }, { status: 415 });
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: 'File is too large. Maximum size is 10 MB.' },
        { status: 413 }
      );
    }

    // One deadline, as some statements are read twice.
    const deadline = readingDeadline();
    const text = await extractText(file, deadline);
    const statement = await readBankStatement(new Uint8Array(await file.arrayBuffer()), text, deadline);
    const { transactions, statementType, skipped, balanceCheck } = statement ? toUpload(statement) : parseTransactions(text);

    // The raw extracted text stays on the server: the client only needs the
    // parsed rows, and echoing the whole statement back is needless exposure.
    return NextResponse.json(
      { transactions, statementType, skipped, balanceCheck },
      { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } }
    );
  } catch (error) {
    if (error instanceof AccountGoneError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status, headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } }
      );
    }
    if (error instanceof StatementTooLongError || error instanceof UnreadablePageError) {
      return NextResponse.json({ error: error.message }, { status: 422 });
    }
    console.error('PDF parse error:', error);
    return NextResponse.json(
      { error: 'Failed to parse PDF' },
      { status: 500 }
    );
  }
}

export async function GET() {
  return NextResponse.json({ message: "Use POST with a form-data 'file' field" });
}
