import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { auth } from '@/lib/auth';
import connectDB from '@/lib/mongodb';
import mongoose from 'mongoose';
import { ObjectId } from 'mongodb';

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Get session from Better Auth
  const session = await auth.api.getSession({
    headers: request.headers,
  });

  // Public routes that don't require authentication
  // NOTE: /api/webhooks/* and /api/cron/* must stay public — PayMongo and the
  // Vercel Cron scheduler both call these with no session, so requiring one
  // here would redirect every call to /login. Each authenticates the caller
  // itself instead: webhooks verify the provider's request signature, cron
  // routes check a shared CRON_SECRET.
  const isPublicRoute = pathname.startsWith('/login') ||
                        // Entry point for demo sandboxes. It has to be reachable
                        // without a session — creating one is the whole point —
                        // and it does its own session and kill-switch checks
                        // before anything is created.
                        pathname.startsWith('/demo') ||
                        pathname.startsWith('/privacy') ||
                        pathname.startsWith('/terms') ||
                        pathname.startsWith('/api/auth') ||
                        pathname.startsWith('/api/webhooks') ||
                        pathname.startsWith('/api/cron') ||
                        pathname.startsWith('/_next') ||
                        pathname.startsWith('/favicon.ico');

  // If accessing a public route, allow
  if (isPublicRoute) {
    // If authenticated user tries to access login, redirect to home
    if (pathname.startsWith('/login') && session) {
      return NextResponse.redirect(new URL('/', request.url));
    }
    return NextResponse.next();
  }

  // For protected routes, check authentication
  if (!session) {
    // Not authenticated, redirect to login
    return NextResponse.redirect(new URL('/login', request.url));
  }

  // User is authenticated, check onboarding status using native MongoDB driver
  // This avoids Mongoose schema conflicts with Better Auth
  // Only check onboarding for non-API routes and non-onboarding pages
  if (!pathname.startsWith('/api') && !pathname.startsWith('/onboarding')) {
    try {
      await connectDB();
      const db = mongoose.connection.db;
      if (db) {
        const userCollection = db.collection('user');
        const user = await userCollection.findOne({ _id: new ObjectId(session.user.id) });

        if (user && !user.isOnboarded) {
          // User needs onboarding, redirect to onboarding page
          return NextResponse.redirect(new URL('/onboarding', request.url));
        }
      }
    } catch (error) {
      console.error('Error checking onboarding status in middleware:', error);
      // On database error, redirect to onboarding to be safe
      return NextResponse.redirect(new URL('/onboarding', request.url));
    }
  }

  // If accessing onboarding page but already onboarded, redirect to home
  if (pathname.startsWith('/onboarding')) {
    try {
      await connectDB();
      const db = mongoose.connection.db;
      if (db) {
        const userCollection = db.collection('user');
        const user = await userCollection.findOne({ _id: new ObjectId(session.user.id) });

        if (user && user.isOnboarded) {
          return NextResponse.redirect(new URL('/', request.url));
        }
      }
    } catch (error) {
      console.error('Error checking onboarding status in middleware:', error);
      // On error, allow access to onboarding page
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Match all request paths except static files and images
     */
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
  runtime: 'nodejs', // Use Node.js runtime to support MongoDB/Mongoose
};
