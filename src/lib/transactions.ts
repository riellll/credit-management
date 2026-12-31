import { localToday } from "@/lib/utils";

/**
 * Spendwise tracks money the user *spends*. There is no income, deposit or
 * incoming-transfer concept, so a transaction carries no direction: every row
 * imported from a statement is spending.
 *
 * `StatementType` therefore answers one question only — where the money was
 * spent *from*. It is not a debit/credit flag, and nothing should derive a
 * sign from it.
 *
 * Naming note: the wallet type covers e-money balances (Maya Wallet, GCash),
 * which BSP licenses as Electronic Money Issuers. "Debit" was the old name
 * here and was a category error — a debit card is the *instrument* used to
 * reach a wallet or bank balance, not the source of the money. That balance is
 * `bank` when it is a deposit account (BPI, UnionBank).
 */
export type StatementType = "credit_card" | "bank" | "wallet" | "cash";

export const STATEMENT_TYPES: StatementType[] = ["credit_card", "bank", "wallet", "cash"];

const LABELS: Record<StatementType, string> = {
  credit_card: "Credit Card",
  bank: "Bank account",
  wallet: "Wallet",
  cash: "Cash",
};

/** Badge and bar colours. */
export const SOURCE_COLORS: Record<StatementType, string> = {
  credit_card: "#36B76B",
  bank: "#3B82F6",
  wallet: "#F4A13A",
  cash: "#6B7280",
};

/** Human-facing name for a spending source. */
export function statementTypeLabel(type: StatementType | undefined): string {
  return type ? LABELS[type] ?? "Unknown" : "Unknown";
}

/** Type guard for values arriving from a request body or a legacy document. */
export function isStatementType(value: unknown): value is StatementType {
  return typeof value === "string" && (STATEMENT_TYPES as string[]).includes(value);
}

/**
 * Amount spent, as a positive number.
 *
 * Amounts are stored as positive magnitudes, so this is mostly a guard against
 * legacy rows written under the old signed convention and against a parser
 * handing back a negative figure.
 */
export function spendOf(amount: number | null | undefined): number {
  if (!amount) return 0;
  return Math.abs(amount);
}

/** Total spent across a list of rows. */
export function totalSpend(rows: { amount?: number | null }[]): number {
  return rows.reduce((sum, row) => sum + spendOf(row.amount), 0);
}

/** Total spent, broken down by where it was spent from. */
export function spendByType(
  rows: { amount?: number | null; type?: StatementType }[]
): Record<StatementType, number> {
  const totals: Record<StatementType, number> = { credit_card: 0, bank: 0, wallet: 0, cash: 0 };
  for (const row of rows) {
    if (row.type && row.type in totals) totals[row.type] += spendOf(row.amount);
  }
  return totals;
}

/** Spent from money the user already had, rather than borrowed on a card. */
export function ownFunds(bySource: Record<StatementType, number>): number {
  return bySource.bank + bySource.wallet + bySource.cash;
}

/**
 * True when `date` (a `YYYY-MM-DD` string) falls within the last `days`
 * calendar days, counted in local time from `now` with today included — so
 * `days = 30` means today and the 29 days before it. Missing, malformed and
 * future dates are false.
 *
 * Compares calendar dates built with the local `Date(y, m, d)` constructor.
 * `new Date('YYYY-MM-DD')` parses as UTC midnight, which in PH time (UTC+8)
 * would move the window boundary by a day.
 */
export function isWithinLastDays(
  date: string | null | undefined,
  days: number,
  now: Date = new Date()
): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? "");
  if (!match) return false;
  const [y, m, d] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const day = new Date(y, m, d);
  // Reject dates that roll over, e.g. 2026-02-31 → 3 March.
  if (day.getFullYear() !== y || day.getMonth() !== m || day.getDate() !== d) return false;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
  return day >= start && day <= today;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A `YYYY-MM-DD` string as a count of days, so that dates can be subtracted.
 * Null when the date is missing, malformed or impossible, e.g. 2026-02-31.
 *
 * Counts in UTC from start to end, so no time zone can move the day.
 */
