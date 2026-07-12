import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { getTransactionsByUser } from "@/services/transaction.service";
import type { StatementGroup } from "@/services/transaction.service";

/**
 * Fetches all statement groups for the currently authenticated user.
 * Call this from Server Components and Server Actions only.
 * Returns null if the user is not authenticated.
 */
export async function getTransactions(): Promise<StatementGroup[] | null> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;

  const statements = await getTransactionsByUser(session.user.id);
  // Drop credit-card BILL PAYMENTS only (negative amounts on card statements).
  // Manual cash/debit expenses are stored as negative on purpose and must be
  // kept — they are real spend, not payments to hide.
  return statements.map((s) => ({
    ...s,
    data: s.data.filter(
      (tx) => !(tx.type === "credit_card" && tx.amount != null && tx.amount < 0)
    ),
  }));
}
