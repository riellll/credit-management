import { cutText, MAX_TITLE_LENGTH } from '@/lib/import-rows';
import type { ParsedTransaction, ParseResult, SkippedRow } from '@/services/pdf.service';
import type { BankStatement } from './index';

/**
 * Wording of rows that may be a move between the user's own accounts. A cash
 * withdrawal is one, as cash spending is recorded by itself. GCash writes a
 * transfer to a bank as "Sent GCash to … with account ending in".
 */
const TRANSFER = /\btransfers?\b|\bwith account ending in\b|\bremittance\b|\binsta ?pay\b|\bpeso ?net\b|\bcard payment\b|\bpayment\b.*\bcredit card\b|\bwithdraw(?:al)?\b/i;
const WALLET = /\b(?:gcash|g-?xchange|maya|paymaya|grab ?pay|shopee ?pay|coins\.ph|e-?wallet)\b/i;
/** What the bank charges for a transfer is spending. */
const FEE = /\b(?:fee|charge)s?\b/i;

const mayBeTransfer = (title: string, isWallet: boolean) =>
  !FEE.test(title) && (TRANSFER.test(title) || (!isWallet && WALLET.test(title)));

/** What an upload keeps of a statement: the spending, and what was left out of it. */
export function toUpload(statement: BankStatement): ParseResult {
  const isWallet = statement.bank === 'gcash';
  const transactions: ParsedTransaction[] = [];
  const skipped: SkippedRow[] = [];

  for (const { date, description, direction, amount, addsUp } of statement.rows) {
    const title = cutText(description, MAX_TITLE_LENGTH) || 'Bank transaction';
    const mismatch = addsUp === false ? { balanceMismatch: true } : {};
    if (direction === 'in') {
      skipped.push({ date, title, amount, reason: 'incoming', ...mismatch });
    } else {
      const transfer = mayBeTransfer(title, isWallet) ? { mayBeTransfer: true } : {};
      transactions.push({ date, post: null, title, amount, ...mismatch, ...transfer });
    }
  }

  const checked = statement.rows.filter((row) => row.addsUp !== null);
  return {
    transactions,
    statementType: isWallet ? 'wallet' : 'bank',
    skipped,
    balanceCheck: {
      rows: statement.rows.length,
      checked: checked.length,
      matching: checked.filter((row) => row.addsUp).length,
      complete: statement.complete,
    },
  };
}
