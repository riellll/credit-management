import { NextRequest, NextResponse } from 'next/server';
import { extractText, parseTransactions } from '@/services/pdf.service';

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get('file') as File | null;

    if (!file) {
      return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });
    }

    const text = await extractText(file);
    const { transactions, statementType } = parseTransactions(text);

    return NextResponse.json({ text, transactions, statementType });
  } catch (error) {
    console.error('PDF parse error:', error);
    return NextResponse.json(
      { error: 'Failed to parse PDF', details: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}

export async function GET() {
  return NextResponse.json({ message: "Use POST with a form-data 'file' field" });
}
