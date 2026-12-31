import type { StatementType } from '@/lib/transactions';
import { checkDeadline, MAX_PAGES, openPdf, readingDeadline, StatementTooLongError, type PdfPage } from '@/services/statements/layout';

// Single source of truth for statement/source types lives in @/lib/transactions.
export type { StatementType };

/** A spending row. `amount` is a positive magnitude — money the user spent. */
export type ParsedTransaction = {
  date?: string | null;
  post?: string | null;
  title: string;
  amount?: number | null;
  /** The amount does not lead from the previous printed balance to this one. */
  balanceMismatch?: boolean;
  /** Worded like a move between the user's own accounts. */
  mayBeTransfer?: boolean;
};

/** A row that moved money but is not spending. */
export type SkippedRow = {
  date: string | null;
  title: string;
  amount: number;
  reason: 'payment' | 'refund' | 'incoming';
  balanceMismatch?: boolean;
};

/** How the rows of a statement compare with the balances printed on it. */
export type BalanceCheck = {
  /** Every row on the statement, money received too. */
  rows: number;
  /** Rows with a balance before them to check against. */
  checked: number;
  matching: number;
  /** False when a row is known to be missing. */
  complete: boolean;
};

export type ParseResult = {
  transactions: ParsedTransaction[];
  statementType: StatementType;
  /** Surfaced to the user so a skipped row never looks like a parser miss. */
  skipped: SkippedRow[];
  /** Only for statements read by src/services/statements, which print a balance on every row. */
  balanceCheck?: BalanceCheck;
};

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function normalizeAmount(raw: string): number | null {
  if (!raw) return null;
  // Preserve leading "- " (space-separated negative used by Maya statements)
  const isNegative = /^-\s/.test(raw);
  let t = raw.replace(/[^\d\-,.()]/g, '').trim();
  const paren = /^\((.*)\)$/.exec(t);
  if (paren) t = '-' + paren[1];
  t = t.replace(/\s+/g, '').replace(/,/g, '');
  // Strip any stray leading dash then re-apply if negative
  t = t.replace(/^-/, '');
  if (isNegative) t = '-' + t;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function findAmountMatches(s: string): { raw: string; index: number }[] {
  // Match optional "- " (space-separated sign) followed by the number. The last
  // part steps over digits that are not an amount.
  const re = /((?:-\s?)?\(?\d(?:[,\d]*\d)?\.\d{2}\)?)|\d[,\d]*/g;
  const out: { raw: string; index: number }[] = [];
  let m;
  while ((m = re.exec(s)) !== null) {
    if (m[1]) out.push({ raw: m[1], index: m.index });
  }
  return out;
}

function findDateTokens(s: string): string[] {
  const re = /(\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b(?:\s*\d{4})?)/ig;
  const out: string[] = [];
  let m;
  while ((m = re.exec(s)) !== null) out.push(m[1]);
  return out;
}

function resolvePartialDate(
  token: string | null,
  billingRange?: { start: Date; end: Date }
): string | null {
  if (!token) return null;
  const parts = token.trim().split(/\s+/);
  const day = Number(parts[0]);
  const monStr = (parts[1] || '').slice(0, 3).toLowerCase();
  let year = parts[2] ? Number(parts[2]) : null;
  if (!isFinite(day) || !(monStr in MONTHS)) return null;
  if (!year && billingRange) {
    const candidateYear = billingRange.start.getFullYear();
    const candidate = new Date(candidateYear, MONTHS[monStr] - 1, day);
    const candidate2 = new Date(candidateYear + 1, MONTHS[monStr] - 1, day);
    if (candidate >= billingRange.start && candidate <= billingRange.end) year = candidateYear;
    else if (candidate2 >= billingRange.start && candidate2 <= billingRange.end) year = candidateYear + 1;
    else year = candidateYear;
  }
  if (!year) year = new Date().getFullYear();
  const mm = MONTHS[monStr];
  return `${year}-${String(mm).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function extractBillingRange(text: string): { start: Date; end: Date } | undefined {
  const re = /(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?:\s+\d{4})?)\s*(?:to|-|–)\s*(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?:\s+\d{4})?)/i;
  const m = re.exec(text);
  if (!m) return undefined;
  const parse = (s: string) => {
    if (!/20\d{2}/.test(s)) s = s + ` ${new Date().getFullYear()}`;
    return new Date(s);
  };
  try {
    const a = parse(m[1]);
    const b = parse(m[2]);
    if (isNaN(a.getTime()) || isNaN(b.getTime())) return undefined;
    return { start: a, end: b };
  } catch {
    return undefined;
  }
}

function extractTransactionsText(fullText: string): string {
  let text = fullText;
  const txIdx = text.search(/\bTransactions\b/i);
  if (txIdx >= 0) text = text.slice(txIdx);
  // Card rows extract as description+amount+date+postdate with no separators:
  // "BILL PAYMENT- 1,234.50" + "9 Feb" + "10 Feb" arrives as
  // "BILL PAYMENT- 1,234.509 Feb10 Feb". Split the amount from the day that
  // follows it, or findDateTokens sees no word boundary before the 9, misses
  // the transaction date entirely, and falls back to the posting date — while
  // the orphaned day stays glued to the description.
  text = text.replace(/(\.\d{2})(?=\d)/g, '$1 ');
  text = text.replace(/(\d)(?=(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec))/ig, '$1 ');
  text = text.replace(/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?=(\d))/ig, '$1 ');
  text = text.replace(/[ \t]+/g, ' ');
  return text;
}

const MON = 'Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec';

/**
 * Lines that belong to the statement's furniture rather than to a transaction.
 *
 * The section header ("Transactions") and the billing-range line beneath it
 * ("28 Jan 2026 to 27 Feb 2026") carry no amount, so without this they buffer
 * and merge into the first real transaction on every page — gluing
 * "Transactions to " onto the merchant name and, worse, handing
 * findDateTokens the range's start date, which then wins as the transaction
 * date. A 25 Feb charge on page 2 landed on 28 Jan that way.
 */
const NOISE_LINE = [
  /^Page\s*\d+/i,
  /Statement of Account/i,
  /Billing date/i,
  /^Transactions$/i,
  new RegExp(`^\\d{1,2}\\s+(?:${MON})\\s*(?:\\d{4})?\\s*(?:to|-|–|—)\\s*\\d{1,2}\\s+(?:${MON})\\s*(?:\\d{4})?$`, 'i'),
  /^Date\s+Posted\s+Description/i,
  /^Amount in [A-Z]{3}$/i,
  // A foreign-currency charge prints the original amount on its own line
  // between the merchant and the peso figure:
  //
  //   WISPR WISPRFLOW.AI US
  //   144.00 U.S.DOLLARS      <- this line
  //   8,958.235 Aug6 Aug
  //
  // Left in, it closes the block early: the row was recorded as US$144.00
  // with no date, and the ₱8,958.23 it actually cost was dropped. Requiring
  // the trailing token to be all-caps keeps it clear of real rows, which end
  // in mixed-case dates.
  /^[\d,]+\.\d{2}\s+[A-Z][A-Z.]*(?:\s+[A-Z.]+)*$/,
];

function isNoiseLine(line: string): boolean {
  return NOISE_LINE.some((re) => re.test(line));
}

function buildBlocksFromText(text: string): string[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const blocks: string[] = [];
  let buffer: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isNoiseLine(line)) {
      continue;
    }
    buffer.push(line);
    const amountMatches = findAmountMatches(line);
    const rawNext = lines[i + 1] ?? '';
    const nextLine = isNoiseLine(rawNext) ? '' : rawNext;
    const nextHasAmount = nextLine ? findAmountMatches(nextLine).length > 0 : false;

    if (amountMatches.length > 0) {
      blocks.push(buffer.join('\n'));
      buffer = [];
    } else if (nextHasAmount) {
      buffer.push(nextLine);
      blocks.push(buffer.join('\n'));
      buffer = [];
      i++;
    }
  }

  if (buffer.length) blocks.push(buffer.join('\n'));
  return blocks;
}

/** Far more dates than a row has, which is two. */
const MAX_DATES_REMOVED = 1000;

function parseBlocksToTransactions(
  blocks: string[],
  billingRange?: { start: Date; end: Date }
): ParsedTransaction[] {
  const parsed: ParsedTransaction[] = [];

  for (const block of blocks) {
    if (/^(Page|Statement of Account|Billing date|Maya Black Credit Card|Maya Black CC|Page \d+ of)/i.test(block)) continue;
    if (!/[A-Za-z]/.test(block)) continue;

    const amounts = findAmountMatches(block);
    if (!amounts.length) continue;

    const chosenAmountRaw = amounts[amounts.length - 1].raw;
    const amount = normalizeAmount(chosenAmountRaw);

    const dateTokens = findDateTokens(block);
    const txnToken = dateTokens.length >= 1 ? dateTokens[0] : null;
    const postToken = dateTokens.length >= 2 ? dateTokens[dateTokens.length - 1] : (dateTokens.length === 1 ? dateTokens[0] : null);
    const date = txnToken ? resolvePartialDate(txnToken, billingRange) : null;
    const post = postToken ? resolvePartialDate(postToken, billingRange) : null;

    let title = block;
    for (const a of amounts) title = title.replace(a.raw, ' ');
    for (const d of dateTokens.slice(0, MAX_DATES_REMOVED)) title = title.replace(d, ' ');
    title = title.replace(/[\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    title = title.replace(/^\-+\s*/, '').replace(/\s*\-+$/, '');

    if (!title || /^PHP$/i.test(title) || title.length < 2) continue;

    parsed.push({ date, post, title, amount });
  }

  return parsed;
}

/** Far more than a real statement has, whose lines are under 100 characters. */
const MAX_TEXT_LENGTH = 500_000;
const MAX_LINE_LENGTH = 1000;

/**
 * The text of one page, joined exactly as pdf-parse does it by default, as the
 * readers below depend on that. Throws once it is longer than `max`.
 */
async function pageText(page: PdfPage, max: number): Promise<string> {
  const { items } = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false });
  let text = '';
  let lastY: number | undefined;
  for (const { str, transform } of items) {
    text += !lastY || lastY === transform[5] ? str : `\n${str}`;
    lastY = transform[5];
    if (text.length > max) throw new StatementTooLongError();
  }
  if (text.split(/\r?\n/).some((line) => line.length > MAX_LINE_LENGTH)) {
    throw new StatementTooLongError(
      'This PDF has a line of text that is too long to read. Check that it is a bank statement, or import a CSV instead.'
    );
  }
  return text;
}

/**
 * Throws a StatementTooLongError when the PDF has more pages or text than any
 * statement, or is not read by the deadline, rather than leave out a part of it.
 */
export async function extractText(file: File, deadline = readingDeadline()): Promise<string> {
  let length = 0;
  let tooLong: StatementTooLongError | null = null;
  const { text, numpages } = await openPdf(new Uint8Array(await file.arrayBuffer()), {
    max: MAX_PAGES,
    pagerender: async (page) => {
      // pdf-parse goes through every page, but these are no longer read.
      if (tooLong) return '';
      try {
        checkDeadline(deadline);
        const text = await pageText(page, MAX_TEXT_LENGTH - length);
        length += text.length;
        return text;
      } catch (error) {
        if (error instanceof StatementTooLongError) tooLong = error;
        throw error;
      }
    },
  });
  if (tooLong) throw tooLong;
  if (numpages > MAX_PAGES) throw new StatementTooLongError();
  return text;
}

/**
 * Which source the statement came from.
 *
 * Card is tested first and on card-only evidence. The previous rule also
 * accepted "billing date" and "statement of account", which appear on wallet
 * statements and utility bills too, so it claimed credit_card for almost any
 * PDF. A wrong answer here is not cosmetic: it decides which account the
 * spending is filed under, and the user can correct it in the upload modal.
 */
function detectStatementType(text: string): StatementType {
  const CARD = /\bcredit card\b|\bmaya black\b|\bcard number\b|\bcredit limit\b|\bcash advance limit\b|\bminimum amount due\b|\btotal amount due\b/i;
  const WALLET = /\bwallet\b|\be-?money\b|\bgcash\b|\bcash\s?-?\s?in\b|\bcash\s?-?\s?out\b|\bload\s+purchase\b|\bsend money\b/i;
  const CASH = /\bcash statement\b|\bcash log\b|\bcash expenses?\b/i;

  if (CARD.test(text)) return "credit_card";
  if (WALLET.test(text)) return "wallet";
  if (CASH.test(text)) return "cash";
  return "wallet";
}

/**
 * Rows that move money but are not spending.
 *
 * Paying the card bill is a transfer between the user's own accounts: the
 * purchases already recorded where the money went, and counting the payment
 * too charges the same pesos twice — once at the swipe, again at settlement,
 * usually in a different month. Refunds are money coming back, which Spendwise
 * does not model. Both are reported rather than dropped in silence.
 */
const PAYMENT_DESC = /\b(bill\s*payment|payment\s*-?\s*thank\s*you|payment\s*received|auto\s*-?\s*debit\s*payment|card\s*payment|settlement)\b/i;
const REFUND_DESC = /\b(refund|reversal|reversed|charge\s*back|chargeback|credit\s*adjustment|rebate)\b/i;

function classifyRow(
  tx: ParsedTransaction,
  statementType: StatementType
): SkippedRow['reason'] | null {
  if (PAYMENT_DESC.test(tx.title)) return 'payment';
  if (REFUND_DESC.test(tx.title)) return 'refund';
  // On a card statement the bank prints purchases positive and anything
  // credited back to the card negative. A negative row is therefore never
  // spending, whatever it calls itself. One that does not name itself a
  // payment is a merchant credit — a return or refund — which is how a
  // reversed TikTok order arrives, under the merchant's own name.
  if (statementType === 'credit_card' && (tx.amount ?? 0) < 0) return 'refund';
  return null;
}

/**
 * Maya wallet statements, which share almost nothing with the card format.
 *
 * Each transaction is two lines:
 *
 *   6 Jul 2026 Purchased A1B2C3D4E5F6 -PHP 120.50 PHP 980.25
 *   10:16:15 AM Pay with PayMaya Wallet QR On Us
 *
 * Three things break the card parser here. Amounts are `PHP`-prefixed with the
 * sign *outside* the number (`-PHP 120.50`), so the generic matcher reads them
 * as positive. Every row carries a second amount — the running balance — and
 * the card parser takes the last amount on a line, which is always that
 * balance rather than the transaction. And because the detail sits on its own
 * line, block buffering pairs each row with the previous row's text.
 *
 * Sign here is unambiguous and is the whole classification: a negative row is
 * outgoing (spending), a positive one is money received, which Spendwise does
 * not track.
 */
const WALLET_DATE = new RegExp(`^\\d{1,2}\\s+(?:${MON})\\s+\\d{4}$`, 'i');
// The lookbehinds in these patterns do not change what matches. They keep the
// reading time in step with the length of the line.
/** "PurchasedA1B2C3D4E5F6" — kind and reference ID run together. */
const WALLET_KIND_REF = /^(.+?)(?<=\S)\s*(?<=^.|[^0-9A-F])([0-9A-F]{8,})$/;
/** "-PHP 120.50PHP 980.25" — the transaction amount, then the running balance. */
const WALLET_AMOUNTS = /^(-?)PHP\s?([\d,]+\.\d{2})PHP\s?[\d,]+\.\d{2}$/;
/** "Pay with PayMaya Wallet Bills Pay10:31:06 AM" — detail then timestamp. */
const WALLET_DETAIL = /^(.+?)(?<=\S)\s*\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)$/i;

/** True when the text carries the Maya wallet statement's column layout. */
function looksLikeWalletStatement(text: string): boolean {
  return /running balance/i.test(text) && /-?PHP\s?[\d,]+\.\d{2}/.test(text);
}

function parseWalletStatement(text: string): { transactions: ParsedTransaction[]; skipped: SkippedRow[] } {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const transactions: ParsedTransaction[] = [];
  const skipped: SkippedRow[] = [];

  for (let i = 0; i < lines.length; i++) {
    if (!WALLET_DATE.test(lines[i])) continue;

    // Walk forward for this record's other three lines. A small window rather
    // than fixed offsets, so an extra wrapped line doesn't derail the record.
    let kind = '';
    let amountsAt = -1;
    for (let j = i + 1; j < Math.min(i + 5, lines.length); j++) {
      const amounts = WALLET_AMOUNTS.exec(lines[j]);
      if (amounts) { amountsAt = j; break; }
      const kindRef = WALLET_KIND_REF.exec(lines[j]);
      if (kindRef) kind = kindRef[1].trim();
    }
    if (amountsAt === -1) continue;

    const [, sign, rawAmount] = WALLET_AMOUNTS.exec(lines[amountsAt])!;
    const date = resolvePartialDate(lines[i]);
    const amount = Number(rawAmount.replace(/,/g, ''));
    if (!Number.isFinite(amount)) continue;

    const detailMatch = WALLET_DETAIL.exec(lines[amountsAt + 1] ?? '');
    const detail = detailMatch ? detailMatch[1].trim() : '';
    const title = [kind, detail].filter(Boolean).join(' — ') || 'Wallet transaction';

    if (sign !== '-') {
      // Money arriving. Spendwise has no income concept, so it is reported
      // rather than stored — otherwise a ₱20,000 deposit reads as a purchase.
      skipped.push({ date, title, amount, reason: 'incoming' });
      continue;
    }

    // Note: a card settlement paid from this wallet is indistinguishable from
    // any other Bills Pay row — Maya writes them identically — so it is
    // imported as spending like the rest. If the user also uploads the card
    // statement covering the same dates, that one payment is counted twice.
    // Deliberately left alone: the user renames rows at import, and can
    // delete one afterwards. See the spending model notes in CLAUDE.md.
    transactions.push({ date, post: null, title, amount });
  }

  return { transactions, skipped };
}

export function parseTransactions(text: string): ParseResult {
  const statementType = detectStatementType(text);

  // The two Maya formats have nothing structural in common, so they get their
  // own readers rather than one set of regexes stretched across both.
  if (looksLikeWalletStatement(text)) {
    const { transactions, skipped } = parseWalletStatement(text);
    return { transactions, statementType, skipped };
  }

  const txText = extractTransactionsText(text);
  const billingRange = extractBillingRange(text);
  const blocks = buildBlocksFromText(txText);

  const transactions: ParsedTransaction[] = [];
  const skipped: SkippedRow[] = [];

  for (const tx of parseBlocksToTransactions(blocks, billingRange)) {
    const reason = classifyRow(tx, statementType);
    if (reason) {
      skipped.push({ date: tx.date ?? null, title: tx.title, amount: Math.abs(tx.amount ?? 0), reason });
      continue;
    }
    // Every surviving row is spending, stored as a positive magnitude. Sign
    // carries no meaning downstream, which is what made the old model wrong.
    transactions.push({ ...tx, amount: tx.amount == null ? null : Math.abs(tx.amount) });
  }

  return { transactions, statementType, skipped };
}
