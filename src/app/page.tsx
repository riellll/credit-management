"use client";

import { useState, useEffect } from "react";
import { redirect } from "next/navigation";
import { useSession } from "@/lib/auth-client";
import LeftSidebar from "@/components/dashboard/LeftSidebar";
import DashboardHeader from "@/components/dashboard/DashboardHeader";
import MetricGrid from "@/components/dashboard/MetricGrid";
import ActivityChart from "@/components/dashboard/ActivityChart";
import PerformanceRow from "@/components/dashboard/PerformanceRow";
import TransactionTable from "@/components/dashboard/TransactionTable";
import AIAssistantPanel from "@/components/dashboard/AIAssistantPanel";

type Tx = {
  date?: string | null;
  post?: string | null;
  title: string;
  amount?: number | null;
  raw?: string;
};

type SavedTransaction = {
  id: string;
  data: Tx[];
  user_id: string;
  transaction_name: string;
  createdAt: string;
  updatedAt: string;
};

export default function Home() {
  const { data: session, isPending } = useSession();
  const [savedTransactions, setSavedTransactions] = useState<SavedTransaction[]>([]);
  const [fetchingTransactions, setFetchingTransactions] = useState(false);
  const [activeNav, setActiveNav] = useState("dashboard");

  useEffect(() => {
    const fetchTransactions = async () => {
      if (!session) return;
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
  }, [session]);

  if (isPending) {
    return (
      <div className="h-screen flex items-center justify-center bg-[#F9FAFB]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 rounded-full border-2 border-[#36B76B] border-t-transparent animate-spin" />
          <p className="text-[13px] text-[#6B7280]">Loading...</p>
        </div>
      </div>
    );
  }

  if (!session) {
    redirect("/login");
  }

  // Compute aggregate metrics from saved transactions
  const allTxs = savedTransactions.flatMap((s) => s.data);
  const totalSpend = allTxs.reduce((sum, t) => sum + (t.amount && t.amount < 0 ? Math.abs(t.amount) : 0), 0);
  const totalIncome = allTxs.reduce((sum, t) => sum + (t.amount && t.amount > 0 ? t.amount : 0), 0);
  const txCount = allTxs.length;

  return (
    <div className="flex h-screen bg-[#F9FAFB] overflow-hidden" style={{ fontFamily: "var(--font-inter), Inter, sans-serif" }}>
      {/* Left Sidebar */}
      <LeftSidebar activeNav={activeNav} onNavChange={setActiveNav} session={session} />

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto">
        <div className="max-w-[860px] mx-auto px-6 py-6">
          <DashboardHeader savedTransactions={savedTransactions} setSavedTransactions={setSavedTransactions} session={session} />
          <MetricGrid totalSpend={totalSpend} totalIncome={totalIncome} txCount={txCount} />
          <ActivityChart savedTransactions={savedTransactions} />
          <PerformanceRow totalSpend={totalSpend} totalIncome={totalIncome} />
          <TransactionTable savedTransactions={savedTransactions} loading={fetchingTransactions} />
        </div>
      </main>

      {/* Right AI Panel */}
      <AIAssistantPanel transactions={allTxs} />
    </div>
  );
}
