import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import BetterAuthUser from '@/models/BetterAuthUser';
import { claimDueRenewalReminders } from '@/services/payment.service';
import { sendRenewalReminderEmail } from '@/lib/email';
import { verifyCronSecret } from '@/lib/authz';

/**
 * Runs once a day (see vercel.json). Finds Pro passes entering the 14-day or
 * 3-day reminder window, emails each user once, and reports what happened.
 *
 * Unauthenticated by design — cron platforms can't hold a user session — so a
 * shared secret is the only gate. Without CRON_SECRET set, the route refuses
 * to run rather than silently allowing anyone who finds the URL to trigger it.
 */
export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error('billing-reminders: CRON_SECRET is not set');
    return NextResponse.json({ error: 'Cron not configured' }, { status: 500 });
  }

  const authHeader = request.headers.get('authorization');
  if (!verifyCronSecret(authHeader, cronSecret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  await connectDB();

  const due = await claimDueRenewalReminders();

  let sent = 0;
  const failures: string[] = [];

  for (const candidate of due) {
    try {
      const user = await BetterAuthUser.findById(candidate.userId).lean();
      if (!user?.email) {
        failures.push(`${candidate.userId}: no email on file`);
        continue;
      }
      await sendRenewalReminderEmail(user.email, candidate.daysBefore, candidate.expiresAt);
      sent += 1;
    } catch (error) {
      console.error(`billing-reminders: failed to email user ${candidate.userId}`, error);
      failures.push(`${candidate.userId}: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  }

  return NextResponse.json({ claimed: due.length, sent, failures });
}
