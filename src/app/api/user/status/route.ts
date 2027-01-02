import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/authz';
import connectDB from '@/lib/mongodb';
import BetterAuthUser from '@/models/BetterAuthUser';

export async function GET() {
  try {
    const authz = await requireSession();
    if (!authz.ok) {
      return NextResponse.json({ error: authz.message }, { status: authz.status });
    }

    // Connect to MongoDB
    await connectDB();

    // Get user from Better Auth's user collection using Mongoose model
    // The session's user id is a string representation of the ObjectId
    const user = await BetterAuthUser.findById(authz.session.user.id);

    if (!user) {
      return NextResponse.json(
        { error: 'User not found' },
        { status: 404 }
      );
    }

    return NextResponse.json(
      {
        isOnboarded: user.isOnboarded || false,
        displayName: user.displayName || user.name,
        company: user.company,
        phone: user.phone,
      },
      { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } }
    );
  } catch (error) {
    console.error('Error fetching user status:', error);
    return NextResponse.json(
      { error: 'Failed to fetch user status' },
      { status: 500 }
    );
  }
}
