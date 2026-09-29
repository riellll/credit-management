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
