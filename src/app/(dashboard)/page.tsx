"use client";

import { useState, useEffect } from "react";
import { useSession } from "@/lib/auth-client";
import DashboardHeader from "@/components/dashboard/DashboardHeader";
import MetricGrid from "@/components/dashboard/MetricGrid";
import ActivityChart from "@/components/dashboard/ActivityChart";
import PerformanceRow from "@/components/dashboard/PerformanceRow";
import TransactionTable from "@/components/dashboard/TransactionTable";
import { incomeOf, spendOf, type StatementType } from "@/lib/transactions";

type Tx = {
  date?: string | null;
  post?: string | null;
  title: string;
  amount?: number | null;
  type?: StatementType;
  raw?: string;
};

type SavedTransaction = {
  id: string;
  data: Tx[];
  user_id: string;
  type?: StatementType;
  transaction_name: string;
  createdAt: string;
  updatedAt: string;
};

export default function Home() {
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const [savedTransactions, setSavedTransactions] = useState<SavedTransaction[]>([]);
  const [fetchingTransactions, setFetchingTransactions] = useState(false);

  useEffect(() => {
    const fetchTransactions = async () => {
      if (!userId) return;
      setFetchingTransactions(true);
      try {
        const res = await fetch("/api/transactions");
        const data = await res.json();
        if (res.ok && data.success) {
          setSavedTransactions(data.transactions);
        }
      } catch (err) {
        console.error("Error fetching transactions:", err);
      } finally {
        setFetchingTransactions(false);
      }
    };
    fetchTransactions();
  }, [userId]);

  const allTxs = savedTransactions.flatMap((s) => s.data.map((t) => ({ ...t, type: t.type ?? s.type })));
  const totalSpend = allTxs.reduce((sum, t) => sum + spendOf(t.amount, t.type), 0);
  const totalIncome = allTxs.reduce((sum, t) => sum + incomeOf(t.amount, t.type), 0);
  const txCount = allTxs.length;

  return (
    <>
      <main className="flex-1 overflow-y-auto">
        <div className="max-w-[860px] mx-auto px-6 py-6">
          <DashboardHeader savedTransactions={savedTransactions} setSavedTransactions={setSavedTransactions} session={session ?? { user: undefined }} />
          <MetricGrid totalSpend={totalSpend} totalIncome={totalIncome} txCount={txCount} />
          <ActivityChart savedTransactions={savedTransactions} />
          <PerformanceRow totalSpend={totalSpend} totalIncome={totalIncome} />
          <TransactionTable savedTransactions={savedTransactions} loading={fetchingTransactions} />
        </div>
      </main>
    </>
  );
}
