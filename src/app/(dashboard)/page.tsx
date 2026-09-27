"use client";

import { useSession } from "@/lib/auth-client";
import { useTransactions } from "@/hooks/useTransactions";
import DashboardHeader from "@/components/dashboard/DashboardHeader";
import MetricGrid from "@/components/dashboard/MetricGrid";
import ActivityChart from "@/components/dashboard/ActivityChart";
import PerformanceRow from "@/components/dashboard/PerformanceRow";
import TransactionTable from "@/components/dashboard/TransactionTable";
import { incomeOf, spendOf, computeMonthlyTrends } from "@/lib/transactions";

export default function Home() {
  const { data: session } = useSession();
  const { data: savedTransactions = [], isFetching: fetchingTransactions } = useTransactions();

  const allTxs = savedTransactions.flatMap((s) => s.data.map((t) => ({ ...t, type: t.type ?? s.type })));
  const totalSpend = allTxs.reduce((sum, t) => sum + spendOf(t.amount, t.type), 0);
  const totalIncome = allTxs.reduce((sum, t) => sum + incomeOf(t.amount, t.type), 0);
  const txCount = allTxs.length;
  const trends = computeMonthlyTrends(allTxs);

  return (
    <>
      <main className="flex-1 overflow-y-auto">
        <div className="max-w-[860px] mx-auto px-6 py-6">
          <DashboardHeader session={session ?? { user: undefined }} />
          <MetricGrid totalSpend={totalSpend} totalIncome={totalIncome} txCount={txCount} trends={trends} />
          <ActivityChart savedTransactions={savedTransactions} />
          <PerformanceRow totalSpend={totalSpend} totalIncome={totalIncome} />
          <TransactionTable savedTransactions={savedTransactions} loading={fetchingTransactions} />
        </div>
      </main>
    </>
  );
}
