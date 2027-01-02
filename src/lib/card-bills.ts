import { rowProblems } from "@/lib/import-rows";
import type { StatementType } from "@/lib/transactions";

/** Most card payments in one save. A statement rarely has more than a few. */
export const MAX_CARD_PAYMENTS = 100;

/** A payment listed on a card statement. */
export type CardPaymentInput = { date: string; amount: number };

/** A saved wallet or bank row that may be the same money as a card payment. */
export type CardBillRow = { id: string; date: string; title: string; amount: number; type: StatementType };

/** Card payments of one amount on one day, and the rows that may have paid them. */
export type CardBill = CardPaymentInput & {
  /** How many such payments there are. */
  count: number;
  rows: CardBillRow[];
};

/** The rules for the date and amount of a transaction, and at least one centavo, as it is stored rounded. */
export function isCardPayment(value: unknown): value is CardPaymentInput {
  const payment = { ...(value as CardPaymentInput), title: "Payment" };
  return rowProblems(payment).length === 0 && Math.round(payment.amount * 100) > 0;
}

/**
 * Puts the same payment from several answers together. A CSV with wallet and
 * bank rows is saved in two parts, and one payment can match a row in each.
 */
export function mergeCardBills(bills: CardBill[]): CardBill[] {
  const merged = new Map<string, CardBill>();
  for (const bill of bills) {
    const key = `${bill.date}|${bill.amount}`;
    merged.set(key, { ...bill, rows: [...(merged.get(key)?.rows ?? []), ...bill.rows] });
  }
  return [...merged.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * Gives every row a payment of its own, or returns null when there are too few.
 * With one payment and two rows, removing either answers for both, but two
 * payments need both. Where needed, a row already placed moves to another payment.
 */
export function assignPayments(bills: CardBill[], rowIds: string[]): Map<string, CardBill> | null {
  const paidBy = new Map<string, CardBill>();
  const place = (id: string, tried: Set<CardBill>): boolean =>
    bills.some((bill) => {
      if (tried.has(bill) || !bill.rows.some((row) => row.id === id)) return false;
      tried.add(bill);
      const placed = [...paidBy.keys()].filter((other) => paidBy.get(other) === bill);
      if (placed.length >= bill.count && !placed.some((other) => place(other, tried))) return false;
      paidBy.set(id, bill);
      return true;
    });
  return rowIds.every((id) => place(id, new Set())) ? paidBy : null;
}
