import { joinText, type Cell, type Piece } from './layout';

export type BankId = 'gcash' | 'bpi' | 'unionbank';

/** Dates as YYYY-MM-DD. `from` is null on a statement that only prints an end. */
export type Period = { from: string | null; to: string };

const COLUMNS = ['debit', 'credit', 'balance'] as const;
type Column = (typeof COLUMNS)[number];

/** Where each column is. The three amounts are always known. */
export type Headings = Record<Column, Cell> & Partial<Record<'date' | 'check' | 'ref' | 'description', Cell>>;

/** The words of a row, left of its amounts. */
export type RowText = { date: string; reference: string | null; description: string };

export type Format = {
  bank: BankId;
  /** Tells the layout from the text without its spaces. Never the bank's name: UnionBank does not print it, and GCash prints other banks'. */
  matches(text: string): boolean;
  newestFirst: boolean;
  /** Reads the period from a line without its spaces. */
  period(line: string): Period | null;
  /** Null when the line does not start with a date, so it is not a row. */
  row(pieces: Piece[], headings: Headings): RowText | null;
  date(text: string, period: Period | null): string | null;
};

/** Units a value may start before or after its heading. */
const EDGE = 3;

/** Null when the line does not name the three amounts. */
export function readHeadings(cells: Cell[]): Headings | null {
  const find = (name: string) => cells.find((cell) => cell.text.toLowerCase().startsWith(name));
  const [debit, credit, balance] = COLUMNS.map(find);
  if (!debit || !credit || !balance) return null;
  return { debit, credit, balance, date: find('date'), check: find('check'), ref: find('ref'), description: find('description') };
}

/** The column whose heading a value lines up with best, on either side. */
export function columnOf(cell: Cell, headings: Headings): Column {
  const distance = (name: Column) =>
    Math.min(Math.abs(cell.x - headings[name].x), Math.abs(cell.right - headings[name].right));
  return COLUMNS.reduce((best, name) => (distance(name) < distance(best) ? name : best));
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthOf = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

/** Null for a day that does not exist, such as 31 February. */
function isoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

const gcash: Format = {
  bank: 'gcash',
  matches: (text) => text.includes('GCashTransactionHistory'),
  newestFirst: false,
  period(line) {
    const m = /^(\d{4}-\d\d-\d\d)to(\d{4}-\d\d-\d\d)$/.exec(line);
    return m && { from: m[1], to: m[2] };
  },
  row(pieces) {
    const m = /^(\d{4}-\d\d-\d\d) ?\d\d:\d\d ?[AP]M ?(.*)$/.exec(joinText(pieces));
    if (!m) return null;
    // 13 digits, which no phone number in the description has.
    const reference = /\d{13}$/.exec(m[2])?.[0] ?? null;
    return { date: m[1], reference, description: reference ? m[2].slice(0, -13).trim() : m[2] };
  },
  date(text) {
    const [year, month, day] = text.split('-').map(Number);
    return isoDate(year, month, day);
  },
};

const bpi: Format = {
  bank: 'bpi',
  matches: (text) => text.includes('PERIODCOVERED') && text.includes('BEGINNINGBALANCE'),
  newestFirst: false,
  period(line) {
    const m = /PERIODCOVERED([A-Z]{3})(\d\d),(\d{4})-([A-Z]{3})(\d\d),(\d{4})/.exec(line);
    if (!m) return null;
    const from = isoDate(Number(m[3]), monthOf(m[1]), Number(m[2]));
    const to = isoDate(Number(m[6]), monthOf(m[4]), Number(m[5]));
    return from && to ? { from, to } : null;
  },
  row(pieces, headings) {
    // The number under REF is part of the details, which start in that column.
    const referenceAt = headings.ref?.x ?? Infinity;
    const detailsAt = referenceAt - EDGE;
    const details = pieces.filter((piece) => piece.x >= detailsAt);
    const m = /^([A-Z][a-z]{2} ?\d ?\d)\b ?(.*)$/.exec(joinText(pieces.filter((piece) => piece.x < detailsAt)));
    if (!m) return null;
    const hasReference = details.length > 0 && details[0].x <= referenceAt + EDGE && /^\d+$/.test(details[0].text);
    return {
      date: m[1],
      reference: hasReference ? details[0].text : null,
      description: `${m[2]} ${joinText(hasReference ? details.slice(1) : details)}`.trim(),
    };
  },
  /** The year is not printed, so it is the one that puts the day in the period. */
  date(text, period) {
    if (!period?.from) return null;
    const [month, day] = [monthOf(text), Number(text.slice(3).replace(/ /g, ''))];
    const years = [Number(period.from.slice(0, 4)), Number(period.to.slice(0, 4))];
    const dates = years.map((year) => isoDate(year, month, day));
    return dates.find((date) => date && date >= period.from! && date <= period.to) ?? null;
  },
};

const unionbank: Format = {
  bank: 'unionbank',
  matches: (text) => text.includes('TRANSACTIONHISTORYASOF') && text.includes('CheckNo.'),
  newestFirst: true,
  period(line) {
    const m = /^TRANSACTIONHISTORYASOF([A-Z]+)(\d{1,2}),(\d{4})$/.exec(line);
    const to = m && isoDate(Number(m[3]), monthOf(m[1]), Number(m[2]));
    return to ? { from: null, to } : null;
  },
  row(pieces, headings) {
    const start = (heading?: Cell) => (heading?.x ?? Infinity) - EDGE;
    const [checkAt, referenceAt, descriptionAt] = [headings.check, headings.ref, headings.description].map(start);
    const between = (from: number, to: number) => joinText(pieces.filter((piece) => piece.x >= from && piece.x < to));
    const date = between(0, checkAt);
    if (!/^\d\d\/\d\d\/\d\d$/.test(date)) return null;
    return { date, reference: between(referenceAt, descriptionAt) || null, description: between(descriptionAt, Infinity) };
  },
  date(text) {
    const [month, day, year] = text.split('/').map(Number);
    return isoDate(2000 + year, month, day);
  },
};

export const FORMATS: Format[] = [gcash, bpi, unionbank];
