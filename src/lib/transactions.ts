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
