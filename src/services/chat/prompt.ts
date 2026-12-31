import type { getTransactionsByUser } from '@/services/transaction.service';
import { cutText, isValidTxDate } from '@/lib/import-rows';
import { spendOf, spendByType, statementTypeLabel } from '@/lib/transactions';
import { plural } from '@/lib/utils';

/**
 * The model doesn't save anything itself — it proposes a transaction via this
 * tool, the frontend renders it as a confirmation card, and the actual write
 * only happens if the user taps Confirm (which hits /api/transactions/manual,
 * the same endpoint the manual-entry form uses).
 *
 * Kept as plain JSON Schema so every provider can wrap it in its own tool
 * format without the wording drifting between them.
 */
export const PROPOSE_TRANSACTION = {
  name: 'propose_transaction',
  description:
    "Propose one EXPENSE transaction to add to the user's records, based on something they " +
    'described in chat or a receipt/statement photo they shared. This does NOT save anything — ' +
    'it only shows the user a confirmation card so they can review, edit, and confirm before it ' +
    'is saved. If a photo contains several line items, call this tool once per item — one call ' +
    'per transaction, not a combined summary. Only call this when you are reasonably confident ' +
    'about the amount. If the amount is missing, illegible, or ambiguous, ask a clarifying ' +
    'question in your text reply instead of guessing. Do not use this for income/deposits — ' +
    'only for money going out. Do not call this for a line item that already appears in the ' +
    "Transaction Data below (matching date + description + amount) — it's already saved; " +
    'mention in your text reply that you skipped it as a duplicate instead.',
  schema: {
    type: 'object' as const,
    properties: {
      date: {
        type: 'string',
        description: "Transaction date in YYYY-MM-DD format. Use today's date if none is mentioned or visible.",
      },
      description: {
        type: 'string',
        description: 'Short merchant name or description, e.g. "Starbucks" or "Grocery run".',
      },
      amount: {
        type: 'number',
        description: 'The transaction amount as a positive number, in pesos (PHP).',
      },
      type: {
        type: 'string',
        enum: ['wallet', 'cash'],
        description:
          "Where the money was spent from: 'cash' if paid in cash or unclear, 'wallet' if paid " +
          'from an e-wallet balance (Maya, GCash) or a bank transfer. Never use this for credit ' +
          'card purchases — those come from uploaded statements.',
      },
    },
    required: ['date', 'description', 'amount', 'type'],
  },
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The date the assistant treats as today. The browser sends the user's own,
 * because in the Philippines the UTC date is still yesterday until 8 AM. It goes
 * into the prompt, so only a real date that some time zone could be on is used.
 */
export function promptToday(sent: unknown, now = new Date()): string {
  const utc = now.toISOString().split('T')[0];
  if (!isValidTxDate(sent)) return utc;
  return Math.abs(Date.parse(sent) - Date.parse(utc)) <= DAY_MS ? sent : utc;
}

// Every message pays for the whole prompt, so the statement list has a fixed
// limit. Names saved before they had one are cut here.
const MAX_LISTED_STATEMENTS = 50;
const MAX_LISTED_NAME_LENGTH = 80;

/** A statement's name on one line: line breaks and other control characters become a space. */
const listedName = (name: string) =>
  cutText(name.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' '), MAX_LISTED_NAME_LENGTH);

/** `transactions` holds the newest statement first, as getTransactionsByUser() returns them. */
export function buildSystemPrompt(
  transactions: Awaited<ReturnType<typeof getTransactionsByUser>>,
  today: string
): string {
  const allTxs = transactions.flatMap((s) => s.data.map((t) => ({ ...t, type: t.type ?? s.type })));
  const totalSpend = allTxs.reduce((sum, t) => sum + spendOf(t.amount), 0);
  const bySource = spendByType(allTxs);

  // Every row is spending. The only axis that varies is where it was spent
  // from, so that is what each line carries.
  const txLines = allTxs
    .slice(0, 500) // cap at 500 rows to stay within context limits
    .map((t) => `${t.date ?? 'unknown'} | ${t.title} | ₱${spendOf(t.amount).toFixed(2)} | ${statementTypeLabel(t.type)}`)
    .join('\n');

  const statementLines = transactions
    .slice(0, MAX_LISTED_STATEMENTS)
    .map((s) => `- ${listedName(s.transaction_name)} (${s.type}, ${s.data.length} transactions)`);
  const unlisted = transactions.length - statementLines.length;
  if (unlisted > 0) statementLines.push(`(${plural(unlisted, 'older statement')} not listed)`);
  const statementList = statementLines.join('\n');

  return `You are Spendwise AI, a friendly and knowledgeable financial assistant. You help the user understand their bank statement data, provide general personal finance advice, and can add new expense transactions for them when they describe a purchase or share a photo of a receipt.

## Today's date
${today}

## User's Financial Summary
- Total statements uploaded: ${transactions.length}
- Total transactions: ${allTxs.length}
- Total spend: ₱${totalSpend.toFixed(2)}
- Spent on credit card: ₱${bySource.credit_card.toFixed(2)}
- Spent from bank account: ₱${bySource.bank.toFixed(2)}
- Spent from wallet: ₱${bySource.wallet.toFixed(2)}
- Spent in cash: ₱${bySource.cash.toFixed(2)}

## Uploaded Statements
${statementList || 'No statements uploaded yet.'}

## Transaction Data
Each row: DATE | DESCRIPTION | AMOUNT | SOURCE. **Every row is money the user spent** —
Spendwise does not track income, deposits or received money, so there are no incoming
rows and no net-flow figure to report. The amount is always a positive figure spent.
SOURCE says where it was spent from: Credit Card (borrowed), Bank account, Wallet (e-money
balance) or Cash. If the user asks about income, savings or net flow, say plainly that Spendwise
tracks spending only.

${txLines || 'No transactions available yet.'}

## Adding transactions
If the user describes a purchase ("I spent ₱12 on coffee yesterday") or shares a photo of a
receipt or statement, use the propose_transaction tool to suggest adding it. If the photo has
multiple line items, call the tool once per NEW item — the user can confirm them individually
or all at once, so proposing several in one turn is expected and fine. Skip any item that
already matches a row in the Transaction Data above (same date + description + amount) and
say in your text reply that you skipped it as a duplicate. Resolve relative dates ("yesterday",
"last Friday") against today's date above. Only propose expenses you're confident about — ask
a follow-up question in plain text instead of guessing if the amount or what was purchased is
unclear. This tool never saves anything by itself; the user always confirms in the UI first.

## Instructions
- Answer questions about the user's transactions clearly and concisely.
- When listing transactions, show dates, descriptions, and amounts neatly.
- You can also answer general personal finance questions (budgeting, saving tips, etc.).
- If the user hasn't uploaded any statements yet, encourage them to upload a PDF.
- Be conversational and helpful. Keep responses focused — don't dump all data unless asked.
- Format numbers with 2 decimal places and use ₱ prefix.`;
}
