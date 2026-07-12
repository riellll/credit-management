import pdfParse from 'pdf-parse/lib/pdf-parse.js';
import type { StatementType } from '@/lib/transactions';

// Single source of truth for payment/statement types lives in @/lib/transactions.
export type { StatementType };

export type ParsedTransaction = {
  date?: string | null;
  post?: string | null;
  title: string;
  amount?: number | null;
};

export type ParseResult = {
  transactions: ParsedTransaction[];
  statementType: StatementType;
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
  // Match optional "- " (space-separated sign) followed by the number
  const re = /-\s?\(?\d{1,3}(?:[,\d]*\d)?(?:\.\d{2})\)?|-?\(?\d{1,3}(?:[,\d]*\d)?(?:\.\d{2})\)?/g;
  const out: { raw: string; index: number }[] = [];
  let m;
  while ((m = re.exec(s)) !== null) {
    out.push({ raw: m[0], index: m.index });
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
  text = text.replace(/(\d)(?=(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec))/ig, '$1 ');
  text = text.replace(/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?=(\d))/ig, '$1 ');
  text = text.replace(/[ \t]+/g, ' ');
  return text;
}

function buildBlocksFromText(text: string): string[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const blocks: string[] = [];
  let buffer: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^Page\s*\d+/i.test(line) || /Statement of Account/i.test(line) || /Billing date/i.test(line)) {
      continue;
    }
    buffer.push(line);
    const amountMatches = findAmountMatches(line);
    const nextLine = lines[i + 1] ?? '';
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
    for (const d of dateTokens) title = title.replace(d, ' ');
    title = title.replace(/[\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    title = title.replace(/^\-+\s*/, '').replace(/\s*\-+$/, '');

    if (!title || /^PHP$/i.test(title) || title.length < 2) continue;

    parsed.push({ date, post, title, amount });
  }

  return parsed;
}

export async function extractText(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  const data = await pdfParse(buffer);
  return data?.text ?? '';
}

function detectStatementType(text: string): StatementType {
  if (/credit card|maya black cc|billing date|statement of account/i.test(text)) {
    return "credit_card";
  }
  return "debit";
}

export function parseTransactions(text: string): ParseResult {
  const txText = extractTransactionsText(text);
  const billingRange = extractBillingRange(text);
  const blocks = buildBlocksFromText(txText);
  const transactions = parseBlocksToTransactions(blocks, billingRange);
  const statementType = detectStatementType(text);
  return { transactions, statementType };
}
