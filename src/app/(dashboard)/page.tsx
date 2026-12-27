"use client";

import { useRef } from "react";
import { useTransactions } from "@/hooks/useTransactions";
import DashboardHeader from "@/components/dashboard/DashboardHeader";
import MetricGrid from "@/components/dashboard/MetricGrid";
import ActivityChart from "@/components/dashboard/ActivityChart";
import PerformanceRow from "@/components/dashboard/PerformanceRow";
import TransactionTable from "@/components/dashboard/TransactionTable";
import LoadErrorPanel from "@/components/dashboard/LoadErrorPanel";
import RefreshErrorNotice from "@/components/dashboard/RefreshErrorNotice";
import { spendOf, spendByType, computeMonthlyTrends } from "@/lib/transactions";

export default function Home() {
  const { data: savedTransactions = [], loading, loadFailed, refreshFailed, isFetching, refetch } = useTransactions();
  const headingRef = useRef<HTMLHeadingElement>(null);

  const allTxs = savedTransactions.flatMap((s) => s.data.map((t) => ({ ...t, type: t.type ?? s.type })));
  const totalSpend = allTxs.reduce((sum, t) => sum + spendOf(t.amount), 0);
  const bySource = spendByType(allTxs);
  const txCount = allTxs.length;
  const trends = computeMonthlyTrends(allTxs);

  return (
    <>
      <main className="flex-1 overflow-y-auto has-data-refresh-failed:scroll-pt-32">
        <div className="max-w-[860px] mx-auto px-6 py-6 pb-24">
          <DashboardHeader headingRef={headingRef} />
          <RefreshErrorNotice refreshFailed={refreshFailed} onRetry={refetch} retrying={isFetching} headingRef={headingRef} />
          {loadFailed ? (
            <LoadErrorPanel onRetry={refetch} retrying={isFetching} headingRef={headingRef} />
          ) : loading ? (
            <div
              className="p-10 rounded-xl flex items-center justify-center gap-2"
              style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border-base)" }}
            >
              <div className="w-5 h-5 rounded-full border-2 border-[#36B76B] border-t-transparent animate-spin" />
              <span style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Loading transactions...</span>
            </div>
          ) : (
            <>
              <MetricGrid totalSpend={totalSpend} bySource={bySource} txCount={txCount} trends={trends} />
              <ActivityChart savedTransactions={savedTransactions} />
              <PerformanceRow totalSpend={totalSpend} bySource={bySource} />
              <TransactionTable savedTransactions={savedTransactions} />
            </>
          )}
        </div>
      </main>
    </>
  );
}
