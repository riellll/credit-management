// Deprecated — use /api/upload instead.
// This redirect keeps existing frontend calls working during migration.
import { NextRequest, NextResponse } from 'next/server';

export async function POST(request: NextRequest) {
  const url = new URL('/api/upload', request.url);
  return NextResponse.redirect(url, { status: 307 });
}

export async function GET() {
  return NextResponse.json({ message: "Deprecated. Use POST /api/upload with a form-data 'file' field." });
}
