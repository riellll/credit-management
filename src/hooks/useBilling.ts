"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "@/lib/auth-client";

export type ChatLimits = { daily: number; monthly: number };

export type BillingStatus = {
  /** "demo" is a throwaway sandbox: Pro features, its own small AI allowance. */
  plan: "free" | "pro" | "demo";
  planName: string;
  /** Integer centavos. */
  amount: number;
  currency: string;
  paidAt: string | null;
  expiresAt: string | null;
  limits: ChatLimits;
  proLimits: ChatLimits;
  freeLimits: ChatLimits;
  /** How many days one payment adds. */
  durationDays: number;
};

export const billingKey = (userId: string | undefined) => ["billing", userId] as const;

async function fetchBillingStatus(): Promise<BillingStatus> {
  // `cache: "no-store"` matters as much as the server's no-store header: without
  // it the browser may answer this from its own HTTP cache and report a plan the
  // user has already paid to change.
  const res = await fetch("/api/billing/status", { cache: "no-store" });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error ?? "Failed to load billing status");
  }
  return data as BillingStatus;
}

export function useBilling() {
  const { data: session } = useSession();
  const userId = session?.user?.id;

  return useQuery({
    queryKey: billingKey(userId),
    queryFn: fetchBillingStatus,
    enabled: Boolean(userId),
    // These override the app-wide defaults (staleTime 30s, no focus refetch),
    // which suit data that only this app changes. Plan state does not work that
    // way: a PayMongo webhook can flip it while the tab is parked, or while the
    // user is paying in another tab. Re-checking on focus is what makes the page
    // correct when they come back, instead of showing the plan they used to be on.
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
}

export { useQueryClient };
