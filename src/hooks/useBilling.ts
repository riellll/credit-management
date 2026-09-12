"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "@/lib/auth-client";

export type ChatLimits = { daily: number; monthly: number };

export type BillingStatus = {
  plan: "free" | "pro";
  planName: string;
  /** Integer centavos. */
  amount: number;
  currency: string;
  paidAt: string | null;
  expiresAt: string | null;
  limits: ChatLimits;
  proLimits: ChatLimits;
  freeLimits: ChatLimits;
};

export const billingKey = (userId: string | undefined) => ["billing", userId] as const;

async function fetchBillingStatus(): Promise<BillingStatus> {
  const res = await fetch("/api/billing/status");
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
  });
}

export { useQueryClient };
