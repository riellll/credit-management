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
// console.log(statements, "fetched statements");
// console.log(statements[0].data, "fetched statements");
  // Filter out negative amounts (e.g. BILL PAYMENT on credit card statements)
  return statements.map((s) => ({
    ...s,
    data: s.data.filter((tx) => tx.amount === null || tx.amount >= 0),
  }));
}
