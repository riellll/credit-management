"use client";

import { useState, useEffect, useMemo } from "react";
import { useSession } from "@/lib/auth-client";

type Tx = {
  date?: string | null;
  post?: string | null;
  title: string;
  amount?: number | null;
};

type SavedTransaction = {
  id: string;
  data: Tx[];
  transaction_name: string;
  createdAt: string;
};

type FlatTx = Tx & { source: string };

const ITEMS_PER_PAGE = 25;

export default function TransactionsPage() {
  const { data: session } = useSession();
  const [savedTransactions, setSavedTransactions] = useState<SavedTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "credit" | "debit">("all");
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (!session) return;
    (async () => {
      try {
        const res = await fetch("/api/transactions");
        const data = await res.json();
        if (res.ok && data.success) setSavedTransactions(data.transactions);
      } finally {
        setLoading(false);
      }
    })();
  }, [session]);

  const allTxs: FlatTx[] = useMemo(
    () => savedTransactions.flatMap((s) => s.data.map((t) => ({ ...t, source: s.transaction_name }))),
    [savedTransactions]
  );

  const filtered = useMemo(() => {
    return allTxs.filter((tx) => {
      const matchesSearch =
        !search ||
        tx.title.toLowerCase().includes(search.toLowerCase()) ||
        (tx.date ?? "").includes(search);
      const matchesFilter =
        filter === "all" ||
        (filter === "credit" && tx.amount && tx.amount > 0) ||
        (filter === "debit" && tx.amount && tx.amount < 0);
      return matchesSearch && matchesFilter;
    });
  }, [allTxs, search, filter]);

  const totalPages = Math.ceil(filtered.length / ITEMS_PER_PAGE);
  const paginated = filtered.slice((page - 1) * ITEMS_PER_PAGE, page * ITEMS_PER_PAGE);

  const totalIncome = allTxs.reduce((s, t) => s + (t.amount && t.amount > 0 ? t.amount : 0), 0);
  const totalSpend = allTxs.reduce((s, t) => s + (t.amount && t.amount < 0 ? Math.abs(t.amount) : 0), 0);

  const fmt = (n: number) => {
    if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
    return `$${n.toFixed(2)}`;
  };

  return (
    <>
      <style>{`
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(12px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}</style>

      <main className="flex-1 overflow-y-auto">
        <div className="max-w-[900px] mx-auto px-6 py-6">

          {/* Header */}
          <div className="mb-6" style={{ animation: "fadeInUp 0.5s ease-out both" }}>
            <h1 style={{ fontSize: "22px", fontWeight: 700, color: "#111827", letterSpacing: "-0.025em", lineHeight: 1.2 }}>
              Transactions
            </h1>
            <p style={{ fontSize: "13px", color: "#6B7280", marginTop: "4px" }}>
              {loading ? "Loading..." : `${allTxs.length} total transactions across ${savedTransactions.length} statement${savedTransactions.length !== 1 ? "s" : ""}`}
            </p>
          </div>

          {/* Summary cards */}
          <div className="grid grid-cols-3 gap-4 mb-6" style={{ animation: "fadeInUp 0.5s ease-out 0.05s both" }}>
            {[
              { label: "Total Income", value: fmt(totalIncome), color: "#36B76B", bg: "rgba(54,183,107,0.08)" },
              { label: "Total Spend", value: fmt(totalSpend), color: "#F4A13A", bg: "rgba(244,161,58,0.08)" },
              { label: "Net Flow", value: (totalIncome - totalSpend >= 0 ? "+" : "") + fmt(Math.abs(totalIncome - totalSpend)), color: totalIncome >= totalSpend ? "#36B76B" : "#EF4444", bg: totalIncome >= totalSpend ? "rgba(54,183,107,0.08)" : "rgba(239,68,68,0.08)" },
            ].map((card) => (
              <div
                key={card.label}
                className="p-4 rounded-xl"
                style={{ backgroundColor: "#FFFFFF", border: "1px solid #E5E7EB", boxShadow: "0px 1px 2px rgba(0,0,0,0.05)" }}
              >
                <p style={{ fontSize: "11px", fontWeight: 500, color: "#6B7280", marginBottom: "6px" }}>{card.label}</p>
                <p style={{ fontSize: "24px", fontWeight: 700, color: card.color, letterSpacing: "-0.04em", lineHeight: 1 }}>
                  {loading ? "—" : card.value}
                </p>
              </div>
            ))}
          </div>

          {/* Search + filter bar */}
          <div
            className="flex items-center gap-3 mb-4"
            style={{ animation: "fadeInUp 0.5s ease-out 0.1s both" }}
          >
            {/* Search */}
            <div
              className="flex items-center gap-2 flex-1 px-3 py-2 rounded-lg"
              style={{ border: "1px solid #E5E7EB", backgroundColor: "#FFFFFF" }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#9CA3AF" strokeWidth="2">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                type="text"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                placeholder="Search transactions..."
                className="flex-1 bg-transparent outline-none"
                style={{ fontSize: "13px", color: "#374151" }}
              />
              {search && (
                <button onClick={() => setSearch("")} style={{ color: "#9CA3AF" }}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              )}
            </div>

            {/* Filter pills */}
            <div className="flex items-center gap-1.5" style={{ backgroundColor: "#F3F4F6", borderRadius: "8px", padding: "3px" }}>
              {(["all", "credit", "debit"] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => { setFilter(f); setPage(1); }}
                  className="px-3 py-1.5 rounded-md transition-all"
                  style={{
                    fontSize: "12px",
                    fontWeight: filter === f ? 500 : 400,
                    color: filter === f ? "#111827" : "#6B7280",
                    backgroundColor: filter === f ? "#FFFFFF" : "transparent",
                    boxShadow: filter === f ? "0px 1px 2px rgba(0,0,0,0.08)" : "none",
                    textTransform: "capitalize",
                  }}
                >
                  {f}
                </button>
              ))}
            </div>

            {/* Result count */}
            <span
              className="px-2 py-1 rounded"
              style={{ fontSize: "11px", fontWeight: 500, color: "#36B76B", backgroundColor: "rgba(54,183,107,0.1)", whiteSpace: "nowrap" }}
            >
              {filtered.length} results
            </span>
          </div>

          {/* Table */}
          <div
            className="rounded-xl overflow-hidden mb-5"
            style={{
              backgroundColor: "#FFFFFF",
              border: "1px solid #E5E7EB",
              boxShadow: "0px 1px 2px rgba(0,0,0,0.05)",
              animation: "fadeInUp 0.5s ease-out 0.15s both",
            }}
          >
            {loading ? (
              <div className="p-10 flex items-center justify-center gap-2">
                <div className="w-5 h-5 rounded-full border-2 border-[#36B76B] border-t-transparent animate-spin" />
                <span style={{ fontSize: "13px", color: "#6B7280" }}>Loading transactions...</span>
              </div>
            ) : paginated.length === 0 ? (
              <div className="p-10 flex flex-col items-center gap-3">
                <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#D1D5DB" strokeWidth="1.5">
                  <path d="M3 7h18M3 12h18M3 17h12" />
                </svg>
                <p style={{ fontSize: "13px", color: "#9CA3AF" }}>
                  {allTxs.length === 0 ? "No transactions yet. Upload a PDF bank statement to get started." : "No transactions match your search."}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr style={{ borderBottom: "1px solid #F0F0F0" }}>
                      {["Transaction", "Statement", "Date", "Post Date", "Type", "Amount"].map((col) => (
                        <th
                          key={col}
                          className="px-5 py-3 text-left"
                          style={{ fontSize: "11px", fontWeight: 600, color: "#9CA3AF", textTransform: "uppercase", letterSpacing: "0.05em" }}
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {paginated.map((tx, i) => {
                      const isCredit = tx.amount && tx.amount > 0;
                      const isHighSpend = tx.amount && tx.amount < -500;
                      const typeLabel = isCredit ? "Credit" : isHighSpend ? "High" : "Low";
                      const typeColor = isCredit ? "#36B76B" : isHighSpend ? "#EF4444" : "#F4A13A";
                      const typeBg = isCredit ? "#D4F1E0" : isHighSpend ? "#FEF2F2" : "rgba(244,161,58,0.12)";

                      return (
                        <tr
                          key={i}
                          style={{
                            borderBottom: i < paginated.length - 1 ? "1px solid #F9FAFB" : "none",
                            animation: `fadeInUp 0.4s ease-out ${0.04 * (i % ITEMS_PER_PAGE)}s both`,
                          }}
                          onMouseEnter={(e) => ((e.currentTarget as HTMLTableRowElement).style.backgroundColor = "#F9FAFB")}
                          onMouseLeave={(e) => ((e.currentTarget as HTMLTableRowElement).style.backgroundColor = "transparent")}
                        >
                          <td className="px-5 py-3">
                            <div className="flex items-center gap-2">
                              <div
                                className="flex items-center justify-center shrink-0"
                                style={{ width: "24px", height: "24px", borderRadius: "6px", backgroundColor: "rgba(54,183,107,0.1)" }}
                              >
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#36B76B" strokeWidth="2">
                                  <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
                                </svg>
                              </div>
                              <span style={{ fontSize: "12px", fontWeight: 500, color: "#111827" }} className="truncate max-w-[180px]">
                                {tx.title}
                              </span>
                            </div>
                          </td>
                          <td className="px-5 py-3">
                            <span style={{ fontSize: "11px", color: "#9CA3AF" }} className="truncate max-w-[120px] block">{tx.source}</span>
                          </td>
                          <td className="px-5 py-3">
                            <span style={{ fontSize: "12px", fontWeight: 500, color: "#6B7280" }}>{tx.date ?? "—"}</span>
                          </td>
                          <td className="px-5 py-3">
                            <span style={{ fontSize: "12px", color: "#9CA3AF" }}>{tx.post ?? "—"}</span>
                          </td>
                          <td className="px-5 py-3">
                            <span style={{ fontSize: "11px", fontWeight: 600, color: typeColor, backgroundColor: typeBg, padding: "2px 8px", borderRadius: "4px" }}>
                              {typeLabel}
                            </span>
                          </td>
                          <td className="px-5 py-3">
                            <span style={{ fontSize: "12px", fontWeight: 600, color: tx.amount && tx.amount > 0 ? "#36B76B" : tx.amount && tx.amount < 0 ? "#EF4444" : "#9CA3AF" }}>
                              {typeof tx.amount === "number"
                                ? `${tx.amount > 0 ? "+" : ""}$${Math.abs(tx.amount).toFixed(2)}`
                                : "—"}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between" style={{ animation: "fadeInUp 0.5s ease-out 0.2s both" }}>
              <p style={{ fontSize: "12px", color: "#9CA3AF" }}>
                Showing {(page - 1) * ITEMS_PER_PAGE + 1}–{Math.min(page * ITEMS_PER_PAGE, filtered.length)} of {filtered.length}
              </p>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page === 1}
                  className="flex items-center justify-center w-8 h-8 rounded-lg transition-all"
                  style={{
                    border: "1px solid #E5E7EB",
                    backgroundColor: "#FFFFFF",
                    color: page === 1 ? "#D1D5DB" : "#6B7280",
                    cursor: page === 1 ? "not-allowed" : "pointer",
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <polyline points="15 18 9 12 15 6" />
                  </svg>
                </button>
                {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                  const p = Math.max(1, Math.min(totalPages - 4, page - 2)) + i;
                  return (
                    <button
                      key={p}
                      onClick={() => setPage(p)}
                      className="flex items-center justify-center w-8 h-8 rounded-lg transition-all"
                      style={{
                        fontSize: "12px",
                        fontWeight: p === page ? 600 : 400,
                        border: `1px solid ${p === page ? "#36B76B" : "#E5E7EB"}`,
                        backgroundColor: p === page ? "rgba(54,183,107,0.08)" : "#FFFFFF",
                        color: p === page ? "#36B76B" : "#6B7280",
                      }}
                    >
                      {p}
                    </button>
                  );
                })}
                <button
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page === totalPages}
                  className="flex items-center justify-center w-8 h-8 rounded-lg transition-all"
                  style={{
                    border: "1px solid #E5E7EB",
                    backgroundColor: "#FFFFFF",
                    color: page === totalPages ? "#D1D5DB" : "#6B7280",
                    cursor: page === totalPages ? "not-allowed" : "pointer",
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </button>
              </div>
            </div>
          )}
        </div>
      </main>
    </>
  );
}
