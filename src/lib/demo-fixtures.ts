import type { StatementType } from '@/services/pdf.service';

/**
 * Sample data for demo sandboxes.
 *
 * Two constraints shape every row here, and both are easy to get wrong:
 *
 * 1. The analytics page derives categories from the transaction *title*, not
 *    from the `category` column — see `categorise()` in AnalyticsCharts.tsx.
 *    Titles that miss its keyword list all collapse into a single grey "Other"
 *    slice, so each title below is written to land in a specific category. The
 *    `category` field is still stored to match, for the AI assistant's benefit.
 *
 * 2. Sign depends on statement type (see lib/transactions.ts): on debit and
 *    cash statements a positive amount is money in, while on a credit-card
 *    statement a positive amount is a purchase — money *out*. Card payments are
 *    deliberately omitted: by that same convention a payment reads as income,
 *    which would inflate the demo's totals against a salary it duplicates.
 *
 * Data is deterministic — every sandbox gets the same figures — but dated
 * relative to when it is created, so the demo never looks abandoned. The
 * current month is intentionally partial: nothing is ever dated in the future.
 */

export type DemoRow = {
  date: Date;
  title: string;
  amount: number;
  category: string;
};

export type DemoStatement = {
  name: string;
  type: StatementType;
  rows: DemoRow[];
};

/** Six months of history, including the partial current one. */
const MONTHS_BACK = 6;

/** Fixed so every sandbox is identical and the demo is reproducible. */
const SEED = 0x5E11D0;

/** mulberry32 — small, fast, and deterministic across platforms. */
function makeRng(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type RowSpec = {
  /** Day of month; clamped to the month's length. */
  day: number;
  title: string;
  category: string;
  /** Inclusive amount band, always positive — sign is applied per statement. */
  lo: number;
  hi: number;
};

/** Money in on a debit statement. */
const DEBIT_INCOME: RowSpec[] = [
  { day: 15, title: 'Salary Credit — Acme Corp', category: 'Income', lo: 1850, hi: 1850 },
  { day: 30, title: 'Salary Credit — Acme Corp', category: 'Income', lo: 1850, hi: 1850 },
];

/** Money out on a debit statement. */
const DEBIT_SPEND: RowSpec[] = [
  { day: 3, title: 'Meralco Electric Bill', category: 'Utilities', lo: 82, hi: 148 },
  { day: 6, title: 'Globe Fiber Internet', category: 'Utilities', lo: 55, hi: 55 },
  { day: 9, title: 'Maynilad Water Bill', category: 'Utilities', lo: 18, hi: 34 },
  { day: 12, title: 'Condo Association Dues', category: 'Other', lo: 85, hi: 85 },
  { day: 8, title: 'SM Supermarket Grocery', category: 'Food & Dining', lo: 95, hi: 165 },
  { day: 18, title: 'Puregold Grocery Run', category: 'Food & Dining', lo: 60, hi: 120 },
  { day: 26, title: 'SM Supermarket Grocery', category: 'Food & Dining', lo: 80, hi: 150 },
];

/** Card purchases — stored positive, which the app reads as money out. */
const CARD_PURCHASES: RowSpec[] = [
  { day: 4, title: 'Shopee Order', category: 'Shopping', lo: 25, hi: 95 },
  { day: 7, title: 'Grab Ride', category: 'Transport', lo: 6, hi: 18 },
  { day: 11, title: 'Jollibee', category: 'Food & Dining', lo: 8, hi: 22 },
  { day: 14, title: 'Netflix Subscription', category: 'Subscriptions', lo: 15.99, hi: 15.99 },
  { day: 16, title: 'Spotify Premium', category: 'Subscriptions', lo: 9.99, hi: 9.99 },
  { day: 19, title: 'Lazada Order', category: 'Shopping', lo: 30, hi: 120 },
  { day: 22, title: 'Shell Fuel', category: 'Transport', lo: 35, hi: 65 },
  { day: 27, title: 'Mercury Drug Pharmacy', category: 'Health', lo: 12, hi: 70 },
];

/** Everyday cash spend, entered by hand in the real app. */
const CASH_SPEND: RowSpec[] = [
  { day: 5, title: 'Coffee — Local Cafe', category: 'Food & Dining', lo: 3, hi: 7 },
  { day: 13, title: 'Jeepney & Grab Transport', category: 'Transport', lo: 4, hi: 10 },
  { day: 21, title: 'Palengke Market Food', category: 'Food & Dining', lo: 15, hi: 40 },
];

function daysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

function money(rng: () => number, lo: number, hi: number): number {
  if (lo === hi) return lo;
  return Math.round((lo + rng() * (hi - lo)) * 100) / 100;
}

/**
 * Expands a set of monthly specs across the trailing months.
 *
 * `sign` is applied to every amount, so the caller decides what the statement's
 * positive direction means rather than each spec repeating it.
 */
function expand(
  specs: RowSpec[],
  sign: 1 | -1,
  rng: () => number,
  now: Date
): DemoRow[] {
  const rows: DemoRow[] = [];

  for (let back = MONTHS_BACK - 1; back >= 0; back--) {
    const cursor = new Date(now.getFullYear(), now.getMonth() - back, 1);
    const year = cursor.getFullYear();
    const month = cursor.getMonth();

    for (const spec of specs) {
      const day = Math.min(spec.day, daysInMonth(year, month));
      const date = new Date(year, month, day);

      // Never date a transaction in the future — a demo showing next week's
      // spending reads as broken rather than as sample data.
      if (date.getTime() > now.getTime()) continue;

      rows.push({
        date,
        title: spec.title,
        amount: sign * money(rng, spec.lo, spec.hi),
        category: spec.category,
      });
    }
  }

  return rows.sort((a, b) => a.date.getTime() - b.date.getTime());
}

/**
 * Builds the three statements a demo sandbox starts with.
 *
 * Takes `now` so the caller can pin it in tests; defaults to the real clock.
 */
export function buildDemoStatements(now: Date = new Date()): DemoStatement[] {
  const rng = makeRng(SEED);

  return [
    {
      name: 'BPI Debit — Last 6 Months',
      type: 'debit',
      rows: [
        ...expand(DEBIT_INCOME, 1, rng, now),
        ...expand(DEBIT_SPEND, -1, rng, now),
      ].sort((a, b) => a.date.getTime() - b.date.getTime()),
    },
    {
      name: 'BPI Gold Mastercard — Last 6 Months',
      type: 'credit_card',
      rows: expand(CARD_PURCHASES, 1, rng, now),
    },
    {
      name: 'Cash & Daily Spending',
      type: 'cash',
      rows: expand(CASH_SPEND, -1, rng, now),
    },
  ];
}
