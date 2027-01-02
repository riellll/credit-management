import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import connectDB from '@/lib/mongodb';
import { isProtected, UNIQUE_INDEXES } from '@/lib/unique-indexes.mjs';

// Without this the answer could be made once, during the build.
export const dynamic = 'force-dynamic';

/** The driver itself waits 30 seconds for a database that does not answer. */
const TIMEOUT_MS = 5000;
const KEEP_MS = 60_000;

// The host keeps an answer per address, so a different `?n=` each time would
// still get here. This bounds what then reaches the database.
let goodUntil = 0;
let running: Promise<void> | null = null;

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

/** Throws when an index is missing, or the database does not answer in time. */
async function lookUp(): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const missing = await Promise.race([
      unprotectedCollections(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer within ${TIMEOUT_MS} ms`)), TIMEOUT_MS);
      }),
    ]);
    if (missing.length) throw new Error(`no unique index on ${missing.join(', ')}`);
    goodUntil = Date.now() + KEEP_MS;
  } catch (error) {
    console.error('health:', error);
    throw error;
  } finally {
    clearTimeout(timer);
    running = null;
  }
}

/**
 * Whether the database has every unique index that the app depends on. Asked
 * after each release, and open to anyone, so the answer never says what is
 * wrong. That goes to the server log.
 *
 * A good answer is kept for a minute, here and by the host. A bad one never is.
 */
export async function GET() {
  try {
    if (Date.now() >= goodUntil) await (running ??= lookUp());
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'public, max-age=0, s-maxage=60' } });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
