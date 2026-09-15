import { Resend } from 'resend';

function client(): Resend {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    throw new Error('RESEND_API_KEY is not set');
  }
  return new Resend(apiKey);
}

function fromAddress(): string {
  return process.env.RESEND_FROM_EMAIL ?? 'Spendwise <billing@spendwise.app>';
}

/** Sends the "your Pro pass is about to expire" nudge, at 14 or 3 days out. */
export async function sendRenewalReminderEmail(
  to: string,
  daysLeft: 14 | 3,
  expiresAt: Date
): Promise<void> {
  const expiryDate = expiresAt.toLocaleDateString('en-PH', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL ?? '').replace(/\/$/, '');

  await client().emails.send({
    from: fromAddress(),
    to,
    subject:
      daysLeft === 14
        ? `Your Spendwise Pro pass expires in 14 days`
        : `Your Spendwise Pro pass expires in 3 days`,
    text: [
      `Your Spendwise Pro pass expires on ${expiryDate} (${daysLeft} days from now).`,
      '',
      `Renewing before then extends your Pro pass by another 365 days on top of what's left — nothing is lost. If it lapses, your account simply drops to the Free plan's AI message limits; your data, transactions, and everything else stay exactly as they are.`,
      '',
      baseUrl ? `Renew here: ${baseUrl}/billing` : 'Renew from the Billing page in Spendwise.',
    ].join('\n'),
  });
}
