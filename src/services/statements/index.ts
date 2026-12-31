import { columnOf, FORMATS, readHeadings, type BankId, type Format, type Headings, type Period } from './formats';
import { centavos, compact, isAmount, joinText, openPdf, readingDeadline, readPages, StatementTooLongError, toCells, UnreadablePageError, type Cell, type Line } from './layout';

export { readingDeadline, StatementTooLongError, UnreadablePageError };

/**
 * Reads GCash, BPI and UnionBank statements by where the text sits on the page,
 * and proves each row with the balance printed on it.
 *
 * No database, session or Next.js code in this folder, so that anything can use
 * it. A statement is private: never log its content or put it in an error.
 */

export type StatementRow = {
  /** YYYY-MM-DD, or null when it cannot be told. */
  date: string | null;
  description: string;
  reference: string | null;
  /** 'out' is money leaving the account. */
  direction: 'in' | 'out';
  /** Pesos, always positive. */
  amount: number;
  balance: number;
  /** Whether the previous balance and the amount give this one. Null without a previous balance. */
  addsUp: boolean | null;
};

export type BankStatement = {
  bank: BankId;
  period: Period | null;
  /** Null when the statement does not print it. */
  opening: number | null;
  closing: number | null;
  /** Every row, money received too, in the order printed. */
  rows: StatementRow[];
  /** False when a row is known to be missing: a line could not be read, or the last balance is not the closing one. */
  complete: boolean;
};

type RawRow = { date: string; reference: string | null; description: string; direction: 'in' | 'out'; amount: number; balance: number };

/** Far more than a real statement has, and than can be saved from one file. */
const MAX_ROWS = 5000;

/** What the balances are checked with, in printed order and in centavos. */
type Entry = { row: RawRow } | { opening: number } | { closing: number } | { unread: true };

/**
 * Null when the file is not one of the three statements. A statement whose
 * table cannot be read has no rows. Pass the PDF's plain text if it is already
 * known: recognising the bank takes no more than that. Throws a
 * StatementTooLongError past a fixed number of rows or pages, or past the deadline,
 * and an UnreadablePageError when a page is damaged.
 */
export async function readBankStatement(bytes: Uint8Array, plainText?: string, deadline = readingDeadline()): Promise<BankStatement | null> {
  // Only to recognise the bank, which leaves out the spaces and line breaks.
  const text = plainText ?? (await openPdf(bytes, { deadline, onPage: (items) => items.map((item) => item.str).join(' ') }));
  const compacted = compact(text);
  const format = FORMATS.find((f) => f.matches(compacted));
  if (!format) return null;

  const table: Table = { period: null, headings: null, entries: [] };
  await readPages(bytes, (lines) => addPage(table, format, lines), deadline);
  return toStatement(format, table.period, table.entries);
}

type Table = {
  period: Period | null;
  /** Null outside the table. Kept from page to page, as not every page repeats them. */
  headings: Headings | null;
  entries: Entry[];
};

function addPage(table: Table, format: Format, lines: Line[]) {
  /** Rows on this page, with the words found above, on and below their line. */
  const rows: { y: number; reach: number; raw: RawRow; words: string[] }[] = [];
  /** Lines without a date or amount, which continue the description of the nearest row. */
  const loose: { y: number; text: string; rowsAbove: number }[] = [];

  for (const line of lines) {
    const cells = toCells(line.pieces);
    table.period ??= format.period(compact(joinText(line.pieces)));
    const headings = readHeadings(cells);
    if (headings) {
      table.headings = headings;
      continue;
    }
    if (!table.headings) continue;
    if (table.entries.length > MAX_ROWS) throw new StatementTooLongError();

    const amounts = cells.filter((cell) => isAmount(cell.text));
    const summary = amounts.length > 0 && summaryBalance(cells, amounts);
    if (summary) {
      table.entries.push(summary);
      if ('closing' in summary) table.headings = null;
      continue;
    }

    const [amount, balance] = amounts.slice(-2);
    const words = balance ? line.pieces.filter((piece) => piece.x < amount.x) : line.pieces;
    const row = format.row(words, table.headings);
    if (row) {
      const column = balance && columnOf(balance, table.headings) === 'balance' && columnOf(amount, table.headings);
      if (!column || column === 'balance') {
        table.entries.push({ unread: true });
        continue;
      }
      const raw: RawRow = {
        ...row,
        direction: column === 'credit' ? 'in' : 'out',
        amount: centavos(amount.text),
        balance: centavos(balance.text),
      };
      table.entries.push({ row: raw });
      rows.push({ y: line.y, reach: 3 * line.pieces[0].height, raw, words: [row.description] });
    } else if (balance) {
      // Two amounts are a row, even when its date cannot be read.
      table.entries.push({ unread: true });
    } else if (!amounts.length && line.pieces[0].x > (table.headings.date?.right ?? 0)) {
      loose.push({ y: line.y, text: joinText(line.pieces), rowsAbove: rows.length });
    }
  }

  for (const { y, text, rowsAbove } of loose) {
    const [above, below] = [rows[rowsAbove - 1], rows[rowsAbove]];
    const isBelowNearer = below && (!above || y - below.y < above.y - y);
    const row = isBelowNearer ? below : above;
    if (!row || Math.abs(row.y - y) > row.reach) continue;
    if (row === below) row.words.splice(-1, 0, text);
    else row.words.push(text);
  }
  for (const { raw, words } of rows) raw.description = words.filter(Boolean).join(' ');
}

function summaryBalance(cells: Cell[], amounts: Cell[]): Entry | null {
  const label = compact(cells[0].text).toUpperCase();
  const balance = centavos(amounts.at(-1)!.text);
  if (/^(STARTING|BEGINNING)BALANCE/.test(label)) return { opening: balance };
  if (/^(ENDINGBALANCE|BALANCETHISSTATEMENT)/.test(label)) return { closing: balance };
  return null;
}

/** Checks the balances from the oldest row to the newest. */
function toStatement(format: Format, period: Period | null, entries: Entry[]): BankStatement {
  const statement: BankStatement = { bank: format.bank, period, opening: null, closing: null, rows: [], complete: true };
  let previous: number | null = null;

  for (const entry of format.newestFirst ? [...entries].reverse() : entries) {
    if ('opening' in entry) {
      statement.opening ??= entry.opening / 100;
      previous = entry.opening;
    } else if ('closing' in entry) {
      statement.closing = entry.closing / 100;
      if (previous !== entry.closing) statement.complete = false;
    } else if ('unread' in entry) {
      statement.complete = false;
      // The balance before the gap says nothing about the row after it.
      previous = null;
    } else {
      const { date, direction, amount, balance, ...words } = entry.row;
      const expected: number | null = previous === null ? null : previous + (direction === 'in' ? amount : -amount);
      statement.rows.push({
        ...words,
        date: format.date(date, period),
        direction,
        amount: amount / 100,
        balance: balance / 100,
        addsUp: expected === null ? null : expected === balance,
      });
      previous = balance;
    }
  }
  if (format.newestFirst) statement.rows.reverse();
  return statement;
}
