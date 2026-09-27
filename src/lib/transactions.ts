export type StatementType = "credit_card" | "debit" | "cash";

/**
 * Returns signed cash flow from the account holder's perspective:
 *   > 0  → money in  (credit / income / card payment / refund)
 *   < 0  → money out (debit / expense / card purchase)
 *
 * Debit/bank statements already store money-in as a positive amount.
 * Credit-card statements store purchases (money out) as positive and payments
 * (money in) as negative, so their sign is inverted relative to the user's
 * actual cash flow — we flip it here so the rest of the app can treat
 * "positive = money in" uniformly.
 *
 * Manually-entered cash/debit transactions are always expenses and are stored
 * as negative amounts, so they fall through the debit/cash branch as money out.
 */
export function signedFlow(amount: number | null | undefined, type?: StatementType): number {
  if (!amount) return 0;
  return type === "credit_card" ? -amount : amount;
}

/** True when the transaction represents money coming in. */
export function isCredit(amount: number | null | undefined, type?: StatementType): boolean {
  return signedFlow(amount, type) > 0;
}

/** Money-in contribution (0 if this is an outflow). */
export function incomeOf(amount: number | null | undefined, type?: StatementType): number {
  const flow = signedFlow(amount, type);
  return flow > 0 ? flow : 0;
}

/** Money-out contribution as a positive number (0 if this is an inflow). */
export function spendOf(amount: number | null | undefined, type?: StatementType): number {
  const flow = signedFlow(amount, type);
  return flow < 0 ? -flow : 0;
}

export type MonthlyTrends = {
  income: number;
  spend: number;
  count: number;
};

/**
 * Percent change (rounded) between the two most recent calendar months that
 * appear in the transaction dates — not necessarily the current wall-clock
 * month, since statements are often uploaded after the fact.
 *
 * Returns null when there's less than two distinct months of data, since a
 * "vs last period" comparison has nothing to compare against yet.
 */
export function computeMonthlyTrends<T extends { date?: string | null; amount?: number | null; type?: StatementType }>(
  transactions: T[]
): MonthlyTrends | null {
  const byMonth = new Map<number, { income: number; spend: number; count: number }>();

  for (const t of transactions) {
    if (!t.date) continue;
    const d = new Date(t.date);
    if (isNaN(d.getTime())) continue;
    const key = d.getFullYear() * 12 + d.getMonth();
    const bucket = byMonth.get(key) ?? { income: 0, spend: 0, count: 0 };
    bucket.income += incomeOf(t.amount, t.type);
    bucket.spend += spendOf(t.amount, t.type);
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
    income: pctChange(current.income, previous.income),
    spend: pctChange(current.spend, previous.spend),
    count: pctChange(current.count, previous.count),
  };
}