export function dayNumber(date: string | null | undefined): number | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const time = Date.parse(`${date}T00:00:00Z`);
  // Browsers may read an impossible date as a later one instead of refusing it.
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== date) return null;
  return time / DAY_MS;
}

/**
 * The Monday (as a `dayNumber`) of the newest week with spending, or null when
 * there is none. Not simply the current week: statements arrive after the
 * period they cover, so that one is usually empty.
 *
 * Dates after `today` are passed over, so that a mistyped year cannot win.
 */
export function newestWeek(
  rows: { date?: string | null; amount?: number | null }[],
  today: string = localToday()
): number | null {
  let newest: number | null = null;
  for (const row of rows) {
    const day = dayNumber(row.date);
    if (day === null || row.date! > today || spendOf(row.amount) === 0) continue;
    if (newest === null || day > newest) newest = day;
  }
  // Day 0, 1 January 1970, was a Thursday: three days after a Monday.
  return newest === null ? null : newest - ((((newest + 3) % 7) + 7) % 7);
}

const WEEK_LABEL = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

/** "Dec 21 – 27, 2026", from the `dayNumber` of the week's Monday. */
export function weekLabel(monday: number): string {
  // Browsers differ in the kind of space they put around the dash.
  return WEEK_LABEL.formatRange(monday * DAY_MS, (monday + 6) * DAY_MS).replace(/\s*–\s*/, " – ");
}

/**
 * A copy of the rows with the newest date first and undated rows last. Rows
 * that share a date keep the order they came in.
 */
export function newestFirst<T extends { date?: string | null }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const [dateA, dateB] = [a.date ?? "", b.date ?? ""];
    return dateA === dateB ? 0 : dateA < dateB ? 1 : -1;
  });
}

/**
 * The calendar month of a `YYYY-MM-DD` string as one sortable number,
 * `year * 12 + month` with January as 0, so the same month of two years never
 * mixes. Null when the date is missing or malformed.
 *
 * Reads the text and never builds a `Date`: `new Date('YYYY-MM-DD')` is UTC
 * midnight, which west of UTC is still the day before, so the 1st would count
 * in the previous month.
 */
export function monthNumber(date: string | null | undefined): number | null {
  const match = /^(\d{4})-(0[1-9]|1[0-2])-\d{2}$/.exec(date ?? "");
  return match ? Number(match[1]) * 12 + Number(match[2]) - 1 : null;
}

/**
 * Month-over-month percent change for each dashboard metric. Keys mirror the
 * three metric cards: total spend, spend on credit card, and transaction count.
 */
export type MonthlyTrends = {
  spend: number;
  card: number;
  count: number;
};

/**
 * Percent change (rounded) for each metric between the two most recent calendar
 * months that actually appear in the transaction dates — not the current
 * wall-clock month, since statements are usually uploaded after the fact.
 *
 * Returns null when fewer than two distinct months of data exist: a
 * "vs last month" comparison then has nothing to compare against, and the UI
 * shows that rather than a fabricated figure.
 */
export function computeMonthlyTrends(
  rows: { date?: string | null; amount?: number | null; type?: StatementType }[]
): MonthlyTrends | null {
  const byMonth = new Map<number, { spend: number; card: number; count: number }>();

  for (const row of rows) {
    const key = monthNumber(row.date);
    if (key === null) continue;
    const bucket = byMonth.get(key) ?? { spend: 0, card: 0, count: 0 };
    const spent = spendOf(row.amount);
    bucket.spend += spent;
    if (row.type === "credit_card") bucket.card += spent;
    bucket.count += 1;
    byMonth.set(key, bucket);
  }

  const months = [...byMonth.keys()].sort((a, b) => b - a);
  if (months.length < 2) return null;

  const current = byMonth.get(months[0])!;
  const previous = byMonth.get(months[1])!;

  const pctChange = (curr: number, prev: number): number => {
    if (prev === 0) return curr === 0 ? 0 : 100;
    return Math.round(((curr - prev) / prev) * 100);
  };

  return {
    spend: pctChange(current.spend, previous.spend),
    card: pctChange(current.card, previous.card),
    count: pctChange(current.count, previous.count),
  };
}
