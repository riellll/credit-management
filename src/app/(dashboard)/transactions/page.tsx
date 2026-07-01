"use client";

import { useState, useEffect, useMemo } from "react";
import { useSession } from "@/lib/auth-client";
import { incomeOf, spendOf, isCredit, type StatementType } from "@/lib/transactions";

type Tx = {
  _id: string;
  date?: string | null;
  post?: string | null;
  title: string;
  amount?: number | null;
  type?: StatementType;
};

type SavedTransaction = {
  id: string;
  data: Tx[];
  type?: StatementType;
  transaction_name: string;
  createdAt: string;
};

type FlatTx = Tx & { source: string };

const ITEMS_PER_PAGE = 25;

export default function TransactionsPage() {
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const [savedTransactions, setSavedTransactions] = useState<SavedTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "credit" | "debit">("all");
  const [page, setPage] = useState(1);
  const [deleteTarget, setDeleteTarget] = useState<FlatTx | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!userId) return;
    (async () => {
      try {
        const res = await fetch("/api/transactions");
        const data = await res.json();
        if (res.ok && data.success) setSavedTransactions(data.transactions);
      } finally {
        setLoading(false);
      }
    })();
  }, [userId]);

  const allTxs: FlatTx[] = useMemo(
    () => savedTransactions.flatMap((s) => s.data.map((t) => ({ ...t, type: t.type ?? s.type, source: s.transaction_name }))),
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
        (filter === "credit" && isCredit(tx.amount, tx.type)) ||
        (filter === "debit" && tx.amount != null && !isCredit(tx.amount, tx.type));
      return matchesSearch && matchesFilter;
    });
  }, [allTxs, search, filter]);

  const totalPages = Math.ceil(filtered.length / ITEMS_PER_PAGE);
  const paginated = filtered.slice((page - 1) * ITEMS_PER_PAGE, page * ITEMS_PER_PAGE);

  const totalIncome = allTxs.reduce((s, t) => s + incomeOf(t.amount, t.type), 0);
  const totalSpend = allTxs.reduce((s, t) => s + spendOf(t.amount, t.type), 0);

  const handleDeleteTransaction = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch("/api/transactions", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "transaction", transaction_id: deleteTarget._id }),
      });
      if (res.ok) {
        setSavedTransactions((prev) =>
          prev.map((s) => ({ ...s, data: s.data.filter((t) => t._id !== deleteTarget._id) }))
        );
      }
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  };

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
            <h1 style={{ fontSize: "22px", fontWeight: 700, color: "var(--text-primary)", letterSpacing: "-0.025em", lineHeight: 1.2 }}>
              Transactions
            </h1>
            <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "4px" }}>
              {loading ? "Loading..." : `${allTxs.length} total transactions across ${savedTransactions.length} statement${savedTransactions.length !== 1 ? "s" : ""}`}
            </p>
          </div>

          {/* Summary cards */}
          <div className="grid grid-cols-3 gap-4 mb-6" style={{ animation: "fadeInUp 0.5s ease-out 0.05s both" }}>
            {[
              { label: "Total Credits", value: fmt(totalIncome), color: "#36B76B", bg: "rgba(54,183,107,0.08)" },
              { label: "Total Debits", value: fmt(totalSpend), color: "#F4A13A", bg: "rgba(244,161,58,0.08)" },
              { label: "Net Flow", value: (totalIncome - totalSpend >= 0 ? "+" : "") + fmt(Math.abs(totalIncome - totalSpend)), color: totalIncome >= totalSpend ? "#36B76B" : "#EF4444", bg: totalIncome >= totalSpend ? "rgba(54,183,107,0.08)" : "rgba(239,68,68,0.08)" },
            ].map((card) => (
              <div
                key={card.label}
                className="p-4 rounded-xl"
                style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border-base)", boxShadow: "0px 1px 2px rgba(0,0,0,0.05)" }}
              >
                <p style={{ fontSize: "11px", fontWeight: 500, color: "var(--text-secondary)", marginBottom: "6px" }}>{card.label}</p>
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
              style={{ border: "1px solid var(--border-base)", backgroundColor: "var(--surface)" }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-tertiary)" strokeWidth="2">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                type="text"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                placeholder="Search transactions..."
                className="flex-1 bg-transparent outline-none"
                style={{ fontSize: "13px", color: "var(--text-medium)" }}
              />
              {search && (
                <button onClick={() => setSearch("")} style={{ color: "var(--text-tertiary)" }}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              )}
            </div>

            {/* Filter pills */}
            <div className="flex items-center gap-1.5" style={{ backgroundColor: "var(--surface-hover)", borderRadius: "8px", padding: "3px" }}>
              {(["all", "credit", "debit"] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => { setFilter(f); setPage(1); }}
                  className="px-3 py-1.5 rounded-md transition-all"
                  style={{
                    fontSize: "12px",
                    fontWeight: filter === f ? 500 : 400,
                    color: filter === f ? "var(--text-primary)" : "var(--text-secondary)",
                    backgroundColor: filter === f ? "var(--surface)" : "transparent",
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
              backgroundColor: "var(--surface)",
              border: "1px solid var(--border-base)",
              boxShadow: "0px 1px 2px rgba(0,0,0,0.05)",
              animation: "fadeInUp 0.5s ease-out 0.15s both",
            }}
          >
            {loading ? (
              <div className="p-10 flex items-center justify-center gap-2">
                <div className="w-5 h-5 rounded-full border-2 border-[#36B76B] border-t-transparent animate-spin" />
                <span style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Loading transactions...</span>
              </div>
            ) : paginated.length === 0 ? (
              <div className="p-10 flex flex-col items-center gap-3">
                <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#D1D5DB" strokeWidth="1.5">
                  <path d="M3 7h18M3 12h18M3 17h12" />
                </svg>
                <p style={{ fontSize: "13px", color: "var(--text-tertiary)" }}>
                  {allTxs.length === 0 ? "No transactions yet. Upload a PDF bank statement to get started." : "No transactions match your search."}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr style={{ borderBottom: "1px solid var(--border-base)" }}>
                      {["Transaction", "Statement", "Date", "Post Date", "Type", "Amount", ""].map((col) => (
                        <th
                          key={col}
                          className="px-5 py-3 text-left"
                          style={{ fontSize: "11px", fontWeight: 600, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.05em" }}
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {paginated.map((tx, i) => {
                      const credit = isCredit(tx.amount, tx.type);
                      const typeLabel = credit ? "Credit" : "Debit";
                      const typeColor = credit ? "#36B76B" : "#F4A13A";
                      const typeBg = credit ? "#D4F1E0" : "rgba(244,161,58,0.12)";

                      return (
                        <tr
                          key={i}
                          style={{
                            borderBottom: i < paginated.length - 1 ? "1px solid var(--border-base)" : "none",
                            animation: `fadeInUp 0.4s ease-out ${0.04 * (i % ITEMS_PER_PAGE)}s both`,
                          }}
                          onMouseEnter={(e) => ((e.currentTarget as HTMLTableRowElement).style.backgroundColor = "var(--surface-hover)")}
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
                              <span style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-primary)" }} className="truncate max-w-[180px]">
                                {tx.title}
                              </span>
                            </div>
                          </td>
                          <td className="px-5 py-3">
                            <span style={{ fontSize: "11px", color: "var(--text-tertiary)" }} className="truncate max-w-[120px] block">{tx.source}</span>
                          </td>
                          <td className="px-5 py-3">
                            <span style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-secondary)" }}>{tx.date ?? "—"}</span>
                          </td>
                          <td className="px-5 py-3">
                            <span style={{ fontSize: "12px", color: "var(--text-tertiary)" }}>{tx.post ?? "—"}</span>
                          </td>
                          <td className="px-5 py-3">
                            <span style={{ fontSize: "11px", fontWeight: 600, color: typeColor, backgroundColor: typeBg, padding: "2px 8px", borderRadius: "4px" }}>
                              {typeLabel}
                            </span>
                          </td>
                          <td className="px-5 py-3">
                            <span style={{ fontSize: "12px", fontWeight: 600, color: typeof tx.amount === "number" ? (credit ? "#36B76B" : "#EF4444") : "#9CA3AF" }}>
                              {typeof tx.amount === "number"
                                ? `${credit ? "+" : "-"}$${Math.abs(tx.amount).toFixed(2)}`
                                : "—"}
                            </span>
                          </td>
                          <td className="px-3 py-3">
                            <button
                              onClick={() => setDeleteTarget(tx)}
                              style={{ padding: "4px", borderRadius: "6px", border: "none", backgroundColor: "transparent", cursor: "pointer", color: "var(--text-tertiary)", display: "flex", alignItems: "center" }}
                              onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "#EF4444"; (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(239,68,68,0.08)"; }}
                              onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "var(--text-tertiary)"; (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; }}
                              title="Delete transaction"
                            >
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <polyline points="3 6 5 6 21 6" />
                                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                                <path d="M10 11v6M14 11v6" />
                                <path d="M9 6V4h6v2" />
                              </svg>
                            </button>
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
              <p style={{ fontSize: "12px", color: "var(--text-tertiary)" }}>
                Showing {(page - 1) * ITEMS_PER_PAGE + 1}–{Math.min(page * ITEMS_PER_PAGE, filtered.length)} of {filtered.length}
              </p>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page === 1}
                  className="flex items-center justify-center w-8 h-8 rounded-lg transition-all"
                  style={{
                    border: "1px solid var(--border-base)",
                    backgroundColor: "var(--surface)",
                    color: page === 1 ? "var(--text-tertiary)" : "var(--text-secondary)",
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
                        border: `1px solid ${p === page ? "#36B76B" : "var(--border-base)"}`,
                        backgroundColor: p === page ? "rgba(54,183,107,0.08)" : "var(--surface)",
                        color: p === page ? "#36B76B" : "var(--text-secondary)",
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
                    border: "1px solid var(--border-base)",
                    backgroundColor: "var(--surface)",
                    color: page === totalPages ? "var(--text-tertiary)" : "var(--text-secondary)",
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

      {/* Delete confirmation dialog */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ backgroundColor: "rgba(0,0,0,0.4)" }}
          onClick={() => !deleting && setDeleteTarget(null)}
        >
          <div
            className="rounded-xl p-6 flex flex-col gap-4"
            style={{ backgroundColor: "var(--surface)", width: "360px", boxShadow: "0px 20px 60px rgba(0,0,0,0.15)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-col gap-1">
              <p style={{ fontSize: "15px", fontWeight: 700, color: "var(--text-primary)" }}>Delete transaction?</p>
              <p style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                <span style={{ fontWeight: 600, color: "var(--text-medium)" }}>{deleteTarget.title}</span> will be permanently removed.
              </p>
            </div>
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                style={{ padding: "8px 16px", borderRadius: "8px", fontSize: "13px", fontWeight: 500, color: "var(--text-medium)", border: "1px solid var(--border-base)", backgroundColor: "var(--surface)", cursor: "pointer" }}
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteTransaction}
                disabled={deleting}
                style={{ padding: "8px 16px", borderRadius: "8px", fontSize: "13px", fontWeight: 500, color: "#FFFFFF", border: "none", backgroundColor: deleting ? "#F87171" : "#EF4444", cursor: deleting ? "not-allowed" : "pointer", display: "flex", alignItems: "center", gap: "6px" }}
              >
                {deleting && <div className="w-3.5 h-3.5 rounded-full border-2 border-white border-t-transparent animate-spin" />}
                {deleting ? "Deleting..." : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
