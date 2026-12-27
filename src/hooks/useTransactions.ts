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
 *
 * `data` is undefined until a load succeeds. Check `loading` and `loadFailed`
 * before treating that as an empty account, or a failed load reads as ₱0.
 */
export function useTransactions() {
  const { data: session } = useSession();
  const userId = session?.user?.id;

  const { data, errorUpdateCount, isRefetchError, isFetching, refetch } = useQuery({
    queryKey: transactionsKey(userId),
    queryFn: fetchTransactions,
    enabled: !!userId,
    // By default an offline load waits, unfinished, for the connection. This
    // makes it fail like any other, so the page can say so. It also turns off
    // the refetch on reconnecting, which is still wanted.
    networkMode: "always",
    refetchOnReconnect: true,
  });

  // Not `isError`, which goes back to false while trying again. Counting the
  // failures keeps the message up until a load succeeds. A failed refresh is
  // `refreshFailed` instead: the data already on screen is still worth showing.
  const loadFailed = data === undefined && errorUpdateCount > 0;

  return {
    data,
    loading: data === undefined && !loadFailed,
    loadFailed,
    // With data on screen, this stays true while trying again.
    refreshFailed: isRefetchError,
    isFetching,
    refetch,
  };
}

/** Invalidate the transaction list so every `useTransactions` consumer refetches. */
export function invalidateTransactions(queryClient: QueryClient, userId: string | undefined) {
  return queryClient.invalidateQueries({ queryKey: transactionsKey(userId) });
}

export { useQueryClient };
