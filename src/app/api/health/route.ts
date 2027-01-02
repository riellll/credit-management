import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import connectDB from '@/lib/mongodb';
import { isProtected, UNIQUE_INDEXES } from '@/lib/unique-indexes.mjs';

// Without this the answer could be made once, during the build.
export const dynamic = 'force-dynamic';

/** The driver itself waits 30 seconds for a database that does not answer. */
const TIMEOUT_MS = 5000;

async function unprotectedCollections(): Promise<string[]> {
  await connectDB();
  const found = await Promise.all(
    UNIQUE_INDEXES.map(async ({ collection, key }) => {
      const indexes = await mongoose.connection.collection(collection).indexes();
      return isProtected(indexes, key) ? [] : [collection];
    })
  );
  return found.flat();
}

/**
 * Whether the database has every unique index that the app depends on. Asked
 * after each release, and open to anyone, so the answer never says what is
 * wrong. That goes to the server log.
 */
export async function GET() {
  let timer: NodeJS.Timeout | undefined;
  try {
    const missing = await Promise.race([
      unprotectedCollections(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer within ${TIMEOUT_MS} ms`)), TIMEOUT_MS);
      }),
    ]);
    if (missing.length) throw new Error(`no unique index on ${missing.join(', ')}`);

    // Kept by the host for a minute, so that asking often does not reach the
    // database each time.
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'public, max-age=0, s-maxage=60' } });
  } catch (error) {
    console.error('health:', error);
    return NextResponse.json({ ok: false }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  } finally {
    clearTimeout(timer);
  }
}
