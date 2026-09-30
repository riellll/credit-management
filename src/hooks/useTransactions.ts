"use client";

import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useSession } from "@/lib/auth-client";
import type { StatementType } from "@/lib/transactions";

/** A single transaction row as returned by GET /api/transactions. */
export type Tx = {
  _id: string;
  date: string | null;
  post: string | null;
  title: string;
  amount: number | null;
  type: StatementType;
};

/** Transactions grouped by the statement (upload) they came from. */
export type SavedTransaction = {
  id: string;
  transaction_name: string;
  user_id: string;
  type: StatementType;
  createdAt: string;
  updatedAt: string;
  data: Tx[];
};

/** Query key for a user's transaction list. Use for reads and invalidation. */
export const transactionsKey = (userId: string | undefined) => ["transactions", userId] as const;

async function fetchTransactions(): Promise<SavedTransaction[]> {
  // `cache: "no-store"` matters as much as the server's no-store header: without
  // it the browser may answer this from its own HTTP cache and show a
  // transaction list that no longer matches the account (see useBilling.ts).
  const res = await fetch("/api/transactions", { cache: "no-store" });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data?.error ?? "Failed to fetch transactions");
  }
  return data.transactions as SavedTransaction[];
}

/**
 * Shared, cached transaction list scoped to the signed-in user.
 * All dashboard pages read from the same cache, so a single fetch is shared
 * and mutations that invalidate `transactionsKey(userId)` update every consumer.
 */
export function useTransactions() {
  const { data: session } = useSession();
  const userId = session?.user?.id;

  return useQuery({
    queryKey: transactionsKey(userId),
    queryFn: fetchTransactions,
    enabled: !!userId,
  });
}

/** Invalidate the transaction list so every `useTransactions` consumer refetches. */
export function invalidateTransactions(queryClient: QueryClient, userId: string | undefined) {
  return queryClient.invalidateQueries({ queryKey: transactionsKey(userId) });
}

export { useQueryClient };
