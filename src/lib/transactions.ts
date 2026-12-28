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
 * reach a wallet or bank balance, not the source of the money. A bank/savings
 * account (Maya Bank, BPI) is a fourth source and would want its own value
 * rather than being folded into wallet.
 */
export type StatementType = "credit_card" | "wallet" | "cash";

export const STATEMENT_TYPES: StatementType[] = ["credit_card", "wallet", "cash"];

const LABELS: Record<StatementType, string> = {
  credit_card: "Credit Card",
  wallet: "Wallet",
  cash: "Cash",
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
  const totals: Record<StatementType, number> = { credit_card: 0, wallet: 0, cash: 0 };
  for (const row of rows) {
    if (row.type && row.type in totals) totals[row.type] += spendOf(row.amount);
  }
  return totals;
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
